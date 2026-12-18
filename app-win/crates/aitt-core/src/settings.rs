use crate::theme::{ThemeEntry, ThemeSetting};
use serde_json::{Map, Value};
use std::fs;
use std::io;
use std::path::{Path, PathBuf};
use std::thread;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

pub struct SettingKey;

impl SettingKey {
    pub const SHOW_NEEDS_YOU_IN_MENU: &'static str = "showNeedsYouInMenu";
    pub const SHOW_STALLED_IN_NEEDS_YOU: &'static str = "showStalledInNeedsYou";
    pub const SHOW_CI_STATUS: &'static str = "showCIStatus";
    pub const SHOW_IN_DOCK: &'static str = "showInDock";

    pub const NOTIFICATIONS: &'static str = "notifications";
    pub const NOTIFY_NEEDS_YOU: &'static str = "notifyNeedsYou";
    pub const NOTIFY_DONE: &'static str = "notifyDone";
    pub const NOTIFY_NEW: &'static str = "notifyNew";

    pub const OPEN_WINDOW_HOT_KEY: &'static str = "openWindowHotKey";
    pub const OPEN_WINDOW_HOT_KEY_PRESET: &'static str = "openWindowHotKeyPreset";
    pub const QUICK_CAPTURE_HOT_KEY: &'static str = "quickCaptureHotKey";
    pub const QUICK_CAPTURE_HOT_KEY_PRESET: &'static str = "quickCaptureHotKeyPreset";

    pub const BACKUP_BEFORE_QUIT: &'static str = "backupBeforeQuit";

    // Internal keys not shown in Settings.
    pub const TRACKER_HOME: &'static str = "trackerHome";
    pub const PORT: &'static str = "port";
    pub const ENABLE_LOGIN_ITEM_ON_LAUNCH: &'static str = "enableLoginItemOnLaunch";
    pub const LAST_CAPTURE_PROJECT: &'static str = "lastCaptureProject";
    pub const THEME: &'static str = "theme";
    pub const THEME_LIST: &'static str = "themeList";
}

pub struct SettingDefaults;

impl SettingDefaults {
    pub fn default_bool(key: &str) -> bool {
        match key {
            SettingKey::SHOW_NEEDS_YOU_IN_MENU
            | SettingKey::SHOW_STALLED_IN_NEEDS_YOU
            | SettingKey::SHOW_CI_STATUS
            | SettingKey::SHOW_IN_DOCK
            | SettingKey::NOTIFICATIONS
            | SettingKey::NOTIFY_NEEDS_YOU
            | SettingKey::NOTIFY_DONE
            | SettingKey::OPEN_WINDOW_HOT_KEY
            | SettingKey::QUICK_CAPTURE_HOT_KEY
            | SettingKey::BACKUP_BEFORE_QUIT => true,
            SettingKey::NOTIFY_NEW => false,
            _ => false,
        }
    }

    pub fn default_str(key: &str) -> Option<&'static str> {
        match key {
            SettingKey::OPEN_WINDOW_HOT_KEY_PRESET => Some("ctrlAltI"),
            SettingKey::QUICK_CAPTURE_HOT_KEY_PRESET => Some("ctrlAltN"),
            SettingKey::THEME => Some(ThemeSetting::DEFAULT_THEME),
            _ => None,
        }
    }
}

// Persistent JSON settings backed by %LOCALAPPDATA%\AI Task Tracking\settings.json.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct AppSettings {
    raw: Map<String, Value>,
    path: Option<PathBuf>,
}

impl AppSettings {
    pub fn in_memory() -> Self {
        Self { raw: Map::new(), path: None }
    }

    pub fn load(path: impl Into<PathBuf>) -> Self {
        let path = path.into();
        let raw = fs::read_to_string(&path)
            .ok()
            .and_then(|s| serde_json::from_str::<Value>(&s).ok())
            .and_then(|v| v.as_object().cloned())
            .unwrap_or_default();
        Self { raw, path: Some(path) }
    }

    pub fn path(&self) -> Option<&Path> {
        self.path.as_deref()
    }

    pub fn get_bool(&self, key: &str) -> bool {
        self.raw
            .get(key)
            .and_then(Value::as_bool)
            .unwrap_or_else(|| SettingDefaults::default_bool(key))
    }

    pub fn set_bool(&mut self, key: &str, value: bool) -> bool {
        if self.raw.get(key).and_then(Value::as_bool) == Some(value) {
            return false;
        }
        self.raw.insert(key.to_string(), Value::Bool(value));
        true
    }

    pub fn get_str(&self, key: &str) -> Option<String> {
        if let Some(s) = self.raw.get(key).and_then(Value::as_str) {
            return Some(s.to_string());
        }
        SettingDefaults::default_str(key).map(String::from)
    }

    pub fn get_raw_str(&self, key: &str) -> Option<&str> {
        self.raw.get(key).and_then(Value::as_str).filter(|s| !s.is_empty())
    }

    pub fn set_str(&mut self, key: &str, value: impl Into<String>) -> bool {
        let value = value.into();
        if self.raw.get(key).and_then(Value::as_str) == Some(value.as_str()) {
            return false;
        }
        self.raw.insert(key.to_string(), Value::String(value));
        true
    }

    pub fn get_u16(&self, key: &str) -> Option<u16> {
        let n = self.raw.get(key).and_then(Value::as_u64)?;
        u16::try_from(n).ok().filter(|&p| p > 0)
    }

