use crate::{window, AppState};
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{
    AppHandle, Emitter, Manager, PhysicalPosition, PhysicalSize, WebviewUrl, WebviewWindow,
    WebviewWindowBuilder,
};

pub const TRAY_MENU_LABEL: &str = "tray-menu";
const TRAY_MENU_WIDTH: f64 = 228.0;
const TRAY_MENU_HEIGHT: f64 = 296.0;

fn last_shown_slot() -> &'static Mutex<Option<Instant>> {
    static LAST_SHOWN: OnceLock<Mutex<Option<Instant>>> = OnceLock::new();
    LAST_SHOWN.get_or_init(|| Mutex::new(None))
}

fn last_blur_hidden_slot() -> &'static Mutex<Option<Instant>> {
    static LAST_BLUR_HIDDEN: OnceLock<Mutex<Option<Instant>>> = OnceLock::new();
    LAST_BLUR_HIDDEN.get_or_init(|| Mutex::new(None))
}

fn mark_tray_menu_shown() {
    if let Ok(mut guard) = last_shown_slot().lock() {
        *guard = Some(Instant::now());
    }
}

pub fn mark_tray_menu_hidden_by_blur() {
    if let Ok(mut guard) = last_blur_hidden_slot().lock() {
        *guard = Some(Instant::now());
    }
}

fn should_suppress_reopen_after_blur() -> bool {
    if let Ok(mut guard) = last_blur_hidden_slot().lock() {
        if let Some(ts) = *guard {
            if ts.elapsed() < Duration::from_millis(240) {
                *guard = None;
                return true;
            }
        }
    }
    false
}

pub fn should_ignore_tray_menu_blur() -> bool {
    if let Ok(guard) = last_shown_slot().lock() {
        if let Some(ts) = *guard {
            return ts.elapsed() < Duration::from_millis(140);
        }
    }
    false
}

pub fn ensure_tray_menu_window(app: &AppHandle) -> Result<WebviewWindow, String> {
    if let Some(win) = app.get_webview_window(TRAY_MENU_LABEL) {
        return Ok(win);
    }

    let win = WebviewWindowBuilder::new(
        app,
        TRAY_MENU_LABEL,
        WebviewUrl::App("tray-menu.html".into()),
    )
    .title("Enjo Music Tray Menu")
    .inner_size(TRAY_MENU_WIDTH, TRAY_MENU_HEIGHT)
    .resizable(false)
    .maximizable(false)
    .minimizable(false)
    .decorations(false)
    .transparent(true)
    .shadow(false)
    .always_on_top(true)
    .skip_taskbar(true)
    .visible(false)
    .build()
    .map_err(|e| e.to_string())?;

    window::disable_window_border(&win);
    Ok(win)
}

pub fn hide_tray_menu(app: &AppHandle) {
    if let Some(win) = app.get_webview_window(TRAY_MENU_LABEL) {
        if win.is_visible().unwrap_or(false) {
            let _ = win.hide();
        }
    }
}

fn compute_tray_menu_bounds(
    app: &AppHandle,
    click_pos: PhysicalPosition<f64>,
) -> (PhysicalPosition<i32>, PhysicalSize<u32>) {
    let cx = click_pos.x.round() as i32;
    let cy = click_pos.y.round() as i32;

    let monitor = app
        .available_monitors()
        .ok()
        .and_then(|list| {
            list.into_iter().find(|m| {
                let p = m.position();
                let s = m.size();
                cx >= p.x
                    && cx < p.x + s.width as i32
                    && cy >= p.y
                    && cy < p.y + s.height as i32
            })
        })
        .or_else(|| app.primary_monitor().ok().flatten());

    if let Some(m) = monitor {
        let scale = m.scale_factor();
        let m_pos = m.position();
        let m_size = m.size();

        let pw = (TRAY_MENU_WIDTH * scale).round().max(1.0) as i32;
        let ph = (TRAY_MENU_HEIGHT * scale).round().max(1.0) as i32;
        let edge_pad = (4.0 * scale).round() as i32;

        let min_x = m_pos.x + edge_pad;
        let max_x = (m_pos.x + m_size.width as i32 - pw - edge_pad).max(min_x);
        let x = (cx - pw / 2).clamp(min_x, max_x);

        let min_y = m_pos.y + edge_pad;
        let max_y = (m_pos.y + m_size.height as i32 - ph - edge_pad).max(min_y);

        // Prefer opening cleanly above the cursor / bottom taskbar; fall back below if near top edge.
        let above_y = cy - ph - (4.0 * scale).round() as i32;
        let preferred_y = if above_y >= min_y {
            above_y
        } else {
            cy + (4.0 * scale).round() as i32
        };
        let y = preferred_y.clamp(min_y, max_y);

        (
            PhysicalPosition::new(x, y),
            PhysicalSize::new(pw as u32, ph as u32),
        )
    } else {
        let pw = TRAY_MENU_WIDTH.round() as u32;
        let ph = TRAY_MENU_HEIGHT.round() as u32;
        (
            PhysicalPosition::new((cx - pw as i32 / 2).max(0), (cy - ph as i32).max(0)),
            PhysicalSize::new(pw, ph),
        )
    }
}

