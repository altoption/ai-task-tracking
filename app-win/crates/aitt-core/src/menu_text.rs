pub struct MenuText;

impl MenuText {
    pub fn needs_you_item(id: &str, title: &str, why: &str, max: usize) -> String {
        let count = title.chars().count();
        let t = if count > max && max > 0 {
            let prefix: String = title.chars().take(max - 1).collect();
            format!("{}…", prefix.trim())
        } else {
            title.to_string()
        };
        format!("{id}  {t}  — {why}")
    }

    pub fn needs_you_why(why: &str, stalled: Option<&str>) -> String {
        let Some(s) = stalled.filter(|s| !s.is_empty()) else {
            return why.to_string();
        };
        if why == "stalled" || why.is_empty() {
            format!("stalled: {s}")
        } else {
            format!("{why} · stalled: {s}")
        }
    }

    pub fn labels(text: &str) -> Vec<String> {
        text.split(',')
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(String::from)
            .collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn formats_needs_you_items() {
        assert_eq!(MenuText::needs_you_item("Q-1", "Short", "Waiting", 48), "Q-1  Short  — Waiting");
        let long = "a".repeat(60);
        assert_eq!(MenuText::needs_you_item("Q-1", &long, "Needs review", 10), "Q-1  aaaaaaaaa…  — Needs review");
    }

    #[test]
    fn formats_needs_you_why_with_stalled() {
        assert_eq!(MenuText::needs_you_why("Waiting", None), "Waiting");
        assert_eq!(MenuText::needs_you_why("stalled", Some("idle 31 h in In Progress")), "stalled: idle 31 h in In Progress");
        assert_eq!(MenuText::needs_you_why("Waiting", Some("reopened 2× in 7 days")), "Waiting · stalled: reopened 2× in 7 days");
    }

    #[test]
    fn splits_labels() {
        assert_eq!(MenuText::labels(" Task, Bug ,, x "), vec!["Task", "Bug", "x"]);
        assert!(MenuText::labels("").is_empty());
    }
}
