//! Native Windows pinned taskbar app discovery and launcher.
//!
//! Reads `%APPDATA%\Microsoft\Internet Explorer\Quick Launch\User Pinned\TaskBar`
//! in real Explorer `Taskband\Favorites` order, extracts cached 24x24 PNG icons
//! (with COM apartment init so `.lnk` shell icons resolve properly), and
//! launches entries via `ShellExecuteW` without constructing shell strings.

use serde::Serialize;
use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock};

#[derive(Clone, Debug, Serialize)]
pub struct TaskbarApp {
    pub id: String,
    pub name: String,
    pub path: String,
    pub icon: Option<String>,
    pub missing: bool,
}

static ICON_CACHE: OnceLock<Mutex<HashMap<String, Option<String>>>> = OnceLock::new();

fn icon_cache() -> &'static Mutex<HashMap<String, Option<String>>> {
    ICON_CACHE.get_or_init(|| Mutex::new(HashMap::new()))
}

fn pinned_folder() -> Option<PathBuf> {
    let appdata = std::env::var_os("APPDATA")?;
    Some(
        PathBuf::from(appdata)
            .join("Microsoft")
            .join("Internet Explorer")
            .join("Quick Launch")
            .join("User Pinned")
            .join("TaskBar"),
    )
}

fn stable_id(path: &str) -> String {
    // Simple deterministic FNV-1a hex digest so IDs stay stable across restarts.
    let norm = path.replace('/', "\\").to_lowercase();
    let mut hash: u64 = 0xcbf2_9ce4_8422_2325;
    for b in norm.bytes() {
        hash ^= b as u64;
        hash = hash.wrapping_mul(0x1000_0000_1b3);
    }
    format!("pin:{hash:014x}")
}

