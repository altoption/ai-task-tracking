use crate::win32::{local_app_data_dir, user_home_dir, JobObject};
use aitt_core::agent_notes::{NoteRules, StalledFilter};
use aitt_core::app_env::{same_windows_path, AppEnv};
use aitt_core::backup::GitState;
use aitt_core::hidden_projects::HiddenProjects;
use aitt_core::settings::{AppSettings, SettingKey};
use aitt_core::theme::ThemeState;
use reqwest::Client;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};
use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use url::Url;

const LOG_TRIM_BYTES: u64 = 5_000_000;

#[derive(Debug, Clone)]
pub struct EngineConfig {
    pub home: String,
    pub port_override: Option<u16>,
    pub port: u16,
}

impl EngineConfig {
    pub fn load(settings: &mut AppSettings) -> Self {
        let env: HashMap<String, String> = std::env::vars().collect();
        if let Some(from_env) = AppEnv::value("HOME", &env) {
            if settings.set_str(SettingKey::TRACKER_HOME, &from_env) {
                let _ = settings.save();
            }
        }
        let home = settings
            .get_raw_str(SettingKey::TRACKER_HOME)
            .map(String::from)
            .unwrap_or_else(|| AppEnv::default_home(&user_home_dir()));
        let port_override = settings.get_u16(SettingKey::PORT);
        let port = port_override
            .or_else(|| Self::config_port(&home))
            .unwrap_or(AppEnv::DEFAULT_PORT);
        Self { home, port_override, port }
    }

    pub fn config_port(home: &str) -> Option<u16> {
        let text = fs::read_to_string(Path::new(home).join("config.yml")).ok()?;
        AppEnv::parse_config_port(&text)
    }
}

#[derive(Debug, Clone)]
pub struct Health {
    pub git_problem: Option<String>,
    pub needs_you: usize,
    pub stalled: Vec<String>,
    pub stalled_all: Vec<String>,
    pub git: GitState,
    pub rules: Option<NoteRules>,
    pub ci_setting: Option<bool>,
    pub theme: Option<ThemeState>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct NeedsYouItem {
    pub id: String,
    pub title: String,
    pub why: String,
    pub stalled: Option<String>,
}

#[derive(Debug, Clone, Default)]
pub struct SyncOutcome {
    pub ok: bool,
    pub committed: bool,
    pub pushed: bool,
    pub commit_error: Option<String>,
    pub push_error: Option<String>,
    pub request_error: Option<String>,
}

#[derive(Debug, Clone)]
pub enum Probe {
    Ours(Health),
    Foreign,
    None,
}

#[derive(Debug, Clone)]
pub struct EngineApi {
    pub port: u16,
    client: Client,
}

impl EngineApi {
    pub fn new(port: u16) -> Self {
        let client = Client::builder()
            .no_proxy()
            .build()
            .expect("reqwest client build");
        Self { port, client }
    }

    pub fn base_url(&self) -> Url {
        Url::parse(&format!("http://127.0.0.1:{}/", self.port)).expect("valid loopback url")
    }

    pub fn origin(&self) -> String {
        format!("http://127.0.0.1:{}", self.port)
    }

    async fn get_json(&self, path: &str, timeout: Duration) -> (Option<Value>, bool) {
        let url = format!("http://127.0.0.1:{}/{}", self.port, path.trim_start_matches('/'));
        let Ok(resp) = self.client.get(&url).timeout(timeout).send().await else {
            return (None, false);
        };
        let ok = resp.status().is_success();
        let body = if ok { resp.json::<Value>().await.ok() } else { None };
        (body, true)
    }

    async fn post_json(&self, path: &str, body: Value, timeout: Duration) -> Result<Value, String> {
        let url = format!("http://127.0.0.1:{}/{}", self.port, path.trim_start_matches('/'));
        let resp = self
            .client
            .post(&url)
            .header("X-Tracker", "1")
            .header("Content-Type", "application/json")
            .json(&body)
            .timeout(timeout)
            .send()
            .await
            .map_err(|_| "The AI Task Tracking engine is not answering".to_string())?;
        let status = resp.status();
        let parsed = resp.json::<Value>().await.ok();
        if status.is_success() {
            if let Some(obj) = parsed {
                return Ok(obj);
            }
        }
        if let Some(msg) = parsed.as_ref().and_then(|v| v.get("error")).and_then(Value::as_str) {
            return Err(msg.to_string());
        }
        Err("The AI Task Tracking engine is not answering".to_string())
    }

