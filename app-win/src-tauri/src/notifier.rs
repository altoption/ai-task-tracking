use crate::engine::{append_app_log, EngineApi};
use crate::AppState;
use aitt_core::agent_notes::{AgentNote, AgentNoteKind, NoteBanner, NoteCoalescer, NoteRules};
use aitt_core::settings::SettingKey;
use aitt_core::sse::SseParser;
use futures_util::StreamExt;
use serde_json::Value;
use std::collections::{HashMap, VecDeque};
use std::sync::atomic::{AtomicI32, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tauri::{AppHandle, Manager};
use tauri_plugin_notification::NotificationExt;
use tokio::sync::{mpsc, Notify};

const BURST_WINDOW: Duration = Duration::from_millis(1500);
const MAX_TRACKED_ROUTES: usize = 128;

pub struct Notifier {
    rules: Mutex<NoteRules>,
    tx: mpsc::UnboundedSender<Vec<AgentNote>>,
    wake: Arc<Notify>,
    routes: Arc<Mutex<RouteRing>>,
    next_id: AtomicI32,
}

#[derive(Default)]
struct RouteRing {
    map: HashMap<i32, String>,
    order: VecDeque<i32>,
}

impl RouteRing {
    fn insert(&mut self, id: i32, route: String) {
        self.map.insert(id, route);
        self.order.push_back(id);
        while self.order.len() > MAX_TRACKED_ROUTES {
            if let Some(old) = self.order.pop_front() {
                self.map.remove(&old);
            }
        }
    }

    fn get(&self, id: i32) -> Option<String> {
        self.map.get(&id).cloned()
    }
}

impl Notifier {
    pub fn start(app: AppHandle, api: EngineApi) -> Arc<Self> {
        let (tx, mut rx) = mpsc::unbounded_channel::<Vec<AgentNote>>();
        let wake = Arc::new(Notify::new());
        let routes = Arc::new(Mutex::new(RouteRing::default()));
        let notifier = Arc::new(Self {
            rules: Mutex::new(NoteRules::default()),
            tx,
            wake: Arc::clone(&wake),
            routes: Arc::clone(&routes),
            next_id: AtomicI32::new(1),
        });

        let click_app = app.clone();
        let click_routes = Arc::clone(&routes);
        let _ = app.notification().on_action(move |action| {
            let route = extract_action_route(&action, &click_routes).unwrap_or_else(|| "#/".to_string());
            crate::main_window::show_main_window(&click_app, Some(&route));
        });

        // Burst-coalescing loop (1.5 s window shared between SSE notes and stalled notes).
        let flush_app = app.clone();
        let flush_self = Arc::clone(&notifier);
        tauri::async_runtime::spawn(async move {
            let mut buffer: Vec<AgentNote> = Vec::new();
            while let Some(mut batch) = rx.recv().await {
                buffer.append(&mut batch);
                let deadline = tokio::time::Instant::now() + BURST_WINDOW;
                loop {
                    tokio::select! {
                        _ = tokio::time::sleep_until(deadline) => break,
                        maybe = rx.recv() => match maybe {
                            Some(mut more) => buffer.append(&mut more),
                            None => return,
                        }
                    }
                }
                flush_self.flush(&flush_app, &mut buffer);
            }
        });

        // SSE /api/events listener with 1 s..30 s reconnect backoff while notifications are enabled.
        let sse_app = app;
        let sse_self = Arc::clone(&notifier);
        tauri::async_runtime::spawn(async move {
            let mut backoff_secs: u64 = 1;
            loop {
                let enabled = sse_app.state::<AppState>().get_bool(SettingKey::NOTIFICATIONS);
                if !enabled {
                    backoff_secs = 1;
                    wake.notified().await;
                    continue;
                }
                let url = format!("http://127.0.0.1:{}/api/events", api.port);
                let req = api
                    .client()
                    .get(&url)
                    .header("Accept", "text/event-stream");
                match tokio::time::timeout(Duration::from_secs(10), req.send()).await {
                    Ok(Ok(resp)) if resp.status().is_success() => {
                        backoff_secs = 1;
                        let mut stream = resp.bytes_stream();
                        let mut parser = SseParser::new();
                        let mut line_buf: Vec<u8> = Vec::new();
                        while let Ok(Some(chunk)) = tokio::time::timeout(Duration::from_secs(60), stream.next()).await {
                            if !sse_app.state::<AppState>().get_bool(SettingKey::NOTIFICATIONS) {
                                break;
                            }
                            let Ok(bytes) = chunk else { break };
                            for &b in bytes.iter() {
                                if b != b'\n' {
                                    line_buf.push(b);
                                    continue;
                                }
                                let text = String::from_utf8_lossy(&line_buf);
                                if let Some(payload) = parser.feed_line(&text) {
                                    sse_self.handle_payload(&payload);
                                }
                                line_buf.clear();
                            }
                        }
                    }
                    _ => {}
                }
                tokio::select! {
                    _ = tokio::time::sleep(Duration::from_secs(backoff_secs)) => {}
                    _ = wake.notified() => {}
                }
                backoff_secs = (backoff_secs * 2).min(30);
            }
        });

        notifier
    }

    pub fn set_rules(&self, rules: NoteRules) {
        if let Ok(mut g) = self.rules.lock() {
            *g = rules;
        }
    }

    pub fn apply(&self) {
        self.wake.notify_waiters();
    }

    pub fn note_stalled(&self, notes: Vec<AgentNote>) {
        if !notes.is_empty() {
            let _ = self.tx.send(notes);
        }
    }

    fn handle_payload(&self, payload: &str) {
        let Ok(val) = serde_json::from_str::<Value>(payload) else { return };
        let note = {
            let Ok(rules) = self.rules.lock() else { return };
            AgentNote::from_event(&val, &rules)
        };
        if let Some(n) = note {
            let _ = self.tx.send(vec![n]);
        }
    }

    fn flush(&self, app: &AppHandle, buffer: &mut Vec<AgentNote>) {
        let state = app.state::<AppState>();
        if !state.get_bool(SettingKey::NOTIFICATIONS) {
            buffer.clear();
            return;
        }
        let notify_needs = state.get_bool(SettingKey::NOTIFY_NEEDS_YOU);
        let show_stalled = state.get_bool(SettingKey::SHOW_STALLED_IN_NEEDS_YOU);
        let notify_done = state.get_bool(SettingKey::NOTIFY_DONE);
        let notify_new = state.get_bool(SettingKey::NOTIFY_NEW);

        let wanted: Vec<AgentNote> = buffer
            .drain(..)
            .filter(|n| match n.kind {
                AgentNoteKind::NeedsYou => notify_needs,
                AgentNoteKind::Stalled => notify_needs && show_stalled,
                AgentNoteKind::Done => notify_done,
                AgentNoteKind::New => notify_new,
            })
            .collect();

        for banner in NoteCoalescer::banners(&wanted) {
            self.post(app, &banner);
        }
    }

    fn post(&self, app: &AppHandle, banner: &NoteBanner) {
        let id = self.next_id.fetch_add(1, Ordering::Relaxed);
        if let Ok(mut ring) = self.routes.lock() {
            ring.insert(id, banner.route.clone());
        }
        if let Err(e) = app
            .notification()
            .builder()
            .id(id)
            .title(&banner.title)
            .body(&banner.body)
            .extra("route", &banner.route)
            .show()
        {
            append_app_log(&format!("notification: {e}"));
        }
    }
}

fn extract_action_route<T: serde::Serialize>(action: &T, routes: &Arc<Mutex<RouteRing>>) -> Option<String> {
    let v = serde_json::to_value(action).ok()?;
    if let Some(r) = v
        .pointer("/notification/extra/route")
        .or_else(|| v.pointer("/extra/route"))
        .and_then(Value::as_str)
    {
        return Some(r.to_string());
    }
    let id = v
        .pointer("/notification/id")
        .or_else(|| v.get("notificationId"))
        .or_else(|| v.get("id"))
        .and_then(Value::as_i64)
        .and_then(|n| i32::try_from(n).ok())?;
    routes.lock().ok()?.get(id)
}
