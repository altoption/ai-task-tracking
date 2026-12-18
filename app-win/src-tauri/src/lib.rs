mod bridge;
mod dialogs;
mod engine;
mod hotkeys;
mod main_window;
mod notifier;
mod tray;
mod win32;

use aitt_core::agent_notes::{AgentNote, AgentNoteKind, CIStatusSetting, StalledFilter, StalledWatch};
use aitt_core::app_env::AppEnv;
use aitt_core::backup::{BackupText, GitState};
use aitt_core::deep_link::DeepLink;
use aitt_core::first_run::FirstRun;
use aitt_core::hotkeys::HotKeyPreset;
use aitt_core::settings::{AppSettings, SettingKey};
use aitt_core::settings_bridge::{SettingsBridgeSession, SettingsDestination};
use aitt_core::theme::{ThemeSetting, WindowLook};
use aitt_core::window_route::WindowRoute;
use dialogs::{CaptureProject, SyncChoice, SyncPanelState, FALLBACK_SETTINGS_LABEL, FIRST_RUN_LABEL, SYNC_PANEL_LABEL};
use engine::{append_app_log, resolve_engine_binary, EngineConfig, EngineState, EngineSupervisor, NeedsYouItem, Probe};
use notifier::Notifier;
use std::path::Path;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Manager, RunEvent};
use tauri_plugin_autostart::ManagerExt;
use tauri_plugin_deep_link::DeepLinkExt;
use tray::TraySnapshot;
use url::Url;

struct RuntimeSnapshot {
    healthy: bool,
    needs_you: usize,
    stalled_only: Vec<String>,
    stalled_watch: StalledWatch,
    git_problem: Option<String>,
    git: GitState,
    last_needs_you: Vec<NeedsYouItem>,
    backup_override: Option<(String, Instant)>,
    backing_up: bool,
    hotkey_config: String,
    login_problem: Option<String>,
    capture_projects: Vec<CaptureProject>,
    sync_panel: Option<SyncPanelState>,
}

impl Default for RuntimeSnapshot {
    fn default() -> Self {
        Self {
            healthy: false,
            needs_you: 0,
            stalled_only: Vec::new(),
            stalled_watch: StalledWatch::new(),
            git_problem: None,
            git: GitState::default(),
            last_needs_you: Vec::new(),
            backup_override: None,
            backing_up: false,
            hotkey_config: String::new(),
            login_problem: None,
            capture_projects: Vec::new(),
            sync_panel: None,
        }
    }
}

pub struct AppState {
    pub settings: Mutex<AppSettings>,
    pub engine: Arc<EngineSupervisor>,
    pub bridge_session: Mutex<SettingsBridgeSession>,
    pub notifier: Mutex<Option<Arc<Notifier>>>,
    runtime: Mutex<RuntimeSnapshot>,
    in_first_run: AtomicBool,
    quit_in_flight: AtomicBool,
    exit_approved: AtomicBool,
    sync_generation: AtomicU64,
}

impl AppState {
    pub fn get_bool(&self, key: &str) -> bool {
        self.settings.lock().map(|s| s.get_bool(key)).unwrap_or(false)
    }

    pub fn get_str(&self, key: &str) -> Option<String> {
        self.settings.lock().ok().and_then(|s| s.get_str(key))
    }

    pub fn set_str(&self, key: &str, value: &str) {
        if let Ok(mut s) = self.settings.lock() {
            if s.set_str(key, value) {
                let _ = s.save();
            }
        }
    }

    pub fn current_theme_look(&self) -> WindowLook {
        let Ok(s) = self.settings.lock() else {
            return WindowLook::graphite();
        };
        let selected = s
            .get_str(SettingKey::THEME)
            .unwrap_or_else(|| ThemeSetting::DEFAULT_THEME.to_string());
        ThemeSetting::look(&selected, &ThemeSetting::stored_list(&s))
    }

    pub fn in_first_run(&self) -> bool {
        self.in_first_run.load(Ordering::Relaxed)
    }

