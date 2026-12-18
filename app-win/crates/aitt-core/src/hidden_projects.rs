use serde_json::Value;
use std::collections::HashSet;

pub struct HiddenProjects;

impl HiddenProjects {
    pub fn slugs(health: &Value) -> Option<HashSet<String>> {
        let arr = health.get("hiddenProjects")?.get("selected")?.as_array()?;
        let mut set = HashSet::new();
        for v in arr {
            if let Some(s) = v.as_str() {
                set.insert(s.to_string());
            }
        }
        Some(set)
    }

    pub fn capture_has_no_answer(hidden: Option<&HashSet<String>>, shown: usize) -> bool {
        hidden.is_none() && shown == 0
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn extracts_hidden_slugs() {
        let got = HiddenProjects::slugs(&json!({ "hiddenProjects": { "selected": ["a", "_none"], "projects": [] } }));
        assert_eq!(got, Some(["a", "_none"].into_iter().map(String::from).collect()));
        assert_eq!(HiddenProjects::slugs(&json!({ "hiddenProjects": { "selected": [] } })), Some(HashSet::new()));
        assert_eq!(HiddenProjects::slugs(&json!({ "ok": true })), None);
    }

    #[test]
    fn capture_answer_detection() {
        let empty = HashSet::new();
        assert!(HiddenProjects::capture_has_no_answer(None, 0));
        assert!(!HiddenProjects::capture_has_no_answer(None, 2));
        assert!(!HiddenProjects::capture_has_no_answer(Some(&empty), 0));
    }
}
