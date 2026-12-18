use crate::settings::{AppSettings, SettingKey};
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use std::collections::BTreeMap;
use url::Url;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Preset {
    pub id: String,
    pub label: String,
}

impl Preset {
    pub fn new(id: impl Into<String>, label: impl Into<String>) -> Self {
        Self { id: id.into(), label: label.into() }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Request {
    Get,
    SetBool { key: String, value: bool },
    SetPreset { key: String, id: String },
    SetLogin(bool),
    BackupNow,
    ThemeChanged,
    Print,
}

pub struct SettingsBridge;

impl SettingsBridge {
    pub const HANDLER_NAME: &'static str = "aittSettings";
    pub const CHANGE_EVENT: &'static str = "aitt:app-settings";
    pub const LOGIN_KEY: &'static str = "launchAtLogin";

    pub const BOOL_KEYS: &'static [&'static str] = &[
        SettingKey::SHOW_IN_DOCK,
        SettingKey::SHOW_NEEDS_YOU_IN_MENU,
        SettingKey::SHOW_STALLED_IN_NEEDS_YOU,
        SettingKey::SHOW_CI_STATUS,
        SettingKey::NOTIFICATIONS,
        SettingKey::NOTIFY_NEEDS_YOU,
        SettingKey::NOTIFY_DONE,
        SettingKey::NOTIFY_NEW,
        SettingKey::OPEN_WINDOW_HOT_KEY,
        SettingKey::QUICK_CAPTURE_HOT_KEY,
        SettingKey::BACKUP_BEFORE_QUIT,
    ];

    pub const PRESET_KEYS: &'static [&'static str] = &[
        SettingKey::OPEN_WINDOW_HOT_KEY_PRESET,
        SettingKey::QUICK_CAPTURE_HOT_KEY_PRESET,
    ];

    pub fn accepts_sender(
        scheme: Option<&str>,
        host: Option<&str>,
        port: Option<u16>,
        is_main_frame: bool,
        url: Option<&Url>,
        engine: &Url,
    ) -> bool {
        if !is_main_frame
            || scheme != Some(engine.scheme())
            || host != engine.host_str()
            || port != engine.port_or_known_default()
        {
            return false;
        }
        Self::is_engine_page(url, engine)
    }

    // Accepts only the UI root (`/`), rejecting `/docs/`, `/files/`, `blob:`, and other origins.
    pub fn is_engine_page(url: Option<&Url>, engine: &Url) -> bool {
        let Some(u) = url else { return false };
        u.scheme() == engine.scheme()
            && u.host_str() == engine.host_str()
            && u.port_or_known_default() == engine.port_or_known_default()
            && u.path() == "/"
    }

    // Strict JSON boolean check: numbers (0/1) and strings are refused.
    pub fn parse(body: &Value, presets: &BTreeMap<String, Vec<Preset>>) -> Option<Request> {
        let m = body.as_object()?;
        let op = m.get("op")?.as_str()?;
        match op {
            "get" => Some(Request::Get),
            "backupNow" => Some(Request::BackupNow),
            "themeChanged" => Some(Request::ThemeChanged),
            "print" => Some(Request::Print),
            "set" => {
                let key = m.get("key")?.as_str()?;
                let value = m.get("value")?;
                if key == Self::LOGIN_KEY {
                    return match value {
                        Value::Bool(b) => Some(Request::SetLogin(*b)),
                        _ => None,
                    };
                }
                if Self::BOOL_KEYS.contains(&key) {
                    return match value {
                        Value::Bool(b) => Some(Request::SetBool { key: key.to_string(), value: *b }),
                        _ => None,
                    };
                }
                if Self::PRESET_KEYS.contains(&key) {
                    let id = value.as_str()?;
                    let valid = presets
                        .get(key)
                        .map(|list| list.iter().any(|p| p.id == id))
                        .unwrap_or(false);
                    if valid {
                        return Some(Request::SetPreset { key: key.to_string(), id: id.to_string() });
                    }
                }
                None
            }
            _ => None,
        }
    }