    pub fn is_exit_approved(&self) -> bool {
        self.exit_approved.load(Ordering::Relaxed)
    }

    pub fn login_problem(&self) -> Option<String> {
        self.runtime.lock().ok().and_then(|r| r.login_problem.clone())
    }

    pub fn set_login_problem(&self, problem: Option<String>) {
        if let Ok(mut r) = self.runtime.lock() {
            r.login_problem = problem;
        }
    }

    pub fn cached_capture_projects(&self) -> Vec<CaptureProject> {
        self.runtime
            .lock()
            .map(|r| r.capture_projects.clone())
            .unwrap_or_default()
    }

    pub fn set_cached_capture_projects(&self, list: Vec<CaptureProject>) {
        if let Ok(mut r) = self.runtime.lock() {
            r.capture_projects = list;
        }
    }

    pub fn sync_panel_state(&self) -> Option<SyncPanelState> {
        self.runtime.lock().ok().and_then(|r| r.sync_panel.clone())
    }

    pub fn set_sync_panel_state(&self, panel: SyncPanelState) {
        if let Ok(mut r) = self.runtime.lock() {
            r.sync_panel = Some(panel);
        }
    }

    pub fn engine_status_line(&self) -> String {
        let (healthy, git_problem) = self
            .runtime
            .lock()
            .map(|r| (r.healthy, r.git_problem.clone()))
            .unwrap_or((false, None));
        let base = match self.engine.state() {
            EngineState::Attached => if healthy { "Engine running (attached)".into() } else { "Engine not answering".into() },
            EngineState::Running => if healthy { "Engine running".into() } else { "Engine starting…".into() },
            EngineState::Starting => if self.in_first_run() { "Waiting for setup (aitt setup)".into() } else { "Engine starting…".into() },
            EngineState::Restarting => "Engine stopped; restarting…".into(),
            EngineState::PortBusy => format!("Another engine is using port {}", self.engine.config.port),
            EngineState::Stopped => "Engine stopped".into(),
        };
        match git_problem {
            Some(p) => format!("{base} — git {p}"),
            None => base,
        }
    }

    fn tray_snapshot(&self, app: &AppHandle) -> TraySnapshot {
        let now_epoch = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_secs() as i64)
            .unwrap_or(0);
        let (show_stalled, show_needs_in_menu, open_accel) = self
            .settings
            .lock()
            .map(|s| {
                let open_accel = if s.get_bool(SettingKey::OPEN_WINDOW_HOT_KEY) {
                    Some(
                        HotKeyPreset::find(
                            s.get_str(SettingKey::OPEN_WINDOW_HOT_KEY_PRESET).as_deref(),
                            HotKeyPreset::OPEN_WINDOW,
                        )
                        .label
                        .to_string(),
                    )
                } else {
                    None
                };
                (
                    s.get_bool(SettingKey::SHOW_STALLED_IN_NEEDS_YOU),
                    s.get_bool(SettingKey::SHOW_NEEDS_YOU_IN_MENU),
                    open_accel,
                )
            })
            .unwrap_or((true, true, None));

        let status_line = self.engine_status_line();
        let (healthy, shown_needs_you, git_problem, backup_line, needs_you_items) = {
            let mut rt = self.runtime.lock().expect("runtime lock");
            let shown = StalledFilter::count(rt.needs_you, rt.stalled_only.len(), show_stalled);
            let backup_line = if let Some((text, until)) = &rt.backup_override {
                if Instant::now() < *until {
                    text.clone()
                } else {
                    rt.backup_override = None;
                    computed_backup_line(rt.backing_up, rt.healthy, &rt.git, now_epoch)
                }
            } else {
                computed_backup_line(rt.backing_up, rt.healthy, &rt.git, now_epoch)
            };
            (rt.healthy, shown, rt.git_problem.clone(), backup_line, rt.last_needs_you.clone())
        };

        let where_str = format!("{} · port {}", self.engine.config.home, self.engine.config.port);
        let mut tooltip = format!("AI Task Tracking — {shown_needs_you} need you\n{where_str}");
        if let Some(prob) = &git_problem {
            tooltip.push_str(&format!("\nGit: {prob}"));
        }

