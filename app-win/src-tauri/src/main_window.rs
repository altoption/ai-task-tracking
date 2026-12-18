use crate::win32::{local_app_data_dir, system_uses_light_theme};
use crate::AppState;
use aitt_core::deep_link::DeepLink;
use aitt_core::settings::SettingKey;
use aitt_core::theme::{Appearance, WindowLook};
use aitt_core::window_route::WindowRoute;
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::PathBuf;
use tauri::webview::{Color, NewWindowResponse};
use tauri::{AppHandle, Manager, PhysicalPosition, PhysicalSize, Theme, WebviewUrl, WebviewWindow, WebviewWindowBuilder, WindowEvent};
use tauri_plugin_opener::OpenerExt;
use url::Url;

pub const MAIN_LABEL: &str = "main";
const DEFAULT_WIDTH: f64 = 1280.0;
const DEFAULT_HEIGHT: f64 = 820.0;
const MIN_WIDTH: f64 = 640.0;
const MIN_HEIGHT: f64 = 400.0;

#[derive(Debug, Clone, Serialize, Deserialize)]
struct WindowBounds {
    x: i32,
    y: i32,
    width: u32,
    height: u32,
    maximized: bool,
}

fn bounds_path() -> PathBuf {
    local_app_data_dir().join("window-state.json")
}

fn load_bounds() -> Option<WindowBounds> {
    let text = fs::read_to_string(bounds_path()).ok()?;
    let b: WindowBounds = serde_json::from_str(&text).ok()?;
    if b.width >= MIN_WIDTH as u32 && b.height >= MIN_HEIGHT as u32 {
        Some(b)
    } else {
        None
    }
}

fn save_bounds(win: &WebviewWindow) {
    let maximized = win.is_maximized().unwrap_or(false);
    let Ok(pos) = win.outer_position() else { return };
    let Ok(size) = win.outer_size() else { return };
    if size.width < MIN_WIDTH as u32 || size.height < MIN_HEIGHT as u32 {
        return;
    }
    let bounds = WindowBounds {
        x: pos.x,
        y: pos.y,
        width: size.width,
        height: size.height,
        maximized,
    };
    let path = bounds_path();
    if let Some(parent) = path.parent() {
        let _ = fs::create_dir_all(parent);
    }
    if let Ok(json) = serde_json::to_vec_pretty(&bounds) {
        let _ = fs::write(path, json);
    }
}

fn is_engine_url(url: &Url, base: &Url) -> bool {
    url.scheme() == "http"
        && url.host_str() == base.host_str()
        && url.port_or_known_default() == base.port_or_known_default()
}

fn is_external_allowed(url: &Url) -> bool {
    matches!(url.scheme().to_ascii_lowercase().as_str(), "http" | "https" | "mailto")
}

// Exposes window.aittBridge ONLY on the engine's top-level root document (never iframes, /docs/, or /files/).
fn init_script(engine_origin: &str) -> String {
    let origin_lit = serde_json::to_string(engine_origin).unwrap_or_else(|_| "\"\"".to_string());
    format!(
        r#"(function () {{
  const engineBase = {origin_lit};
  if (window === window.top && location.origin === engineBase && location.pathname === '/') {{
    Object.defineProperty(window, 'aittBridge', {{
      value: {{
        postMessage(body) {{
          return window.__TAURI_INTERNALS__.invoke('aitt_settings_bridge', {{ body }});
        }}
      }},
      configurable: false,
      writable: false
    }});
  }}
  window.addEventListener('keydown', function (e) {{
    if (e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey && e.key === 'ArrowLeft') {{
      e.preventDefault();
      history.back();
    }} else if (e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey && e.key === 'ArrowRight') {{
      e.preventDefault();
      history.forward();
    }}
  }});
}})();"#
    )
}

pub fn apply_window_look(win: &WebviewWindow, look: WindowLook) {
    let theme = match look.appearance {
        Some(Appearance::Dark) => Some(Theme::Dark),
        Some(Appearance::Light) => Some(Theme::Light),
        None => None,
    };
    let _ = win.set_theme(theme);
    let bg = look.active_background(system_uses_light_theme());
    let _ = win.set_background_color(Some(Color(bg.r, bg.g, bg.b, bg.a)));
}

pub fn append_user_agent(win: &WebviewWindow) {
    let _ = win.with_webview(|webview| {
        #[cfg(windows)]
        unsafe {
            use webview2_com::take_pwstr;
            use webview2_com::Microsoft::Web::WebView2::Win32::ICoreWebView2Settings2;
            use windows_core::{Interface, HSTRING, PCWSTR, PWSTR};

            let Ok(core) = webview.controller().CoreWebView2() else { return };
            let Ok(base_settings) = core.Settings() else { return };
            let Ok(settings) = base_settings.cast::<ICoreWebView2Settings2>() else { return };
            let mut raw = PWSTR::null();
            if settings.UserAgent(&mut raw).is_ok() {
                let current = take_pwstr(raw);
                if !current.contains("TrackerApp/1") {
                    let next = HSTRING::from(format!("{current} TrackerApp/1"));
                    let _ = settings.SetUserAgent(PCWSTR(next.as_ptr()));
                }
            }
        }
        #[cfg(not(windows))]
        {
            let _ = webview;
        }
    });
}

