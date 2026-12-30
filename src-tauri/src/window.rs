use crate::store::SettingsStore;
use serde_json::json;
use std::sync::atomic::{AtomicBool, AtomicU64, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tauri::{
    AppHandle, Emitter, LogicalSize, Manager, PhysicalPosition, WebviewUrl, WebviewWindow,
    WebviewWindowBuilder,
};

const DEFAULT_LYRIC_WIDTH: f64 = 840.0;
const DEFAULT_LYRIC_HEIGHT: f64 = 168.0;
const MIN_LYRIC_WIDTH: f64 = 440.0;
const MIN_LYRIC_HEIGHT: f64 = 112.0;

#[derive(Debug, Clone, Copy)]
pub struct LogicalRect {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
}

#[derive(Debug, Clone, Copy)]
pub struct SavedLyricBounds {
    pub x: i32,
    pub y: i32,
    pub width: f64,
    pub height: f64,
}

pub struct DesktopLyricRuntime {
    lifecycle_lock: Mutex<()>,
    bounds_save_lock: Mutex<()>,
    restoring_guard: AtomicUsize,
    pending_bounds: Mutex<Option<SavedLyricBounds>>,
    bounds_save_seq: AtomicU64,
    locked: AtomicBool,
    locked_hovered: AtomicBool,
    paused_hidden: AtomicBool,
    monitor_gen: AtomicU64,
    unlock_rect_logical: Mutex<Option<LogicalRect>>,
    suppress_hover_until: Mutex<Option<Instant>>,
    monitor_state_lock: Mutex<()>,
}

impl DesktopLyricRuntime {
    pub fn new() -> Self {
        Self {
            lifecycle_lock: Mutex::new(()),
            bounds_save_lock: Mutex::new(()),
            restoring_guard: AtomicUsize::new(0),
            pending_bounds: Mutex::new(None),
            bounds_save_seq: AtomicU64::new(0),
            locked: AtomicBool::new(false),
            locked_hovered: AtomicBool::new(false),
            paused_hidden: AtomicBool::new(false),
            monitor_gen: AtomicU64::new(0),
            unlock_rect_logical: Mutex::new(None),
            suppress_hover_until: Mutex::new(None),
            monitor_state_lock: Mutex::new(()),
        }
    }

    pub fn is_paused_hidden(&self) -> bool {
        self.paused_hidden.load(Ordering::SeqCst)
    }

    pub fn set_paused_hidden(&self, hidden: bool) {
        self.paused_hidden.store(hidden, Ordering::SeqCst);
    }

    pub fn clear_paused_hidden(&self) {
        self.paused_hidden.store(false, Ordering::SeqCst);
    }

    pub fn is_restoring_bounds(&self) -> bool {
        self.restoring_guard.load(Ordering::SeqCst) > 0
    }

    fn begin_bounds_restore(self: &Arc<Self>, duration: Duration) {
        self.restoring_guard.fetch_add(1, Ordering::SeqCst);
        let rt = self.clone();
        tauri::async_runtime::spawn(async move {
            tokio::time::sleep(duration).await;
            rt.restoring_guard.fetch_sub(1, Ordering::SeqCst);
        });
    }

    pub fn set_unlock_zone(&self, x: f64, y: f64, width: f64, height: f64) {
        if width > 10.0 && height > 10.0 && x.is_finite() && y.is_finite() && width.is_finite() && height.is_finite() {
            if let Ok(mut guard) = self.unlock_rect_logical.lock() {
                *guard = Some(LogicalRect {
                    x,
                    y,
                    width,
                    height,
                });
            }
        }
    }

    pub fn is_locked_hovered(&self) -> bool {
        self.locked.load(Ordering::SeqCst) && self.locked_hovered.load(Ordering::SeqCst)
    }

    pub fn stop_hover_monitor(&self) {
        let _guard = self
            .monitor_state_lock
            .lock()
            .unwrap_or_else(|e| e.into_inner());
        self.monitor_gen.fetch_add(1, Ordering::SeqCst);
        self.locked_hovered.store(false, Ordering::SeqCst);
    }

    pub fn is_locked(&self) -> bool {
        self.locked.load(Ordering::SeqCst)
    }

    fn set_suppress_hover(&self, duration: Duration) {
        if let Ok(mut guard) = self.suppress_hover_until.lock() {
            *guard = Some(Instant::now() + duration);
        }
    }

    fn is_hover_suppressed(&self) -> bool {
        if let Ok(guard) = self.suppress_hover_until.lock() {
            if let Some(until) = *guard {
                return Instant::now() < until;
            }
        }
        false
    }
}

// ==================== Windows Native DWM Border Removal ====================

#[cfg(target_os = "windows")]
mod win32_native {
    use std::ffi::c_void;

    #[repr(C)]
    struct DisplayDevice { size: u32, name: [u16; 32], description: [u16; 128], flags: u32, id: [u16; 128], key: [u16; 128] }
    #[link(name = "user32")]
    extern "system" { fn EnumDisplayDevicesW(device: *const u16, index: u32, display: *mut DisplayDevice, flags: u32) -> i32; }

    pub fn requires_balanced_graphics() -> Option<bool> {
        let mut found = false;
        for index in 0..32 {
            let mut display: DisplayDevice = unsafe { std::mem::zeroed() };
            display.size = std::mem::size_of::<DisplayDevice>() as u32;
            if unsafe { EnumDisplayDevicesW(std::ptr::null(), index, &mut display, 0) } == 0 { break; }
            if display.flags & 1 == 0 { continue; }
            found = true;
            let end = display.description.iter().position(|c| *c == 0).unwrap_or(display.description.len());
            let name = String::from_utf16_lossy(&display.description[..end]).to_lowercase();
            if (name.contains("intel") && (name.contains("uhd") || name.contains("hd graphics") || name.contains("iris")))
                || name.contains("microsoft basic") || name.contains("virtual display") || name.contains("software") {
                return Some(true);
            }
        }
        found.then_some(false)
    }

    const DWMWA_USE_IMMERSIVE_DARK_MODE: u32 = 20;
    const DWMWA_BORDER_COLOR: u32 = 34;
    const DWMWA_COLOR_NONE: u32 = 0xFFFFFFFE;

    #[repr(C)]
    struct Margins {
        cx_left_width: i32,
        cx_right_width: i32,
        cy_top_height: i32,
        cy_bottom_height: i32,
    }

    #[link(name = "dwmapi")]
    extern "system" {
        fn DwmSetWindowAttribute(
            hwnd: *mut c_void,
            dw_attribute: u32,
            pv_attribute: *const c_void,
            cb_attribute: u32,
        ) -> i32;
        fn DwmExtendFrameIntoClientArea(hwnd: *mut c_void, p_mar_inset: *const Margins) -> i32;
    }

    pub fn disable_border(hwnd: *mut c_void) {
        let color_none: u32 = DWMWA_COLOR_NONE;
        unsafe {
            let _ = DwmSetWindowAttribute(
                hwnd,
                DWMWA_BORDER_COLOR,
                &color_none as *const u32 as *const c_void,
                std::mem::size_of::<u32>() as u32,
            );
        }
    }

    pub fn set_immersive_dark_mode(hwnd: *mut c_void, is_dark: bool) {
        let dark_val: u32 = if is_dark { 1 } else { 0 };
        unsafe {
            let _ = DwmSetWindowAttribute(
                hwnd,
                DWMWA_USE_IMMERSIVE_DARK_MODE,
                &dark_val as *const u32 as *const c_void,
                std::mem::size_of::<u32>() as u32,
            );
        }
    }

    pub fn extend_frame_into_client_area(hwnd: *mut c_void) {
        let margins = Margins {
            cx_left_width: -1,
            cx_right_width: -1,
            cy_top_height: -1,
            cy_bottom_height: -1,
        };
        unsafe {
            let _ = DwmExtendFrameIntoClientArea(hwnd, &margins);
        }
    }

    // Native HKCU Run Registry FFI for Launch-at-Login (zero external crates, no console flash)
    type Hkey = *mut c_void;
    const HKEY_CURRENT_USER: Hkey = 0x80000001usize as Hkey;
    const KEY_READ: u32 = 0x0002_0019;
    const KEY_SET_VALUE: u32 = 0x0002;
    const REG_SZ: u32 = 1;
    const ERROR_SUCCESS: i32 = 0;
    const ERROR_FILE_NOT_FOUND: i32 = 2;
    const RUN_SUBKEY: &str = "Software\\Microsoft\\Windows\\CurrentVersion\\Run";
    const APP_REG_NAME: &str = "Enjo Music";
    const LEGACY_APP_REG_NAMES: &[&str] = &["Enjo", "LXMusicTauri"];

    struct RegKeyGuard(Hkey);
    impl Drop for RegKeyGuard {
        fn drop(&mut self) {
            if !self.0.is_null() {
                unsafe {
                    let _ = RegCloseKey(self.0);
                }
            }
        }
    }

    #[link(name = "advapi32")]
    extern "system" {
        fn RegCreateKeyExW(
            hkey: Hkey,
            lp_sub_key: *const u16,
            reserved: u32,
            lp_class: *const u16,
            dw_options: u32,
            sam_desired: u32,
            lp_security_attributes: *const c_void,
            phk_result: *mut Hkey,
            lpdw_disposition: *mut u32,
        ) -> i32;
        fn RegOpenKeyExW(
            hkey: Hkey,
            lp_sub_key: *const u16,
            ul_options: u32,
            sam_desired: u32,
            phk_result: *mut Hkey,
        ) -> i32;
        fn RegSetValueExW(
            hkey: Hkey,
            lp_value_name: *const u16,
            reserved: u32,
            dw_type: u32,
            lp_data: *const u8,
            cb_data: u32,
        ) -> i32;
        fn RegDeleteValueW(hkey: Hkey, lp_value_name: *const u16) -> i32;
        fn RegQueryValueExW(
            hkey: Hkey,
            lp_value_name: *const u16,
            lp_reserved: *mut u32,
            lp_type: *mut u32,
            lp_data: *mut u8,
            lpcb_data: *mut u32,
        ) -> i32;
        fn RegCloseKey(hkey: Hkey) -> i32;
    }

    fn to_wide_null(s: &str) -> Vec<u16> {
        s.encode_utf16().chain(std::iter::once(0)).collect()
    }

    pub fn set_launch_at_login(enable: bool) -> Result<(), String> {
        let subkey = to_wide_null(RUN_SUBKEY);
        let name = to_wide_null(APP_REG_NAME);
        let legacy_names: Vec<Vec<u16>> = LEGACY_APP_REG_NAMES
            .iter()
            .map(|n| to_wide_null(n))
            .collect();

        if enable {
            let exe_path = std::env::current_exe()
                .map_err(|e| format!("无法获取程序路径: {}", e))?;
            let command = format!("\"{}\"", exe_path.to_string_lossy());
            let wide_val = to_wide_null(&command);
            let byte_len = (wide_val.len() * std::mem::size_of::<u16>()) as u32;

            let mut hkey: Hkey = std::ptr::null_mut();
            let create_status = unsafe {
                RegCreateKeyExW(
                    HKEY_CURRENT_USER,
                    subkey.as_ptr(),
                    0,
                    std::ptr::null(),
                    0,
                    KEY_SET_VALUE,
                    std::ptr::null(),
                    &mut hkey,
                    std::ptr::null_mut(),
                )
            };
            if create_status != ERROR_SUCCESS {
                return Err(format!("无法打开或创建开机自启注册表项 (code {})", create_status));
            }
            let _guard = RegKeyGuard(hkey);
            let status = unsafe {
                RegSetValueExW(
                    hkey,
                    name.as_ptr(),
                    0,
                    REG_SZ,
                    wide_val.as_ptr() as *const u8,
                    byte_len,
                )
            };
            if status == ERROR_SUCCESS {
                // Clean up legacy registry entries so startup list doesn't show duplicates
                unsafe {
                    for legacy in &legacy_names {
                        let _ = RegDeleteValueW(hkey, legacy.as_ptr());
                    }
                }
                Ok(())
            } else {
                Err(format!("写入开机自启失败 (code {})", status))
            }
        } else {
            let mut hkey: Hkey = std::ptr::null_mut();
            let open_status = unsafe {
                RegOpenKeyExW(
                    HKEY_CURRENT_USER,
                    subkey.as_ptr(),
                    0,
                    KEY_SET_VALUE,
                    &mut hkey,
                )
            };
            if open_status == ERROR_FILE_NOT_FOUND {
                return Ok(());
            }
            if open_status != ERROR_SUCCESS {
                return Err(format!("无法打开开机自启注册表项 (code {})", open_status));
            }
            let _guard = RegKeyGuard(hkey);
            let mut first_err: Option<i32> = None;
            let status = unsafe { RegDeleteValueW(hkey, name.as_ptr()) };
            if status != ERROR_SUCCESS && status != ERROR_FILE_NOT_FOUND {
                first_err = Some(status);
            }
            for legacy in &legacy_names {
                let legacy_status = unsafe { RegDeleteValueW(hkey, legacy.as_ptr()) };
                if legacy_status != ERROR_SUCCESS && legacy_status != ERROR_FILE_NOT_FOUND && first_err.is_none() {
                    first_err = Some(legacy_status);
                }
            }
            if let Some(err_code) = first_err {
                Err(format!("移除开机自启失败 (code {})", err_code))
            } else {
                Ok(())
            }
        }
    }

    pub fn get_launch_at_login() -> bool {
        let subkey = to_wide_null(RUN_SUBKEY);
        let name = to_wide_null(APP_REG_NAME);
        let legacy_names: Vec<Vec<u16>> = LEGACY_APP_REG_NAMES
            .iter()
            .map(|n| to_wide_null(n))
            .collect();
        let mut hkey: Hkey = std::ptr::null_mut();
        let open_status = unsafe {
            RegOpenKeyExW(HKEY_CURRENT_USER, subkey.as_ptr(), 0, KEY_READ, &mut hkey)
        };
        if open_status != ERROR_SUCCESS {
            return false;
        }
        let _guard = RegKeyGuard(hkey);
        let mut candidates = vec![name.as_ptr()];
        for legacy in &legacy_names {
            candidates.push(legacy.as_ptr());
        }
        for candidate in candidates {
            let mut data_len: u32 = 0;
            let query_status = unsafe {
                RegQueryValueExW(
                    hkey,
                    candidate,
                    std::ptr::null_mut(),
                    std::ptr::null_mut(),
                    std::ptr::null_mut(),
                    &mut data_len,
                )
            };
            if query_status == ERROR_SUCCESS && data_len > 2 {
                return true;
            }
        }
        false
    }

    // Native Windows Single-Instance Mutex + existing main window activation (zero external crates)
    const ERROR_ALREADY_EXISTS: u32 = 183;
    const SW_SHOW: i32 = 5;
    const SW_RESTORE: i32 = 9;
    const SINGLE_INSTANCE_MUTEX: &str = "Local\\cn.toside.music.desktop.tauri.single_instance";
    const MAIN_WINDOW_TITLE: &str = "Enjo Music";

    #[link(name = "kernel32")]
    extern "system" {
        fn CreateMutexW(
            lp_mutex_attributes: *const c_void,
            b_initial_owner: i32,
            lp_name: *const u16,
        ) -> *mut c_void;
        fn GetLastError() -> u32;
        fn CloseHandle(h_object: *mut c_void) -> i32;
    }

    #[link(name = "user32")]
    extern "system" {
        fn FindWindowW(lp_class_name: *const u16, lp_window_name: *const u16) -> *mut c_void;
        fn IsIconic(hwnd: *mut c_void) -> i32;
        fn ShowWindow(hwnd: *mut c_void, n_cmd_show: i32) -> i32;
        fn SetForegroundWindow(hwnd: *mut c_void) -> i32;
    }

    pub struct NativeInstanceGuard(*mut c_void);

    unsafe impl Send for NativeInstanceGuard {}
    unsafe impl Sync for NativeInstanceGuard {}

    impl Drop for NativeInstanceGuard {
        fn drop(&mut self) {
            if !self.0.is_null() {
                unsafe {
                    let _ = CloseHandle(self.0);
                }
            }
        }
    }

    pub fn acquire_single_instance() -> Option<NativeInstanceGuard> {
        let isolated_mutex_name = if cfg!(debug_assertions) {
            std::env::var("ENJO_MUSIC_INSTANCE_SUFFIX")
                .ok()
                .filter(|suffix| !suffix.trim().is_empty())
                .map(|suffix| format!("{}.{}", SINGLE_INSTANCE_MUTEX, suffix))
        } else {
            None
        };
        let mutex_name = to_wide_null(
            isolated_mutex_name
                .as_deref()
                .unwrap_or(SINGLE_INSTANCE_MUTEX),
        );
        let handle = unsafe { CreateMutexW(std::ptr::null(), 1, mutex_name.as_ptr()) };
        if handle.is_null() {
            // Fail open if OS refuses mutex creation so app can still start
            return Some(NativeInstanceGuard(std::ptr::null_mut()));
        }
        let err = unsafe { GetLastError() };
        if err == ERROR_ALREADY_EXISTS {
            unsafe {
                let _ = CloseHandle(handle);
            }
            let title = to_wide_null(MAIN_WINDOW_TITLE);
            let hwnd = unsafe { FindWindowW(std::ptr::null(), title.as_ptr()) };
            if !hwnd.is_null() {
                unsafe {
                    let _ = ShowWindow(hwnd, SW_SHOW);
                    if IsIconic(hwnd) != 0 {
                        let _ = ShowWindow(hwnd, SW_RESTORE);
                    }
                    let _ = SetForegroundWindow(hwnd);
                }
            }
            return None;
        }
        Some(NativeInstanceGuard(handle))
    }
}

pub struct SingleInstanceGuard {
    #[cfg(target_os = "windows")]
    _native: win32_native::NativeInstanceGuard,
}

pub fn requires_balanced_graphics() -> Option<bool> {
    #[cfg(target_os = "windows")] { win32_native::requires_balanced_graphics() }
    #[cfg(not(target_os = "windows"))] { None }
}

/// Acquires the process single-instance lock. Returns `None` if another instance is already running
/// (after focusing its main window).
pub fn acquire_single_instance() -> Option<SingleInstanceGuard> {
    #[cfg(target_os = "windows")]
    {
        win32_native::acquire_single_instance().map(|native| SingleInstanceGuard { _native: native })
    }
    #[cfg(not(target_os = "windows"))]
    {
        Some(SingleInstanceGuard {})
    }
}

pub fn is_desktop_lyric_visible(app: &AppHandle) -> bool {
    app.get_webview_window("desktop-lyric")
        .and_then(|w| w.is_visible().ok())
        .unwrap_or(false)
}

/// Logical "open" state of desktop lyric: visible OR temporarily hidden due to `hideOnPause`.
pub fn is_desktop_lyric_active(app: &AppHandle, runtime: &DesktopLyricRuntime) -> bool {
    is_desktop_lyric_visible(app) || runtime.is_paused_hidden()
}

/// Temporarily hides or restores the desktop lyric window when `desktopLyric.hideOnPause` is enabled,
/// without mutating the user's `desktopLyric.enable` toggle.
pub fn set_desktop_lyric_pause_hidden(
    app: &AppHandle,
    runtime: &Arc<DesktopLyricRuntime>,
    settings: &Arc<SettingsStore>,
    hide: bool,
) {
    let _guard = runtime
        .lifecycle_lock
        .lock()
        .unwrap_or_else(|e| e.into_inner());
    let enabled = settings.get_bool("desktopLyric.enable", false);
    if !enabled {
        runtime.paused_hidden.store(false, Ordering::SeqCst);
        return;
    }

    if hide {
        match app.get_webview_window("desktop-lyric") {
            Some(win) if win.is_visible().unwrap_or(false) => {
                if win.hide().is_ok() {
                    runtime.paused_hidden.store(true, Ordering::SeqCst);
                }
            }
            Some(_) => {}
            None => {
                // Preserve the logical hidden state so resume can recreate a missing window.
                runtime.paused_hidden.store(true, Ordering::SeqCst);
            }
        }
    } else if runtime.paused_hidden.swap(false, Ordering::SeqCst) {
        let always_on_top = settings.get_bool("desktopLyric.isAlwaysOnTop", true);
        let locked = settings.get_bool("desktopLyric.isLock", false);
        if let Some(win) = app.get_webview_window("desktop-lyric") {
            let _ = win.set_always_on_top(always_on_top);
            let _ = win.set_resizable(!locked);
            let _ = win.set_ignore_cursor_events(locked);
            disable_window_border(&win);
            let _ = win.show();
            if locked {
                start_locked_hover_monitor(app, runtime);
            }
        } else {
            let _ = toggle_desktop_lyric_window_locked(
                app,
                runtime,
                settings,
                true,
                always_on_top,
                locked,
            );
        }
    }
}

pub fn set_launch_at_login(enable: bool) -> Result<(), String> {
    #[cfg(target_os = "windows")]
    {
        win32_native::set_launch_at_login(enable)
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = enable;
        Ok(())
    }
}

pub fn get_launch_at_login() -> bool {
    #[cfg(target_os = "windows")]
    {
        win32_native::get_launch_at_login()
    }
    #[cfg(not(target_os = "windows"))]
    {
        false
    }
}

pub fn disable_window_border(window: &WebviewWindow) {
    #[cfg(target_os = "windows")]
    {
        if let Ok(hwnd) = window.hwnd() {
            win32_native::disable_border(hwnd.0);
        }
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = window;
    }
}

pub fn apply_window_vibrancy(window: &WebviewWindow, mode: &str, is_dark: bool) {
    #[cfg(target_os = "windows")]
    {
        // With `shadow: false` in tauri.conf.json, tao removes the 2px non-client inset
        // that DWM otherwise paints as a solid white frame in light mode. Extending the
        // DWM frame (-1 on all sides) restores native Windows 11 drop shadow and lets
        // Mica/Acrylic render behind the full-bleed transparent WebView2 client area.
        if let Ok(hwnd) = window.hwnd() {
            let raw_hwnd = hwnd.0;
            win32_native::extend_frame_into_client_area(raw_hwnd);
            win32_native::set_immersive_dark_mode(raw_hwnd, is_dark);
        }
        let _ = window_vibrancy::clear_mica(window);
        let _ = window_vibrancy::clear_acrylic(window);
        match mode {
            "mica" => {
                if window_vibrancy::apply_mica(window, Some(is_dark)).is_err() {
                    let tint = if is_dark {
                        (18, 18, 24, 185)
                    } else {
                        (245, 247, 252, 195)
                    };
                    let _ = window_vibrancy::apply_acrylic(window, Some(tint));
                }
            }
            "acrylic" => {
                let tint = if is_dark {
                    (18, 18, 24, 195)
                } else {
                    (246, 248, 252, 200)
                };
                let _ = window_vibrancy::apply_acrylic(window, Some(tint));
            }
            _ => {}
        }
        // Always disable the Windows 11 DWM 1px outer border while preserving native shadow
        disable_window_border(window);
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = (window, mode, is_dark);
    }
}

// ==================== Desktop Lyric Bounds & Multi-Monitor Clamping ====================

fn load_saved_bounds(settings: &SettingsStore) -> (Option<i32>, Option<i32>, f64, f64) {
    let x = settings.get_i32("desktopLyric.x");
    let y = settings.get_i32("desktopLyric.y");
    let width = settings
        .get_f64("desktopLyric.width", DEFAULT_LYRIC_WIDTH)
        .clamp(MIN_LYRIC_WIDTH, 2400.0);
    let height = settings
        .get_f64("desktopLyric.height", DEFAULT_LYRIC_HEIGHT)
        .clamp(MIN_LYRIC_HEIGHT, 640.0);
    (x, y, width, height)
}

fn saved_physical_size(logical_w: f64, logical_h: f64, source_scale: f64) -> (i32, i32) {
    let scale = source_scale.max(0.5);
    (
        (logical_w * scale).round() as i32,
        (logical_h * scale).round() as i32,
    )
}

#[derive(Clone, Copy)]
struct PhysicalRect {
    x: i32,
    y: i32,
    width: i32,
    height: i32,
}

fn physical_rect_overlap_area(saved: PhysicalRect, monitor: PhysicalRect) -> i64 {
    let x1 = saved.x.max(monitor.x);
    let y1 = saved.y.max(monitor.y);
    let x2 = (saved.x + saved.width).min(monitor.x + monitor.width);
    let y2 = (saved.y + saved.height).min(monitor.y + monitor.height);
    ((x2 - x1).max(0) as i64) * ((y2 - y1).max(0) as i64)
}

fn resolve_clamped_bounds(
    app: &AppHandle,
    saved_x: Option<i32>,
    saved_y: Option<i32>,
    logical_w: f64,
    logical_h: f64,
) -> (Option<PhysicalPosition<i32>>, LogicalSize<f64>) {
    let monitors = app.available_monitors().unwrap_or_default();
    let primary = app.primary_monitor().ok().flatten();

    if let (Some(sx), Some(sy)) = (saved_x, saved_y) {
        if sx > -10000 && sy > -10000 && sx < 30000 && sy < 30000 {
            // Saved coordinates are physical, while width/height are logical. Recover one
            // source scale from the monitor containing the saved origin, then use that same
            // physical rectangle when comparing overlap with every candidate monitor.
            let source_scale = monitors
                .iter()
                .find(|mon| {
                    let p = mon.position();
                    let s = mon.size();
                    sx >= p.x
                        && sx < p.x + s.width as i32
                        && sy >= p.y
                        && sy < p.y + s.height as i32
                })
                .map(|mon| mon.scale_factor())
                .or_else(|| primary.as_ref().map(|mon| mon.scale_factor()))
                .unwrap_or(1.0)
                .max(0.5);
            let (saved_phys_w, saved_phys_h) =
                saved_physical_size(logical_w, logical_h, source_scale);
            let saved_rect = PhysicalRect {
                x: sx,
                y: sy,
                width: saved_phys_w,
                height: saved_phys_h,
            };

            let mut best_mon: Option<(&tauri::Monitor, i64)> = None;
            for mon in &monitors {
                let mx = mon.position().x;
                let my = mon.position().y;
                let mw = mon.size().width as i32;
                let mh = mon.size().height as i32;

                let area = physical_rect_overlap_area(
                    saved_rect,
                    PhysicalRect {
                        x: mx,
                        y: my,
                        width: mw,
                        height: mh,
                    },
                );
                if area > 0 && best_mon.map(|(_, best)| area > best).unwrap_or(true) {
                    best_mon = Some((mon, area));
                }
            }

            if let Some((mon, _)) = best_mon {
                let scale = mon.scale_factor().max(0.5);
                let mx = mon.position().x;
                let my = mon.position().y;
                let mw = mon.size().width as i32;
                let mh = mon.size().height as i32;
                let clamped_w = logical_w.clamp(MIN_LYRIC_WIDTH, (mw as f64 / scale).max(MIN_LYRIC_WIDTH));
                let clamped_h = logical_h.clamp(MIN_LYRIC_HEIGHT, (mh as f64 / scale).max(MIN_LYRIC_HEIGHT));
                let phys_w = (clamped_w * scale).round() as i32;
                let phys_h = (clamped_h * scale).round() as i32;
                // Ensure the unlock capsule / top bar stays reachable on screen
                let min_x = mx - (phys_w / 3);
                let max_x = mx + mw - (phys_w * 2 / 3).max(160);
                let min_y = my;
                let max_y = my + mh - phys_h.min(mh).max(60);
                let cx = sx.clamp(min_x.min(max_x), max_x.max(min_x));
                let cy = sy.clamp(min_y.min(max_y), max_y.max(min_y));
                return (
                    Some(PhysicalPosition::new(cx, cy)),
                    LogicalSize::new(clamped_w, clamped_h),
                );
            }
        }
    }

    // Fallback: bottom-center of primary monitor
    if let Some(mon) = primary.or_else(|| monitors.into_iter().next()) {
        let scale = mon.scale_factor().max(0.5);
        let mx = mon.position().x;
        let my = mon.position().y;
        let mw = mon.size().width as i32;
        let mh = mon.size().height as i32;
        let clamped_w = logical_w.clamp(MIN_LYRIC_WIDTH, (mw as f64 / scale - 40.0).max(MIN_LYRIC_WIDTH));
        let clamped_h = logical_h.clamp(MIN_LYRIC_HEIGHT, (mh as f64 / scale - 80.0).max(MIN_LYRIC_HEIGHT));
        let phys_w = (clamped_w * scale).round() as i32;
        let phys_h = (clamped_h * scale).round() as i32;
        let margin_bottom = (96.0 * scale).round() as i32;
        let x = mx + ((mw - phys_w) / 2).max(16);
        let y = my + (mh - phys_h - margin_bottom).max(32);
        return (
            Some(PhysicalPosition::new(x, y)),
            LogicalSize::new(clamped_w, clamped_h),
        );
    }

    (None, LogicalSize::new(logical_w, logical_h))
}

fn read_valid_bounds(win: &WebviewWindow) -> Option<SavedLyricBounds> {
    if !win.is_visible().unwrap_or(false) {
        return None;
    }
    if win.is_minimized().unwrap_or(false) {
        return None;
    }
    let pos = win.outer_position().ok()?;
    if pos.x <= -10000 || pos.y <= -10000 {
        return None;
    }
    let size = win.inner_size().ok()?;
    let scale = win.scale_factor().unwrap_or(1.0).max(0.5);
    let logical_w = (size.width as f64 / scale).round();
    let logical_h = (size.height as f64 / scale).round();
    if logical_w < 380.0 || logical_h < 90.0 {
        return None;
    }
    Some(SavedLyricBounds {
        x: pos.x,
        y: pos.y,
        width: logical_w.clamp(MIN_LYRIC_WIDTH, 2400.0),
        height: logical_h.clamp(MIN_LYRIC_HEIGHT, 640.0),
    })
}

pub fn on_desktop_lyric_bounds_changed(
    app: &AppHandle,
    win: &WebviewWindow,
    runtime: &Arc<DesktopLyricRuntime>,
    settings: &Arc<SettingsStore>,
) {
    if runtime.is_restoring_bounds() {
        return;
    }
    let Some(bounds) = read_valid_bounds(win) else {
        return;
    };
    let seq = {
        let _save_guard = runtime
            .bounds_save_lock
            .lock()
            .unwrap_or_else(|e| e.into_inner());
        let seq = runtime.bounds_save_seq.fetch_add(1, Ordering::SeqCst) + 1;
        if let Ok(mut pending) = runtime.pending_bounds.lock() {
            *pending = Some(bounds);
        }
        seq
    };
    let runtime_clone = runtime.clone();
    let settings_clone = settings.clone();
    let app_clone = app.clone();

    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(Duration::from_millis(300)).await;
        let _save_guard = runtime_clone
            .bounds_save_lock
            .lock()
            .unwrap_or_else(|e| e.into_inner());
        if runtime_clone.bounds_save_seq.load(Ordering::SeqCst) != seq {
            return;
        }
        let to_save = runtime_clone
            .pending_bounds
            .lock()
            .ok()
            .and_then(|mut g| g.take());
        if let Some(b) = to_save {
            persist_bounds(&app_clone, &settings_clone, b);
        }
    });
}