        TraySnapshot {
            healthy,
            shown_needs_you,
            git_problem,
            status_line,
            backup_line,
            tooltip,
            launch_at_login: bridge::is_launch_at_login(app),
            show_needs_you_in_menu: show_needs_in_menu,
            open_accelerator: open_accel,
            needs_you_items,
            light_taskbar: win32::system_uses_light_theme(),
        }
    }
}

fn computed_backup_line(backing_up: bool, healthy: bool, git: &GitState, now_epoch: i64) -> String {
    if backing_up {
        "Backing up…".to_string()
    } else if healthy {
        BackupText::line(git, now_epoch)
    } else {
        "Backup status unavailable".to_string()
    }
}

pub fn render_tray(app: &AppHandle) {
    let state = app.state::<AppState>();
    let snap = state.tray_snapshot(app);
    tray::update_tray(app, &snap);
    dialogs::update_fallback_settings(app);
}

pub fn apply_settings(app: &AppHandle) {
    let state = app.state::<AppState>();
    main_window::apply_main_window_settings(app);

    let should_update_hotkeys = {
        let Ok(settings) = state.settings.lock() else { return };
        let next = hotkeys::current_config_signature(&settings);
        state
            .runtime
            .lock()
            .map(|mut rt| {
                if rt.hotkey_config != next {
                    rt.hotkey_config = next;
                    true
                } else {
                    false
                }
            })
            .unwrap_or(false)
    };
    if should_update_hotkeys {
        if let Ok(settings) = state.settings.lock() {
            hotkeys::apply_hotkeys(app, &settings);
        }
    }
    if let Ok(n) = state.notifier.lock() {
        if let Some(notifier) = n.as_ref() {
            notifier.apply();
        }
    };
}

pub fn refresh_tray_needs_you(app: &AppHandle) {
    let state = app.state::<AppState>();
    if !state.get_bool(SettingKey::SHOW_NEEDS_YOU_IN_MENU) {
        if let Ok(mut rt) = state.runtime.lock() {
            rt.last_needs_you.clear();
        }
        render_tray(app);
        return;
    }
    let show_stalled = state.get_bool(SettingKey::SHOW_STALLED_IN_NEEDS_YOU);
    let handle = app.clone();
    tauri::async_runtime::spawn(async move {
        let st = handle.state::<AppState>();
        if let Some(items) = st.engine.api.needs_you(show_stalled).await {
            if let Ok(mut rt) = st.runtime.lock() {
                rt.last_needs_you = items;
            }
            render_tray(&handle);
        }
    });
}

pub fn handle_tray_menu_event(app: &AppHandle, id: &str) {
    if let Some(issue_id) = id.strip_prefix("needs-you:") {
        main_window::show_main_window(app, Some(&format!("#/issue/{issue_id}")));
        return;
    }
    match id {
        "open-home" => main_window::show_main_window(app, Some("#/")),
        "open-main" => main_window::show_main_window(app, None),
        "new-issue" => main_window::show_main_window(app, Some("#/new")),
        "quick-capture" => dialogs::present_quick_capture(app),
        "backup-now" => {
            let handle = app.clone();
            tauri::async_runtime::spawn(async move {
                let _ = run_backup(&handle).await;
            });
        }
        "settings" => {
            let handle = app.clone();
            tauri::async_runtime::spawn(async move {
                show_settings(&handle).await;
            });
        }
        "help" => main_window::show_main_window(app, Some(WindowRoute::DOCS)),
        "launch-at-login" => {
            let next = !bridge::is_launch_at_login(app);
            bridge::set_launch_at_login(app, next);
            bridge::push_settings_to_main(app);
            render_tray(app);
        }
        "quit" => request_quit(app),
        _ => {}
    }
}

