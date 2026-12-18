use serde_json::Value;
use std::collections::{HashMap, HashSet};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum AgentNoteKind {
    NeedsYou,
    Stalled,
    Done,
    New,
}

impl AgentNoteKind {
    pub const ALL: [AgentNoteKind; 4] = [
        AgentNoteKind::NeedsYou,
        AgentNoteKind::Stalled,
        AgentNoteKind::Done,
        AgentNoteKind::New,
    ];
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AgentNote {
    pub kind: AgentNoteKind,
    pub id: String,
    pub title: String,
    pub workspace: Option<String>,
}

impl AgentNote {
    pub fn new(kind: AgentNoteKind, id: impl Into<String>, title: impl Into<String>, workspace: Option<String>) -> Self {
        Self { kind, id: id.into(), title: title.into(), workspace }
    }

    // Classifies one /api/events payload; only agent writes count.
    pub fn from_event(e: &Value, rules: &NoteRules) -> Option<Self> {
        if e.get("kind").and_then(Value::as_str) != Some("issue") {
            return None;
        }
        let issue = e.get("issue")?.as_object()?;
        let actor = e.get("actor")?.as_object()?;
        if actor.get("actor").and_then(Value::as_str) != Some("agent") {
            return None;
        }
        let id = issue.get("id").and_then(Value::as_str)?.to_string();
        let title = issue.get("title").and_then(Value::as_str).unwrap_or("").to_string();
        let ws = actor.get("workspace").and_then(Value::as_str).map(String::from);
        let status = issue.get("status").and_then(Value::as_str).unwrap_or("");
        let labels = str_set(issue.get("labels"));
        let needs_labels: HashSet<&str> = labels
            .iter()
            .filter(|l| rules.needs_you_labels.contains(l.as_str()))
            .map(String::as_str)
            .collect();

        let Some(prev) = e.get("prev").and_then(Value::as_object) else {
            let needs = rules.needs_you_statuses.contains(status) || !needs_labels.is_empty();
            let kind = if needs { AgentNoteKind::NeedsYou } else { AgentNoteKind::New };
            return Some(Self { kind, id, title, workspace: ws });
        };

        let was = prev.get("status").and_then(Value::as_str).unwrap_or("");
        let had_labels = str_set(prev.get("labels"));
        let new_needs_label = needs_labels.iter().any(|l| !had_labels.contains(*l));
        if (rules.needs_you_statuses.contains(status) && was != status) || new_needs_label {
            return Some(Self { kind: AgentNoteKind::NeedsYou, id, title, workspace: ws });
        }
        if rules.done_statuses.contains(status) && !rules.done_statuses.contains(was) {
            return Some(Self { kind: AgentNoteKind::Done, id, title, workspace: ws });
        }
        None
    }
}

#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct NoteRules {
    pub needs_you_statuses: HashSet<String>,
    pub needs_you_labels: HashSet<String>,
    pub done_statuses: HashSet<String>,
}

impl NoteRules {
    pub fn from_json(r: &Value) -> Self {
        Self {
            needs_you_statuses: str_set(r.get("needsYouStatuses")),
            needs_you_labels: str_set(r.get("needsYouLabels")),
            done_statuses: str_set(r.get("doneStatuses")),
        }
    }
}

fn str_set(v: Option<&Value>) -> HashSet<String> {
    v.and_then(Value::as_array)
        .map(|arr| arr.iter().filter_map(Value::as_str).map(String::from).collect())
        .unwrap_or_default()
}

// One notification per issue per stalled episode; first poll sets the baseline.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct StalledWatch {
    notified: Option<HashSet<String>>,
}

impl StalledWatch {
    pub fn new() -> Self {
        Self { notified: None }
    }

    pub fn update(&mut self, stalled_only: &[String], stalled_all: &[String]) -> Vec<String> {
        let mut stalled: HashSet<String> = stalled_all.iter().cloned().collect();
        stalled.extend(stalled_only.iter().cloned());
        let Some(mut seen) = self.notified.take() else {
            self.notified = Some(stalled);
            return Vec::new();
        };
        seen.retain(|id| stalled.contains(id));
        let mut fresh = Vec::new();
        for id in stalled_only {
            if !seen.contains(id) {
                seen.insert(id.clone());
                fresh.push(id.clone());
            }
        }
        self.notified = Some(seen);
        fresh
    }
}

