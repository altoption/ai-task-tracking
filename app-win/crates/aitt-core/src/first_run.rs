use crate::app_env::same_windows_path;

pub struct FirstRun;

impl FirstRun {
    // Written by `aitt setup` while it populates a new data folder.
    pub const LOCK_PATH: &'static str = ".tracker/setup.lock";

    pub fn needs_setup<F>(home: &str, exists: F) -> bool
    where
        F: Fn(&str) -> bool,
    {
        let sep = if home.contains('\\') { '\\' } else { '/' };
        let base = home.trim_end_matches(['/', '\\']);
        let config = format!("{base}{sep}config.yml");
        let lock = if sep == '\\' {
            format!("{base}\\.tracker\\setup.lock")
        } else {
            format!("{base}/{}", Self::LOCK_PATH)
        };
        !exists(&config) || exists(&lock)
    }

    // PowerShell command using the bundled binary's full path (works before `aitt` is on PATH).
    pub fn setup_command(binary: &str, home: &str, default_home: &str) -> String {
        let mut cmd = format!("& {} setup", ps_quote(binary));
        if !same_windows_path(home, default_home) {
            cmd.push_str(&format!(" --home {}", ps_quote(home)));
        }
        cmd
    }
}

pub fn ps_quote(s: &str) -> String {
    format!("'{}'", s.replace('\'', "''"))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashSet;

    #[test]
    fn needs_setup_checks_config_and_lock() {
        let check = |home: &str, files: &[&str]| {
            let set: HashSet<String> = files.iter().map(|s| (*s).to_string()).collect();
            FirstRun::needs_setup(home, |p| set.contains(p))
        };
        assert!(check("D:\\data", &[]));
        assert!(!check("D:\\data", &["D:\\data\\config.yml"]));
        assert!(check("D:\\data", &["D:\\data\\config.yml", "D:\\data\\.tracker\\setup.lock"]));
        assert!(!check("D:\\data\\", &["D:\\data\\config.yml"]));
        assert!(!check("/d/", &["/d/config.yml"]));
        assert!(check("/d", &["/d/config.yml", "/d/.tracker/setup.lock"]));
    }

    #[test]
    fn setup_command_quotes_for_powershell() {
        assert_eq!(
            FirstRun::setup_command(
                "D:\\Local\\AI Task Tracking\\bin\\aitt.exe",
                "D:\\Profile\\AITaskTracking",
                "d:\\profile\\aitasktracking\\"
            ),
            "& 'D:\\Local\\AI Task Tracking\\bin\\aitt.exe' setup"
        );
        assert_eq!(
            FirstRun::setup_command(
                "D:\\it's\\aitt.exe",
                "D:\\Data\\Custom",
                "D:\\Profile\\AITaskTracking"
            ),
            "& 'D:\\it''s\\aitt.exe' setup --home 'D:\\Data\\Custom'"
        );
    }
}