pub async fn show_settings(app: &AppHandle) {
    let state = app.state::<AppState>();
    let probe = state.engine.api.probe(&state.engine.config.home, false).await;
    let reachable = matches!(probe, Probe::Ours(_));
    match SettingsDestination::choose(reachable, state.in_first_run()) {
        SettingsDestination::Page => {
            dialogs::hide_dialog(app, FALLBACK_SETTINGS_LABEL);
            main_window::show_main_window(app, Some(WindowRoute::SETTINGS));
        }
        SettingsDestination::Fallback => {
            render_tray(app);
            dialogs::present_fallback_settings(app);
        }
    }
}

pub async fn run_backup(app: &AppHandle) -> String {
    let state = app.state::<AppState>();
    {
        let Ok(mut rt) = state.runtime.lock() else {
            return "Backup failed".to_string();
        };
        if rt.backing_up {
            return "Already backing up".to_string();
        }
        rt.backing_up = true;
        rt.backup_override = None;
    }
    render_tray(app);

    let outcome = state.engine.api.sync(true).await;
    let text = {
        let Ok(mut rt) = state.runtime.lock() else {
            return "Backup finished".to_string();
        };
        rt.backing_up = false;
        let line = if let Some(err) = outcome
            .request_error
            .as_deref()
            .or(outcome.commit_error.as_deref())
            .or(outcome.push_error.as_deref())
        {
            let short: String = err.chars().take(60).collect();
            format!("Backup error: {short}")
        } else if outcome.pushed {
            "Backed up just now".to_string()
        } else if rt.git.remote {
            "Backed up (nothing new)".to_string()
        } else {
            "Saved (no GitHub remote)".to_string()
        };
        rt.backup_override = Some((line.clone(), Instant::now() + Duration::from_secs(15)));
        line
    };
    refresh_once(app).await;
    render_tray(app);
    text
}

pub async fn refresh_once(app: &AppHandle) {
    let state = app.state::<AppState>();
    let probe = state.engine.api.probe(&state.engine.config.home, false).await;
    let health = match probe {
        Probe::Ours(h) => Some(h),
        _ => None,
    };

    let newly_stalled = {
        let Ok(mut rt) = state.runtime.lock() else { return };
        rt.healthy = health.is_some();
        rt.git_problem = health.as_ref().and_then(|h| h.git_problem.clone());
        rt.needs_you = health.as_ref().map(|h| h.needs_you).unwrap_or(0);
        rt.stalled_only = health.as_ref().map(|h| h.stalled.clone()).unwrap_or_default();
        if let Some(h) = health.as_ref() {
            rt.git = h.git.clone();
            rt.stalled_watch.update(&h.stalled, &h.stalled_all)
        } else {
            Vec::new()
        }
    };

    if let Some(h) = health.as_ref() {
        if let Some(rules) = h.rules.clone() {
            if let Ok(n) = state.notifier.lock() {
                if let Some(notifier) = n.as_ref() {
                    notifier.set_rules(rules);
                }
            }
        }
        let show_ci = state.get_bool(SettingKey::SHOW_CI_STATUS);
        if CIStatusSetting::needs_sync(h.ci_setting, show_ci) {
            state.engine.api.set_ci_status(show_ci).await;
        }
        if !newly_stalled.is_empty() && state.get_bool(SettingKey::SHOW_STALLED_IN_NEEDS_YOU) {
            notify_stalled(app, newly_stalled).await;
        }
        let theme_changed = {
            let Ok(mut s) = state.settings.lock() else { return };
            ThemeSetting::adopt(h.theme.as_ref(), &mut s)
        };
        if theme_changed {
            main_window::apply_main_window_settings(app);
        }
        if state.get_bool(SettingKey::SHOW_NEEDS_YOU_IN_MENU) {
            let show_stalled = state.get_bool(SettingKey::SHOW_STALLED_IN_NEEDS_YOU);
            if let Some(items) = state.engine.api.needs_you(show_stalled).await {
                if let Ok(mut rt) = state.runtime.lock() {
                    rt.last_needs_you = items;
                }
            }
        }
    } else if !state.in_first_run() {
        state.engine.engine_unreachable();
    }

    render_tray(app);

    let fallback_visible = dialogs::is_dialog_visible(app, FALLBACK_SETTINGS_LABEL);
    if SettingsDestination::fallback_switches_to_page(fallback_visible, health.is_some(), state.in_first_run()) {
        dialogs::hide_dialog(app, FALLBACK_SETTINGS_LABEL);
        main_window::show_main_window(app, Some(WindowRoute::SETTINGS));
    }
}