    pub async fn probe(&self, home: &str, fresh: bool) -> Probe {
        let path = if fresh { "api/health?fresh=1" } else { "api/health" };
        let timeout = Duration::from_secs(if fresh { 10 } else { 2 });
        let (val, answered) = self.get_json(path, timeout).await;
        let Some(o) = val else {
            return if answered { Probe::Foreign } else { Probe::None };
        };
        if o.get("ok").and_then(Value::as_bool) != Some(true)
            || o.get("version").and_then(Value::as_str).is_none()
        {
            return Probe::Foreign;
        }
        let Some(git) = o.get("git") else {
            return Probe::Foreign;
        };
        let Some(theirs) = o.get("home").and_then(Value::as_str) else {
            return Probe::Foreign;
        };
        if !same_canonical_dir(theirs, home) {
            return Probe::Foreign;
        }
        let commit_err = git.get("commitError").and_then(Value::as_str);
        let push_err = git.get("pushError").and_then(Value::as_str);
        let git_problem = commit_err
            .map(|e| format!("commit failed: {e}"))
            .or_else(|| push_err.map(|e| format!("push failed: {e}")));
        Probe::Ours(Health {
            git_problem,
            needs_you: o.get("needsYou").and_then(Value::as_u64).unwrap_or(0) as usize,
            stalled: json_str_vec(o.get("stalled")),
            stalled_all: json_str_vec(o.get("stalledAll")),
            git: GitState::from_json(git),
            rules: o.get("rules").map(NoteRules::from_json),
            ci_setting: o.get("ci").and_then(|c| c.get("setting")).and_then(Value::as_bool),
            theme: o.get("theme").and_then(ThemeState::from_json),
        })
    }

    pub async fn sync(&self, push: bool) -> SyncOutcome {
        match self.post_json("api/sync", json!({ "push": push }), Duration::from_secs(150)).await {
            Ok(o) => SyncOutcome {
                ok: o.get("ok").and_then(Value::as_bool).unwrap_or(false),
                committed: o.get("committed").and_then(Value::as_bool).unwrap_or(false),
                pushed: o.get("pushed").and_then(Value::as_bool).unwrap_or(false),
                commit_error: o.get("commitError").and_then(Value::as_str).map(String::from),
                push_error: o.get("pushError").and_then(Value::as_str).map(String::from),
                request_error: None,
            },
            Err(e) => SyncOutcome { request_error: Some(e), ..Default::default() },
        }
    }

    pub async fn tool(&self, name: &str, args: Value) -> Result<Value, String> {
        self.post_json(&format!("api/tool/{name}"), json!({ "args": args }), Duration::from_secs(10)).await
    }

    pub async fn set_ci_status(&self, on: bool) {
        let _ = self.post_json("api/ci", json!({ "enabled": on }), Duration::from_secs(2)).await;
    }

    pub async fn hidden_projects(&self) -> Option<HashSet<String>> {
        let (val, _) = self.get_json("api/health", Duration::from_secs(2)).await;
        val.as_ref().and_then(HiddenProjects::slugs)
    }

    pub async fn needs_you(&self, show_stalled: bool) -> Option<Vec<NeedsYouItem>> {
        let path = StalledFilter::needs_you_path(show_stalled);
        let (val, _) = self.get_json(path, Duration::from_secs(2)).await;
        let arr = val?.as_array()?.clone();
        let items = arr
            .into_iter()
            .filter_map(|r| {
                let id = r.get("id")?.as_str()?.to_string();
                Some(NeedsYouItem {
                    id,
                    title: r.get("title").and_then(Value::as_str).unwrap_or("").to_string(),
                    why: r.get("why").and_then(Value::as_str).unwrap_or("").to_string(),
                    stalled: r.get("stalled").and_then(Value::as_str).map(String::from),
                })
            })
            .collect();
        Some(items)
    }

