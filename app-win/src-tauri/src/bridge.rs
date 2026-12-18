use crate::engine::append_app_log;
use crate::main_window::MAIN_LABEL;
use crate::AppState;
use aitt_core::hotkeys::HotKeyPreset;
use aitt_core::settings::SettingKey;
use aitt_core::settings_bridge::{BridgeAction, Preset, Sender};
use serde_json::{json, Value};
use std::collections::BTreeMap;
use tauri::{AppHandle, Manager, WebviewWindow};
use tauri_plugin_autostart::ManagerExt;

pub fn windows_presets() -> BTreeMap<String, Vec<Preset>> {
    let mut map = BTreeMap::new();
    map.insert(
        SettingKey::OPEN_WINDOW_HOT_KEY_PRESET.to_string(),
        HotKeyPreset::to_bridge_presets(HotKeyPreset::OPEN_WINDOW),
    );
    map.insert(
        SettingKey::QUICK_CAPTURE_HOT_KEY_PRESET.to_string(),
        HotKeyPreset::to_bridge_presets(HotKeyPreset::QUICK_CAPTURE),
    );
    map
}

pub fn is_launch_at_login(app: &AppHandle) -> bool {
    app.autolaunch().is_enabled().unwrap_or(false)
}

pub fn set_launch_at_login(app: &AppHandle, on: bool) {
    let state = app.state::<AppState>();
    state.set_login_problem(None);
    let mgr = app.autolaunch();
    let current = mgr.is_enabled().unwrap_or(false);
    if on == current {
        return;
    }
    let res = if on { mgr.enable() } else { mgr.disable() };
    if let Err(e) = res {
        let msg = e.to_string();
        append_app_log(&format!("launch at login: {msg}"));
        state.set_login_problem(Some(msg));
    }
}

#[tauri::command]
pub async fn aitt_settings_bridge(
    app: AppHandle,
    webview: WebviewWindow,
    body: Value,
) -> Result<Value, String> {
    let Ok(url) = webview.url() else {
        return Err("not allowed".to_string());
    };
    let sender = Sender::from_main_frame_url(&url);
    let state = app.state::<AppState>();

    let mut do_theme_refresh = false;
    let mut do_print = false;
    let mut do_apply_settings = false;

    let action = {
        let mut settings = state.settings.lock().map_err(|_| "state error".to_string())?;
        let mut session = state.bridge_session.lock().map_err(|_| "state error".to_string())?;
        let app_for_login = app.clone();
        let state_ref = &state;
        let is_set = body.get("op").and_then(Value::as_str) == Some("set");
        let res = session.handle(
            &body,
            &sender,
            &mut settings,
            || is_launch_at_login(&app_for_login),
            || state_ref.login_problem(),
            |on| set_launch_at_login(&app_for_login, on),
            || do_theme_refresh = true,
            || do_print = true,
        );
        if is_set && matches!(res, BridgeAction::Reply(_)) {
            do_apply_settings = true;
        }
        res
    };

    if do_apply_settings {
        crate::apply_settings(&app);
        crate::render_tray(&app);
    }
    if do_theme_refresh {
        let handle = app.clone();
        tauri::async_runtime::spawn(async move {
            crate::refresh_once(&handle).await;
        });
    }
    if do_print && webview.print().is_err() {
        let _ = webview.eval("window.print()");
    }

    match action {
        BridgeAction::Reply(val) => Ok(val),
        BridgeAction::BackupNow => {
            let line = crate::run_backup(&app).await;
            Ok(json!({ "text": line }))
        }
        BridgeAction::Error(msg) => Err(msg.to_string()),
    }
}

pub fn push_settings_to_main(app: &AppHandle) {
    let Some(win) = app.get_webview_window(MAIN_LABEL) else { return };
    let Ok(url) = win.url() else { return };
    let state = app.state::<AppState>();
    let login_on = is_launch_at_login(app);
    let problem = state.login_problem();
    let script = {
        let Ok(settings) = state.settings.lock() else { return };
        let Ok(mut session) = state.bridge_session.lock() else { return };
        session.push_script(Some(&url), &settings, login_on, problem.as_deref())
    };
    if let Some(js) = script {
        let _ = win.eval(&js);
    }
}