async fn notify_stalled(app: &AppHandle, fresh_ids: Vec<String>) {
    let state = app.state::<AppState>();
    let items = state.engine.api.needs_you(true).await.unwrap_or_default();
    let notes: Vec<AgentNote> = fresh_ids
        .into_iter()
        .map(|id| {
            let found = items.iter().find(|i| i.id == id);
            let mut parts = Vec::new();
            if let Some(i) = found {
                if !i.title.is_empty() {
                    parts.push(i.title.as_str());
                }
                if let Some(st) = i.stalled.as_deref() {
                    if !st.is_empty() {
                        parts.push(st);
                    }
                }
            }
            AgentNote::new(AgentNoteKind::Stalled, id, parts.join(" — "), None)
        })
        .collect();
    if let Ok(n) = state.notifier.lock() {
        if let Some(notifier) = n.as_ref() {
            notifier.note_stalled(notes);
        }
    };
}

// ---------- Deep Links & First Run ----------

fn handle_deep_link_url(app: &AppHandle, url: &Url) {
    if DeepLink::is_settings(url) {
        let handle = app.clone();
        tauri::async_runtime::spawn(async move {
            show_settings(&handle).await;
        });
    } else if let Some(route) = DeepLink::route_for(url) {
        main_window::show_main_window(app, Some(&route));
    }
}

fn handle_cli_args(app: &AppHandle, args: &[String], focus_if_no_link: bool) {
    let mut handled = false;
    for arg in args.iter().skip(1) {
        if let Ok(url) = Url::parse(arg) {
            if url.scheme().eq_ignore_ascii_case("aitt") {
                handle_deep_link_url(app, &url);
                handled = true;
            }
        }
    }
    if !handled && focus_if_no_link {
        main_window::show_main_window(app, None);
    }
}

pub fn finish_first_run(app: &AppHandle, skipped: bool) {
    let state = app.state::<AppState>();
    if !state.in_first_run.swap(false, Ordering::SeqCst) {
        return;
    }
    append_app_log(if skipped {
        "first run: starting without setup"
    } else {
        "first run: setup finished"
    });
    dialogs::hide_dialog(app, FIRST_RUN_LABEL);
    dialogs::update_fallback_settings(app);
    state.engine.ensure_running();
    render_tray(app);
}

// ---------- Quit & Sync Flow ----------

pub fn request_quit(app: &AppHandle) {
    let state = app.state::<AppState>();
    if state.is_exit_approved() || !state.get_bool(SettingKey::BACKUP_BEFORE_QUIT) {
        stop_engine_and_exit(app, Duration::from_secs(11));
        return;
    }
    if state.quit_in_flight.swap(true, Ordering::SeqCst) {
        if let Some(win) = app.get_webview_window(SYNC_PANEL_LABEL) {
            let _ = win.show();
            let _ = win.set_focus();
        }
        return;
    }

    let handle = app.clone();
    tauri::async_runtime::spawn(async move {
        let st = handle.state::<AppState>();
        let probe = st.engine.api.probe(&st.engine.config.home, true).await;
        if !st.quit_in_flight.load(Ordering::SeqCst) {
            return;
        }
        let Probe::Ours(health) = probe else {
            st.quit_in_flight.store(false, Ordering::SeqCst);
            stop_engine_and_exit(&handle, Duration::from_secs(11));
            return;
        };
        if !health.git.needs_sync_before_quit() {
            stop_engine_and_exit(&handle, Duration::from_secs(11));
            return;
        }
        append_app_log(&format!(
            "quit: syncing first (pending {}, {} unpushed)",
            health.git.pending, health.git.ahead
        ));
        start_quit_sync(&handle, health.git.remote);
    });
}