pub fn flush_desktop_lyric_bounds(
    app: &AppHandle,
    runtime: &Arc<DesktopLyricRuntime>,
    settings: &Arc<SettingsStore>,
) {
    let _save_guard = runtime
        .bounds_save_lock
        .lock()
        .unwrap_or_else(|e| e.into_inner());
    // Capture latest live bounds if window is currently visible
    if let Some(win) = app.get_webview_window("desktop-lyric") {
        if !runtime.is_restoring_bounds() {
            if let Some(live) = read_valid_bounds(&win) {
                if let Ok(mut pending) = runtime.pending_bounds.lock() {
                    *pending = Some(live);
                }
            }
        }
    }
    runtime.bounds_save_seq.fetch_add(1, Ordering::SeqCst);
    let to_save = runtime
        .pending_bounds
        .lock()
        .ok()
        .and_then(|mut g| g.take());
    if let Some(b) = to_save {
        persist_bounds(app, settings, b);
    }
}

fn persist_bounds(app: &AppHandle, settings: &SettingsStore, b: SavedLyricBounds) {
    let patch = json!({
        "desktopLyric.x": b.x,
        "desktopLyric.y": b.y,
        "desktopLyric.width": b.width,
        "desktopLyric.height": b.height,
    });
    match settings.update(patch) {
        Ok(updated) => {
            let _ = app.emit("lx://settings-updated", &updated);
        }
        Err(err) => {
            log::warn!("Failed to persist desktop lyric bounds: {}", err);
        }
    }
}

