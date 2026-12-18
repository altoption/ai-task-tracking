use crate::engine::NeedsYouItem;
use aitt_core::menu_text::MenuText;
use tauri::image::Image;
use tauri::menu::{CheckMenuItemBuilder, Menu, MenuBuilder, MenuItemBuilder};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Wry};

pub const TRAY_ID: &str = "aitt-tray";

const TRAY_LIGHT_PNG: &[u8] = include_bytes!("../icons/tray-light.png");
const TRAY_DARK_PNG: &[u8] = include_bytes!("../icons/tray-dark.png");
const ICON_SIZE: usize = 32;

#[derive(Debug, Clone)]
pub struct TraySnapshot {
    pub healthy: bool,
    pub shown_needs_you: usize,
    pub git_problem: Option<String>,
    pub status_line: String,
    pub backup_line: String,
    pub tooltip: String,
    pub launch_at_login: bool,
    pub show_needs_you_in_menu: bool,
    pub open_accelerator: Option<String>,
    pub needs_you_items: Vec<NeedsYouItem>,
    pub light_taskbar: bool,
}

pub fn setup_tray(app: &AppHandle, initial: &TraySnapshot) -> tauri::Result<()> {
    let menu = build_tray_menu(app, initial)?;
    let icon = render_tray_icon(
        initial.light_taskbar,
        initial.healthy,
        initial.shown_needs_you,
        initial.git_problem.is_some(),
    );
    TrayIconBuilder::with_id(TRAY_ID)
        .icon(icon)
        .tooltip(&initial.tooltip)
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| {
            crate::handle_tray_menu_event(app, event.id().as_ref());
        })
        .on_tray_icon_event(|tray, event| {
            let app = tray.app_handle();
            match event {
                TrayIconEvent::Click {
                    button: MouseButton::Left,
                    button_state: MouseButtonState::Up,
                    ..
                } => crate::main_window::toggle_main_window(app),
                TrayIconEvent::Click {
                    button: MouseButton::Right,
                    button_state: MouseButtonState::Down,
                    ..
                } => crate::refresh_tray_needs_you(app),
                _ => {}
            }
        })
        .build(app)?;
    Ok(())
}

pub fn update_tray(app: &AppHandle, snapshot: &TraySnapshot) {
    let Some(tray) = app.tray_by_id(TRAY_ID) else { return };
    let icon = render_tray_icon(
        snapshot.light_taskbar,
        snapshot.healthy,
        snapshot.shown_needs_you,
        snapshot.git_problem.is_some(),
    );
    let _ = tray.set_icon(Some(icon));
    let _ = tray.set_tooltip(Some(&snapshot.tooltip));
    if let Ok(menu) = build_tray_menu(app, snapshot) {
        let _ = tray.set_menu(Some(menu));
    }
}

pub fn build_tray_menu(app: &AppHandle, s: &TraySnapshot) -> tauri::Result<Menu<Wry>> {
    let mut b = MenuBuilder::new(app);

    if s.show_needs_you_in_menu && !s.needs_you_items.is_empty() {
        let head = MenuItemBuilder::with_id("needs-you-header", "Needs you")
            .enabled(false)
            .build(app)?;
        b = b.item(&head);
        for item in s.needs_you_items.iter().take(10) {
            let why = MenuText::needs_you_why(&item.why, item.stalled.as_deref());
            let title = MenuText::needs_you_item(&item.id, &item.title, &why, 48);
            let row = MenuItemBuilder::with_id(format!("needs-you:{}", item.id), title).build(app)?;
            b = b.item(&row);
        }
        let all_title = if s.needs_you_items.len() > 10 {
            format!("Show all {} on Home", s.needs_you_items.len())
        } else {
            "Show all on Home".to_string()
        };
        let all = MenuItemBuilder::with_id("open-home", all_title).build(app)?;
        b = b.item(&all).separator();
    }

    let mut open_builder = MenuItemBuilder::with_id("open-main", "Open AI Task Tracking");
    if let Some(accel) = s.open_accelerator.as_deref() {
        open_builder = open_builder.accelerator(accel);
    }
    let open = open_builder.build(app)?;
    let new_issue = MenuItemBuilder::with_id("new-issue", "New Issue").build(app)?;
    let capture = MenuItemBuilder::with_id("quick-capture", "Quick Capture…").build(app)?;

    let status = MenuItemBuilder::with_id("engine-status", &s.status_line)
        .enabled(false)
        .build(app)?;
    let backup = MenuItemBuilder::with_id("backup-status", &s.backup_line)
        .enabled(false)
        .build(app)?;
    let backup_now = MenuItemBuilder::with_id("backup-now", "Back Up Now").build(app)?;

    let settings = MenuItemBuilder::with_id("settings", "Settings…").build(app)?;
    let help = MenuItemBuilder::with_id("help", "Help").build(app)?;
    let login = CheckMenuItemBuilder::with_id("launch-at-login", "Launch at Login")
        .checked(s.launch_at_login)
        .build(app)?;

    let quit = MenuItemBuilder::with_id("quit", "Quit AI Task Tracking").build(app)?;

    b.item(&open)
        .item(&new_issue)
        .item(&capture)
        .separator()
        .item(&status)
        .item(&backup)
        .item(&backup_now)
        .separator()
        .item(&settings)
        .item(&help)
        .item(&login)
        .separator()
        .item(&quit)
        .build()
}