fn start_quit_sync(app: &AppHandle, remote: bool) {
    let state = app.state::<AppState>();
    let gen = state.sync_generation.fetch_add(1, Ordering::SeqCst) + 1;
    dialogs::show_sync_panel(
        app,
        SyncPanelState {
            heading: "Syncing before quit…".to_string(),
            message: "Saving changes…".to_string(),
            spinning: true,
            choices: vec![SyncChoice {
                title: "Cancel".to_string(),
                action: "cancel".to_string(),
                destructive: false,
                is_default: false,
                is_cancel: true,
            }],
        },
    );

    let handle = app.clone();
    tauri::async_runtime::spawn(async move {
        let st = handle.state::<AppState>();
        let r = st.engine.api.sync(false).await;
        if st.sync_generation.load(Ordering::SeqCst) != gen {
            return;
        }
        if let Some(err) = r.request_error.or(r.commit_error) {
            append_app_log(&format!("quit: commit failed: {err}"));
            let retry_action = if remote { "retry-commit-remote" } else { "retry-commit-local" };
            dialogs::show_sync_panel(
                &handle,
                SyncPanelState {
                    heading: "Couldn't save your changes".to_string(),
                    message: err,
                    spinning: false,
                    choices: vec![
                        SyncChoice { title: "Retry".into(), action: retry_action.into(), destructive: false, is_default: true, is_cancel: false },
                        SyncChoice { title: "Quit anyway (changes stay on disk)".into(), action: "quit-now".into(), destructive: true, is_default: false, is_cancel: false },
                        SyncChoice { title: "Cancel".into(), action: "cancel".into(), destructive: false, is_default: false, is_cancel: true },
                    ],
                },
            );
            return;
        }
        if !remote {
            stop_engine_and_exit(&handle, Duration::from_secs(11));
            return;
        }
        push_before_quit(&handle);
    });
}

fn push_before_quit(app: &AppHandle) {
    let state = app.state::<AppState>();
    let gen = state.sync_generation.fetch_add(1, Ordering::SeqCst) + 1;
    dialogs::show_sync_panel(
        app,
        SyncPanelState {
            heading: "Syncing before quit…".to_string(),
            message: "Backing up to GitHub…".to_string(),
            spinning: true,
            choices: vec![
                SyncChoice { title: "Quit without backup".into(), action: "quit-without-backup".into(), destructive: false, is_default: false, is_cancel: false },
                SyncChoice { title: "Cancel".into(), action: "cancel".into(), destructive: false, is_default: false, is_cancel: true },
            ],
        },
    );

    let handle = app.clone();
    tauri::async_runtime::spawn(async move {
        let st = handle.state::<AppState>();
        let r = st.engine.api.sync(true).await;
        if st.sync_generation.load(Ordering::SeqCst) != gen {
            return;
        }
        if let Some(err) = r.commit_error {
            dialogs::show_sync_panel(
                &handle,
                SyncPanelState {
                    heading: "Couldn't save your changes".to_string(),
                    message: err,
                    spinning: false,
                    choices: vec![
                        SyncChoice { title: "Retry".into(), action: "retry-commit-remote".into(), destructive: false, is_default: true, is_cancel: false },
                        SyncChoice { title: "Quit anyway (changes stay on disk)".into(), action: "quit-now".into(), destructive: true, is_default: false, is_cancel: false },
                        SyncChoice { title: "Cancel".into(), action: "cancel".into(), destructive: false, is_default: false, is_cancel: true },
                    ],
                },
            );
            return;
        }
        if let Some(err) = r.push_error.or(r.request_error) {
            append_app_log(&format!("quit: backup failed: {err}"));
            dialogs::show_sync_panel(
                &handle,
                SyncPanelState {
                    heading: "Couldn't back up to GitHub".to_string(),
                    message: err,
                    spinning: false,
                    choices: vec![
                        SyncChoice { title: "Retry".into(), action: "retry-push".into(), destructive: false, is_default: true, is_cancel: false },
                        SyncChoice { title: "Quit without backup".into(), action: "quit-without-backup".into(), destructive: false, is_default: false, is_cancel: false },
                        SyncChoice { title: "Cancel".into(), action: "cancel".into(), destructive: false, is_default: false, is_cancel: true },
                    ],
                },
            );
            return;
        }
        stop_engine_and_exit(&handle, Duration::from_secs(11));
    });
}

