//! Native Windows open-window listing, icon caching, WinEvent change hook,
//! and click-to-focus/restore for the Full Bar.
//!
//! Replaces the 1 Hz Python HTTP polling loop (`GET /api/system/active-window`)
//! with event-driven native Win32 calls directly inside the Tauri host.

use serde::Serialize;
use tauri::AppHandle;

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct OpenWindow {
    pub hwnd: isize,
    pub title: String,
    pub app_name: String,
    pub icon: Option<String>,
    pub is_active: bool,
    pub is_minimized: bool,
}

#[cfg(windows)]
mod native {
    use std::collections::HashMap;
    use std::path::Path;
    use std::sync::atomic::{AtomicBool, Ordering};
    use std::sync::{Mutex, OnceLock};
    use std::time::Duration;

    use base64::engine::general_purpose::STANDARD as BASE64;
    use base64::Engine;
    use tauri::{AppHandle, Emitter};
    use windows_sys::core::BOOL;
    use windows_sys::Win32::Foundation::{
        CloseHandle, FALSE, HWND, LPARAM, RECT, TRUE,
    };
    use windows_sys::Win32::Graphics::Dwm::{
        DwmGetWindowAttribute, DWMWA_CLOAKED, DWMWA_EXTENDED_FRAME_BOUNDS,
    };
    use windows_sys::Win32::Graphics::Gdi::{
        CreateCompatibleDC, DeleteDC, DeleteObject, GetDIBits, GetObjectW, BITMAP,
        BITMAPINFO, BITMAPINFOHEADER, BI_RGB, DIB_RGB_COLORS,
    };
    use windows_sys::Win32::Storage::FileSystem::{
        GetFileVersionInfoSizeW, GetFileVersionInfoW, VerQueryValueW,
    };
    use windows_sys::Win32::System::Threading::{
        AttachThreadInput, GetCurrentThreadId, OpenProcess, QueryFullProcessImageNameW,
        PROCESS_QUERY_LIMITED_INFORMATION,
    };
    use windows_sys::Win32::UI::Accessibility::{SetWinEventHook, HWINEVENTHOOK};
    use windows_sys::Win32::UI::Input::KeyboardAndMouse::SetActiveWindow;
    use windows_sys::Win32::UI::Shell::{
        ExtractIconExW, SHGetFileInfoW, SHFILEINFOW, SHGFI_ICON, SHGFI_LARGEICON,
    };
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        BringWindowToTop, DestroyIcon, DispatchMessageW, EnumChildWindows,
        EnumWindows, GetClassNameW, GetForegroundWindow, GetIconInfo, GetWindowLongPtrW,
        GetWindowRect, GetWindowTextLengthW, GetWindowTextW, GetWindowThreadProcessId,
        IsIconic, IsWindow, IsWindowVisible, PeekMessageW, SetForegroundWindow,
        SetWindowPos, ShowWindow, SwitchToThisWindow, TranslateMessage,
        EVENT_OBJECT_CREATE, EVENT_OBJECT_DESTROY, EVENT_OBJECT_HIDE, EVENT_OBJECT_NAMECHANGE,
        EVENT_OBJECT_SHOW, EVENT_SYSTEM_FOREGROUND, EVENT_SYSTEM_MINIMIZEEND,
        EVENT_SYSTEM_MINIMIZESTART, GWL_EXSTYLE, HWND_TOP, ICONINFO, MSG, OBJID_WINDOW,
        PM_REMOVE, SWP_NOMOVE, SWP_NOSIZE, SWP_SHOWWINDOW, SW_RESTORE, WINEVENT_OUTOFCONTEXT,
        WINEVENT_SKIPOWNPROCESS, WS_EX_APPWINDOW, WS_EX_TOOLWINDOW,
    };

    use super::OpenWindow;

    const MIN_WINDOW_WIDTH: i32 = 80;
    const MIN_WINDOW_HEIGHT: i32 = 60;
    const ICON_SIZE: usize = 24;
    const SHELL_CLASSES: &[&str] = &[
        "Progman",
        "WorkerW",
        "Shell_TrayWnd",
        "Shell_SecondaryTrayWnd",
        "Windows.UI.Core.CoreWindow",
    ];
    const GENERIC_DESCRIPTIONS: &[&str] = &[
        "microsoft windows operating system",
        "windows host process",
        "microsoft windows",
    ];

    static HOOK_INSTALLED: AtomicBool = AtomicBool::new(false);
    static DIRTY: AtomicBool = AtomicBool::new(false);
    static APP_NAME_CACHE: OnceLock<Mutex<HashMap<String, String>>> = OnceLock::new();
    static ICON_CACHE: OnceLock<Mutex<HashMap<String, Option<String>>>> = OnceLock::new();

    fn app_name_cache() -> &'static Mutex<HashMap<String, String>> {
        APP_NAME_CACHE.get_or_init(|| Mutex::new(HashMap::new()))
    }

    fn icon_cache() -> &'static Mutex<HashMap<String, Option<String>>> {
        ICON_CACHE.get_or_init(|| Mutex::new(HashMap::new()))
    }

    fn mapped_app_name(stem_lower: &str) -> Option<&'static str> {
        match stem_lower {
            "explorer" => Some("File Explorer"),
            "windowsterminal" => Some("Windows Terminal"),
            "cmd" => Some("Command Prompt"),
            "powershell" | "pwsh" => Some("PowerShell"),
            "code" => Some("VS Code"),
            "notepad" => Some("Notepad"),
            "msedge" => Some("Microsoft Edge"),
            "chrome" => Some("Google Chrome"),
            "firefox" => Some("Firefox"),
            "discord" => Some("Discord"),
            _ => None,
        }
    }

    fn to_wide_null(s: &str) -> Vec<u16> {
        s.encode_utf16().chain(std::iter::once(0)).collect()
    }

    fn wide_to_string(buf: &[u16]) -> String {
        let len = buf.iter().position(|&c| c == 0).unwrap_or(buf.len());
        String::from_utf16_lossy(&buf[..len])
    }

    unsafe fn window_title(hwnd: HWND) -> String {
        let len = unsafe { GetWindowTextLengthW(hwnd) };
        if len <= 0 {
            return String::new();
        }
        let mut buf = vec![0u16; (len as usize) + 1];
        let copied = unsafe { GetWindowTextW(hwnd, buf.as_mut_ptr(), buf.len() as i32) };
        if copied <= 0 {
            return String::new();
        }
        String::from_utf16_lossy(&buf[..copied as usize])
    }

    unsafe fn class_name(hwnd: HWND) -> String {
        let mut buf = [0u16; 256];
        let copied = unsafe { GetClassNameW(hwnd, buf.as_mut_ptr(), buf.len() as i32) };
        if copied <= 0 {
            return String::new();
        }
        String::from_utf16_lossy(&buf[..copied as usize])
    }

    unsafe fn is_cloaked(hwnd: HWND) -> bool {
        let mut cloaked: i32 = 0;
        let hr = unsafe {
            DwmGetWindowAttribute(
                hwnd,
                DWMWA_CLOAKED as u32,
                (&mut cloaked as *mut i32).cast(),
                std::mem::size_of::<i32>() as u32,
            )
        };
        hr == 0 && cloaked != 0
    }

    unsafe fn frame_bounds(hwnd: HWND) -> (i32, i32, i32, i32) {
        let mut rect = RECT {
            left: 0,
            top: 0,
            right: 0,
            bottom: 0,
        };
        let hr = unsafe {
            DwmGetWindowAttribute(
                hwnd,
                DWMWA_EXTENDED_FRAME_BOUNDS as u32,
                (&mut rect as *mut RECT).cast(),
                std::mem::size_of::<RECT>() as u32,
            )
        };
        if hr == 0 && rect.right > rect.left && rect.bottom > rect.top {
            return (rect.left, rect.top, rect.right, rect.bottom);
        }
        if unsafe { GetWindowRect(hwnd, &mut rect) } == 0 {
            return (0, 0, 0, 0);
        }
        (rect.left, rect.top, rect.right, rect.bottom)
    }

    unsafe fn process_exe_path(pid: u32) -> String {
        if pid == 0 {
            return String::new();
        }
        let handle = unsafe { OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, FALSE, pid) };
        if handle.is_null() {
            return String::new();
        }
        let mut buf = vec![0u16; 1024];
        let mut size = buf.len() as u32;
        let ok = unsafe { QueryFullProcessImageNameW(handle, 0, buf.as_mut_ptr(), &mut size) };
        unsafe { CloseHandle(handle) };
        if ok == 0 || size == 0 {
            return String::new();
        }
        String::from_utf16_lossy(&buf[..size as usize])
    }

    unsafe extern "system" fn enum_child_proc(child: HWND, lparam: LPARAM) -> BOOL {
        let data = unsafe { &mut *(lparam as *mut (u32, u32)) };
        let mut pid: u32 = 0;
        unsafe { GetWindowThreadProcessId(child, &mut pid) };
        if pid != 0 && pid != data.0 {
            data.1 = pid;
            return FALSE;
        }
        TRUE
    }

    unsafe fn resolve_app_exe(pid: u32, hwnd: HWND) -> String {
        let exe_path = unsafe { process_exe_path(pid) };
        let stem = Path::new(&exe_path)
            .file_stem()
            .and_then(|s| s.to_str())
            .unwrap_or("")
            .to_lowercase();
        if stem == "applicationframehost" {
            let mut state = (pid, 0u32);
            unsafe {
                EnumChildWindows(hwnd, Some(enum_child_proc), (&mut state as *mut _) as LPARAM);
            }
            if state.1 != 0 {
                let child_exe = unsafe { process_exe_path(state.1) };
                if !child_exe.is_empty() {
                    return child_exe;
                }
            }
        }
        exe_path
    }

    unsafe fn query_version_key(block: &[u8], lang: &str, key: &str) -> String {
        let path = to_wide_null(&format!("\\StringFileInfo\\{lang}\\{key}"));
        let mut ptr: *mut std::ffi::c_void = std::ptr::null_mut();
        let mut len: u32 = 0;
        let ok = unsafe {
            VerQueryValueW(
                block.as_ptr().cast(),
                path.as_ptr(),
                &mut ptr,
                &mut len,
            )
        };
        if ok == 0 || ptr.is_null() || len == 0 {
            return String::new();
        }
        let slice = unsafe { std::slice::from_raw_parts(ptr.cast::<u16>(), len as usize) };
        wide_to_string(slice).trim().to_string()
    }

    unsafe fn version_strings(exe_path: &str) -> (String, String) {
        let wide = to_wide_null(exe_path);
        let size = unsafe { GetFileVersionInfoSizeW(wide.as_ptr(), std::ptr::null_mut()) };
        if size == 0 {
            return (String::new(), String::new());
        }
        let mut block = vec![0u8; size as usize];
        if unsafe { GetFileVersionInfoW(wide.as_ptr(), 0, size, block.as_mut_ptr().cast()) } == 0 {
            return (String::new(), String::new());
        }

        let mut langs: Vec<String> = Vec::new();
        let trans_path = to_wide_null("\\VarFileInfo\\Translation");
        let mut ptr: *mut std::ffi::c_void = std::ptr::null_mut();
        let mut len: u32 = 0;
        if unsafe { VerQueryValueW(block.as_ptr().cast(), trans_path.as_ptr(), &mut ptr, &mut len) } != 0
            && !ptr.is_null()
            && len >= 4
        {
            let bytes = unsafe { std::slice::from_raw_parts(ptr.cast::<u8>(), len as usize) };
            let count = (bytes.len() / 4).min(4);
            for i in 0..count {
                let lang = u16::from_le_bytes([bytes[i * 4], bytes[i * 4 + 1]]);
                let cp = u16::from_le_bytes([bytes[i * 4 + 2], bytes[i * 4 + 3]]);
                langs.push(format!("{lang:04x}{cp:04x}"));
            }
        }
        langs.push("040904b0".to_string());

        for lang in langs {
            let desc = unsafe { query_version_key(&block, &lang, "FileDescription") };
            let prod = unsafe { query_version_key(&block, &lang, "ProductName") };
            if !desc.is_empty() || !prod.is_empty() {
                return (desc, prod);
            }
        }
        (String::new(), String::new())
    }

    fn clean_app_name(raw: &str) -> String {
        let trimmed = raw.trim();
        if trimmed.to_lowercase().ends_with(".exe") {
            trimmed[..trimmed.len() - 4].trim().to_string()
        } else {
            trimmed.to_string()
        }
    }

    fn name_from_title(title: &str) -> String {
        for sep in [" — ", " - "] {
            if let Some((_, tail)) = title.rsplit_once(sep) {
                let trimmed = tail.trim();
                if !trimmed.is_empty() {
                    return trimmed.to_string();
                }
            }
        }
        title.trim().to_string()
    }

    unsafe fn exe_app_name(exe_path: &str) -> String {
        if exe_path.is_empty() {
            return String::new();
        }
        if let Ok(cache) = app_name_cache().lock() {
            if let Some(name) = cache.get(exe_path) {
                return name.clone();
            }
        }
        let stem = Path::new(exe_path)
            .file_stem()
            .and_then(|s| s.to_str())
            .unwrap_or("")
            .to_string();
        let stem_lower = stem.to_lowercase();
        let resolved = if let Some(mapped) = mapped_app_name(&stem_lower) {
            mapped.to_string()
        } else {
            let (desc, prod) = unsafe { version_strings(exe_path) };
            let mut found = None;
            for cand in [desc, prod] {
                let cleaned = clean_app_name(&cand);
                if !cleaned.is_empty() && !GENERIC_DESCRIPTIONS.contains(&cleaned.to_lowercase().as_str()) {
                    found = Some(cleaned);
                    break;
                }
            }
            found.unwrap_or(stem)
        };
        if let Ok(mut cache) = app_name_cache().lock() {
            cache.insert(exe_path.to_string(), resolved.clone());
        }
        resolved
    }

    unsafe fn dib_bgra(hbitmap: windows_sys::Win32::Graphics::Gdi::HBITMAP, width: i32, height: i32) -> Option<Vec<u8>> {
        let mut bmi = BITMAPINFO {
            bmiHeader: BITMAPINFOHEADER {
                biSize: std::mem::size_of::<BITMAPINFOHEADER>() as u32,
                biWidth: width,
                biHeight: -height,
                biPlanes: 1,
                biBitCount: 32,
                biCompression: BI_RGB,
                biSizeImage: 0,
                biXPelsPerMeter: 0,
                biYPelsPerMeter: 0,
                biClrUsed: 0,
                biClrImportant: 0,
            },
            bmiColors: [Default::default()],
        };
        let mut buf = vec![0u8; (width as usize) * (height as usize) * 4];
        let hdc = unsafe { CreateCompatibleDC(std::ptr::null_mut()) };
        if hdc.is_null() {
            return None;
        }
        let lines = unsafe {
            GetDIBits(
                hdc,
                hbitmap,
                0,
                height as u32,
                buf.as_mut_ptr().cast(),
                &mut bmi,
                DIB_RGB_COLORS,
            )
        };
        unsafe { DeleteDC(hdc) };
        if lines <= 0 {
            None
        } else {
            Some(buf)
        }
    }

    fn downsample_rgba(src: &[u8], src_w: usize, src_h: usize, dst_w: usize, dst_h: usize) -> Vec<u8> {
        let mut out = vec![0u8; dst_w * dst_h * 4];
        for dy in 0..dst_h {
            let y0 = (dy as f32) * (src_h as f32) / (dst_h as f32);
            let y1 = ((dy + 1) as f32) * (src_h as f32) / (dst_h as f32);
            let sy_start = y0.floor() as usize;
            let sy_end = (y1.ceil() as usize).min(src_h).max(sy_start + 1);
            for dx in 0..dst_w {
                let x0 = (dx as f32) * (src_w as f32) / (dst_w as f32);
                let x1 = ((dx + 1) as f32) * (src_w as f32) / (dst_w as f32);
                let sx_start = x0.floor() as usize;
                let sx_end = (x1.ceil() as usize).min(src_w).max(sx_start + 1);
                let mut sum_r = 0f32;
                let mut sum_g = 0f32;
                let mut sum_b = 0f32;
                let mut sum_a = 0f32;
                let mut weight = 0f32;
                for sy in sy_start..sy_end {
                    for sx in sx_start..sx_end {
                        let i = (sy * src_w + sx) * 4;
                        let a = src[i + 3] as f32;
                        sum_r += src[i] as f32 * a;
                        sum_g += src[i + 1] as f32 * a;
                        sum_b += src[i + 2] as f32 * a;
                        sum_a += a;
                        weight += 1.0;
                    }
                }
                let oi = (dy * dst_w + dx) * 4;
                if sum_a > 0.0 && weight > 0.0 {
                    out[oi] = (sum_r / sum_a).clamp(0.0, 255.0).round() as u8;
                    out[oi + 1] = (sum_g / sum_a).clamp(0.0, 255.0).round() as u8;
                    out[oi + 2] = (sum_b / sum_a).clamp(0.0, 255.0).round() as u8;
                    out[oi + 3] = (sum_a / weight).clamp(0.0, 255.0).round() as u8;
                }
            }
        }
        out
    }

    fn encode_png_data_uri(rgba: &[u8], width: usize, height: usize) -> Option<String> {
        let mut png_bytes = Vec::new();
        {
            let mut encoder = png::Encoder::new(&mut png_bytes, width as u32, height as u32);
            encoder.set_color(png::ColorType::Rgba);
            encoder.set_depth(png::BitDepth::Eight);
            let mut writer = encoder.write_header().ok()?;
            writer.write_image_data(rgba).ok()?;
        }
        Some(format!("data:image/png;base64,{}", BASE64.encode(png_bytes)))
    }

    unsafe fn extract_icon_data_uri(exe_path: &str) -> Option<String> {
        let wide = to_wide_null(exe_path);
        // ExtractIconExW works directly on PE binaries from any thread without
        // requiring COM apartment initialization on Tokio's blocking pool.
        let mut hicon: windows_sys::Win32::UI::WindowsAndMessaging::HICON = std::ptr::null_mut();
        let extracted = unsafe { ExtractIconExW(wide.as_ptr(), 0, &mut hicon, std::ptr::null_mut(), 1) };
        if extracted == 0 || hicon.is_null() {
            let mut shfi: SHFILEINFOW = unsafe { std::mem::zeroed() };
            let ok = unsafe {
                SHGetFileInfoW(
                    wide.as_ptr(),
                    0,
                    &mut shfi,
                    std::mem::size_of::<SHFILEINFOW>() as u32,
                    SHGFI_ICON | SHGFI_LARGEICON,
                )
            };
            if ok != 0 && !shfi.hIcon.is_null() {
                hicon = shfi.hIcon;
            }
        }
        if hicon.is_null() {
            return None;
        }
        let result = (|| {
            let mut info: ICONINFO = unsafe { std::mem::zeroed() };
            if unsafe { GetIconInfo(hicon, &mut info) } == 0 {
                return None;
            }
            let inner = (|| {
                if info.hbmColor.is_null() {
                    return None;
                }
                let mut bmp: BITMAP = unsafe { std::mem::zeroed() };
                if unsafe {
                    GetObjectW(
                        info.hbmColor,
                        std::mem::size_of::<BITMAP>() as i32,
                        (&mut bmp as *mut BITMAP).cast(),
                    )
                } == 0
                {
                    return None;
                }
                let w = bmp.bmWidth;
                let h = bmp.bmHeight;
                if w <= 0 || h <= 0 {
                    return None;
                }
                let mut raw = unsafe { dib_bgra(info.hbmColor, w, h)? };
                // Convert BGRA -> RGBA in place and detect all-zero alpha.
                let mut has_alpha = false;
                for px in raw.chunks_exact_mut(4) {
                    px.swap(0, 2);
                    if px[3] != 0 {
                        has_alpha = true;
                    }
                }
                if !has_alpha && !info.hbmMask.is_null() {
                    if let Some(mask) = unsafe { dib_bgra(info.hbmMask, w, h) } {
                        for (px, m) in raw.chunks_exact_mut(4).zip(mask.chunks_exact(4)) {
                            let luma = (0.299 * m[2] as f32 + 0.587 * m[1] as f32 + 0.114 * m[0] as f32)
                                .round()
                                .clamp(0.0, 255.0) as u8;
                            px[3] = 255u8.saturating_sub(luma);
                        }
                    }
                }
                let resized = downsample_rgba(&raw, w as usize, h as usize, ICON_SIZE, ICON_SIZE);
                encode_png_data_uri(&resized, ICON_SIZE, ICON_SIZE)
            })();
            unsafe {
                if !info.hbmColor.is_null() {
                    DeleteObject(info.hbmColor);
                }
                if !info.hbmMask.is_null() {
                    DeleteObject(info.hbmMask);
                }
            }
            inner
        })();
        unsafe { DestroyIcon(hicon) };
        result
    }

    unsafe fn icon_for_exe(exe_path: &str) -> Option<String> {
        if exe_path.is_empty() {
            return None;
        }
        if let Ok(cache) = icon_cache().lock() {
            if let Some(cached) = cache.get(exe_path) {
                return cached.clone();
            }
        }
        let icon = unsafe { extract_icon_data_uri(exe_path) };
        if let Ok(mut cache) = icon_cache().lock() {
            cache.insert(exe_path.to_string(), icon.clone());
        }
        icon
    }

    struct EnumState {
        own_pid: u32,
        fg_hwnd: isize,
        windows: Vec<OpenWindow>,
    }

    unsafe extern "system" fn enum_windows_proc(hwnd: HWND, lparam: LPARAM) -> BOOL {
        let state = unsafe { &mut *(lparam as *mut EnumState) };
        if unsafe { IsWindowVisible(hwnd) } == 0 {
            return TRUE;
        }
        let is_minimized = unsafe { IsIconic(hwnd) } != 0;
        let mut pid: u32 = 0;
        unsafe { GetWindowThreadProcessId(hwnd, &mut pid) };
        if pid == 0 || pid == state.own_pid {
            return TRUE;
        }
        if unsafe { is_cloaked(hwnd) } {
            return TRUE;
        }
        let title = unsafe { window_title(hwnd) }.trim().to_string();
        if title.is_empty() || title == "Aether" || title.starts_with("widget-") {
            return TRUE;
        }
        let cls = unsafe { class_name(hwnd) };
        if SHELL_CLASSES.contains(&cls.as_str()) {
            return TRUE;
        }
        let ex_style = unsafe { GetWindowLongPtrW(hwnd, GWL_EXSTYLE) } as u32;
        if (ex_style & WS_EX_TOOLWINDOW) != 0 && (ex_style & WS_EX_APPWINDOW) == 0 {
            return TRUE;
        }
        if !is_minimized {
            let (l, t, r, b) = unsafe { frame_bounds(hwnd) };
            if r - l < MIN_WINDOW_WIDTH || b - t < MIN_WINDOW_HEIGHT {
                return TRUE;
            }
        }
        let exe_path = unsafe { resolve_app_exe(pid, hwnd) };
        let stem_lower = Path::new(&exe_path)
            .file_stem()
            .and_then(|s| s.to_str())
            .unwrap_or("")
            .to_lowercase();
        let app_name = if stem_lower == "applicationframehost" {
            name_from_title(&title)
        } else {
            unsafe { exe_app_name(&exe_path) }
        };
        let icon = unsafe { icon_for_exe(&exe_path) };
        let hwnd_val = hwnd as isize;
        state.windows.push(OpenWindow {
            hwnd: hwnd_val,
            title,
            app_name,
            icon,
            is_active: (hwnd_val == state.fg_hwnd) && !is_minimized,
            is_minimized,
        });
        TRUE
    }

    pub fn list_open_windows_sync() -> Vec<OpenWindow> {
        let mut state = EnumState {
            own_pid: std::process::id(),
            fg_hwnd: unsafe { GetForegroundWindow() } as isize,
            windows: Vec::new(),
        };
        unsafe {
            EnumWindows(Some(enum_windows_proc), (&mut state as *mut EnumState) as LPARAM);
        }
        state.windows.sort_by(|a, b| {
            a.app_name
                .to_lowercase()
                .cmp(&b.app_name.to_lowercase())
                .then_with(|| a.hwnd.cmp(&b.hwnd))
        });
        state.windows
    }

    pub fn focus_window_sync(hwnd_val: isize) -> bool {
        if hwnd_val == 0 {
            return false;
        }
        let hwnd = hwnd_val as HWND;
        if unsafe { IsWindow(hwnd) } == 0 {
            return false;
        }
        let cur_tid = unsafe { GetCurrentThreadId() };
        let fg_hwnd = unsafe { GetForegroundWindow() };
        let fg_tid = if !fg_hwnd.is_null() {
            unsafe { GetWindowThreadProcessId(fg_hwnd, std::ptr::null_mut()) }
        } else {
            0
        };
        let target_tid = unsafe { GetWindowThreadProcessId(hwnd, std::ptr::null_mut()) };
        let mut attached: Vec<u32> = Vec::new();
        for tid in [fg_tid, target_tid] {
            if tid != 0 && tid != cur_tid && !attached.contains(&tid) {
                if unsafe { AttachThreadInput(cur_tid, tid, TRUE) } != 0 {
                    attached.push(tid);
                }
            }
        }
        let ok = unsafe {
            if IsIconic(hwnd) != 0 {
                ShowWindow(hwnd, SW_RESTORE);
            }
            SetWindowPos(
                hwnd,
                HWND_TOP,
                0,
                0,
                0,
                0,
                SWP_NOMOVE | SWP_NOSIZE | SWP_SHOWWINDOW,
            );
            BringWindowToTop(hwnd);
            SetForegroundWindow(hwnd);
            SetActiveWindow(hwnd);
            if GetForegroundWindow() != hwnd {
                SwitchToThisWindow(hwnd, TRUE);
                GetForegroundWindow() == hwnd || IsWindow(hwnd) != 0
            } else {
                true
            }
        };
        for tid in attached {
            unsafe { AttachThreadInput(cur_tid, tid, FALSE) };
        }
        ok
    }

    unsafe extern "system" fn win_event_proc(
        _hook: HWINEVENTHOOK,
        event: u32,
        hwnd: HWND,
        id_object: i32,
        id_child: i32,
        _id_event_thread: u32,
        _event_time: u32,
    ) {
        if hwnd.is_null() || id_object != OBJID_WINDOW || id_child != 0 {
            return;
        }
        if matches!(
            event,
            EVENT_SYSTEM_FOREGROUND
                | EVENT_SYSTEM_MINIMIZESTART
                | EVENT_SYSTEM_MINIMIZEEND
                | EVENT_OBJECT_CREATE
                | EVENT_OBJECT_DESTROY
                | EVENT_OBJECT_SHOW
                | EVENT_OBJECT_HIDE
                | EVENT_OBJECT_NAMECHANGE
        ) {
            DIRTY.store(true, Ordering::Release);
        }
    }

    pub fn install_hook(app: AppHandle) {
        if HOOK_INSTALLED.swap(true, Ordering::SeqCst) {
            return;
        }
        std::thread::Builder::new()
            .name("aether-windows-hook".to_string())
            .spawn(move || unsafe {
                let flags = WINEVENT_OUTOFCONTEXT | WINEVENT_SKIPOWNPROCESS;
                let _h1 = SetWinEventHook(
                    EVENT_SYSTEM_FOREGROUND,
                    EVENT_SYSTEM_FOREGROUND,
                    std::ptr::null_mut(),
                    Some(win_event_proc),
                    0,
                    0,
                    flags,
                );
                let _h2 = SetWinEventHook(
                    EVENT_SYSTEM_MINIMIZESTART,
                    EVENT_SYSTEM_MINIMIZEEND,
                    std::ptr::null_mut(),
                    Some(win_event_proc),
                    0,
                    0,
                    flags,
                );
                let _h3 = SetWinEventHook(
                    EVENT_OBJECT_CREATE,
                    EVENT_OBJECT_NAMECHANGE,
                    std::ptr::null_mut(),
                    Some(win_event_proc),
                    0,
                    0,
                    flags,
                );
                let mut msg: MSG = std::mem::zeroed();
                loop {
                    while PeekMessageW(&mut msg, std::ptr::null_mut(), 0, 0, PM_REMOVE) != 0 {
                        TranslateMessage(&msg);
                        DispatchMessageW(&msg);
                    }
                    if DIRTY.swap(false, Ordering::AcqRel) {
                        std::thread::sleep(Duration::from_millis(80));
                        while PeekMessageW(&mut msg, std::ptr::null_mut(), 0, 0, PM_REMOVE) != 0 {
                            TranslateMessage(&msg);
                            DispatchMessageW(&msg);
                        }
                        DIRTY.store(false, Ordering::Release);
                        let _ = app.emit("aether:open-windows-changed", ());
                    }
                    std::thread::sleep(Duration::from_millis(40));
                }
            })
            .ok();
    }
}

#[cfg(not(windows))]
mod native {
    use super::OpenWindow;
    use tauri::AppHandle;

    pub fn list_open_windows_sync() -> Vec<OpenWindow> {
        Vec::new()
    }
    pub fn focus_window_sync(_hwnd: isize) -> bool {
        false
    }
    pub fn install_hook(_app: AppHandle) {}
}

#[tauri::command]
pub async fn list_open_windows() -> Result<Vec<OpenWindow>, String> {
    tauri::async_runtime::spawn_blocking(native::list_open_windows_sync)
        .await
        .map_err(|error| error.to_string())
}

#[tauri::command]
pub async fn focus_open_window(hwnd: isize) -> Result<bool, String> {
    tauri::async_runtime::spawn_blocking(move || native::focus_window_sync(hwnd))
        .await
        .map_err(|error| error.to_string())
}

pub fn install_hook(app: &AppHandle) {
    native::install_hook(app.clone());
}