#[cfg(windows)]
mod native {
    use super::*;
    use base64::engine::general_purpose::STANDARD as BASE64;
    use base64::Engine;
    use std::ffi::c_void;
    use windows_sys::Win32::Graphics::Gdi::{
        CreateCompatibleDC, DeleteDC, DeleteObject, GetDIBits, GetObjectW, BITMAP, BITMAPINFO,
        BITMAPINFOHEADER, BI_RGB, DIB_RGB_COLORS, HBITMAP,
    };
    use windows_sys::Win32::System::Registry::{
        RegCloseKey, RegOpenKeyExW, RegQueryValueExW, HKEY, HKEY_CURRENT_USER, KEY_READ,
    };
    use windows_sys::Win32::UI::Shell::{
        ExtractIconExW, SHGetFileInfoW, ShellExecuteW, SHFILEINFOW, SHGFI_ICON, SHGFI_LARGEICON,
    };
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        DestroyIcon, GetIconInfo, HICON, ICONINFO, SW_SHOWNORMAL,
    };

    const COINIT_APARTMENTTHREADED: u32 = 0x2;
    const ICON_SIZE: usize = 24;

    #[link(name = "ole32")]
    unsafe extern "system" {
        fn CoInitializeEx(pv_reserved: *mut c_void, dw_co_init: u32) -> i32;
        fn CoUninitialize();
    }

    fn to_wide_null(s: &str) -> Vec<u16> {
        s.encode_utf16().chain(std::iter::once(0)).collect()
    }

    fn read_taskband_favorites() -> Option<Vec<u8>> {
        let subkey = to_wide_null("Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\Taskband");
        let value = to_wide_null("Favorites");
        let mut hkey: HKEY = std::ptr::null_mut();
        if unsafe { RegOpenKeyExW(HKEY_CURRENT_USER, subkey.as_ptr(), 0, KEY_READ, &mut hkey) } != 0
        {
            return None;
        }
        let mut size: u32 = 0;
        let rc = unsafe {
            RegQueryValueExW(
                hkey,
                value.as_ptr(),
                std::ptr::null_mut(),
                std::ptr::null_mut(),
                std::ptr::null_mut(),
                &mut size,
            )
        };
        if rc != 0 || size == 0 {
            unsafe { RegCloseKey(hkey) };
            return None;
        }
        let mut buf = vec![0u8; size as usize];
        let rc = unsafe {
            RegQueryValueExW(
                hkey,
                value.as_ptr(),
                std::ptr::null_mut(),
                std::ptr::null_mut(),
                buf.as_mut_ptr(),
                &mut size,
            )
        };
        unsafe { RegCloseKey(hkey) };
        if rc == 0 {
            buf.truncate(size as usize);
            Some(buf)
        } else {
            None
        }
    }

    pub fn order_shortcuts(shortcuts: Vec<PathBuf>) -> Vec<PathBuf> {
        if shortcuts.is_empty() {
            return shortcuts;
        }
        let Some(blob) = read_taskband_favorites() else {
            return shortcuts;
        };
        let by_name: HashMap<String, PathBuf> = shortcuts
            .iter()
            .filter_map(|p| {
                p.file_name()
                    .map(|n| (n.to_string_lossy().to_lowercase(), p.clone()))
            })
            .collect();
        let mut found: HashMap<String, (usize, PathBuf)> = HashMap::new();

        for offset in [0usize, 1usize] {
            if offset >= blob.len() {
                continue;
            }
            let units: Vec<u16> = blob[offset..]
                .chunks_exact(2)
                .map(|c| u16::from_le_bytes([c[0], c[1]]))
                .collect();
            let text = String::from_utf16_lossy(&units);
            let bytes = text.as_bytes();
            let mut i = 0usize;
            while i + 5 <= bytes.len() {
                if bytes[i..i + 4].eq_ignore_ascii_case(b".lnk") {
                    let end = i + 4;
                    let mut start = i;
                    while start > 0 && bytes[start - 1] >= 0x20 && bytes[start - 1] <= 0x7e {
                        start -= 1;
                    }
                    if end - start >= 6 {
                        let raw = &text[start..end];
                        let byte_pos = offset + start * 2;
                        for cut in 0..3 {
                            if start + cut < end {
                                let cand = raw[cut..].to_lowercase();
                                if let Some(path) = by_name.get(&cand) {
                                    found
                                        .entry(cand)
                                        .or_insert_with(|| (byte_pos, path.clone()));
                                    break;
                                }
                            }
                        }
                    }
                    i = end;
                } else {
                    i += 1;
                }
            }
        }

        if found.is_empty() {
            return shortcuts;
        }
        let mut ordered_pairs: Vec<(usize, PathBuf)> = found.into_values().collect();
        ordered_pairs.sort_by_key(|(pos, _)| *pos);
        let mut used: HashSet<String> = HashSet::new();
        let mut out: Vec<PathBuf> = Vec::with_capacity(shortcuts.len());
        for (_, p) in ordered_pairs {
            if let Some(name) = p.file_name() {
                used.insert(name.to_string_lossy().to_lowercase());
            }
            out.push(p);
        }
        for p in shortcuts {
            let key = p
                .file_name()
                .map(|n| n.to_string_lossy().to_lowercase())
                .unwrap_or_default();
            if !used.contains(&key) {
                out.push(p);
            }
        }
        out
    }

    unsafe fn dib_bgra(hbitmap: HBITMAP, width: i32, height: i32) -> Option<Vec<u8>> {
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

    fn downsample_rgba(
        src: &[u8],
        src_w: usize,
        src_h: usize,
        dst_w: usize,
        dst_h: usize,
    ) -> Vec<u8> {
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

    fn encode_png(rgba: &[u8]) -> Option<String> {
        let mut bytes = Vec::new();
        {
            let mut encoder = png::Encoder::new(&mut bytes, ICON_SIZE as u32, ICON_SIZE as u32);
            encoder.set_color(png::ColorType::Rgba);
            encoder.set_depth(png::BitDepth::Eight);
            let mut writer = encoder.write_header().ok()?;
            writer.write_image_data(rgba).ok()?;
        }
        Some(format!("data:image/png;base64,{}", BASE64.encode(bytes)))
    }

    fn extract_icon(path: &Path) -> Option<String> {
        let path_str = path.to_string_lossy().to_string();
        if let Ok(cache) = icon_cache().lock() {
            if let Some(hit) = cache.get(&path_str) {
                return hit.clone();
            }
        }
        let wide = to_wide_null(&path_str);
        let icon = unsafe {
            let mut shfi: SHFILEINFOW = std::mem::zeroed();
            let mut hicon: HICON = std::ptr::null_mut();
            let ok = SHGetFileInfoW(
                wide.as_ptr(),
                0,
                &mut shfi,
                std::mem::size_of::<SHFILEINFOW>() as u32,
                SHGFI_ICON | SHGFI_LARGEICON,
            );
            if ok != 0 && !shfi.hIcon.is_null() {
                hicon = shfi.hIcon;
            } else {
                ExtractIconExW(wide.as_ptr(), 0, &mut hicon, std::ptr::null_mut(), 1);
            }
            if hicon.is_null() {
                None
            } else {
                let mut info: ICONINFO = std::mem::zeroed();
                let res = if GetIconInfo(hicon, &mut info) != 0 {
                    let inner = if !info.hbmColor.is_null() {
                        let mut bmp: BITMAP = std::mem::zeroed();
                        if GetObjectW(
                            info.hbmColor,
                            std::mem::size_of::<BITMAP>() as i32,
                            (&mut bmp as *mut BITMAP).cast(),
                        ) != 0
                            && bmp.bmWidth > 0
                            && bmp.bmHeight > 0
                        {
                            dib_bgra(info.hbmColor, bmp.bmWidth, bmp.bmHeight).and_then(|mut raw| {
                                let mut has_alpha = false;
                                for px in raw.chunks_exact_mut(4) {
                                    px.swap(0, 2);
                                    if px[3] != 0 {
                                        has_alpha = true;
                                    }
                                }
                                if !has_alpha && !info.hbmMask.is_null() {
                                    if let Some(mask) =
                                        dib_bgra(info.hbmMask, bmp.bmWidth, bmp.bmHeight)
                                    {
                                        for (px, m) in
                                            raw.chunks_exact_mut(4).zip(mask.chunks_exact(4))
                                        {
                                            let luma = (0.299 * m[2] as f32
                                                + 0.587 * m[1] as f32
                                                + 0.114 * m[0] as f32)
                                                .round()
                                                .clamp(0.0, 255.0)
                                                as u8;
                                            px[3] = 255u8.saturating_sub(luma);
                                        }
                                    }
                                }
                                let resized = downsample_rgba(
                                    &raw,
                                    bmp.bmWidth as usize,
                                    bmp.bmHeight as usize,
                                    ICON_SIZE,
                                    ICON_SIZE,
                                );
                                encode_png(&resized)
                            })
                        } else {
                            None
                        }
                    } else {
                        None
                    };
                    if !info.hbmColor.is_null() {
                        DeleteObject(info.hbmColor);
                    }
                    if !info.hbmMask.is_null() {
                        DeleteObject(info.hbmMask);
                    }
                    inner
                } else {
                    None
                };
                DestroyIcon(hicon);
                res
            }
        };
        if let Ok(mut cache) = icon_cache().lock() {
            cache.insert(path_str, icon.clone());
        }
        icon
    }

    pub fn list_pins() -> Vec<TaskbarApp> {
        let Some(folder) = pinned_folder() else {
            return Vec::new();
        };
        let Ok(entries) = fs::read_dir(&folder) else {
            return Vec::new();
        };
        let shortcuts: Vec<PathBuf> = entries
            .flatten()
            .map(|e| e.path())
            .filter(|p| {
                p.is_file()
                    && p.extension()
                        .and_then(|e| e.to_str())
                        .map(|e| matches!(e.to_lowercase().as_str(), "lnk" | "url" | "exe"))
                        .unwrap_or(false)
            })
            .collect();
        let ordered = order_shortcuts(shortcuts);

        let co_hr = unsafe { CoInitializeEx(std::ptr::null_mut(), COINIT_APARTMENTTHREADED) };
        let should_uninit = co_hr >= 0;

        let apps: Vec<TaskbarApp> = ordered
            .into_iter()
            .map(|path| {
                let path_str = path.to_string_lossy().to_string();
                let name = path
                    .file_stem()
                    .or_else(|| path.file_name())
                    .map(|n| n.to_string_lossy().trim().to_string())
                    .unwrap_or_else(|| path_str.clone());
                let missing = !path.exists();
                let icon = extract_icon(&path);
                TaskbarApp {
                    id: stable_id(&path_str),
                    name,
                    path: path_str,
                    icon,
                    missing,
                }
            })
            .collect();

        if should_uninit {
            unsafe { CoUninitialize() };
        }
        apps
    }

    pub fn launch(path: &str) -> bool {
        let trimmed = path.trim();
        if trimmed.is_empty() {
            return false;
        }
        let wide = to_wide_null(trimmed);
        let rc = unsafe {
            ShellExecuteW(
                std::ptr::null_mut(),
                std::ptr::null(),
                wide.as_ptr(),
                std::ptr::null(),
                std::ptr::null(),
                SW_SHOWNORMAL,
            )
        };
        (rc as isize) > 32
    }
}

#[cfg(not(windows))]
mod native {
    use super::TaskbarApp;

    pub fn list_pins() -> Vec<TaskbarApp> {
        Vec::new()
    }
    pub fn launch(_path: &str) -> bool {
        false
    }
}

#[tauri::command]
pub async fn list_taskbar_apps() -> Result<Vec<TaskbarApp>, String> {
    tauri::async_runtime::spawn_blocking(native::list_pins)
        .await
        .map_err(|error| error.to_string())
}

#[tauri::command]
pub async fn launch_taskbar_app(path: String) -> Result<bool, String> {
    tauri::async_runtime::spawn_blocking(move || native::launch(&path))
        .await
        .map_err(|error| error.to_string())
}
