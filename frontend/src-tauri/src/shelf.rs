//! Native Rust Shelf storage, CF_HDROP clipboard copy, and Reveal in Explorer.
//!
//! Shares the exact `%APPDATA%\Aether\shelf.json` schema with `backend/shelf_api.py`
//! so Python downloads continue appending cleanly.

use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{SystemTime, UNIX_EPOCH};

const SHELF_FILE: &str = "shelf.json";
const THUMB_EXTS: &[&str] = &["png", "jpg", "jpeg", "gif", "webp", "bmp", "ico", "svg"];

static LOCK: Mutex<()> = Mutex::new(());

#[derive(Clone, Debug, Serialize, Deserialize)]
struct StoredItem {
    id: String,
    path: String,
    #[serde(default)]
    name: String,
    #[serde(default)]
    size: u64,
    #[serde(default)]
    is_dir: bool,
    #[serde(default)]
    added_at: f64,
    #[serde(default)]
    exists: bool,
    #[serde(default)]
    downloaded: bool,
}

#[derive(Clone, Debug, Serialize, Deserialize, Default)]
struct ShelfFile {
    #[serde(default)]
    items: Vec<StoredItem>,
}

#[derive(Clone, Debug, Serialize)]
pub struct ShelfItem {
    pub id: String,
    pub path: String,
    pub name: String,
    pub size: u64,
    pub is_dir: bool,
    pub added_at: f64,
    pub exists: bool,
    pub downloaded: bool,
    pub thumbnail_url: Option<String>,
}

#[derive(Clone, Debug, Serialize)]
pub struct ShelfPayload {
    pub items: Vec<ShelfItem>,
}

fn shelf_path() -> PathBuf {
    let base = std::env::var_os("APPDATA")
        .map(PathBuf::from)
        .unwrap_or_else(std::env::temp_dir);
    let dir = base.join("Aether");
    let _ = fs::create_dir_all(&dir);
    dir.join(SHELF_FILE)
}

fn clean_path(raw: &str) -> String {
    let text = raw.trim();
    if text.len() >= 2 {
        let bytes = text.as_bytes();
        let first = bytes[0];
        let last = bytes[bytes.len() - 1];
        if first == last && (first == b'"' || first == b'\'') {
            return text[1..text.len() - 1].trim().to_string();
        }
    }
    text.to_string()
}

fn absolute_path(raw: &str) -> PathBuf {
    let path = PathBuf::from(raw);
    if path.is_absolute() {
        path
    } else {
        std::env::current_dir()
            .map(|cwd| cwd.join(&path))
            .unwrap_or(path)
    }
}

fn norm_key(path: &str) -> String {
    absolute_path(path)
        .to_string_lossy()
        .replace('/', "\\")
        .to_lowercase()
}

fn is_supported_image(path: &Path) -> bool {
    if !path.is_file() {
        return false;
    }
    path.extension()
        .and_then(|s| s.to_str())
        .map(|ext| THUMB_EXTS.contains(&ext.to_lowercase().as_str()))
        .unwrap_or(false)
}

fn file_size(path: &Path, is_dir: bool) -> u64 {
    if is_dir {
        return 0;
    }
    fs::metadata(path).map(|m| m.len()).unwrap_or(0)
}

fn load_raw() -> Vec<StoredItem> {
    let Ok(text) = fs::read_to_string(shelf_path()) else {
        return Vec::new();
    };
    serde_json::from_str::<ShelfFile>(&text)
        .map(|file| file.items)
        .unwrap_or_default()
}

fn save_raw(items: &[StoredItem]) -> Result<(), String> {
    let path = shelf_path();
    let temp = path.with_extension("tmp");
    let data = serde_json::to_string_pretty(&ShelfFile {
        items: items.to_vec(),
    })
    .map_err(|error| error.to_string())?;
    fs::write(&temp, data).map_err(|error| error.to_string())?;
    fs::rename(&temp, &path).map_err(|error| error.to_string())
}