// Renders a 32x32 RGBA tray icon: taskbar-matched glyph, offline dim, count badge, git error dot.
pub fn render_tray_icon(
    light_taskbar: bool,
    healthy: bool,
    needs_you: usize,
    git_problem: bool,
) -> Image<'static> {
    let mut rgba = decode_base_icon(if light_taskbar { TRAY_DARK_PNG } else { TRAY_LIGHT_PNG });

    if !healthy {
        for chunk in rgba.chunks_exact_mut(4) {
            chunk[3] = ((chunk[3] as u16 * 45) / 100) as u8;
        }
    }

    if healthy && needs_you > 0 {
        draw_count_badge(&mut rgba, needs_you);
    }

    if git_problem {
        draw_git_dot(&mut rgba);
    }

    Image::new_owned(rgba, ICON_SIZE as u32, ICON_SIZE as u32)
}

fn decode_base_icon(bytes: &[u8]) -> Vec<u8> {
    let decoder = png::Decoder::new(bytes);
    if let Ok(mut reader) = decoder.read_info() {
        let mut buf = vec![0; reader.output_buffer_size()];
        if let Ok(info) = reader.next_frame(&mut buf) {
            if info.width == ICON_SIZE as u32 && info.height == ICON_SIZE as u32 && info.color_type == png::ColorType::Rgba {
                buf.truncate(info.buffer_size());
                return buf;
            }
        }
    }
    vec![0u8; ICON_SIZE * ICON_SIZE * 4]
}

fn set_px(buf: &mut [u8], x: i32, y: i32, color: [u8; 4]) {
    if !(0..ICON_SIZE as i32).contains(&x) || !(0..ICON_SIZE as i32).contains(&y) {
        return;
    }
    let idx = ((y as usize) * ICON_SIZE + (x as usize)) * 4;
    buf[idx..idx + 4].copy_from_slice(&color);
}

fn draw_git_dot(buf: &mut [u8]) {
    // Top-right 7x7 orange indicator dot (#F2994A) with dark 1px outline.
    let cx = 27i32;
    let cy = 4i32;
    for dy in -4..=4 {
        for dx in -4..=4 {
            let d2 = dx * dx + dy * dy;
            if d2 <= 9 {
                set_px(buf, cx + dx, cy + dy, [0xf2, 0x99, 0x4a, 0xff]);
            } else if d2 <= 16 {
                set_px(buf, cx + dx, cy + dy, [0x14, 0x16, 0x19, 0xff]);
            }
        }
    }
}

fn draw_count_badge(buf: &mut [u8], count: usize) {
    let wide = count > 9;
    let bx0 = if wide { 15i32 } else { 19i32 };
    let by0 = 18i32;
    let bx1 = 31i32;
    let by1 = 31i32;
    let bg = [0x99, 0xc6, 0xad, 0xff];
    let border = [0x14, 0x16, 0x19, 0xff];
    let fg = [0x14, 0x16, 0x19, 0xff];

    for y in (by0 - 1)..=(by1 + 1) {
        for x in (bx0 - 1)..=(bx1 + 1) {
            let in_box = x >= bx0 && x <= bx1 && y >= by0 && y <= by1;
            let corner = (x == bx0 || x == bx1) && (y == by0 || y == by1);
            if in_box && !corner {
                set_px(buf, x, y, bg);
            } else if (x >= bx0 - 1 && x <= bx1 + 1 && y >= by0 - 1 && y <= by1 + 1)
                && !((x == bx0 - 1 || x == bx1 + 1) && (y == by0 - 1 || y == by1 + 1))
            {
                set_px(buf, x, y, border);
            }
        }
    }

    if wide {
        draw_glyph(buf, 18, 21, '9', fg);
        draw_glyph(buf, 24, 21, '+', fg);
    } else {
        let ch = char::from_digit(count as u32, 10).unwrap_or('9');
        draw_glyph(buf, 23, 21, ch, fg);
    }
}

// 4x7 pixel glyphs for crisp 32x32 badge digits (`1`-`9` and `+`).
fn draw_glyph(buf: &mut [u8], ox: i32, oy: i32, ch: char, color: [u8; 4]) {
    let rows: [&str; 7] = match ch {
        '1' => ["..#.", ".##.", "..#.", "..#.", "..#.", "..#.", ".###"],
        '2' => [".##.", "#..#", "...#", "..#.", ".#..", "#...", "####"],
        '3' => ["###.", "...#", "...#", ".##.", "...#", "...#", "###."],
        '4' => ["#..#", "#..#", "#..#", "####", "...#", "...#", "...#"],
        '5' => ["####", "#...", "###.", "...#", "...#", "#..#", ".##."],
        '6' => [".##.", "#...", "###.", "#..#", "#..#", "#..#", ".##."],
        '7' => ["####", "...#", "..#.", "..#.", ".#..", ".#..", ".#.."],
        '8' => [".##.", "#..#", "#..#", ".##.", "#..#", "#..#", ".##."],
        '9' => [".##.", "#..#", "#..#", ".###", "...#", "...#", ".##."],
        '+' => ["....", ".#..", ".#..", "###.", ".#..", ".#..", "...."],
        _ => ["...."; 7],
    };
    for (dy, row) in rows.iter().enumerate() {
        for (dx, b) in row.bytes().enumerate() {
            if b == b'#' {
                set_px(buf, ox + dx as i32, oy + dy as i32, color);
            }
        }
    }
}
