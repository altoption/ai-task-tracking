use serde_json::Value;

#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct GitState {
    pub last_push_epoch: Option<i64>,
    pub push_error: Option<String>,
    pub commit_error: Option<String>,
    pub pending: bool,
    pub ahead: i64,
    pub remote: bool,
}

impl GitState {
    pub fn from_json(git: &Value) -> Self {
        Self {
            last_push_epoch: git.get("lastPush").and_then(Value::as_str).and_then(parse_iso8601_epoch),
            push_error: git.get("pushError").and_then(Value::as_str).map(String::from),
            commit_error: git.get("commitError").and_then(Value::as_str).map(String::from),
            pending: git.get("pending").and_then(Value::as_bool).unwrap_or(false),
            ahead: git.get("ahead").and_then(Value::as_i64).unwrap_or(0),
            remote: git.get("remote").and_then(Value::as_bool).unwrap_or(false),
        }
    }

    pub fn needs_sync_before_quit(&self) -> bool {
        self.pending || (self.remote && self.ahead > 0)
    }
}

pub struct BackupText;

impl BackupText {
    pub fn relative(epoch_secs: i64, now_secs: i64) -> String {
        let s = (now_secs - epoch_secs).max(0);
        if s < 60 {
            "just now".to_string()
        } else if s < 3600 {
            format!("{} min ago", s / 60)
        } else if s < 86_400 {
            format!("{} h ago", s / 3600)
        } else if s < 172_800 {
            "yesterday".to_string()
        } else {
            format!("{} days ago", s / 86_400)
        }
    }

    pub fn line(g: &GitState, now_secs: i64) -> String {
        if g.push_error.is_some() {
            return "Backup error".to_string();
        }
        if !g.remote {
            return "No GitHub backup (no remote)".to_string();
        }
        if let Some(p) = g.last_push_epoch {
            return format!("Last backed up {}", Self::relative(p, now_secs));
        }
        if g.ahead == 0 && !g.pending {
            return "Backed up".to_string();
        }
        "Not backed up yet".to_string()
    }
}

// Parses RFC3339 / ISO-8601 timestamps (e.g. 2026-10-28T12:00:00.123Z) to Unix epoch seconds.
pub fn parse_iso8601_epoch(s: &str) -> Option<i64> {
    let b = s.as_bytes();
    if b.len() < 20 || b[4] != b'-' || b[7] != b'-' || (b[10] != b'T' && b[10] != b't') || b[13] != b':' || b[16] != b':' {
        return None;
    }
    let year: i64 = s[0..4].parse().ok()?;
    let month: u32 = s[5..7].parse().ok()?;
    let day: u32 = s[8..10].parse().ok()?;
    let hour: i64 = s[11..13].parse().ok()?;
    let min: i64 = s[14..16].parse().ok()?;
    let sec: i64 = s[17..19].parse().ok()?;
    if !(1..=12).contains(&month) || !(1..=31).contains(&day) || hour > 23 || min > 59 || sec > 60 {
        return None;
    }

    let mut rest = &s[19..];
    if let Some(after_dot) = rest.strip_prefix('.') {
        let digits = after_dot.bytes().take_while(|c| c.is_ascii_digit()).count();
        if digits == 0 {
            return None;
        }
        rest = &after_dot[digits..];
    }

    let tz_offset_secs: i64 = if rest == "Z" || rest == "z" {
        0
    } else if rest.len() == 6 && (rest.starts_with('+') || rest.starts_with('-')) && rest.as_bytes()[3] == b':' {
        let sign: i64 = if rest.starts_with('-') { -1 } else { 1 };
        let oh: i64 = rest[1..3].parse().ok()?;
        let om: i64 = rest[4..6].parse().ok()?;
        if oh > 23 || om > 59 {
            return None;
        }
        sign * (oh * 3600 + om * 60)
    } else {
        return None;
    };

    let days = days_from_civil(year, month, day)?;
    Some(days * 86_400 + hour * 3600 + min * 60 + sec - tz_offset_secs)
}

// Howard Hinnant's civil-from-days inverse algorithm.
fn days_from_civil(year: i64, month: u32, day: u32) -> Option<i64> {
    let max_day = match month {
        1 | 3 | 5 | 7 | 8 | 10 | 12 => 31,
        4 | 6 | 9 | 11 => 30,
        2 => {
            let leap = (year % 4 == 0 && year % 100 != 0) || (year % 400 == 0);
            if leap { 29 } else { 28 }
        }
        _ => return None,
    };
    if day > max_day {
        return None;
    }
    let y = year - if month <= 2 { 1 } else { 0 };
    let era = if y >= 0 { y } else { y - 399 } / 400;
    let yoe = (y - era * 400) as u64;
    let m = month as u64;
    let doy = (153 * (if m > 2 { m - 3 } else { m + 9 }) + 2) / 5 + (day as u64) - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    Some(era * 146_097 + (doe as i64) - 719_468)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    const NOW: i64 = 1_800_000_000;

    #[test]
    fn relative_ages() {
        assert_eq!(BackupText::relative(NOW - 20, NOW), "just now");
        assert_eq!(BackupText::relative(NOW - 180, NOW), "3 min ago");
        assert_eq!(BackupText::relative(NOW - 7300, NOW), "2 h ago");
        assert_eq!(BackupText::relative(NOW - 90_000, NOW), "yesterday");
        assert_eq!(BackupText::relative(NOW - 4 * 86_400, NOW), "4 days ago");
        assert_eq!(BackupText::relative(NOW + 30, NOW), "just now");
    }

    #[test]
    fn backup_lines() {
        assert_eq!(BackupText::line(&GitState { last_push_epoch: Some(NOW - 180), remote: true, ..Default::default() }, NOW), "Last backed up 3 min ago");
        assert_eq!(BackupText::line(&GitState { last_push_epoch: Some(NOW), push_error: Some("denied".into()), remote: true, ..Default::default() }, NOW), "Backup error");
        assert_eq!(BackupText::line(&GitState { ahead: 3, remote: true, ..Default::default() }, NOW), "Not backed up yet");
        assert_eq!(BackupText::line(&GitState { ahead: 0, remote: true, ..Default::default() }, NOW), "Backed up");
        assert_eq!(BackupText::line(&GitState::default(), NOW), "No GitHub backup (no remote)");
    }

    #[test]
    fn needs_sync_before_quit() {
        assert!(!GitState::default().needs_sync_before_quit());
        assert!(!GitState { ahead: 4, remote: false, ..Default::default() }.needs_sync_before_quit());
        assert!(GitState { ahead: 1, remote: true, ..Default::default() }.needs_sync_before_quit());
        assert!(GitState { pending: true, ..Default::default() }.needs_sync_before_quit());
    }

    #[test]
    fn parses_health_git_and_iso8601() {
        let g = GitState::from_json(&json!({
            "lastPush": "2026-10-28T12:00:00.123Z",
            "pending": true,
            "ahead": 2,
            "remote": true,
            "pushError": "x"
        }));
        assert_eq!(g.last_push_epoch, Some(1_793_188_800));
        assert_eq!(g.ahead, 2);
        assert!(g.pending && g.remote);
        assert_eq!(g.push_error.as_deref(), Some("x"));
        assert_eq!(GitState::from_json(&json!({})), GitState::default());
        assert_eq!(parse_iso8601_epoch("1970-01-01T00:00:00Z"), Some(0));
        assert_eq!(parse_iso8601_epoch("2026-10-28T14:00:00+02:00"), Some(1_793_188_800));
        assert_eq!(parse_iso8601_epoch("not-a-date"), None);
    }
}