pub struct CIStatusSetting;

impl CIStatusSetting {
    pub fn needs_sync(engine: Option<bool>, wanted: bool) -> bool {
        match engine {
            Some(e) => e != wanted,
            None => false,
        }
    }
}

pub struct StalledFilter;

impl StalledFilter {
    pub fn count(needs_you: usize, stalled_only: usize, show_stalled: bool) -> usize {
        if show_stalled { needs_you } else { needs_you.saturating_sub(stalled_only) }
    }

    pub fn needs_you_path(show_stalled: bool) -> &'static str {
        if show_stalled { "api/needs-you" } else { "api/needs-you?stalled=0" }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct NoteBanner {
    pub title: String,
    pub body: String,
    pub route: String,
}

pub struct NoteCoalescer;

impl NoteCoalescer {
    pub fn banners(notes: &[AgentNote]) -> Vec<NoteBanner> {
        let mut out = Vec::new();
        for kind in AgentNoteKind::ALL {
            let mut by_id: HashMap<&str, &AgentNote> = HashMap::new();
            let mut order: Vec<&str> = Vec::new();
            for n in notes.iter().filter(|n| n.kind == kind) {
                if !by_id.contains_key(n.id.as_str()) {
                    order.push(n.id.as_str());
                }
                by_id.insert(n.id.as_str(), n);
            }
            let list: Vec<&AgentNote> = order.into_iter().filter_map(|id| by_id.get(id).copied()).collect();
            let Some(first) = list.first().copied() else { continue };
            if list.len() == 1 {
                let head = match kind {
                    AgentNoteKind::NeedsYou => "Needs you",
                    AgentNoteKind::Stalled => "Stalled",
                    AgentNoteKind::Done => "Done",
                    AgentNoteKind::New => "New",
                };
                let mut parts = Vec::new();
                if !first.title.is_empty() {
                    parts.push(first.title.as_str());
                }
                if let Some(ws) = first.workspace.as_deref() {
                    if !ws.is_empty() {
                        parts.push(ws);
                    }
                }
                out.push(NoteBanner {
                    title: format!("{head}: {}", first.id),
                    body: parts.join(" — "),
                    route: format!("#/issue/{}", first.id),
                });
                continue;
            }
            let workspaces: HashSet<&str> = list.iter().filter_map(|n| n.workspace.as_deref()).collect();
            let from = if workspaces.len() == 1 {
                format!(" from {}", workspaces.iter().next().unwrap())
            } else if workspaces.len() > 1 {
                format!(" from {} workspaces", workspaces.len())
            } else {
                String::new()
            };
            let n = list.len();
            let title = match kind {
                AgentNoteKind::NeedsYou => format!("{n} issues need you{from}"),
                AgentNoteKind::Stalled => format!("{n} issues stalled{from}"),
                AgentNoteKind::Done => format!("{n} issues done{from}"),
                AgentNoteKind::New => format!("{n} new issues{from}"),
            };
            let head_ids: Vec<&str> = list.iter().take(5).map(|x| x.id.as_str()).collect();
            let mut body = head_ids.join(", ");
            if n > 5 {
                body.push_str(&format!(" +{} more", n - 5));
            }
            out.push(NoteBanner { title, body, route: "#/".to_string() });
        }
        out
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn rules() -> NoteRules {
        NoteRules::from_json(&json!({
            "needsYouStatuses": ["Waiting", "In Review"],
            "needsYouLabels": ["Needs decision", "Needs review"],
            "doneStatuses": ["Done", "Shipped"]
        }))
    }

    fn ev(issue: Value, prev: Option<Value>, actor: &str, ws: Option<&str>) -> Value {
        let mut a = json!({ "actor": actor });
        if let Some(w) = ws {
            a["workspace"] = json!(w);
        }
        let mut e = json!({ "kind": "issue", "issue": issue, "actor": a });
        if let Some(p) = prev {
            e["prev"] = p;
        }
        e
    }

    fn base() -> Value {
        json!({ "id": "Q-1", "title": "Fan table", "status": "In Progress", "labels": ["Task"] })
    }

    fn with_field(k: &str, v: Value) -> Value {
        let mut b = base();
        b[k] = v;
        b
    }

    #[test]
    fn new_issue_that_already_needs_you_is_needs_you() {
        let r = rules();
        assert_eq!(AgentNote::from_event(&ev(with_field("status", json!("Waiting")), None, "agent", Some("web-app")), &r).map(|n| n.kind), Some(AgentNoteKind::NeedsYou));
        assert_eq!(AgentNote::from_event(&ev(with_field("labels", json!(["Needs decision"])), None, "agent", Some("web-app")), &r).map(|n| n.kind), Some(AgentNoteKind::NeedsYou));
        assert_eq!(AgentNote::from_event(&ev(base(), None, "agent", Some("web-app")), &r).map(|n| n.kind), Some(AgentNoteKind::New));
    }

    #[test]
    fn rules_come_from_engine() {
        let r = rules();
        assert_eq!(AgentNote::from_event(&ev(with_field("status", json!("In Review")), Some(base()), "agent", Some("web-app")), &r).map(|n| n.kind), Some(AgentNoteKind::NeedsYou));
        assert_eq!(AgentNote::from_event(&ev(with_field("status", json!("Shipped")), Some(base()), "agent", Some("web-app")), &r).map(|n| n.kind), Some(AgentNoteKind::Done));
        assert_eq!(AgentNote::from_event(&ev(with_field("status", json!("Done")), Some(with_field("status", json!("Shipped"))), "agent", Some("web-app")), &r), None);
        assert_eq!(AgentNote::from_event(&ev(with_field("status", json!("Waiting")), Some(base()), "agent", Some("web-app")), &NoteRules::default()), None);
    }

    #[test]
    fn classifies_events() {
        let r = rules();
        assert_eq!(AgentNote::from_event(&ev(base(), None, "agent", Some("web-app")), &r), Some(AgentNote::new(AgentNoteKind::New, "Q-1", "Fan table", Some("web-app".into()))));
        assert_eq!(AgentNote::from_event(&ev(with_field("status", json!("Waiting")), Some(base()), "agent", Some("web-app")), &r).map(|n| n.kind), Some(AgentNoteKind::NeedsYou));
        assert_eq!(AgentNote::from_event(&ev(with_field("labels", json!(["Task", "Needs review"])), Some(base()), "agent", Some("web-app")), &r).map(|n| n.kind), Some(AgentNoteKind::NeedsYou));
        assert_eq!(AgentNote::from_event(&ev(with_field("status", json!("Done")), Some(base()), "agent", Some("web-app")), &r).map(|n| n.kind), Some(AgentNoteKind::Done));
        assert_eq!(AgentNote::from_event(&ev(with_field("status", json!("Waiting")), Some(with_field("status", json!("Waiting"))), "agent", Some("web-app")), &r), None);
        assert_eq!(AgentNote::from_event(&ev(with_field("labels", json!(["Needs review"])), Some(with_field("labels", json!(["Needs review"]))), "agent", Some("web-app")), &r), None);
        assert_eq!(AgentNote::from_event(&ev(with_field("status", json!("Done")), Some(base()), "you", Some("web-app")), &r), None);
        assert_eq!(AgentNote::from_event(&json!({ "kind": "feed", "event": {} }), &r), None);
    }

    #[test]
    fn coalesces_single_and_burst_banners() {
        let single = NoteCoalescer::banners(&[AgentNote::new(AgentNoteKind::NeedsYou, "Q-123", "Pick a fan", Some("web-app".into()))]);
        assert_eq!(single, vec![NoteBanner { title: "Needs you: Q-123".into(), body: "Pick a fan — web-app".into(), route: "#/issue/Q-123".into() }]);

        let done_only = NoteCoalescer::banners(&[AgentNote::new(AgentNoteKind::Done, "Q-9", "T", None)]);
        assert_eq!(done_only, vec![NoteBanner { title: "Done: Q-9".into(), body: "T".into(), route: "#/issue/Q-9".into() }]);

        let mut burst: Vec<AgentNote> = (1..=10)
            .map(|i| AgentNote::new(AgentNoteKind::New, format!("Q-{i}"), format!("t{i}"), Some("web-app".into())))
            .collect();
        burst.push(AgentNote::new(AgentNoteKind::Done, "Q-50", "x", Some("cdp".into())));
        burst.push(burst[0].clone());
        let b = NoteCoalescer::banners(&burst);
        assert_eq!(b.len(), 2);
        assert_eq!(b[0].title, "Done: Q-50");
        assert_eq!(b[1].title, "10 new issues from web-app");
        assert_eq!(b[1].body, "Q-1, Q-2, Q-3, Q-4, Q-5 +5 more");
        assert_eq!(b[1].route, "#/");

        let mixed = NoteCoalescer::banners(&[
            AgentNote::new(AgentNoteKind::NeedsYou, "Q-1", "", Some("a".into())),
            AgentNote::new(AgentNoteKind::NeedsYou, "Q-2", "", Some("b".into())),
        ]);
        assert_eq!(mixed[0].title, "2 issues need you from 2 workspaces");
    }

    #[test]
    fn stalled_watch_and_filter() {
        let mut w = StalledWatch::new();
        assert_eq!(w.update(&["Q-1".into()], &["Q-1".into(), "Q-2".into()]), Vec::<String>::new());
        assert_eq!(w.update(&["Q-1".into(), "Q-3".into()], &["Q-1".into(), "Q-2".into(), "Q-3".into()]), vec!["Q-3"]);
        assert_eq!(w.update(&["Q-1".into(), "Q-2".into(), "Q-3".into()], &["Q-1".into(), "Q-2".into(), "Q-3".into()]), Vec::<String>::new());

        let mut rt = StalledWatch::new();
        assert_eq!(rt.update(&[], &[]), Vec::<String>::new());
        assert_eq!(rt.update(&["Q-1".into()], &["Q-1".into()]), vec!["Q-1"]);
        assert_eq!(rt.update(&[], &["Q-1".into()]), Vec::<String>::new());
        assert_eq!(rt.update(&["Q-1".into()], &["Q-1".into()]), Vec::<String>::new());
        assert_eq!(rt.update(&[], &[]), Vec::<String>::new());
        assert_eq!(rt.update(&["Q-1".into()], &["Q-1".into()]), vec!["Q-1"]);

        assert_eq!(StalledFilter::count(5, 2, true), 5);
        assert_eq!(StalledFilter::count(5, 2, false), 3);
        assert_eq!(StalledFilter::count(1, 2, false), 0);
        assert_eq!(StalledFilter::needs_you_path(true), "api/needs-you");
        assert_eq!(StalledFilter::needs_you_path(false), "api/needs-you?stalled=0");
        assert!(CIStatusSetting::needs_sync(Some(true), false));
        assert!(CIStatusSetting::needs_sync(Some(false), true));
        assert!(!CIStatusSetting::needs_sync(Some(true), true));
        assert!(!CIStatusSetting::needs_sync(None, false));
    }

    #[test]
    fn stalled_banners_and_thresholds() {
        let single = NoteCoalescer::banners(&[AgentNote::new(AgentNoteKind::Stalled, "Q-7", "Importer — idle 31 h in In Progress", None)]);
        assert_eq!(single, vec![NoteBanner {
            title: "Stalled: Q-7".into(),
            body: "Importer — idle 31 h in In Progress".into(),
            route: "#/issue/Q-7".into(),
        }]);
        let two = NoteCoalescer::banners(&[
            AgentNote::new(AgentNoteKind::Stalled, "Q-1", "", None),
            AgentNote::new(AgentNoteKind::Stalled, "Q-2", "", None),
        ]);
        assert_eq!(two[0].title, "2 issues stalled");

        let parsed = NoteRules::from_json(&json!({
            "needsYouStatuses": ["Waiting"],
            "needsYouLabels": [],
            "doneStatuses": ["Done"],
            "stalled": { "idleHours": 24, "windowDays": 7, "reopens": 2, "sessions": 3 }
        }));
        assert!(parsed.needs_you_statuses.contains("Waiting"));
        assert!(parsed.done_statuses.contains("Done"));
        assert!(parsed.needs_you_labels.is_empty());
    }
}
