use crate::settings::{AppSettings, SettingKey};
use serde_json::{Map, Value};

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ThemeEntry {
    pub id: String,
    pub name: String,
    pub base: String,
    pub bg: Option<String>,
}

impl ThemeEntry {
    pub fn new(id: impl Into<String>, name: impl Into<String>, base: impl Into<String>, bg: Option<&str>) -> Self {
        Self { id: id.into(), name: name.into(), base: base.into(), bg: bg.map(String::from) }
    }

    pub fn from_json(v: &Value) -> Option<Self> {
        let o = v.as_object()?;
        Some(Self {
            id: o.get("id")?.as_str()?.to_string(),
            name: o.get("name")?.as_str()?.to_string(),
            base: o.get("base")?.as_str()?.to_string(),
            bg: o.get("bg").and_then(Value::as_str).map(String::from),
        })
    }

    pub fn to_json(&self) -> Value {
        let mut m = Map::new();
        m.insert("id".to_string(), Value::String(self.id.clone()));
        m.insert("name".to_string(), Value::String(self.name.clone()));
        m.insert("base".to_string(), Value::String(self.base.clone()));
        if let Some(bg) = &self.bg {
            m.insert("bg".to_string(), Value::String(bg.clone()));
        }
        Value::Object(m)
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ThemeState {
    pub selected: String,
    pub effective: String,
    pub themes: Vec<ThemeEntry>,
}

impl ThemeState {
    pub fn from_json(v: &Value) -> Option<Self> {
        let o = v.as_object()?;
        let selected = o.get("selected")?.as_str()?.to_string();
        let list = o.get("themes")?.as_array()?;
        let effective = o
            .get("effective")
            .and_then(Value::as_str)
            .map(String::from)
            .unwrap_or_else(|| selected.clone());
        let themes = list.iter().filter_map(ThemeEntry::from_json).collect();
        Some(Self { selected, effective, themes })
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Rgba {
    pub r: u8,
    pub g: u8,
    pub b: u8,
    pub a: u8,
}

impl Rgba {
    pub const fn new(r: u8, g: u8, b: u8, a: u8) -> Self {
        Self { r, g, b, a }
    }

    pub fn from_hex(hex: &str) -> Option<Self> {
        let raw = hex.trim().strip_prefix('#')?;
        let expanded: String = match raw.len() {
            3 | 4 => raw.chars().flat_map(|c| [c, c]).collect(),
            6 | 8 => raw.to_string(),
            _ => return None,
        };
        let n = u32::from_str_radix(&expanded, 16).ok()?;
        let packed = if expanded.len() == 6 { (n << 8) | 0xff } else { n };
        Some(Self {
            r: ((packed >> 24) & 0xff) as u8,
            g: ((packed >> 16) & 0xff) as u8,
            b: ((packed >> 8) & 0xff) as u8,
            a: (packed & 0xff) as u8,
        })
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Appearance {
    Dark,
    Light,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct WindowLook {
    pub appearance: Option<Appearance>,
    pub dark_background: Rgba,
    pub light_background: Rgba,
}

impl WindowLook {
    pub const DARK_BG: Rgba = Rgba::new(0x10, 0x10, 0x12, 0xff);
    pub const LIGHT_BG: Rgba = Rgba::new(0xf4, 0xf4, 0xf6, 0xff);
    pub const GRAPHITE_BG: Rgba = Rgba::new(0x14, 0x16, 0x19, 0xff);

    pub const fn graphite() -> Self {
        Self {
            appearance: Some(Appearance::Dark),
            dark_background: Self::GRAPHITE_BG,
            light_background: Self::GRAPHITE_BG,
        }
    }

    pub fn active_background(&self, system_is_light: bool) -> Rgba {
        match self.appearance {
            Some(Appearance::Dark) => self.dark_background,
            Some(Appearance::Light) => self.light_background,
            None => if system_is_light { self.light_background } else { self.dark_background },
        }
    }
}

pub struct ThemeSetting;

impl ThemeSetting {
    pub const DEFAULT_THEME: &'static str = "graphite";

    pub fn fallback_list() -> Vec<ThemeEntry> {
        vec![
            ThemeEntry::new("graphite", "Graphite", "dark", Some("#141619")),
            ThemeEntry::new("dark", "Dark", "dark", Some("#101012")),
            ThemeEntry::new("light", "Light", "light", Some("#f4f4f6")),
            ThemeEntry::new("system", "Match system", "system", None),
        ]
    }

    pub fn stored_list(settings: &AppSettings) -> Vec<ThemeEntry> {
        settings.get_theme_list()
    }

    // Mirrors poll theme state; returns true only when stored values changed.
    pub fn adopt(state: Option<&ThemeState>, settings: &mut AppSettings) -> bool {
        let Some(s) = state else { return false };
        let list_changed = settings.set_theme_list(&s.themes);
        let theme_changed = settings.set_str(SettingKey::THEME, &s.effective);
        if list_changed || theme_changed {
            let _ = settings.save();
            true
        } else {
            false
        }
    }

    pub fn look(selected: &str, themes: &[ThemeEntry]) -> WindowLook {
        let bg = |id: &str, fallback: Rgba| {
            themes
                .iter()
                .find(|t| t.id == id)
                .and_then(|t| t.bg.as_deref())
                .and_then(Rgba::from_hex)
                .unwrap_or(fallback)
        };
        let Some(t) = themes.iter().find(|t| t.id == selected) else {
            return WindowLook::graphite();
        };
        if t.base == "system" {
            return WindowLook {
                appearance: None,
                dark_background: bg("dark", WindowLook::DARK_BG),
                light_background: bg("light", WindowLook::LIGHT_BG),
            };
        }
        let is_light = t.base == "light";
        let color = t
            .bg
            .as_deref()
            .and_then(Rgba::from_hex)
            .unwrap_or(if is_light { WindowLook::LIGHT_BG } else { WindowLook::DARK_BG });
        WindowLook {
            appearance: Some(if is_light { Appearance::Light } else { Appearance::Dark }),
            dark_background: color,
            light_background: color,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn sample_list() -> Vec<ThemeEntry> {
        vec![
            ThemeEntry::new("dark", "Dark", "dark", Some("#101012")),
            ThemeEntry::new("light", "Light", "light", Some("#f4f4f6")),
            ThemeEntry::new("system", "Match system", "system", None),
            ThemeEntry::new("ocean", "Ocean", "light", Some("rgb(1, 2, 3)")),
        ]
    }

    #[test]
    fn adopts_theme_state_only_on_change() {
        let mut s = AppSettings::in_memory();
        assert_eq!(s.get_str(SettingKey::THEME).as_deref(), Some("graphite"));
        assert_eq!(ThemeSetting::stored_list(&s), ThemeSetting::fallback_list());

        let state = ThemeState { selected: "ocean".into(), effective: "ocean".into(), themes: sample_list() };
        assert!(ThemeSetting::adopt(Some(&state), &mut s));
        assert!(!ThemeSetting::adopt(Some(&state), &mut s));
        assert_eq!(s.get_str(SettingKey::THEME).as_deref(), Some("ocean"));
        assert_eq!(ThemeSetting::stored_list(&s), sample_list());

        let gone = ThemeState { selected: "gone".into(), effective: "dark".into(), themes: sample_list() };
        assert!(ThemeSetting::adopt(Some(&gone), &mut s));
        assert_eq!(s.get_str(SettingKey::THEME).as_deref(), Some("dark"));
        assert!(!ThemeSetting::adopt(None, &mut s));
    }

    #[test]
    fn parses_health_json_and_window_look() {
        let parsed = ThemeState::from_json(&json!({
            "selected": "system",
            "themes": [{ "id": "system", "name": "Match system", "base": "system" }, { "bad": 1 }]
        })).unwrap();
        assert_eq!(parsed.effective, "system");
        assert_eq!(parsed.themes.len(), 1);
        assert!(ThemeState::from_json(&json!({ "themes": [] })).is_none());

        let list = sample_list();
        assert_eq!(ThemeSetting::look("dark", &list), WindowLook { appearance: Some(Appearance::Dark), dark_background: WindowLook::DARK_BG, light_background: WindowLook::DARK_BG });
        assert_eq!(ThemeSetting::look("light", &list), WindowLook { appearance: Some(Appearance::Light), dark_background: WindowLook::LIGHT_BG, light_background: WindowLook::LIGHT_BG });
        assert_eq!(ThemeSetting::look("system", &list), WindowLook { appearance: None, dark_background: WindowLook::DARK_BG, light_background: WindowLook::LIGHT_BG });
        assert_eq!(ThemeSetting::look("ocean", &list).light_background, WindowLook::LIGHT_BG);
        assert_eq!(ThemeSetting::look("gone", &list), WindowLook::graphite());
    }

    #[test]
    fn parses_hex_colors() {
        assert_eq!(Rgba::from_hex("#fff"), Some(Rgba::new(255, 255, 255, 255)));
        assert_eq!(Rgba::from_hex("#00000080"), Some(Rgba::new(0, 0, 0, 128)));
        assert_eq!(Rgba::from_hex("#ff0000"), Some(Rgba::new(255, 0, 0, 255)));
        assert_eq!(Rgba::from_hex("red"), None);
        assert_eq!(Rgba::from_hex("#12345"), None);
    }
}