pub fn discard_pending_desktop_lyric_bounds(runtime: &Arc<DesktopLyricRuntime>) {
    let _save_guard = runtime
        .bounds_save_lock
        .lock()
        .unwrap_or_else(|e| e.into_inner());
    runtime.bounds_save_seq.fetch_add(1, Ordering::SeqCst);
    if let Ok(mut pending) = runtime.pending_bounds.lock() {
        *pending = None;
    }
}

pub fn reset_desktop_lyric_bounds(
    app: &AppHandle,
    runtime: &Arc<DesktopLyricRuntime>,
    settings: &Arc<SettingsStore>,
) -> Result<serde_json::Value, String> {
    // Serialize reset with pending debounced writes, including snapshots already taken by a worker.
    let _save_guard = runtime
        .bounds_save_lock
        .lock()
        .unwrap_or_else(|e| e.into_inner());
    runtime.bounds_save_seq.fetch_add(1, Ordering::SeqCst);
    if let Ok(mut pending) = runtime.pending_bounds.lock() {
        *pending = None;
    }

    let updated = settings.update(json!({
        "desktopLyric.x": serde_json::Value::Null,
        "desktopLyric.y": serde_json::Value::Null,
        "desktopLyric.width": DEFAULT_LYRIC_WIDTH,
        "desktopLyric.height": DEFAULT_LYRIC_HEIGHT,
    }))?;

    if let Some(win) = app.get_webview_window("desktop-lyric") {
        let (pos, size) =
            resolve_clamped_bounds(app, None, None, DEFAULT_LYRIC_WIDTH, DEFAULT_LYRIC_HEIGHT);
        runtime.begin_bounds_restore(Duration::from_millis(260));
        if let Some(p) = pos {
            let _ = win.set_position(p);
        }
        let _ = win.set_size(size);
    }
    Ok(updated)
}

