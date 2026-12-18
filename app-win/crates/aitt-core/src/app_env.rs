use sha2::{Digest, Sha256};
use std::collections::HashMap;

pub struct AppEnv;

impl AppEnv {
    pub const BINARY_NAME: &'static str = "aitt.exe";
    pub const DEFAULT_PORT: u16 = 7477;

    pub fn value(name: &str, env: &HashMap<String, String>) -> Option<String> {
        let key = format!("AITT_{name}");
        env_get(env, &key).filter(|v| !v.is_empty()).map(String::from)
    }

    // Standard Windows Git and GitHub CLI directories appended to PATH when missing.
    pub fn tool_dirs(env: &HashMap<String, String>) -> Vec<String> {
        let mut dirs = Vec::new();
        let pf = env_get(env, "ProgramFiles").unwrap_or("C:\\Program Files");
        dirs.push(format!("{}\\Git\\cmd", trim_slashes(pf)));
        dirs.push(format!("{}\\GitHub CLI", trim_slashes(pf)));
        if let Some(local) = env_get(env, "LOCALAPPDATA").filter(|s| !s.is_empty()) {
            let l = trim_slashes(local);
            dirs.push(format!("{l}\\Programs\\Git\\cmd"));
            dirs.push(format!("{l}\\Programs\\GitHub CLI"));
        }
        if let Some(home) = env_get(env, "USERPROFILE").filter(|s| !s.is_empty()) {
            let h = trim_slashes(home);
            dirs.push(format!("{h}\\scoop\\shims"));
            dirs.push(format!("{h}\\.local\\bin"));
        }
        dirs
    }

    // Drops inherited AITT_* vars, merges Windows tool dirs into PATH, and sets AITT_HOME + lifeline.
    pub fn engine_environment(
        base: &HashMap<String, String>,
        home: &str,
        port: Option<u16>,
    ) -> HashMap<String, String> {
        let mut env: HashMap<String, String> = base
            .iter()
            .filter(|(k, _)| !k.to_ascii_uppercase().starts_with("AITT_"))
            .map(|(k, v)| (k.clone(), v.clone()))
            .collect();

        let existing_path_key = env.keys().find(|k| k.eq_ignore_ascii_case("PATH")).cloned();
        let current_path = existing_path_key
            .as_ref()
            .and_then(|k| env.remove(k))
            .unwrap_or_default();

        let mut parts: Vec<String> = current_path
            .split(';')
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(String::from)
            .collect();
        for dir in Self::tool_dirs(&env) {
            let needle = canonical_path_key(&dir);
            if !parts.iter().any(|p| canonical_path_key(p) == needle) {
                parts.push(dir);
            }
        }
        env.insert("PATH".to_string(), parts.join(";"));
        env.insert("AITT_HOME".to_string(), home.to_string());
        env.insert("AITT_PARENT_LIFELINE".to_string(), "1".to_string());
        if let Some(p) = port {
            env.insert("AITT_PORT".to_string(), p.to_string());
        }
        env
    }

    pub fn default_home(user_home: &str) -> String {
        let trimmed = trim_slashes(user_home);
        if trimmed.contains('\\') || (trimmed.len() >= 2 && trimmed.as_bytes()[1] == b':') {
            format!("{trimmed}\\AITaskTracking")
        } else {
            format!("{trimmed}/AITaskTracking")
        }
    }

    pub fn parse_config_port(yaml: &str) -> Option<u16> {
        for line in yaml.lines() {
            let trimmed = line.trim_end_matches('\r');
            if let Some(rest) = trimmed.strip_prefix("port:") {
                let raw = rest.split('#').next().unwrap_or("").trim();
                return raw.parse::<u16>().ok().filter(|&p| p > 0);
            }
        }
        None
    }

    // Shared contract with install.ps1, hooks.nsh, and uninstallWin.ts.
    pub fn quit_event_name(install_dir: &str) -> String {
        let normalized = canonical_path_key(install_dir);
        let mut hasher = Sha256::new();
        hasher.update(normalized.as_bytes());
        let digest = hasher.finalize();
        let mut hex = String::with_capacity(64);
        for b in digest {
            hex.push_str(&format!("{b:02x}"));
        }
        format!("Local\\AITT-Quit-{hex}")
    }
}

pub fn env_get<'a>(env: &'a HashMap<String, String>, key: &str) -> Option<&'a str> {
    if let Some(v) = env.get(key) {
        return Some(v.as_str());
    }
    env.iter()
        .find(|(k, _)| k.eq_ignore_ascii_case(key))
        .map(|(_, v)| v.as_str())
}