pub fn handle_sync_action(app: &AppHandle, action: &str) {
    match action {
        "cancel" => cancel_quit(app),
        "retry-commit-remote" => start_quit_sync(app, true),
        "retry-commit-local" => start_quit_sync(app, false),
        "retry-push" => push_before_quit(app),
        "quit-without-backup" => {
            append_app_log("quit: without waiting for the backup");
            stop_engine_and_exit(app, Duration::from_secs(11));
        }
        "quit-now" => stop_engine_and_exit(app, Duration::from_secs(11)),
        _ => {}
    }
}

pub fn cancel_quit(app: &AppHandle) {
    let state = app.state::<AppState>();
    append_app_log("quit: cancelled");
    state.sync_generation.fetch_add(1, Ordering::SeqCst);
    state.quit_in_flight.store(false, Ordering::SeqCst);
    dialogs::hide_dialog(app, SYNC_PANEL_LABEL);
    let handle = app.clone();
    tauri::async_runtime::spawn(async move {
        refresh_once(&handle).await;
    });
}

fn stop_engine_and_exit(app: &AppHandle, timeout: Duration) {
    let state = app.state::<AppState>();
    if state.exit_approved.swap(true, Ordering::SeqCst) {
        return;
    }
    state.quit_in_flight.store(false, Ordering::SeqCst);
    dialogs::hide_dialog(app, SYNC_PANEL_LABEL);
    let engine = Arc::clone(&state.engine);
    let handle = app.clone();
    std::thread::spawn(move || {
        engine.stop_graceful(timeout);
        handle.exit(0);
    });
}

// Skips SyncPanel on Windows logout/shutdown and immediately closes the engine lifeline.
fn handle_system_shutdown(app: &AppHandle) {
    let state = app.state::<AppState>();
    if state.exit_approved.swap(true, Ordering::SeqCst) {
        return;
    }
    state.quit_in_flight.store(false, Ordering::SeqCst);
    state.engine.stop_graceful(Duration::from_secs(3));
    app.exit(0);
}

fn enable_login_item_if_requested(app: &AppHandle, settings: &mut AppSettings) {
    if !settings.take_enable_login_item_on_launch() {
        return;
    }
    let mgr = app.autolaunch();
    if !mgr.is_enabled().unwrap_or(false) {
        if let Err(e) = mgr.enable() {
            append_app_log(&format!("launch at login: {e}"));
        }
    }
}