    pub fn client(&self) -> &Client {
        &self.client
    }
}

fn json_str_vec(v: Option<&Value>) -> Vec<String> {
    v.and_then(Value::as_array)
        .map(|arr| arr.iter().filter_map(Value::as_str).map(String::from).collect())
        .unwrap_or_default()
}

fn same_canonical_dir(a: &str, b: &str) -> bool {
    let ca = fs::canonicalize(a)
        .map(|p| p.to_string_lossy().into_owned())
        .unwrap_or_else(|_| a.to_string());
    let cb = fs::canonicalize(b)
        .map(|p| p.to_string_lossy().into_owned())
        .unwrap_or_else(|_| b.to_string());
    same_windows_path(&ca, &cb)
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum EngineState {
    Starting,
    Running,
    Attached,
    Restarting,
    PortBusy,
    Stopped,
}

struct SupervisorInner {
    state: EngineState,
    child: Option<Child>,
    lifeline: Option<ChildStdin>,
    job: Option<JobObject>,
    started_at: Instant,
    backoff_secs: u64,
    restart_pending: bool,
    quitting: bool,
}

pub struct EngineSupervisor {
    pub config: EngineConfig,
    pub api: EngineApi,
    binary: PathBuf,
    inner: Mutex<SupervisorInner>,
    on_change: Mutex<Option<Arc<dyn Fn() + Send + Sync>>>,
}

impl EngineSupervisor {
    pub fn new(config: EngineConfig, binary: PathBuf) -> Self {
        trim_log();
        let api = EngineApi::new(config.port);
        Self {
            config,
            api,
            binary,
            inner: Mutex::new(SupervisorInner {
                state: EngineState::Starting,
                child: None,
                lifeline: None,
                job: JobObject::new(),
                started_at: Instant::now(),
                backoff_secs: 1,
                restart_pending: false,
                quitting: false,
            }),
            on_change: Mutex::new(None),
        }
    }

    pub fn set_on_change(&self, cb: Arc<dyn Fn() + Send + Sync>) {
        if let Ok(mut guard) = self.on_change.lock() {
            *guard = Some(cb);
        }
    }

    pub fn binary_path(&self) -> &Path {
        &self.binary
    }

    pub fn state(&self) -> EngineState {
        self.inner.lock().map(|g| g.state).unwrap_or(EngineState::Stopped)
    }

    fn set_state(&self, next: EngineState) {
        if let Ok(mut g) = self.inner.lock() {
            g.state = next;
        }
        if let Ok(guard) = self.on_change.lock() {
            if let Some(cb) = guard.as_ref() {
                cb();
            }
        }
    }

    pub fn ensure_running(self: &Arc<Self>) {
        {
            let Ok(mut g) = self.inner.lock() else { return };
            if g.quitting || g.child.is_some() || g.restart_pending {
                return;
            }
            g.restart_pending = true;
        }
        let sup = Arc::clone(self);
        tauri::async_runtime::spawn(async move {
            let probe = sup.api.probe(&sup.config.home, false).await;
            {
                let Ok(mut g) = sup.inner.lock() else { return };
                g.restart_pending = false;
                if g.quitting || g.child.is_some() {
                    return;
                }
            }
            match probe {
                Probe::Ours(_) => sup.set_state(EngineState::Attached),
                Probe::Foreign => sup.set_state(EngineState::PortBusy),
                Probe::None => sup.spawn_child(),
            }
        });
    }

    pub fn engine_unreachable(self: &Arc<Self>) {
        match self.state() {
            EngineState::Attached => {
                self.set_state(EngineState::Restarting);
                self.ensure_running();
            }
            EngineState::PortBusy => self.ensure_running(),
            _ => {}
        }
    }

    fn spawn_child(self: &Arc<Self>) {
        let base_env: HashMap<String, String> = std::env::vars().collect();
        let child_env = AppEnv::engine_environment(&base_env, &self.config.home, self.config.port_override);
        let mut cmd = Command::new(&self.binary);
        cmd.arg("serve")
            .env_clear()
            .envs(&child_env)
            .current_dir(user_home_dir())
            .stdin(Stdio::piped());

        if let Some((out, err)) = open_log_stdio() {
            cmd.stdout(out).stderr(err);
        } else {
            cmd.stdout(Stdio::null()).stderr(Stdio::null());
        }

        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            const CREATE_NO_WINDOW: u32 = 0x0800_0000;
            cmd.creation_flags(CREATE_NO_WINDOW);
        }

        match cmd.spawn() {
            Ok(mut child) => {
                let lifeline = child.stdin.take();
                let pid = child.id();
                {
                    let Ok(mut g) = self.inner.lock() else { return };
                    if let Some(job) = g.job.as_ref() {
                        let _ = job.assign_pid(pid);
                    }
                    g.child = Some(child);
                    g.lifeline = lifeline;
                    g.started_at = Instant::now();
                }
                self.set_state(EngineState::Running);
                self.spawn_exit_monitor();
            }
            Err(e) => {
                append_app_log(&format!("could not start {}: {e}", self.binary.display()));
                self.schedule_restart();
            }
        }
    }

    fn spawn_exit_monitor(self: &Arc<Self>) {
        let sup = Arc::clone(self);
        tauri::async_runtime::spawn(async move {
            loop {
                tokio::time::sleep(Duration::from_millis(200)).await;
                let exited = {
                    let Ok(mut g) = sup.inner.lock() else { return };
                    let Some(child) = g.child.as_mut() else { return };
                    match child.try_wait() {
                        Ok(Some(status)) => {
                            let quitting = g.quitting;
                            let ran_long = g.started_at.elapsed() > Duration::from_secs(30);
                            g.child = None;
                            g.lifeline = None;
                            if ran_long {
                                g.backoff_secs = 1;
                            }
                            Some((status.code(), quitting))
                        }
                        Ok(None) => None,
                        Err(_) => {
                            let quitting = g.quitting;
                            g.child = None;
                            g.lifeline = None;
                            Some((None, quitting))
                        }
                    }
                };
                if let Some((code, quitting)) = exited {
                    if quitting {
                        sup.set_state(EngineState::Stopped);
                    } else {
                        append_app_log(&format!("engine exited (status {:?}); restarting", code));
                        sup.schedule_restart();
                    }
                    return;
                }
            }
        });
    }

    fn schedule_restart(self: &Arc<Self>) {
        let delay = {
            let Ok(mut g) = self.inner.lock() else { return };
            if g.quitting {
                return;
            }
            let d = g.backoff_secs;
            g.backoff_secs = (g.backoff_secs * 2).min(30);
            d
        };
        self.set_state(EngineState::Restarting);
        let sup = Arc::clone(self);
        tauri::async_runtime::spawn(async move {
            tokio::time::sleep(Duration::from_secs(delay)).await;
            sup.ensure_running();
        });
    }

    // Closes stdin lifeline FIRST so aitt.exe flushes its git commit cleanly; kills only past timeout.
    pub fn stop_graceful(&self, timeout: Duration) {
        {
            let Ok(mut g) = self.inner.lock() else { return };
            g.quitting = true;
            g.lifeline.take();
            if g.child.is_none() {
                g.state = EngineState::Stopped;
                return;
            }
        }
        let deadline = Instant::now() + timeout;
        loop {
            let done = {
                let Ok(mut g) = self.inner.lock() else { return };
                match g.child.as_mut() {
                    None => true,
                    Some(c) => match c.try_wait() {
                        Ok(Some(_)) | Err(_) => {
                            g.child = None;
                            true
                        }
                        Ok(None) => false,
                    },
                }
            };
            if done {
                if let Ok(mut g) = self.inner.lock() {
                    g.state = EngineState::Stopped;
                }
                return;
            }
            if Instant::now() >= deadline {
                if let Ok(mut g) = self.inner.lock() {
                    if let Some(mut c) = g.child.take() {
                        append_app_log(&format!(
                            "engine did not exit within {} s; killing pid {}",
                            timeout.as_secs(),
                            c.id()
                        ));
                        let _ = c.kill();
                        let _ = c.wait();
                    }
                    g.state = EngineState::Stopped;
                }
                return;
            }
            std::thread::sleep(Duration::from_millis(50));
        }
    }
}

pub fn resolve_engine_binary(resource_dir: Option<PathBuf>) -> PathBuf {
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            let bundled = dir.join("bin").join(AppEnv::BINARY_NAME);
            if bundled.exists() {
                return bundled;
            }
            let sibling = dir.join(AppEnv::BINARY_NAME);
            if sibling.exists() {
                return sibling;
            }
        }
    }
    if let Some(res) = resource_dir {
        let bundled = res.join("bin").join(AppEnv::BINARY_NAME);
        if bundled.exists() {
            return bundled;
        }
    }
    std::env::current_exe()
        .ok()
        .and_then(|p| p.parent().map(|d| d.join("bin").join(AppEnv::BINARY_NAME)))
        .unwrap_or_else(|| PathBuf::from("bin").join(AppEnv::BINARY_NAME))
}

pub fn log_file_path() -> PathBuf {
    local_app_data_dir().join("logs").join("engine.log")
}

fn trim_log() {
    let path = log_file_path();
    if let Ok(meta) = fs::metadata(&path) {
        if meta.len() > LOG_TRIM_BYTES {
            let _ = fs::write(&path, b"");
        }
    }
}

fn open_log_stdio() -> Option<(Stdio, Stdio)> {
    let path = log_file_path();
    if let Some(parent) = path.parent() {
        let _ = fs::create_dir_all(parent);
    }
    let out = OpenOptions::new().create(true).append(true).open(&path).ok()?;
    let err = out.try_clone().ok()?;
    Some((Stdio::from(out), Stdio::from(err)))
}

pub fn append_app_log(message: &str) {
    let path = log_file_path();
    if let Some(parent) = path.parent() {
        let _ = fs::create_dir_all(parent);
    }
    if let Ok(mut file) = OpenOptions::new().create(true).append(true).open(&path) {
        let secs = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_secs())
            .unwrap_or(0);
        let _ = writeln!(file, "[app {secs}] {message}");
    }
}