    pub fn state(
        settings: &AppSettings,
        login_on: bool,
        login_problem: Option<&str>,
        presets: &BTreeMap<String, Vec<Preset>>,
    ) -> Value {
        let mut values = Map::new();
        values.insert(Self::LOGIN_KEY.to_string(), Value::Bool(login_on));
        for &key in Self::BOOL_KEYS {
            values.insert(key.to_string(), Value::Bool(settings.get_bool(key)));
        }
        for &key in Self::PRESET_KEYS {
            let list = presets.get(key).map(Vec::as_slice).unwrap_or(&[]);
            let stored = settings.get_str(key);
            let chosen = stored
                .as_deref()
                .and_then(|s| list.iter().find(|p| p.id == s).map(|p| p.id.as_str()))
                .or_else(|| list.first().map(|p| p.id.as_str()))
                .unwrap_or("");
            values.insert(key.to_string(), Value::String(chosen.to_string()));
        }

        let mut presets_map = Map::new();
        for (k, list) in presets {
            let arr = list
                .iter()
                .map(|p| {
                    let mut o = Map::new();
                    o.insert("id".to_string(), Value::String(p.id.clone()));
                    o.insert("label".to_string(), Value::String(p.label.clone()));
                    Value::Object(o)
                })
                .collect();
            presets_map.insert(k.clone(), Value::Array(arr));
        }

        let mut problems = Map::new();
        if let Some(p) = login_problem {
            problems.insert(Self::LOGIN_KEY.to_string(), Value::String(p.to_string()));
        }

        let mut root = Map::new();
        root.insert("presets".to_string(), Value::Object(presets_map));
        root.insert("problems".to_string(), Value::Object(problems));
        root.insert("values".to_string(), Value::Object(values));
        Value::Object(root)
    }
}

#[derive(Debug, Clone)]
pub struct Sender {
    pub scheme: Option<String>,
    pub host: Option<String>,
    pub port: Option<u16>,
    pub is_main_frame: bool,
    pub url: Option<Url>,
}

impl Sender {
    pub fn from_main_frame_url(url: &Url) -> Self {
        Self {
            scheme: Some(url.scheme().to_string()),
            host: url.host_str().map(String::from),
            port: url.port_or_known_default(),
            is_main_frame: true,
            url: Some(url.clone()),
        }
    }
}

#[derive(Debug, Clone, PartialEq)]
pub enum BridgeAction {
    Reply(Value),
    BackupNow,
    Error(&'static str),
}

// Tracks last sent state so pushes never repeat and never miss changes made after a reply.
#[derive(Debug, Clone)]
pub struct SettingsBridgeSession {
    engine: Url,
    presets: BTreeMap<String, Vec<Preset>>,
    last_sent: Option<String>,
}

impl SettingsBridgeSession {
    pub fn new(engine: Url, presets: BTreeMap<String, Vec<Preset>>) -> Self {
        Self { engine, presets, last_sent: None }
    }

    pub fn handle<FLogin, FTheme, FPrint>(
        &mut self,
        body: &Value,
        sender: &Sender,
        settings: &mut AppSettings,
        login_is_on: impl Fn() -> bool,
        login_problem: impl Fn() -> Option<String>,
        mut set_login: FLogin,
        mut on_theme_changed: FTheme,
        mut on_print: FPrint,
    ) -> BridgeAction
    where
        FLogin: FnMut(bool),
        FTheme: FnMut(),
        FPrint: FnMut(),
    {
        if !SettingsBridge::accepts_sender(
            sender.scheme.as_deref(),
            sender.host.as_deref(),
            sender.port,
            sender.is_main_frame,
            sender.url.as_ref(),
            &self.engine,
        ) {
            return BridgeAction::Error("not allowed");
        }
        let Some(req) = SettingsBridge::parse(body, &self.presets) else {
            return BridgeAction::Error("unknown setting or invalid value");
        };
        match req {
            Request::Get => {}
            Request::SetBool { key, value } => {
                if settings.set_bool(&key, value) {
                    let _ = settings.save();
                }
            }
            Request::SetPreset { key, id } => {
                if settings.set_str(&key, id) {
                    let _ = settings.save();
                }
            }
            Request::SetLogin(on) => set_login(on),
            Request::ThemeChanged => on_theme_changed(),
            Request::Print => on_print(),
            Request::BackupNow => return BridgeAction::BackupNow,
        }
        let problem = login_problem();
        let now = SettingsBridge::state(settings, login_is_on(), problem.as_deref(), &self.presets);
        self.last_sent = canonical_json(&now);
        BridgeAction::Reply(now)
    }