pub fn run() {
    let app = tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, args, _cwd| {
            handle_cli_args(app, &args, true);
        }))
        .plugin(tauri_plugin_deep_link::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_notification::init())
        .plugin(
            tauri_plugin_autostart::Builder::new()
                .app_name("AI Task Tracking")
                .build(),
        )
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .invoke_handler(tauri::generate_handler![
            bridge::aitt_settings_bridge,
            dialogs::dialog_quick_capture_init,
            dialogs::dialog_quick_capture_submit,
            dialogs::dialog_quick_capture_open,
            dialogs::dialog_quick_capture_close,
            dialogs::dialog_sync_init,
            dialogs::dialog_sync_action,
            dialogs::dialog_first_run_init,
            dialogs::dialog_first_run_copy,
            dialogs::dialog_first_run_open_terminal,
            dialogs::dialog_first_run_skip,
            dialogs::dialog_fallback_init,
            dialogs::dialog_fallback_retry,
            dialogs::dialog_fallback_set_login,
        ])
        .setup(|app| {
            let handle = app.handle().clone();
            let settings_path = win32::local_app_data_dir().join("settings.json");
            let mut settings = AppSettings::load(&settings_path);
            enable_login_item_if_requested(&handle, &mut settings);

            let config = EngineConfig::load(&mut settings);
            let res_dir = app.path().resource_dir().ok();
            let binary = resolve_engine_binary(res_dir);
            let engine = Arc::new(EngineSupervisor::new(config, binary));
            let base_url = engine.api.base_url();
            let needs_setup = FirstRun::needs_setup(&engine.config.home, |p| Path::new(p).exists());

            let state = AppState {
                settings: Mutex::new(settings),
                engine: Arc::clone(&engine),
                bridge_session: Mutex::new(SettingsBridgeSession::new(base_url, bridge::windows_presets())),
                notifier: Mutex::new(None),
                runtime: Mutex::new(RuntimeSnapshot::default()),
                in_first_run: AtomicBool::new(needs_setup),
                quit_in_flight: AtomicBool::new(false),
                exit_approved: AtomicBool::new(false),
                sync_generation: AtomicU64::new(0),
            };
            app.manage(state);

            let on_engine_change_app = handle.clone();
            engine.set_on_change(win32::make_callback(move || {
                render_tray(&on_engine_change_app);
            }));

            let initial_snap = handle.state::<AppState>().tray_snapshot(&handle);
            tray::setup_tray(&handle, &initial_snap)?;

            let notifier = Notifier::start(handle.clone(), engine.api.clone());
            if let Ok(mut n) = handle.state::<AppState>().notifier.lock() {
                *n = Some(notifier);
            }

            let dl_app = handle.clone();
            let _ = app.deep_link().on_open_url(move |event| {
                for url in event.urls() {
                    handle_deep_link_url(&dl_app, &url);
                }
            });

            // Start Win32 lifecycle watcher (Local\AITT-Quit-<sha256>, WM_QUERYENDSESSION, taskbar theme).
            let quit_event = AppEnv::quit_event_name(&win32::current_install_dir());
            let quit_app = handle.clone();
            let shutdown_app = handle.clone();
            let theme_app = handle.clone();
            win32::start_lifecycle_watcher(
                quit_event,
                win32::make_callback(move || request_quit(&quit_app)),
                win32::make_callback(move || handle_system_shutdown(&shutdown_app)),
                win32::make_callback(move || {
                    main_window::apply_main_window_settings(&theme_app);
                    render_tray(&theme_app);
                }),
            );

            apply_settings(&handle);

            if needs_setup {
                append_app_log(&format!(
                    "first run: {} is not set up; waiting for aitt setup",
                    engine.config.home
                ));
                dialogs::present_first_run(&handle);
                let watch_app = handle.clone();
                let watch_home = engine.config.home.clone();
                tauri::async_runtime::spawn(async move {
                    loop {
                        tokio::time::sleep(Duration::from_secs(2)).await;
                        if !watch_app.state::<AppState>().in_first_run() {
                            break;
                        }
                        if !FirstRun::needs_setup(&watch_home, |p| Path::new(p).exists()) {
                            finish_first_run(&watch_app, false);
                            break;
                        }
                    }
                });
            } else {
                engine.ensure_running();
            }

            // Initial startup deep-link arguments (do not force-open window on ordinary login launch).
            let startup_args: Vec<String> = std::env::args().collect();
            handle_cli_args(&handle, &startup_args, false);

            // 3 s health poll mirroring the macOS app.
            let poll_app = handle.clone();
            tauri::async_runtime::spawn(async move {
                refresh_once(&poll_app).await;
                let mut ticker = tokio::time::interval(Duration::from_secs(3));
                ticker.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
                loop {
                    ticker.tick().await;
                    if poll_app.state::<AppState>().is_exit_approved() {
                        break;
                    }
                    refresh_once(&poll_app).await;
                }
            });

            render_tray(&handle);
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error while building AI Task Tracking");

    app.run(|app_handle, event| {
        if let RunEvent::ExitRequested { api, .. } = event {
            if !app_handle.state::<AppState>().is_exit_approved() {
                api.prevent_exit();
            }
        }
    });
}
