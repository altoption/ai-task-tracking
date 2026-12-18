use crate::settings_bridge::Preset;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct HotKeyPreset {
    pub id: &'static str,
    pub label: &'static str,
    pub ctrl: bool,
    pub alt: bool,
    pub shift: bool,
    pub key: &'static str,
}

impl HotKeyPreset {
    pub const OPEN_WINDOW: &'static [HotKeyPreset] = &[
        HotKeyPreset { id: "ctrlAltI", label: "Ctrl+Alt+I", ctrl: true, alt: true, shift: false, key: "I" },
        HotKeyPreset { id: "ctrlShiftAltI", label: "Ctrl+Shift+Alt+I", ctrl: true, alt: true, shift: true, key: "I" },
        HotKeyPreset { id: "ctrlAltT", label: "Ctrl+Alt+T", ctrl: true, alt: true, shift: false, key: "T" },
    ];

    pub const QUICK_CAPTURE: &'static [HotKeyPreset] = &[
        HotKeyPreset { id: "ctrlAltN", label: "Ctrl+Alt+N", ctrl: true, alt: true, shift: false, key: "N" },
        HotKeyPreset { id: "ctrlShiftAltN", label: "Ctrl+Shift+Alt+N", ctrl: true, alt: true, shift: true, key: "N" },
        HotKeyPreset { id: "ctrlAltC", label: "Ctrl+Alt+C", ctrl: true, alt: true, shift: false, key: "C" },
    ];

    pub fn find<'a>(id: Option<&str>, list: &'a [HotKeyPreset]) -> &'a HotKeyPreset {
        id.and_then(|want| list.iter().find(|p| p.id == want))
            .unwrap_or(&list[0])
    }

    pub fn to_bridge_presets(list: &[HotKeyPreset]) -> Vec<Preset> {
        list.iter()
            .map(|p| Preset::new(p.id, p.label))
            .collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn presets_match_windows_contract() {
        assert_eq!(HotKeyPreset::OPEN_WINDOW.len(), 3);
        assert_eq!(HotKeyPreset::OPEN_WINDOW[0].id, "ctrlAltI");
        assert_eq!(HotKeyPreset::OPEN_WINDOW[0].label, "Ctrl+Alt+I");
        assert_eq!(HotKeyPreset::OPEN_WINDOW[1].id, "ctrlShiftAltI");
        assert_eq!(HotKeyPreset::OPEN_WINDOW[2].id, "ctrlAltT");

        assert_eq!(HotKeyPreset::QUICK_CAPTURE.len(), 3);
        assert_eq!(HotKeyPreset::QUICK_CAPTURE[0].id, "ctrlAltN");
        assert_eq!(HotKeyPreset::QUICK_CAPTURE[0].label, "Ctrl+Alt+N");
        assert_eq!(HotKeyPreset::QUICK_CAPTURE[1].id, "ctrlShiftAltN");
        assert_eq!(HotKeyPreset::QUICK_CAPTURE[2].id, "ctrlAltC");
    }

    #[test]
    fn find_falls_back_to_first() {
        assert_eq!(HotKeyPreset::find(Some("ctrlAltT"), HotKeyPreset::OPEN_WINDOW).id, "ctrlAltT");
        assert_eq!(HotKeyPreset::find(Some("unknown"), HotKeyPreset::OPEN_WINDOW).id, "ctrlAltI");
        assert_eq!(HotKeyPreset::find(None, HotKeyPreset::QUICK_CAPTURE).id, "ctrlAltN");
    }
}
