use crate::engine::append_app_log;
use aitt_core::hotkeys::HotKeyPreset;
use aitt_core::settings::{AppSettings, SettingKey};
use tauri::AppHandle;
use tauri_plugin_global_shortcut::{Code, GlobalShortcutExt, Modifiers, Shortcut, ShortcutState};

fn to_shortcut(preset: &HotKeyPreset) -> Shortcut {
    let mut mods = Modifiers::empty();
    if preset.ctrl {
        mods |= Modifiers::CONTROL;
    }
    if preset.alt {
        mods |= Modifiers::ALT;
    }
    if preset.shift {
        mods |= Modifiers::SHIFT;
    }
    let code = match preset.key {
        "I" => Code::KeyI,
        "T" => Code::KeyT,
        "N" => Code::KeyN,
        "C" => Code::KeyC,
        _ => Code::KeyI,
    };
    Shortcut::new(Some(mods), code)
}

pub fn current_config_signature(settings: &AppSettings) -> String {
    let open_on = settings.get_bool(SettingKey::OPEN_WINDOW_HOT_KEY);
    let open_id = HotKeyPreset::find(
        settings.get_str(SettingKey::OPEN_WINDOW_HOT_KEY_PRESET).as_deref(),
        HotKeyPreset::OPEN_WINDOW,
    )
    .id;
    let cap_on = settings.get_bool(SettingKey::QUICK_CAPTURE_HOT_KEY);
    let cap_id = HotKeyPreset::find(
        settings.get_str(SettingKey::QUICK_CAPTURE_HOT_KEY_PRESET).as_deref(),
        HotKeyPreset::QUICK_CAPTURE,
    )
    .id;
    format!("{open_on}:{open_id} {cap_on}:{cap_id}")
}

pub fn apply_hotkeys(app: &AppHandle, settings: &AppSettings) {
    let gs = app.global_shortcut();
    let _ = gs.unregister_all();

    if settings.get_bool(SettingKey::OPEN_WINDOW_HOT_KEY) {
        let open = HotKeyPreset::find(
            settings.get_str(SettingKey::OPEN_WINDOW_HOT_KEY_PRESET).as_deref(),
            HotKeyPreset::OPEN_WINDOW,
        );
        let shortcut = to_shortcut(open);
        if let Err(e) = gs.on_shortcut(shortcut, |app, _sc, event| {
            if event.state == ShortcutState::Pressed {
                crate::main_window::toggle_main_window(app);
            }
        }) {
            append_app_log(&format!("could not register {} ({e})", open.label));
        }
    }

    if settings.get_bool(SettingKey::QUICK_CAPTURE_HOT_KEY) {
        let cap = HotKeyPreset::find(
            settings.get_str(SettingKey::QUICK_CAPTURE_HOT_KEY_PRESET).as_deref(),
            HotKeyPreset::QUICK_CAPTURE,
        );
        let shortcut = to_shortcut(cap);
        if let Err(e) = gs.on_shortcut(shortcut, |app, _sc, event| {
            if event.state == ShortcutState::Pressed {
                crate::dialogs::present_quick_capture(app);
            }
        }) {
            append_app_log(&format!("could not register {} ({e})", cap.label));
        }
    }
}