// ==================== Locked-Mode Hover Monitor (Localized Click-Through) ====================

fn set_monitored_cursor_ignoring(win: &WebviewWindow, runtime: &DesktopLyricRuntime, gen: u64, ignore: bool) -> bool {
    let _guard = runtime.monitor_state_lock.lock().unwrap_or_else(|e| e.into_inner());
    if runtime.monitor_gen.load(Ordering::SeqCst) != gen || !runtime.locked.load(Ordering::SeqCst) {
        return false;
    }
    win.set_ignore_cursor_events(ignore).is_ok()
}

fn normalize_unlock_zone(zone: LogicalRect, pixel_ratio: f64, native_scale: f64) -> LogicalRect {
    // WebView zoom/text scaling can make CSS pixels differ from native logical pixels.
    let factor = if pixel_ratio.is_finite() && pixel_ratio > 0.0 && native_scale.is_finite() && native_scale > 0.0 {
        pixel_ratio / native_scale
    } else { 1.0 };
    LogicalRect { x: zone.x * factor, y: zone.y * factor, width: zone.width * factor, height: zone.height * factor }
}

pub fn set_desktop_lyric_unlock_zone(app: &AppHandle, runtime: &DesktopLyricRuntime, zone: LogicalRect, pixel_ratio: Option<f64>) -> bool {
    let scale = app.get_webview_window("desktop-lyric").and_then(|win| win.scale_factor().ok()).unwrap_or(1.0);
    let zone = normalize_unlock_zone(zone, pixel_ratio.unwrap_or(scale), scale);
    runtime.set_unlock_zone(zone.x, zone.y, zone.width, zone.height);
    runtime.is_locked_hovered()
}