// Strips \\?\, normalizes / to \, drops trailing \, and lowercases UTF-8 for Windows path comparison & hashing.
pub fn canonical_path_key(path: &str) -> String {
    let stripped = path.strip_prefix("\\\\?\\").unwrap_or(path);
    let mut s = stripped.replace('/', "\\");
    while s.ends_with('\\') {
        s.pop();
    }
    s.to_lowercase()
}

pub fn same_windows_path(a: &str, b: &str) -> bool {
    canonical_path_key(a) == canonical_path_key(b)
}

fn trim_slashes(s: &str) -> &str {
    s.trim_end_matches(['\\', '/'])
}

#[cfg(test)]
mod tests {
    use super::*;

    fn map(pairs: &[(&str, &str)]) -> HashMap<String, String> {
        pairs.iter().map(|(k, v)| ((*k).to_string(), (*v).to_string())).collect()
    }

    #[test]
    fn aitt_env_lookup() {
        assert_eq!(AppEnv::value("HOME", &map(&[("AITT_HOME", "D:\\data")])), Some("D:\\data".into()));
        assert_eq!(AppEnv::value("HOME", &map(&[("aitt_home", "D:\\data")])), Some("D:\\data".into()));
        assert_eq!(AppEnv::value("HOME", &map(&[("AITT_HOME", "")])), None);
        assert_eq!(AppEnv::value("HOME", &HashMap::new()), None);
    }

    #[test]
    fn engine_environment_drops_inherited_aitt_and_merges_path() {
        let base = map(&[
            ("Path", "C:\\Windows\\System32;C:\\Program Files\\Git\\cmd"),
            ("ProgramFiles", "C:\\Program Files"),
            ("LOCALAPPDATA", "D:\\LocalAppData"),
            ("USERPROFILE", "D:\\Profile"),
            ("AITT_HOME", "D:\\old"),
            ("aitt_port", "9999"),
        ]);
        let env = AppEnv::engine_environment(&base, "D:\\data", None);
        assert_eq!(env.get("AITT_HOME").map(String::as_str), Some("D:\\data"));
        assert_eq!(env.get("AITT_PARENT_LIFELINE").map(String::as_str), Some("1"));
        assert!(!env.contains_key("AITT_PORT"));
        assert!(!env.contains_key("aitt_port"));
        assert!(!env.contains_key("Path"));
        let path = env.get("PATH").unwrap();
        let parts: Vec<&str> = path.split(';').collect();
        assert_eq!(parts.iter().filter(|p| p.eq_ignore_ascii_case("C:\\Program Files\\Git\\cmd")).count(), 1);
        assert!(parts.contains(&"C:\\Program Files\\GitHub CLI"));
        assert!(parts.contains(&"D:\\LocalAppData\\Programs\\GitHub CLI"));
        assert!(parts.contains(&"D:\\Profile\\scoop\\shims"));

        let with_port = AppEnv::engine_environment(&HashMap::new(), "D:\\data", Some(7600));
        assert_eq!(with_port.get("AITT_PORT").map(String::as_str), Some("7600"));
    }

    #[test]
    fn default_home_and_config_port() {
        assert_eq!(AppEnv::default_home("D:\\Home\\dev"), "D:\\Home\\dev\\AITaskTracking");
        assert_eq!(AppEnv::default_home("D:\\Home\\dev\\"), "D:\\Home\\dev\\AITaskTracking");
        assert_eq!(AppEnv::default_home("/home/dev"), "/home/dev/AITaskTracking");
        assert_eq!(AppEnv::parse_config_port("port: 7499\n"), Some(7499));
        assert_eq!(AppEnv::parse_config_port("port: 7488 # custom\r\n"), Some(7488));
        assert_eq!(AppEnv::parse_config_port("theme: graphite\n"), None);
    }

    #[test]
    fn quit_event_name_normalizes_and_hashes_deterministically() {
        let a = AppEnv::quit_event_name("\\\\?\\C:\\AppData\\Local\\AI Task Tracking\\");
        let b = AppEnv::quit_event_name("c:/appdata/local/ai task tracking");
        assert_eq!(a, b);
        assert!(a.starts_with("Local\\AITT-Quit-"));
        assert_eq!(a.len(), "Local\\AITT-Quit-".len() + 64);
        assert!(same_windows_path("\\\\?\\D:\\Data\\", "d:/data"));
    }
}