fn snapshot(items: Vec<StoredItem>) -> Vec<ShelfItem> {
    items
        .into_iter()
        .map(|item| {
            let p = Path::new(&item.path);
            let is_dir = p.is_dir();
            let exists = p.exists();
            let thumb = if exists && is_supported_image(p) {
                Some(format!(
                    "http://127.0.0.1:8765/api/shelf/{}/thumbnail",
                    item.id
                ))
            } else {
                None
            };
            ShelfItem {
                size: file_size(p, is_dir),
                name: if item.name.is_empty() {
                    p.file_name()
                        .map(|n| n.to_string_lossy().to_string())
                        .unwrap_or_else(|| item.path.clone())
                } else {
                    item.name
                },
                id: item.id,
                path: item.path,
                is_dir,
                added_at: item.added_at,
                exists,
                downloaded: item.downloaded,
                thumbnail_url: thumb,
            }
        })
        .collect()
}

fn new_id() -> String {
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    format!("{nanos:032x}")
}

fn now_secs() -> f64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs_f64())
        .unwrap_or(0.0)
}

#[cfg(windows)]
mod native {
    use std::path::Path;
    use std::process::Command;
    use std::thread;
    use std::time::Duration;
    use windows_sys::Win32::Foundation::{HGLOBAL, POINT};
    use windows_sys::Win32::System::DataExchange::{
        CloseClipboard, EmptyClipboard, OpenClipboard, SetClipboardData,
    };
    use windows_sys::Win32::System::Memory::{
        GlobalAlloc, GlobalLock, GlobalUnlock, GMEM_MOVEABLE,
    };

    #[link(name = "kernel32")]
    unsafe extern "system" {
        fn GlobalFree(hmem: HGLOBAL) -> HGLOBAL;
    }

    #[link(name = "shell32")]
    unsafe extern "system" {
        fn ILCreateFromPathW(psz_path: *const u16) -> *mut std::ffi::c_void;
        fn ILFree(pidl: *mut std::ffi::c_void);
        fn SHOpenFolderAndSelectItems(
            pidl_folder: *const std::ffi::c_void,
            cidl: u32,
            apidl: *const *const std::ffi::c_void,
            dw_flags: u32,
        ) -> i32;
    }

    const CF_HDROP: u32 = 15;

    #[repr(C)]
    struct DropFiles {
        p_files: u32,
        pt: POINT,
        f_nc: i32,
        f_wide: i32,
    }

    pub fn copy_files(paths: &[String]) -> Result<(), String> {
        let mut payload: Vec<u8> = Vec::new();
        let header = DropFiles {
            p_files: std::mem::size_of::<DropFiles>() as u32,
            pt: POINT { x: 0, y: 0 },
            f_nc: 0,
            f_wide: 1,
        };
        let header_bytes = unsafe {
            std::slice::from_raw_parts(
                (&header as *const DropFiles).cast::<u8>(),
                std::mem::size_of::<DropFiles>(),
            )
        };
        payload.extend_from_slice(header_bytes);
        for path in paths {
            for unit in path.encode_utf16() {
                payload.extend_from_slice(&unit.to_le_bytes());
            }
            payload.extend_from_slice(&0u16.to_le_bytes());
        }
        payload.extend_from_slice(&0u16.to_le_bytes());

        unsafe {
            let handle = GlobalAlloc(GMEM_MOVEABLE, payload.len());
            if handle.is_null() {
                return Err("Could not allocate the clipboard block.".to_string());
            }
            let ptr = GlobalLock(handle);
            if ptr.is_null() {
                GlobalFree(handle);
                return Err("Could not lock the clipboard block.".to_string());
            }
            std::ptr::copy_nonoverlapping(payload.as_ptr(), ptr.cast::<u8>(), payload.len());
            GlobalUnlock(handle);

            let mut opened = false;
            for _ in 0..5 {
                if OpenClipboard(std::ptr::null_mut()) != 0 {
                    opened = true;
                    break;
                }
                thread::sleep(Duration::from_millis(50));
            }
            if !opened {
                GlobalFree(handle);
                return Err("The clipboard is busy.".to_string());
            }
            EmptyClipboard();
            let set = SetClipboardData(CF_HDROP, handle);
            CloseClipboard();
            if set.is_null() {
                GlobalFree(handle);
                return Err("Could not put the files on the clipboard.".to_string());
            }
        }
        Ok(())
    }