fn update_locked_hovered(
    app: &AppHandle,
    runtime: &DesktopLyricRuntime,
    gen: u64,
    hovered: bool,
) -> bool {
    let changed = {
        let _guard = runtime
            .monitor_state_lock
            .lock()
            .unwrap_or_else(|e| e.into_inner());
        if runtime.monitor_gen.load(Ordering::SeqCst) != gen {
            return false;
        }
        runtime.locked_hovered.swap(hovered, Ordering::SeqCst) != hovered
    };
    if changed {
        let _ = app.emit_to(
            "desktop-lyric",
            "lx://desktop-lyric-locked-hover",
            json!({ "hovered": hovered }),
        );
    }
    true
}

fn start_locked_hover_monitor(app: &AppHandle, runtime: &Arc<DesktopLyricRuntime>) {
    let (gen, was_hovered) = {
        let _guard = runtime
            .monitor_state_lock
            .lock()
            .unwrap_or_else(|e| e.into_inner());
        let gen = runtime.monitor_gen.fetch_add(1, Ordering::SeqCst) + 1;
        let was_hovered = runtime.locked_hovered.swap(false, Ordering::SeqCst);
        (gen, was_hovered)
    };
    if was_hovered {
        let _ = app.emit_to(
            "desktop-lyric",
            "lx://desktop-lyric-locked-hover",
            json!({ "hovered": false }),
        );
    }
    let app_handle = app.clone();
    let rt = runtime.clone();

    tauri::async_runtime::spawn(async move {
        let mut hover_shown = false;
        let mut cursor_ignoring = true;
        let mut leave_since: Option<Instant> = None;

        // Guard initial click-through setup so a superseded or unlocked monitor never clobbers state
        if rt.monitor_gen.load(Ordering::SeqCst) != gen || !rt.locked.load(Ordering::SeqCst) {
            return;
        }
        if let Some(win) = app_handle.get_webview_window("desktop-lyric") {
            if !set_monitored_cursor_ignoring(&win, &rt, gen, true) { return; }
        }

        loop {
            tokio::time::sleep(Duration::from_millis(45)).await;
            if rt.monitor_gen.load(Ordering::SeqCst) != gen || !rt.locked.load(Ordering::SeqCst) {
                break;
            }
            let Some(win) = app_handle.get_webview_window("desktop-lyric") else {
                break;
            };
            if !win.is_visible().unwrap_or(false) {
                if hover_shown {
                    hover_shown = false;
                    update_locked_hovered(&app_handle, &rt, gen, false);
                }
                if !cursor_ignoring {
                    if !set_monitored_cursor_ignoring(&win, &rt, gen, true) { break; }
                    cursor_ignoring = true;
                }
                leave_since = None;
                tokio::time::sleep(Duration::from_millis(200)).await;
                continue;
            }

            if rt.is_hover_suppressed() {
                if !cursor_ignoring {
                    if !set_monitored_cursor_ignoring(&win, &rt, gen, true) { break; }
                    cursor_ignoring = true;
                }
                if hover_shown {
                    hover_shown = false;
                    update_locked_hovered(&app_handle, &rt, gen, false);
                }
                continue;
            }

            let Ok(cursor) = win.cursor_position() else {
                continue;
            };
            let Ok(pos) = win.outer_position() else {
                continue;
            };
            let Ok(size) = win.outer_size() else {
                continue;
            };
            let scale = win.scale_factor().unwrap_or(1.0).max(0.5);

            let wx = pos.x as f64;
            let wy = pos.y as f64;
            let ww = size.width as f64;
            let wh = size.height as f64;
            let in_window = cursor.x >= wx
                && cursor.x <= wx + ww
                && cursor.y >= wy
                && cursor.y <= wy + wh;

            let mut should_show_unlock = hover_shown;
            if in_window {
                leave_since = None;
                should_show_unlock = true;
            } else if hover_shown {
                let started = *leave_since.get_or_insert_with(Instant::now);
                if started.elapsed() >= Duration::from_millis(160) {
                    should_show_unlock = false;
                    leave_since = None;
                }
            }

            if should_show_unlock != hover_shown {
                hover_shown = should_show_unlock;
                if !update_locked_hovered(&app_handle, &rt, gen, hover_shown) {
                    break;
                }
            }

            // Compute whether cursor is over the unlock capsule (with comfortable hit margin, clamped inside top edge)
            let in_unlock_zone = if hover_shown && in_window {
                let lx = (cursor.x - wx) / scale;
                let ly = (cursor.y - wy) / scale;
                let logical_win_w = ww / scale;
                let zone = rt
                    .unlock_rect_logical
                    .lock()
                    .ok()
                    .and_then(|g| *g)
                    .unwrap_or(LogicalRect {
                        x: (logical_win_w - 32.0) * 0.5,
                        y: 8.0,
                        width: 32.0,
                        height: 32.0,
                    });
                let pad_x = 8.0;
                let pad_y = 6.0;
                let top_y = (zone.y - pad_y).max(2.0);
                lx >= zone.x - pad_x
                    && lx <= zone.x + zone.width + pad_x
                    && ly >= top_y
                    && ly <= zone.y + zone.height + pad_y
            } else {
                false
            };

            let target_ignore = !in_unlock_zone;
            if target_ignore != cursor_ignoring {
                if !set_monitored_cursor_ignoring(&win, &rt, gen, target_ignore) { break; }
                cursor_ignoring = target_ignore;
            }
        }

        // Only clean up if this monitor was NOT superseded by a newer monitor or explicit stop_hover_monitor().
        if update_locked_hovered(&app_handle, &rt, gen, false) {
            if let Some(win) = app_handle.get_webview_window("desktop-lyric") {
                let _guard = rt.monitor_state_lock.lock().unwrap_or_else(|e| e.into_inner());
                if rt.monitor_gen.load(Ordering::SeqCst) == gen {
                    let _ = win.set_ignore_cursor_events(rt.locked.load(Ordering::SeqCst));
                }
            }
        }
    });
}