pub fn show_tray_menu_at(app: &AppHandle, click_pos: PhysicalPosition<f64>) {
    let win = match ensure_tray_menu_window(app) {
        Ok(w) => w,
        Err(_) => return,
    };

    if win.is_visible().unwrap_or(false) {
        let _ = win.hide();
        return;
    }

    // On Windows, right mouse-down on the tray icon blurs & hides the menu before right mouse-up fires.
    // Suppress immediate reopen so right-clicking an open menu cleanly toggles it closed.
    if should_suppress_reopen_after_blur() {
        return;
    }

    let (pos, size) = compute_tray_menu_bounds(app, click_pos);
    let _ = win.set_position(pos);
    let _ = win.set_size(size);
    let _ = win.set_always_on_top(true);
    window::disable_window_border(&win);

    if let Some(state) = app.try_state::<AppState>() {
        let mut payload = state
            .latest_tray_payload
            .lock()
            .ok()
            .and_then(|guard| {
                if guard.as_object().map(|m| !m.is_empty()).unwrap_or(false) {
                    Some(guard.clone())
                } else {
                    None
                }
            })
            .unwrap_or_else(|| serde_json::json!({}));

        // Ensure theme & accent are always populated and fresh on auto mode
        if let Some(obj) = payload.as_object_mut() {
            let theme = state.settings.get_string("common.theme", "auto");
            if !obj.contains_key("resolvedTheme") || theme == "auto" {
                let is_dark = match theme.as_str() {
                    "light" => false,
                    "dark" => true,
                    _ => win
                        .theme()
                        .map(|t| matches!(t, tauri::Theme::Dark))
                        .unwrap_or(true),
                };
                obj.insert(
                    "resolvedTheme".to_string(),
                    serde_json::Value::String(if is_dark { "dark" } else { "light" }.to_string()),
                );
            }
            if !obj.contains_key("accentColor") {
                obj.insert(
                    "accentColor".to_string(),
                    serde_json::Value::String(state.settings.get_string("common.accentColor", "")),
                );
            }
        }

        let _ = app.emit_to(TRAY_MENU_LABEL, "lx://tray-menu-sync", &payload);
    }

    mark_tray_menu_shown();
    let _ = win.show();
    let _ = win.set_focus();
}

pub fn setup_tray(app: &AppHandle) -> Result<(), String> {
    let mut builder = TrayIconBuilder::with_id("main-tray")
        .tooltip("Enjo Music")
        .show_menu_on_left_click(false)
        .on_tray_icon_event(|tray, event| {
            let app = tray.app_handle();
            match event {
                TrayIconEvent::Click {
                    button: MouseButton::Left,
                    button_state: MouseButtonState::Up,
                    ..
                } => {
                    hide_tray_menu(app);
                    show_main_window(app);
                }
                TrayIconEvent::Click {
                    button: MouseButton::Right,
                    button_state: MouseButtonState::Up,
                    position,
                    ..
                } => {
                    show_tray_menu_at(app, position);
                }
                _ => {}
            }
        });

    if let Some(icon) = app.default_window_icon() {
        builder = builder.icon(icon.clone());
    }

    builder.build(app).map_err(|e| e.to_string())?;
    Ok(())
}

pub fn show_main_window(app: &AppHandle) {
    if let Some(win) = app.get_webview_window("main") {
        let _ = win.unminimize();
        let _ = win.show();
        let _ = win.emit("lx://main-interface-suspended", false);
        let _ = win.set_focus();
    }
}

pub fn quit_app(app: &AppHandle) {
    hide_tray_menu(app);
    if let Some(state) = app.try_state::<AppState>() {
        window::flush_desktop_lyric_bounds(app, &state.lyric_runtime, &state.settings);
        state.lyric_runtime.stop_hover_monitor();
        state.downloader.pause_all();
        let _ = state.db.pause_unfinished_downloads();
        state.open_api.signal_shutdown_nonblocking();
    }
    app.exit(0);
}