    pub fn push_script(
        &mut self,
        current_url: Option<&Url>,
        settings: &AppSettings,
        login_on: bool,
        login_problem: Option<&str>,
    ) -> Option<String> {
        if !SettingsBridge::is_engine_page(current_url, &self.engine) {
            return None;
        }
        let now = SettingsBridge::state(settings, login_on, login_problem, &self.presets);
        let serialized = canonical_json(&now)?;
        if self.last_sent.as_deref() == Some(serialized.as_str()) {
            return None;
        }
        self.last_sent = Some(serialized.clone());
        Some(format!(
            "dispatchEvent(new CustomEvent('{}', {{ detail: {serialized} }}))",
            SettingsBridge::CHANGE_EVENT
        ))
    }
}

fn canonical_json(v: &Value) -> Option<String> {
    fn sort_value(v: &Value) -> Value {
        match v {
            Value::Object(map) => {
                let mut entries: Vec<(&String, &Value)> = map.iter().collect();
                entries.sort_by(|a, b| a.0.cmp(b.0));
                let mut out = Map::new();
                for (k, val) in entries {
                    out.insert(k.clone(), sort_value(val));
                }
                Value::Object(out)
            }
            Value::Array(arr) => Value::Array(arr.iter().map(sort_value).collect()),
            _ => v.clone(),
        }
    }
    serde_json::to_string(&sort_value(v)).ok()
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SettingsDestination {
    Page,
    Fallback,
}

impl SettingsDestination {
    pub fn choose(engine_reachable: bool, in_first_run: bool) -> Self {
        if engine_reachable && !in_first_run { Self::Page } else { Self::Fallback }
    }

    pub fn fallback_switches_to_page(fallback_visible: bool, engine_reachable: bool, in_first_run: bool) -> bool {
        fallback_visible && Self::choose(engine_reachable, in_first_run) == Self::Page
    }

    pub fn fallback_may_start_engine(in_first_run: bool) -> bool {
        !in_first_run
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::hotkeys::HotKeyPreset;
    use serde_json::json;
    use std::collections::HashSet;

    fn engine() -> Url {
        Url::parse("http://127.0.0.1:7477/").unwrap()
    }

    fn presets() -> BTreeMap<String, Vec<Preset>> {
        let mut m = BTreeMap::new();
        m.insert(SettingKey::OPEN_WINDOW_HOT_KEY_PRESET.into(), HotKeyPreset::to_bridge_presets(HotKeyPreset::OPEN_WINDOW));
        m.insert(SettingKey::QUICK_CAPTURE_HOT_KEY_PRESET.into(), HotKeyPreset::to_bridge_presets(HotKeyPreset::QUICK_CAPTURE));
        m
    }

    fn page_sender() -> Sender {
        Sender::from_main_frame_url(&Url::parse("http://127.0.0.1:7477/#/settings").unwrap())
    }

    #[test]
    fn origin_and_frame_guards() {
        let e = engine();
        let u = |s: &str| Url::parse(s).unwrap();
        assert!(SettingsBridge::accepts_sender(Some("http"), Some("127.0.0.1"), Some(7477), true, Some(&u("http://127.0.0.1:7477/#/settings")), &e));
        assert!(SettingsBridge::accepts_sender(Some("http"), Some("127.0.0.1"), Some(7477), true, Some(&u("http://127.0.0.1:7477/")), &e));
        assert!(!SettingsBridge::accepts_sender(Some("http"), Some("127.0.0.1"), Some(7477), true, Some(&u("blob:http://127.0.0.1:7477/abc")), &e));
        assert!(!SettingsBridge::accepts_sender(Some("http"), Some("127.0.0.1"), Some(7477), true, None, &e));
        assert!(!SettingsBridge::accepts_sender(Some("http"), Some("127.0.0.1"), Some(7477), false, Some(&u("http://127.0.0.1:7477/")), &e));
        assert!(!SettingsBridge::accepts_sender(Some("http"), Some("127.0.0.1"), Some(7477), true, Some(&u("http://127.0.0.1:7477/docs/")), &e));
        assert!(!SettingsBridge::accepts_sender(Some("http"), Some("127.0.0.1"), Some(7477), true, Some(&u("http://127.0.0.1:7477/files/p/a.svg")), &e));
        assert!(!SettingsBridge::accepts_sender(Some("http"), Some("127.0.0.1"), Some(7499), true, Some(&u("http://127.0.0.1:7499/")), &e));
        assert!(!SettingsBridge::accepts_sender(Some("https"), Some("127.0.0.1"), Some(7477), true, Some(&u("http://127.0.0.1:7477/")), &e));
        assert!(!SettingsBridge::accepts_sender(Some("http"), Some("localhost"), Some(7477), true, Some(&u("http://127.0.0.1:7477/")), &e));
    }

    #[test]
    fn parse_strict_types_and_allowlist() {
        let p = presets();
        assert_eq!(SettingsBridge::parse(&json!({ "op": "get" }), &p), Some(Request::Get));
        assert_eq!(SettingsBridge::parse(&json!({ "op": "backupNow" }), &p), Some(Request::BackupNow));
        assert_eq!(SettingsBridge::parse(&json!({ "op": "themeChanged" }), &p), Some(Request::ThemeChanged));
        assert_eq!(SettingsBridge::parse(&json!({ "op": "print" }), &p), Some(Request::Print));
        assert_eq!(SettingsBridge::parse(&json!({ "op": "quit" }), &p), None);

        for &key in SettingsBridge::BOOL_KEYS {
            assert_eq!(SettingsBridge::parse(&json!({ "op": "set", "key": key, "value": true }), &p), Some(Request::SetBool { key: key.into(), value: true }));
            assert_eq!(SettingsBridge::parse(&json!({ "op": "set", "key": key, "value": false }), &p), Some(Request::SetBool { key: key.into(), value: false }));
        }
        assert_eq!(SettingsBridge::parse(&json!({ "op": "set", "key": SettingsBridge::LOGIN_KEY, "value": true }), &p), Some(Request::SetLogin(true)));

        // Strict boolean rejection.
        assert_eq!(SettingsBridge::parse(&json!({ "op": "set", "key": "showInDock", "value": 1 }), &p), None);
        assert_eq!(SettingsBridge::parse(&json!({ "op": "set", "key": "showInDock", "value": 0 }), &p), None);
        assert_eq!(SettingsBridge::parse(&json!({ "op": "set", "key": "showInDock", "value": "true" }), &p), None);
        assert_eq!(SettingsBridge::parse(&json!({ "op": "set", "key": "showInDock", "value": null }), &p), None);
        assert_eq!(SettingsBridge::parse(&json!({ "op": "set", "key": "launchAtLogin", "value": 1 }), &p), None);

        // Internal keys refused.
        for bad in ["home", "trackerHome", "AITT_HOME", "enableLoginItemOnLaunch", "theme", "themeList", "lastCaptureProject", "showInDock "] {
            assert_eq!(SettingsBridge::parse(&json!({ "op": "set", "key": bad, "value": true }), &p), None);
        }

        // Preset allowlist.
        assert_eq!(
            SettingsBridge::parse(&json!({ "op": "set", "key": "openWindowHotKeyPreset", "value": "ctrlAltT" }), &p),
            Some(Request::SetPreset { key: "openWindowHotKeyPreset".into(), id: "ctrlAltT".into() })
        );
        assert_eq!(SettingsBridge::parse(&json!({ "op": "set", "key": "openWindowHotKeyPreset", "value": "ctrlAltN" }), &p), None);
        assert_eq!(SettingsBridge::parse(&json!({ "op": "set", "key": "openWindowHotKeyPreset", "value": "nope" }), &p), None);
    }

    #[test]
    fn state_reports_exact_keys_and_falls_back_invalid_preset() {
        let mut s = AppSettings::in_memory();
        s.set_bool(SettingKey::SHOW_IN_DOCK, false);
        s.set_str(SettingKey::OPEN_WINDOW_HOT_KEY_PRESET, "gone");
        let st = SettingsBridge::state(&s, true, Some("Denied"), &presets());
        let values = st["values"].as_object().unwrap();
        assert_eq!(values["launchAtLogin"], json!(true));
        assert_eq!(values["showInDock"], json!(false));
        assert_eq!(values["openWindowHotKeyPreset"], json!("ctrlAltI"));
        assert_eq!(st["problems"]["launchAtLogin"], json!("Denied"));
        let got_keys: HashSet<&str> = values.keys().map(String::as_str).collect();
        let mut want: HashSet<&str> = SettingsBridge::BOOL_KEYS.iter().copied().collect();
        want.extend(SettingsBridge::PRESET_KEYS.iter().copied());
        want.insert(SettingsBridge::LOGIN_KEY);
        assert_eq!(got_keys, want);
    }

    #[test]
    fn session_handles_replies_and_deduplicates_pushes() {
        let mut settings = AppSettings::in_memory();
        let mut session = SettingsBridgeSession::new(engine(), presets());
        let root = Url::parse("http://127.0.0.1:7477/#/settings").unwrap();
        let sender = page_sender();
        let mut login_on = false;
        let mut themes = 0;
        let mut prints = 0;

        let _ = session.push_script(Some(&root), &settings, login_on, None);
        login_on = true;
        let res = session.handle(&json!({ "op": "get" }), &sender, &mut settings, || login_on, || None, |_| {}, || themes += 1, || prints += 1);
        assert!(matches!(res, BridgeAction::Reply(_)));
        assert!(session.push_script(Some(&root), &settings, login_on, None).is_none());

        login_on = false;
        let pushed = session.push_script(Some(&root), &settings, login_on, None);
        assert!(pushed.as_deref().map(|s| s.contains("aitt:app-settings")).unwrap_or(false));
        assert!(session.push_script(Some(&root), &settings, login_on, None).is_none());

        let docs = Url::parse("http://127.0.0.1:7477/docs/").unwrap();
        settings.set_bool(SettingKey::SHOW_IN_DOCK, false);
        assert!(session.push_script(Some(&docs), &settings, login_on, None).is_none());
        assert!(session.push_script(Some(&root), &settings, login_on, None).is_some());

        let _ = session.handle(&json!({ "op": "themeChanged" }), &sender, &mut settings, || login_on, || None, |_| {}, || themes += 1, || prints += 1);
        let _ = session.handle(&json!({ "op": "print" }), &sender, &mut settings, || login_on, || None, |_| {}, || themes += 1, || prints += 1);
        assert_eq!(themes, 1);
        assert_eq!(prints, 1);
    }

    #[test]
    fn settings_destination_rules() {
        assert_eq!(SettingsDestination::choose(true, false), SettingsDestination::Page);
        assert_eq!(SettingsDestination::choose(false, false), SettingsDestination::Fallback);
        assert_eq!(SettingsDestination::choose(true, true), SettingsDestination::Fallback);
        assert!(SettingsDestination::fallback_switches_to_page(true, true, false));
        assert!(!SettingsDestination::fallback_switches_to_page(false, true, false));
        assert!(!SettingsDestination::fallback_switches_to_page(true, false, false));
        assert!(!SettingsDestination::fallback_switches_to_page(true, true, true));
        assert!(!SettingsDestination::fallback_may_start_engine(true));
        assert!(SettingsDestination::fallback_may_start_engine(false));
    }
}