// ==================== Window Lifecycle Operations ====================

pub fn toggle_desktop_lyric_window(
    app: &AppHandle,
    runtime: &Arc<DesktopLyricRuntime>,
    settings: &Arc<SettingsStore>,
    show: bool,
    always_on_top: bool,
    locked: bool,
) -> Result<bool, String> {
    let _guard = runtime
        .lifecycle_lock
        .lock()
        .unwrap_or_else(|e| e.into_inner());
    toggle_desktop_lyric_window_locked(app, runtime, settings, show, always_on_top, locked)
}

fn toggle_desktop_lyric_window_locked(
    app: &AppHandle,
    runtime: &Arc<DesktopLyricRuntime>,
    settings: &Arc<SettingsStore>,
    show: bool,
    always_on_top: bool,
    locked: bool,
) -> Result<bool, String> {
    runtime.paused_hidden.store(false, Ordering::SeqCst);
    runtime.locked.store(locked, Ordering::SeqCst);

    if let Some(win) = app.get_webview_window("desktop-lyric") {
        if show {
            let (sx, sy, sw, sh) = load_saved_bounds(settings);
            let (pos, size) = resolve_clamped_bounds(app, sx, sy, sw, sh);
            runtime.begin_bounds_restore(Duration::from_millis(260));
            let _ = win.unminimize();
            if let Some(p) = pos {
                let _ = win.set_position(p);
            }
            let _ = win.set_size(size);
            let _ = win.set_always_on_top(always_on_top);
            let _ = win.set_resizable(!locked);
            let _ = win.set_ignore_cursor_events(locked);
            disable_window_border(&win);
            win.show().map_err(|e| e.to_string())?;

            if locked {
                start_locked_hover_monitor(app, runtime);
            } else {
                runtime.stop_hover_monitor();
            }
            Ok(true)
        } else {
            flush_desktop_lyric_bounds(app, runtime, settings);
            runtime.stop_hover_monitor();
            win.hide().map_err(|e| e.to_string())?;
            Ok(false)
        }
    } else if show {
        let (sx, sy, sw, sh) = load_saved_bounds(settings);
        let (pos, size) = resolve_clamped_bounds(app, sx, sy, sw, sh);

        runtime.begin_bounds_restore(Duration::from_millis(320));
        let builder = WebviewWindowBuilder::new(
            app,
            "desktop-lyric",
            WebviewUrl::App("lyric.html".into()),
        )
        .title("Enjo Music Lyric")
        .inner_size(size.width, size.height)
        .min_inner_size(MIN_LYRIC_WIDTH, MIN_LYRIC_HEIGHT)
        .resizable(!locked)
        .decorations(false)
        .transparent(true)
        .shadow(false)
        .always_on_top(always_on_top)
        .skip_taskbar(true)
        .focused(false)
        .visible(false);

        let win = builder
            .build()
            .map_err(|e| format!("创建桌面歌词窗口失败: {}", e))?;

        disable_window_border(&win);
        if let Some(p) = pos {
            let _ = win.set_position(p);
        } else {
            let _ = win.center();
        }
        // Apply logical size AFTER positioning so cross-monitor DPI scaling never shrinks/expands the window
        let _ = win.set_size(size);
        let _ = win.set_always_on_top(always_on_top);
        let _ = win.set_resizable(!locked);
        let _ = win.set_ignore_cursor_events(locked);
        win.show().map_err(|e| e.to_string())?;

        if locked {
            start_locked_hover_monitor(app, runtime);
        }
        Ok(true)
    } else {
        Ok(false)
    }
}