    pub fn set_u16(&mut self, key: &str, value: u16) -> bool {
        if self.get_u16(key) == Some(value) {
            return false;
        }
        self.raw.insert(key.to_string(), Value::from(value));
        true
    }

    pub fn remove(&mut self, key: &str) -> bool {
        self.raw.remove(key).is_some()
    }

    pub fn get_theme_list(&self) -> Vec<ThemeEntry> {
        let parsed: Vec<ThemeEntry> = self
            .raw
            .get(SettingKey::THEME_LIST)
            .and_then(Value::as_array)
            .map(|arr| arr.iter().filter_map(ThemeEntry::from_json).collect())
            .unwrap_or_default();
        if parsed.is_empty() {
            ThemeSetting::fallback_list()
        } else {
            parsed
        }
    }

    pub fn set_theme_list(&mut self, list: &[ThemeEntry]) -> bool {
        let next = Value::Array(list.iter().map(ThemeEntry::to_json).collect());
        if self.raw.get(SettingKey::THEME_LIST) == Some(&next) {
            return false;
        }
        self.raw.insert(SettingKey::THEME_LIST.to_string(), next);
        true
    }

    pub fn take_enable_login_item_on_launch(&mut self) -> bool {
        let flag = self
            .raw
            .get(SettingKey::ENABLE_LOGIN_ITEM_ON_LAUNCH)
            .and_then(Value::as_bool)
            .unwrap_or(false);
        if self.raw.remove(SettingKey::ENABLE_LOGIN_ITEM_ON_LAUNCH).is_some() {
            let _ = self.save();
        }
        flag
    }

    pub fn save(&self) -> io::Result<()> {
        let Some(path) = &self.path else { return Ok(()) };
        save_atomic_json(path, &Value::Object(self.raw.clone()))
    }
}

// Writes to a sibling temp file then atomically renames with bounded Windows retry.
pub fn save_atomic_json(path: &Path, value: &Value) -> io::Result<()> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)?;
    }
    let bytes = serde_json::to_vec_pretty(value)
        .map_err(|e| io::Error::new(io::ErrorKind::InvalidData, e))?;
    let nonce = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    let tmp = path.with_extension(format!("json.{}.{nonce}.tmp", std::process::id()));
    fs::write(&tmp, bytes)?;

    let mut last_err = None;
    for attempt in 0..5u32 {
        match fs::rename(&tmp, path) {
            Ok(()) => return Ok(()),
            Err(e) => {
                // Retry boundedly when Windows Defender briefly locks the destination file.
                last_err = Some(e);
                thread::sleep(Duration::from_millis(10u64 << attempt));
            }
        }
    }
    let _ = fs::remove_file(&tmp);
    Err(last_err.unwrap_or_else(|| io::Error::other("atomic rename failed")))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn defaults_match_contract() {
        let s = AppSettings::in_memory();
        assert!(s.get_bool(SettingKey::NOTIFY_NEEDS_YOU));
        assert!(s.get_bool(SettingKey::NOTIFY_DONE));
        assert!(!s.get_bool(SettingKey::NOTIFY_NEW));
        assert!(s.get_bool(SettingKey::BACKUP_BEFORE_QUIT));
        assert!(s.get_bool(SettingKey::SHOW_NEEDS_YOU_IN_MENU));
        assert!(s.get_bool(SettingKey::SHOW_STALLED_IN_NEEDS_YOU));
        assert!(s.get_bool(SettingKey::SHOW_CI_STATUS));
        assert!(s.get_bool(SettingKey::SHOW_IN_DOCK));
        assert!(s.get_bool(SettingKey::OPEN_WINDOW_HOT_KEY));
        assert!(s.get_bool(SettingKey::QUICK_CAPTURE_HOT_KEY));
        assert_eq!(s.get_str(SettingKey::OPEN_WINDOW_HOT_KEY_PRESET).as_deref(), Some("ctrlAltI"));
        assert_eq!(s.get_str(SettingKey::QUICK_CAPTURE_HOT_KEY_PRESET).as_deref(), Some("ctrlAltN"));
        assert_eq!(s.get_str(SettingKey::THEME).as_deref(), Some("graphite"));
    }

    #[test]
    fn atomic_save_and_reload_roundtrip() {
        let dir = std::env::temp_dir().join(format!("aitt-core-settings-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        let file = dir.join("settings.json");

        let mut s = AppSettings::load(&file);
        s.set_bool(SettingKey::SHOW_IN_DOCK, false);
        s.set_str(SettingKey::TRACKER_HOME, "D:\\Work\\AITaskTracking");
        s.set_u16(SettingKey::PORT, 7499);
        s.set_bool(SettingKey::ENABLE_LOGIN_ITEM_ON_LAUNCH, true);
        s.save().unwrap();

        let mut reloaded = AppSettings::load(&file);
        assert!(!reloaded.get_bool(SettingKey::SHOW_IN_DOCK));
        assert_eq!(reloaded.get_raw_str(SettingKey::TRACKER_HOME), Some("D:\\Work\\AITaskTracking"));
        assert_eq!(reloaded.get_u16(SettingKey::PORT), Some(7499));
        assert!(reloaded.take_enable_login_item_on_launch());
        assert!(!reloaded.take_enable_login_item_on_launch());

        let _ = fs::remove_dir_all(&dir);
    }
}