    pub fn reveal_path(path: &Path) -> Result<(), String> {
        let norm = path.to_string_lossy().replace('/', "\\");
        let wide: Vec<u16> = norm.encode_utf16().chain(std::iter::once(0)).collect();
        unsafe {
            let pidl = ILCreateFromPathW(wide.as_ptr());
            if !pidl.is_null() {
                let hr = SHOpenFolderAndSelectItems(pidl, 0, std::ptr::null(), 0);
                ILFree(pidl);
                if hr == 0 {
                    return Ok(());
                }
            }
        }
        Command::new("explorer.exe")
            .arg(format!("/select,\"{norm}\""))
            .spawn()
            .map_err(|error| error.to_string())?;
        Ok(())
    }
}

#[cfg(not(windows))]
mod native {
    use std::path::Path;

    pub fn copy_files(_paths: &[String]) -> Result<(), String> {
        Err("Copying files is only available on Windows.".to_string())
    }
    pub fn reveal_path(_path: &Path) -> Result<(), String> {
        Err("Revealing files is only available on Windows.".to_string())
    }
}

#[tauri::command]
pub fn list_shelf() -> ShelfPayload {
    let _guard = LOCK.lock().unwrap_or_else(|e| e.into_inner());
    ShelfPayload {
        items: snapshot(load_raw()),
    }
}

#[tauri::command]
pub fn add_shelf_paths(paths: Vec<String>) -> Result<ShelfPayload, String> {
    let _guard = LOCK.lock().unwrap_or_else(|e| e.into_inner());
    if paths.len() == 1 {
        let cleaned = clean_path(&paths[0]);
        if cleaned.is_empty() || !absolute_path(&cleaned).exists() {
            return Err("File not found.".to_string());
        }
    }
    let mut items = load_raw();
    let mut known: HashSet<String> = items.iter().map(|item| norm_key(&item.path)).collect();
    for raw in paths {
        let cleaned = clean_path(&raw);
        if cleaned.is_empty() {
            continue;
        }
        let abs = absolute_path(&cleaned);
        if !abs.exists() {
            continue;
        }
        let abs_str = abs.to_string_lossy().to_string();
        let key = norm_key(&abs_str);
        if !known.insert(key) {
            continue;
        }
        let is_dir = abs.is_dir();
        let name = abs
            .file_name()
            .map(|n| n.to_string_lossy().to_string())
            .unwrap_or_else(|| abs_str.clone());
        items.push(StoredItem {
            id: new_id(),
            path: abs_str,
            name,
            size: file_size(&abs, is_dir),
            is_dir,
            added_at: now_secs(),
            exists: true,
            downloaded: false,
        });
    }
    save_raw(&items)?;
    Ok(ShelfPayload {
        items: snapshot(items),
    })
}

#[tauri::command]
pub fn remove_shelf_item(id: String) -> Result<ShelfPayload, String> {
    let _guard = LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let items: Vec<StoredItem> = load_raw()
        .into_iter()
        .filter(|item| item.id != id)
        .collect();
    save_raw(&items)?;
    Ok(ShelfPayload {
        items: snapshot(items),
    })
}

#[tauri::command]
pub fn clear_shelf() -> Result<ShelfPayload, String> {
    let _guard = LOCK.lock().unwrap_or_else(|e| e.into_inner());
    save_raw(&[])?;
    Ok(ShelfPayload { items: Vec::new() })
}

#[tauri::command]
pub fn copy_shelf_files(paths: Vec<String>) -> Result<usize, String> {
    let existing: Vec<String> = paths
        .into_iter()
        .map(|raw| clean_path(&raw))
        .filter(|s| !s.is_empty())
        .map(|s| absolute_path(&s))
        .filter(|p| p.exists())
        .map(|p| p.to_string_lossy().to_string())
        .collect();
    if existing.is_empty() {
        return Err("No existing paths to copy.".to_string());
    }
    native::copy_files(&existing)?;
    Ok(existing.len())
}

#[tauri::command]
pub fn reveal_shelf_path(path: String) -> Result<(), String> {
    let cleaned = clean_path(&path);
    if cleaned.is_empty() {
        return Err("Path not found.".to_string());
    }
    let abs = absolute_path(&cleaned);
    if !abs.exists() {
        return Err("Path not found.".to_string());
    }
    native::reveal_path(&abs)
}
