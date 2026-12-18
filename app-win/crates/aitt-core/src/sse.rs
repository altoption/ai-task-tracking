#[derive(Debug, Default)]
pub struct SseParser {
    data: Vec<String>,
}

impl SseParser {
    pub fn new() -> Self {
        Self { data: Vec::new() }
    }

    pub fn feed_line(&mut self, raw: &str) -> Option<String> {
        let line = raw.strip_suffix('\r').unwrap_or(raw);
        if line.is_empty() {
            if self.data.is_empty() {
                return None;
            }
            let out = self.data.join("\n");
            self.data.clear();
            return Some(out);
        }
        if line.starts_with(':') {
            return None;
        }
        if let Some(rest) = line.strip_prefix("data:") {
            let v = rest.strip_prefix(' ').unwrap_or(rest);
            self.data.push(v.to_string());
        }
        None
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_data_events_and_skips_heartbeats() {
        let mut p = SseParser::new();
        assert_eq!(p.feed_line(": connected"), None);
        assert_eq!(p.feed_line(""), None);
        assert_eq!(p.feed_line("data: {\"a\":1}"), None);
        assert_eq!(p.feed_line("").as_deref(), Some("{\"a\":1}"));
        assert_eq!(p.feed_line("data:x\r"), None);
        assert_eq!(p.feed_line("data: y"), None);
        assert_eq!(p.feed_line("\r").as_deref(), Some("x\ny"));
    }
}