pub fn sync_desktop_lyric_from_settings(
    app: &AppHandle,
    runtime: &Arc<DesktopLyricRuntime>,
    settings: &Arc<SettingsStore>,
    show: bool,
    always_on_top: bool,
    locked: bool,
) -> Result<bool, String> {
    let _guard = runtime
        .lifecycle_lock
        .lock()
        .unwrap_or_else(|e| e.into_inner());
    // Cancel any in-flight debounced bounds save so restored width/height are never clobbered
    discard_pending_desktop_lyric_bounds(runtime);

    if !show {
        runtime.paused_hidden.store(false, Ordering::SeqCst);
        runtime.locked.store(locked, Ordering::SeqCst);
        runtime.stop_hover_monitor();
        if let Some(win) = app.get_webview_window("desktop-lyric") {
            runtime.begin_bounds_restore(Duration::from_millis(260));
            if win.is_visible().unwrap_or(false) {
                win.hide().map_err(|e| e.to_string())?;
            }
        }
        return Ok(false);
    }

    if let Some(win) = app.get_webview_window("desktop-lyric") {
        let already_visible = win.is_visible().unwrap_or(false);
        let (sx, sy, sw, sh) = load_saved_bounds(settings);
        let (pos, size) = resolve_clamped_bounds(app, sx, sy, sw, sh);
        runtime.begin_bounds_restore(Duration::from_millis(260));
        runtime.locked.store(locked, Ordering::SeqCst);
        if !already_visible || win.is_minimized().unwrap_or(false) {
            let _ = win.unminimize();
        }
        if let Some(p) = pos {
            let _ = win.set_position(p);
        }
        let _ = win.set_size(size);
        let _ = win.set_always_on_top(always_on_top);
        let _ = win.set_resizable(!locked);
        let _ = win.set_ignore_cursor_events(locked);
        disable_window_border(&win);
        if !already_visible {
            win.show().map_err(|e| e.to_string())?;
        }
        if locked {
            start_locked_hover_monitor(app, runtime);
        } else {
            runtime.stop_hover_monitor();
            let _ = app.emit_to(
                "desktop-lyric",
                "lx://desktop-lyric-locked-hover",
                json!({ "hovered": false }),
            );
        }
        Ok(true)
    } else {
        toggle_desktop_lyric_window_locked(app, runtime, settings, true, always_on_top, locked)
    }
}

