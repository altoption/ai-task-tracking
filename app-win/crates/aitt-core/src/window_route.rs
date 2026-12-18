use url::Url;

pub struct WindowRoute;

impl WindowRoute {
    pub const DOCS: &'static str = "docs/";
    pub const SETTINGS: &'static str = "#/settings";

    pub fn needs_load(route: Option<&str>, loaded: bool, current: Option<&Url>, base: &Url) -> bool {
        if !loaded {
            return true;
        }
        let Some(r) = route else { return false };
        if !r.starts_with('#') {
            return true;
        }
        let Some(cur) = current else { return true };
        let same_origin = cur.scheme() == base.scheme()
            && cur.host_str() == base.host_str()
            && cur.port_or_known_default() == base.port_or_known_default();
        !(same_origin && (cur.path().is_empty() || cur.path() == "/"))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn u(s: &str) -> Url {
        Url::parse(s).unwrap()
    }

    #[test]
    fn route_load_rules() {
        let base = u("http://127.0.0.1:7477/");
        let ui = u("http://127.0.0.1:7477/#/");
        let issue = u("http://127.0.0.1:7477/#/issue/ATT-1");
        let docs = u("http://127.0.0.1:7477/docs/use/daily-use/");

        assert!(WindowRoute::needs_load(None, false, None, &base));
        assert!(!WindowRoute::needs_load(Some("#/issue/ATT-1"), true, Some(&ui), &base));
        assert!(!WindowRoute::needs_load(None, true, Some(&ui), &base));
        assert!(WindowRoute::needs_load(Some(WindowRoute::DOCS), true, Some(&ui), &base));
        assert!(!WindowRoute::needs_load(Some(WindowRoute::SETTINGS), true, Some(&issue), &base));
        assert!(WindowRoute::needs_load(Some(WindowRoute::SETTINGS), true, Some(&docs), &base));
        assert!(WindowRoute::needs_load(Some("#/issue/ATT-1"), true, Some(&docs), &base));
        assert!(WindowRoute::needs_load(Some("#/"), true, None, &base));
        assert!(!WindowRoute::needs_load(None, true, Some(&docs), &base));
    }
}
