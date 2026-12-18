use crate::bridge::{is_launch_at_login, push_settings_to_main, set_launch_at_login};
use crate::engine::log_file_path;
use crate::main_window::{apply_window_look, show_main_window};
use crate::win32::{copy_text_to_clipboard, open_windows_terminal, system_uses_light_theme, user_home_dir};
use crate::AppState;
use aitt_core::app_env::AppEnv;
use aitt_core::first_run::FirstRun;
use aitt_core::hidden_projects::HiddenProjects;
use aitt_core::menu_text::MenuText;
use aitt_core::settings::SettingKey;
use aitt_core::settings_bridge::SettingsDestination;
use aitt_core::theme::Appearance;
use serde::Serialize;
use serde_json::{json, Value};
use tauri::webview::Color;
use tauri::{AppHandle, Manager, Theme, WebviewUrl, WebviewWindow, WebviewWindowBuilder, WindowEvent};

pub const QUICK_CAPTURE_LABEL: &str = "quick-capture";
pub const SYNC_PANEL_LABEL: &str = "sync-panel";
pub const FIRST_RUN_LABEL: &str = "first-run";
pub const FALLBACK_SETTINGS_LABEL: &str = "fallback-settings";

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncChoice {
    pub title: String,
    pub action: String,
    pub destructive: bool,
    pub is_default: bool,
    pub is_cancel: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncPanelState {
    pub heading: String,
    pub message: String,
    pub spinning: bool,
    pub choices: Vec<SyncChoice>,
}

#[derive(Debug, Clone, Serialize)]
pub struct CaptureProject {
    pub slug: String,
    pub name: String,
}

fn ensure_dialog(
    app: &AppHandle,
    label: &str,
    title: &str,
    html_file: &str,
    width: f64,
    height: f64,
    always_on_top: bool,
    closable: bool,
) -> Option<WebviewWindow> {
    let state = app.state::<AppState>();
    let look = state.current_theme_look();

    if let Some(win) = app.get_webview_window(label) {
        apply_window_look(&win, look);
        let _ = win.unminimize();
        let _ = win.show();
        let _ = win.set_focus();
        return Some(win);
    }

    let bg = look.active_background(system_uses_light_theme());
    let theme = match look.appearance {
        Some(Appearance::Dark) => Some(Theme::Dark),
        Some(Appearance::Light) => Some(Theme::Light),
        None => None,
    };

    let win = WebviewWindowBuilder::new(app, label, WebviewUrl::App(html_file.into()))
        .title(title)
        .inner_size(width, height)
        .resizable(false)
        .maximizable(false)
        .minimizable(false)
        .closable(closable)
        .always_on_top(always_on_top)
        .center()
        .theme(theme)
        .background_color(Color(bg.r, bg.g, bg.b, bg.a))
        .build()
        .ok()?;

    let win_handle = win.clone();
    let app_close = app.clone();
    let label_owned = label.to_string();
    win.on_window_event(move |event| {
        if let WindowEvent::CloseRequested { api, .. } = event {
            api.prevent_close();
            if label_owned == SYNC_PANEL_LABEL {
                crate::cancel_quit(&app_close);
            } else {
                let _ = win_handle.hide();
            }
        }
    });
    let _ = win.show();
    let _ = win.set_focus();
    Some(win)
}

pub fn push_dialog_state<T: Serialize>(app: &AppHandle, label: &str, payload: &T) {
    let Some(win) = app.get_webview_window(label) else { return };
    if let Ok(json_str) = serde_json::to_string(payload) {
        let _ = win.eval(&format!("window.__aittUpdate && window.__aittUpdate({json_str})"));
    }
}

pub fn hide_dialog(app: &AppHandle, label: &str) {
    if let Some(win) = app.get_webview_window(label) {
        let _ = win.hide();
    }
}

pub fn is_dialog_visible(app: &AppHandle, label: &str) -> bool {
    app.get_webview_window(label)
        .and_then(|w| w.is_visible().ok())
        .unwrap_or(false)
}

// ---------- Quick Capture ----------

pub fn present_quick_capture(app: &AppHandle) {
    let state = app.state::<AppState>();
    if state.in_first_run() {
        present_first_run(app);
        return;
    }
    let _ = ensure_dialog(app, QUICK_CAPTURE_LABEL, "Quick capture", "quick-capture.html", 460.0, 165.0, true, true);
    let selected = state.get_str(SettingKey::LAST_CAPTURE_PROJECT);
    let cached = state.cached_capture_projects();
    push_dialog_state(
        app,
        QUICK_CAPTURE_LABEL,
        &json!({ "projects": cached, "selected": selected, "reset": true }),
    );
    let handle = app.clone();
    tauri::async_runtime::spawn(async move {
        refresh_quick_capture_projects(&handle).await;
    });
}

async fn refresh_quick_capture_projects(app: &AppHandle) {
    let state = app.state::<AppState>();
    let shown_count = state.cached_capture_projects().len();
    let projects_res = state.engine.api.tool("list_projects", json!({})).await;
    let Ok(obj) = projects_res else {
        if shown_count == 0 {
            push_dialog_state(app, QUICK_CAPTURE_LABEL, &json!({ "error": "The AI Task Tracking engine is not answering" }));
        }
        return;
    };
    let Some(list) = obj.get("projects").and_then(Value::as_array) else {
        if shown_count == 0 {
            push_dialog_state(app, QUICK_CAPTURE_LABEL, &json!({ "error": "The AI Task Tracking engine is not answering" }));
        }
        return;
    };
    let hidden = state.engine.api.hidden_projects().await;
    let Some(hidden_set) = hidden else {
        if HiddenProjects::capture_has_no_answer(None, shown_count) {
            push_dialog_state(app, QUICK_CAPTURE_LABEL, &json!({ "error": "The AI Task Tracking engine is not answering" }));
        }
        return;
    };
    let visible: Vec<CaptureProject> = list
        .iter()
        .filter_map(|p| {
            let slug = p.get("slug")?.as_str()?.to_string();
            if hidden_set.contains(&slug) {
                return None;
            }
            let name = p.get("name").and_then(Value::as_str).unwrap_or(&slug).to_string();
            Some(CaptureProject { slug, name })
        })
        .collect();
    state.set_cached_capture_projects(visible.clone());
    let selected = state.get_str(SettingKey::LAST_CAPTURE_PROJECT);
    push_dialog_state(app, QUICK_CAPTURE_LABEL, &json!({ "projects": visible, "selected": selected }));
}

#[tauri::command]
pub async fn dialog_quick_capture_init(app: AppHandle) -> Result<Value, String> {
    let state = app.state::<AppState>();
    let cached = state.cached_capture_projects();
    let selected = state.get_str(SettingKey::LAST_CAPTURE_PROJECT);
    let handle = app.clone();
    tauri::async_runtime::spawn(async move {
        refresh_quick_capture_projects(&handle).await;
    });
    Ok(json!({ "projects": cached, "selected": selected, "reset": true }))
}

#[tauri::command]
pub async fn dialog_quick_capture_submit(
    app: AppHandle,
    title: String,
    project: String,
    labels: String,
) -> Result<Value, String> {
    let trimmed = title.trim();
    if trimmed.is_empty() {
        return Err("Enter a title".to_string());
    }
    let state = app.state::<AppState>();
    state.set_str(SettingKey::LAST_CAPTURE_PROJECT, &project);
    let parsed_labels = MenuText::labels(&labels);
    let res = state
        .engine
        .api
        .tool(
            "save_issue",
            json!({ "title": trimmed, "project": project, "labels": parsed_labels }),
        )
        .await?;
    let id = res.get("id").and_then(Value::as_str).unwrap_or("?").to_string();
    Ok(json!({ "id": id }))
}

#[tauri::command]
pub fn dialog_quick_capture_open(app: AppHandle, id: String) {
    hide_dialog(&app, QUICK_CAPTURE_LABEL);
    show_main_window(&app, Some(&format!("#/issue/{id}")));
}

#[tauri::command]
pub fn dialog_quick_capture_close(app: AppHandle) {
    hide_dialog(&app, QUICK_CAPTURE_LABEL);
}

// ---------- Sync Panel ----------

pub fn show_sync_panel(app: &AppHandle, panel_state: SyncPanelState) {
    let state = app.state::<AppState>();
    state.set_sync_panel_state(panel_state.clone());
    let _ = ensure_dialog(app, SYNC_PANEL_LABEL, "AI Task Tracking", "sync-panel.html", 420.0, 175.0, true, true);
    push_dialog_state(app, SYNC_PANEL_LABEL, &panel_state);
}

#[tauri::command]
pub fn dialog_sync_init(app: AppHandle) -> Value {
    let state = app.state::<AppState>();
    state
        .sync_panel_state()
        .and_then(|s| serde_json::to_value(s).ok())
        .unwrap_or_else(|| json!({ "heading": "Syncing before quit…", "message": "", "spinning": true, "choices": [] }))
}

#[tauri::command]
pub fn dialog_sync_action(app: AppHandle, action: String) {
    crate::handle_sync_action(&app, &action);
}

// ---------- First Run ----------

pub fn first_run_command(app: &AppHandle) -> String {
    let state = app.state::<AppState>();
    let binary = state.engine.binary_path().to_string_lossy().into_owned();
    let default_home = AppEnv::default_home(&user_home_dir());
    FirstRun::setup_command(&binary, &state.engine.config.home, &default_home)
}

pub fn present_first_run(app: &AppHandle) {
    let _ = ensure_dialog(app, FIRST_RUN_LABEL, "Set Up AI Task Tracking", "first-run.html", 540.0, 265.0, false, true);
    let state = app.state::<AppState>();
    push_dialog_state(
        app,
        FIRST_RUN_LABEL,
        &json!({ "command": first_run_command(app), "home": state.engine.config.home }),
    );
}

#[tauri::command]
pub fn dialog_first_run_init(app: AppHandle) -> Value {
    let state = app.state::<AppState>();
    json!({ "command": first_run_command(&app), "home": state.engine.config.home })
}

#[tauri::command]
pub fn dialog_first_run_copy(app: AppHandle) {
    let cmd = first_run_command(&app);
    copy_text_to_clipboard(&cmd);
}

#[tauri::command]
pub fn dialog_first_run_open_terminal() {
    open_windows_terminal();
}

#[tauri::command]
pub fn dialog_first_run_skip(app: AppHandle) {
    crate::finish_first_run(&app, true);
}

// ---------- Fallback Settings ----------

pub fn fallback_settings_payload(app: &AppHandle) -> Value {
    let state = app.state::<AppState>();
    json!({
        "status": state.engine_status_line(),
        "showEngineHelp": SettingsDestination::fallback_may_start_engine(state.in_first_run()),
        "logPath": log_file_path().to_string_lossy().into_owned(),
        "launchAtLogin": is_launch_at_login(app),
    })
}

pub fn present_fallback_settings(app: &AppHandle) {
    let _ = ensure_dialog(
        app,
        FALLBACK_SETTINGS_LABEL,
        "AI Task Tracking Settings",
        "fallback-settings.html",
        440.0,
        245.0,
        false,
        true,
    );
    push_dialog_state(app, FALLBACK_SETTINGS_LABEL, &fallback_settings_payload(app));
}

pub fn update_fallback_settings(app: &AppHandle) {
    if is_dialog_visible(app, FALLBACK_SETTINGS_LABEL) {
        push_dialog_state(app, FALLBACK_SETTINGS_LABEL, &fallback_settings_payload(app));
    }
}

#[tauri::command]
pub fn dialog_fallback_init(app: AppHandle) -> Value {
    fallback_settings_payload(&app)
}

#[tauri::command]
pub fn dialog_fallback_retry(app: AppHandle) {
    let state = app.state::<AppState>();
    if SettingsDestination::fallback_may_start_engine(state.in_first_run()) {
        state.engine.ensure_running();
    }
}

#[tauri::command]
pub fn dialog_fallback_set_login(app: AppHandle, enabled: bool) -> Value {
    set_launch_at_login(&app, enabled);
    push_settings_to_main(&app);
    crate::render_tray(&app);
    fallback_settings_payload(&app)
}