pub fn set_desktop_lyric_always_on_top(app: &AppHandle, always_on_top: bool) -> Result<(), String> {
    if let Some(win) = app.get_webview_window("desktop-lyric") {
        win.set_always_on_top(always_on_top)
            .map_err(|e| e.to_string())?;
    }
    Ok(())
}

pub fn set_desktop_lyric_lock(
    app: &AppHandle,
    runtime: &Arc<DesktopLyricRuntime>,
    locked: bool,
) -> Result<(), String> {
    // Invalidate old monitors BEFORE changing hit testing. They must not re-enable
    // click-through after an unlock command has already been queued.
    let was_locked = {
        let _guard = runtime.monitor_state_lock.lock().unwrap_or_else(|e| e.into_inner());
        runtime.monitor_gen.fetch_add(1, Ordering::SeqCst);
        runtime.locked_hovered.store(false, Ordering::SeqCst);
        let was_locked = runtime.locked.swap(locked, Ordering::SeqCst);
        if let Some(win) = app.get_webview_window("desktop-lyric") {
            win.set_ignore_cursor_events(locked).map_err(|e| e.to_string())?;
        }
        was_locked
    };
    if locked && !was_locked {
        // Briefly suppress hover popup right after user clicks Lock so it doesn't flash immediately under cursor
        runtime.set_suppress_hover(Duration::from_millis(450));
    }

    if let Some(win) = app.get_webview_window("desktop-lyric") {
        let _ = win.set_resizable(!locked);
        if locked && win.is_visible().unwrap_or(false) {
            start_locked_hover_monitor(app, runtime);
        } else {
            runtime.stop_hover_monitor();
            let _ = app.emit_to(
                "desktop-lyric",
                "lx://desktop-lyric-locked-hover",
                json!({ "hovered": false }),
            );
        }
    } else if !locked {
        runtime.stop_hover_monitor();
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn unlock_zone_accounts_for_webview_zoom_and_monitor_scaling() {
        let css = LogicalRect { x: 366.12, y: 8.6, width: 32.0, height: 32.0 };
        for (browser, native) in [(1.0, 1.0), (1.65, 1.5), (2.0, 1.5), (1.25, 1.0)] {
            let zone = normalize_unlock_zone(css, browser, native);
            assert!((zone.x * native - css.x * browser).abs() < 0.0001);
            assert!((zone.y * native - css.y * browser).abs() < 0.0001);
            assert!((zone.width * native - css.width * browser).abs() < 0.0001);
            assert!((zone.height * native - css.height * browser).abs() < 0.0001);
        }
        assert_eq!(normalize_unlock_zone(css, f64::NAN, 1.0).x, css.x);
    }

    #[test]
    fn saved_bounds_use_one_source_scale_for_all_monitor_overlaps() {
        let (saved_w, saved_h) = saved_physical_size(840.0, 168.0, 1.0);
        let saved = PhysicalRect {
            x: 500,
            y: 0,
            width: saved_w,
            height: saved_h,
        };
        let overlap_a = physical_rect_overlap_area(
            saved,
            PhysicalRect {
                x: 0,
                y: 0,
                width: 1200,
                height: 900,
            },
        );
        let overlap_b = physical_rect_overlap_area(
            saved,
            PhysicalRect {
                x: 1200,
                y: 0,
                width: 1600,
                height: 1800,
            },
        );

        assert_eq!(overlap_a, 700 * 168);
        assert_eq!(overlap_b, 140 * 168);
        assert!(overlap_a > overlap_b);
    }

    #[test]
    fn saved_bounds_overlap_supports_negative_monitor_coordinates() {
        let overlap = physical_rect_overlap_area(
            PhysicalRect {
                x: -1500,
                y: -300,
                width: 800,
                height: 160,
            },
            PhysicalRect {
                x: -1920,
                y: -1080,
                width: 1080,
                height: 1080,
            },
        );
        assert_eq!(overlap, 660 * 160);
    }
}