pub fn toggle_main_window(app: &AppHandle) {
    if let Some(win) = app.get_webview_window(MAIN_LABEL) {
        let visible = win.is_visible().unwrap_or(false);
        let focused = win.is_focused().unwrap_or(false);
        if visible && focused {
            save_bounds(&win);
            let _ = win.hide();
            return;
        }
    }
    show_main_window(app, None);
}

pub fn show_main_window(app: &AppHandle, route: Option<&str>) {
    let state = app.state::<AppState>();
    if state.in_first_run() {
        crate::dialogs::present_first_run(app);
        return;
    }

    let base = state.engine.api.base_url();
    let origin = state.engine.api.origin();
    let look = state.current_theme_look();
    let show_in_taskbar = state.get_bool(SettingKey::SHOW_IN_DOCK);

    if let Some(win) = app.get_webview_window(MAIN_LABEL) {
        apply_window_look(&win, look);
        let _ = win.set_skip_taskbar(!show_in_taskbar);
        let current = win.url().ok();
        if WindowRoute::needs_load(route, true, current.as_ref(), &base) {
            let target = route
                .and_then(|r| base.join(r).ok())
                .unwrap_or_else(|| base.clone());
            let _ = win.navigate(target);
        } else if let Some(r) = route {
            if let Ok(lit) = serde_json::to_string(r) {
                let _ = win.eval(&format!("location.hash = {lit}"));
            }
        }
        let _ = win.unminimize();
        let _ = win.show();
        let _ = win.set_focus();
        return;
    }

    let target = route
        .and_then(|r| base.join(r).ok())
        .unwrap_or_else(|| base.clone());
    let bg = look.active_background(system_uses_light_theme());
    let theme = match look.appearance {
        Some(Appearance::Dark) => Some(Theme::Dark),
        Some(Appearance::Light) => Some(Theme::Light),
        None => None,
    };

    let base_nav = base.clone();
    let app_nav = app.clone();
    let app_new = app.clone();

    let builder = WebviewWindowBuilder::new(app, MAIN_LABEL, WebviewUrl::External(target))
        .title("AI Task Tracking")
        .inner_size(DEFAULT_WIDTH, DEFAULT_HEIGHT)
        .min_inner_size(MIN_WIDTH, MIN_HEIGHT)
        .center()
        .theme(theme)
        .background_color(Color(bg.r, bg.g, bg.b, bg.a))
        .skip_taskbar(!show_in_taskbar)
        .initialization_script(&init_script(&origin))
        .on_navigation(move |url| {
            if is_engine_url(url, &base_nav)
                || matches!(url.scheme().to_ascii_lowercase().as_str(), "about" | "blob")
            {
                return true;
            }
            if DeepLink::is_settings(url) {
                let handle = app_nav.clone();
                tauri::async_runtime::spawn(async move {
                    crate::show_settings(&handle).await;
                });
            } else if is_external_allowed(url) {
                let _ = app_nav.opener().open_url(url.as_str(), None::<&str>);
            }
            false
        })
        .on_new_window(move |url, _features| {
            if DeepLink::is_settings(&url) {
                let handle = app_new.clone();
                tauri::async_runtime::spawn(async move {
                    crate::show_settings(&handle).await;
                });
            } else if is_external_allowed(&url) {
                let _ = app_new.opener().open_url(url.as_str(), None::<&str>);
            }
            NewWindowResponse::Deny
        });

    if let Ok(win) = builder.build() {
        append_user_agent(&win);
        if let Some(bounds) = load_bounds() {
            let _ = win.set_position(PhysicalPosition::new(bounds.x, bounds.y));
            let _ = win.set_size(PhysicalSize::new(bounds.width, bounds.height));
            if bounds.maximized {
                let _ = win.maximize();
            }
        }
        let win_handle = win.clone();
        win.on_window_event(move |event| {
            if let WindowEvent::CloseRequested { api, .. } = event {
                save_bounds(&win_handle);
                api.prevent_close();
                let _ = win_handle.hide();
            }
        });
        let _ = win.show();
        let _ = win.set_focus();
    }
}

pub fn apply_main_window_settings(app: &AppHandle) {
    let state = app.state::<AppState>();
    let Some(win) = app.get_webview_window(MAIN_LABEL) else { return };
    apply_window_look(&win, state.current_theme_look());
    let _ = win.set_skip_taskbar(!state.get_bool(SettingKey::SHOW_IN_DOCK));
}
