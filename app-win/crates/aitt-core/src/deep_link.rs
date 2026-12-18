use url::Url;

pub struct DeepLink;

impl DeepLink {
    pub fn is_settings(url: &Url) -> bool {
        url.scheme().eq_ignore_ascii_case("aitt")
            && url.host_str().map(|h| h.eq_ignore_ascii_case("settings")).unwrap_or(false)
    }

    pub fn route_for(url: &Url) -> Option<String> {
        if !url.scheme().eq_ignore_ascii_case("aitt") {
            return None;
        }
        let host = url.host_str().unwrap_or("").to_ascii_lowercase();
        let arg = url.path_segments().and_then(|mut s| s.find(|seg| !seg.is_empty()));
        match host.as_str() {
            "issue" => {
                if let Some(seg) = arg {
                    let decoded = percent_decode(seg);
                    return Some(format!("#/issue/{}", encode_segment(&decoded.to_uppercase())));
                }
            }
            "project" => {
                if let Some(seg) = arg {
                    let decoded = percent_decode(seg);
                    return Some(format!("#/project/{}", encode_segment(&decoded)));
                }
            }
            "new" => return Some("#/new".to_string()),
            _ => {}
        }
        Some("#/".to_string())
    }
}

fn percent_decode(s: &str) -> String {
    let bytes = s.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            if let (Some(hi), Some(lo)) = (hex_val(bytes[i + 1]), hex_val(bytes[i + 2])) {
                out.push((hi << 4) | lo);
                i += 3;
                continue;
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8(out).unwrap_or_else(|_| s.to_string())
}

fn hex_val(b: u8) -> Option<u8> {
    match b {
        b'0'..=b'9' => Some(b - b'0'),
        b'a'..=b'f' => Some(b - b'a' + 10),
        b'A'..=b'F' => Some(b - b'A' + 10),
        _ => None,
    }
}

fn encode_segment(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for b in s.bytes() {
        if matches!(b, b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'.' | b'_' | b'~' | b'!' | b'$' | b'&' | b'\'' | b'(' | b')' | b'*' | b'+' | b',' | b';' | b'=' | b':' | b'@') {
            out.push(b as char);
        } else {
            out.push_str(&format!("%{b:02X}"));
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn u(s: &str) -> Url {
        Url::parse(s).unwrap()
    }

    #[test]
    fn routes() {
        assert_eq!(DeepLink::route_for(&u("aitt://issue/Q-123")).as_deref(), Some("#/issue/Q-123"));
        assert_eq!(DeepLink::route_for(&u("aitt://issue/q-7")).as_deref(), Some("#/issue/Q-7"));
        assert_eq!(DeepLink::route_for(&u("aitt://project/web-app")).as_deref(), Some("#/project/web-app"));
        assert_eq!(DeepLink::route_for(&u("aitt://new")).as_deref(), Some("#/new"));
        assert_eq!(DeepLink::route_for(&u("aitt://home")).as_deref(), Some("#/"));
        assert_eq!(DeepLink::route_for(&u("aitt://issue")).as_deref(), Some("#/"));
        assert_eq!(DeepLink::route_for(&u("https://example.com/issue/Q-1")), None);
    }

    #[test]
    fn settings_link() {
        assert!(DeepLink::is_settings(&u("aitt://settings")));
        assert!(DeepLink::is_settings(&u("AITT://SETTINGS")));
        assert!(!DeepLink::is_settings(&u("aitt://home")));
        assert!(!DeepLink::is_settings(&u("https://settings")));
    }

    #[test]
    fn encodes_odd_segments() {
        assert_eq!(DeepLink::route_for(&u("aitt://project/a%3Fb")).as_deref(), Some("#/project/a%3Fb"));
    }
}
