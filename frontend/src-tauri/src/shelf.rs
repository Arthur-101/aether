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
const THUMB_EXTS: &[&str] = &[
    "png", "jpg", "jpeg", "gif", "webp", "bmp", "ico", "svg",
    "mp4", "webm", "mkv", "mov", "avi", "m4v", "wmv",
];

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
    crate::paths::app_data_dir().join(SHELF_FILE)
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
        fn SHCreateItemFromParsingName(
            psz_path: *const u16,
            pbc: *mut std::ffi::c_void,
            riid: *const Guid,
            ppv: *mut *mut std::ffi::c_void,
        ) -> i32;
    }

    #[link(name = "ole32")]
    unsafe extern "system" {
        fn OleInitialize(pv_reserved: *mut std::ffi::c_void) -> i32;
        fn OleUninitialize();
        fn DoDragDrop(
            p_data_obj: *mut std::ffi::c_void,
            p_drop_source: *mut std::ffi::c_void,
            dw_ok_effects: u32,
            pdw_effect: *mut u32,
        ) -> i32;
    }

    #[repr(C)]
    #[derive(Clone, Copy, PartialEq, Eq)]
    struct Guid {
        data1: u32,
        data2: u16,
        data3: u16,
        data4: [u8; 8],
    }

    const IID_IUNKNOWN: Guid = Guid {
        data1: 0x0000_0000,
        data2: 0x0000,
        data3: 0x0000,
        data4: [0xC0, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x46],
    };
    const IID_IDROPSOURCE: Guid = Guid {
        data1: 0x0000_0121,
        data2: 0x0000,
        data3: 0x0000,
        data4: [0xC0, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x46],
    };
    const IID_IDATAOBJECT: Guid = Guid {
        data1: 0x0000_010E,
        data2: 0x0000,
        data3: 0x0000,
        data4: [0xC0, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x46],
    };
    const IID_ISHELLITEM: Guid = Guid {
        data1: 0x4382_6D1E,
        data2: 0xE718,
        data3: 0x42EE,
        data4: [0xBC, 0x55, 0xA1, 0xE2, 0x61, 0xC3, 0x7B, 0xFE],
    };
    const BHID_DATAOBJECT: Guid = Guid {
        data1: 0xB8C0_BD9F,
        data2: 0xED24,
        data3: 0x455C,
        data4: [0x83, 0xE6, 0xD5, 0x39, 0x0C, 0x4F, 0xE8, 0xC4],
    };

    const S_OK: i32 = 0;
    const E_NOINTERFACE: i32 = 0x8000_4002u32 as i32;
    const DRAGDROP_S_DROP: i32 = 0x0004_0100;
    const DRAGDROP_S_CANCEL: i32 = 0x0004_0101;
    const DRAGDROP_S_USEDEFAULTCURSORS: i32 = 0x0004_0102;
    const MK_LBUTTON: u32 = 0x0001;
    const DROPEFFECT_COPY: u32 = 1;
    const DROPEFFECT_LINK: u32 = 4;

    #[repr(C)]
    struct IUnknownVtbl {
        query_interface: unsafe extern "system" fn(
            *mut std::ffi::c_void,
            *const Guid,
            *mut *mut std::ffi::c_void,
        ) -> i32,
        add_ref: unsafe extern "system" fn(*mut std::ffi::c_void) -> u32,
        release: unsafe extern "system" fn(*mut std::ffi::c_void) -> u32,
    }

    #[repr(C)]
    struct IShellItemVtbl {
        base: IUnknownVtbl,
        bind_to_handler: unsafe extern "system" fn(
            *mut std::ffi::c_void,
            *mut std::ffi::c_void,
            *const Guid,
            *const Guid,
            *mut *mut std::ffi::c_void,
        ) -> i32,
    }

    #[repr(C)]
    struct IDropSourceVtbl {
        base: IUnknownVtbl,
        query_continue_drag:
            unsafe extern "system" fn(*mut std::ffi::c_void, i32, u32) -> i32,
        give_feedback: unsafe extern "system" fn(*mut std::ffi::c_void, u32) -> i32,
    }

    #[repr(C)]
    struct DropSource {
        vtbl: *const IDropSourceVtbl,
        refs: std::sync::atomic::AtomicU32,
    }

    unsafe extern "system" fn ds_query_interface(
        this: *mut std::ffi::c_void,
        riid: *const Guid,
        ppv: *mut *mut std::ffi::c_void,
    ) -> i32 {
        unsafe {
            if riid.is_null() || ppv.is_null() {
                return E_NOINTERFACE;
            }
            let iid = *riid;
            if iid == IID_IUNKNOWN || iid == IID_IDROPSOURCE {
                *ppv = this;
                ds_add_ref(this);
                S_OK
            } else {
                *ppv = std::ptr::null_mut();
                E_NOINTERFACE
            }
        }
    }

    unsafe extern "system" fn ds_add_ref(this: *mut std::ffi::c_void) -> u32 {
        unsafe {
            let src = &*(this as *mut DropSource);
            src.refs.fetch_add(1, std::sync::atomic::Ordering::Relaxed) + 1
        }
    }

    unsafe extern "system" fn ds_release(this: *mut std::ffi::c_void) -> u32 {
        unsafe {
            let src = &*(this as *mut DropSource);
            let prev = src.refs.fetch_sub(1, std::sync::atomic::Ordering::Release);
            if prev == 1 {
                std::sync::atomic::fence(std::sync::atomic::Ordering::Acquire);
                drop(Box::from_raw(this as *mut DropSource));
            }
            prev - 1
        }
    }

    unsafe extern "system" fn ds_query_continue_drag(
        _this: *mut std::ffi::c_void,
        f_escape_pressed: i32,
        grf_key_state: u32,
    ) -> i32 {
        if f_escape_pressed != 0 {
            DRAGDROP_S_CANCEL
        } else if (grf_key_state & MK_LBUTTON) == 0 {
            DRAGDROP_S_DROP
        } else {
            S_OK
        }
    }

    unsafe extern "system" fn ds_give_feedback(
        _this: *mut std::ffi::c_void,
        _dw_effect: u32,
    ) -> i32 {
        DRAGDROP_S_USEDEFAULTCURSORS
    }

    static DROP_SOURCE_VTBL: IDropSourceVtbl = IDropSourceVtbl {
        base: IUnknownVtbl {
            query_interface: ds_query_interface,
            add_ref: ds_add_ref,
            release: ds_release,
        },
        query_continue_drag: ds_query_continue_drag,
        give_feedback: ds_give_feedback,
    };

    #[link(name = "user32")]
    unsafe extern "system" {
        fn ReleaseCapture() -> i32;
        fn GetAsyncKeyState(vkey: i32) -> i16;
        fn ShowWindow(hwnd: isize, n_cmd_show: i32) -> i32;
    }

    const VK_LBUTTON: i32 = 0x01;
    const SW_HIDE: i32 = 0;
    const SW_SHOWNOACTIVATE: i32 = 4;

    /// Starts a real native OLE file drag (`DoDragDrop`) on the main UI thread
    /// (which owns the WebView2 message queue and active mouse input state).
    /// Temporarily hides the overlay window during the drag so the user can
    /// drop the file straight onto Explorer, Discord, browsers, etc.
    pub fn start_drag(hwnd: Option<isize>, path: &Path) -> Result<(), String> {
        let norm = path.to_string_lossy().replace('/', "\\");
        let wide: Vec<u16> = norm.encode_utf16().chain(std::iter::once(0)).collect();

        unsafe {
            if (GetAsyncKeyState(VK_LBUTTON) & (0x8000u16 as i16)) == 0 {
                log::info!("shelf drag skipped: left mouse button not held for {norm}");
                return Ok(());
            }

            let hr_ole = OleInitialize(std::ptr::null_mut());
            // S_OK (0) means we initialized OLE; S_FALSE (1) means it was already initialized.
            let need_uninit = hr_ole == S_OK;
            if hr_ole < 0 {
                log::warn!("OleInitialize failed for shelf drag: {hr_ole:#x}");
                return Err(format!("OleInitialize failed: {hr_ole:#x}"));
            }

            let mut shell_item: *mut std::ffi::c_void = std::ptr::null_mut();
            let hr_item = SHCreateItemFromParsingName(
                wide.as_ptr(),
                std::ptr::null_mut(),
                &IID_ISHELLITEM,
                &mut shell_item,
            );
            if hr_item != 0 || shell_item.is_null() {
                log::warn!("SHCreateItemFromParsingName failed ({hr_item:#x}) for {norm}");
                if need_uninit {
                    OleUninitialize();
                }
                return Err(format!("SHCreateItemFromParsingName failed: {hr_item:#x}"));
            }

            let mut data_obj: *mut std::ffi::c_void = std::ptr::null_mut();
            let vtbl = &*(*(shell_item as *mut *const IShellItemVtbl));
            let hr_data = (vtbl.bind_to_handler)(
                shell_item,
                std::ptr::null_mut(),
                &BHID_DATAOBJECT,
                &IID_IDATAOBJECT,
                &mut data_obj,
            );
            if hr_data != 0 || data_obj.is_null() {
                log::warn!("IShellItem::BindToHandler failed ({hr_data:#x}) for {norm}");
                (vtbl.base.release)(shell_item);
                if need_uninit {
                    OleUninitialize();
                }
                return Err(format!("IShellItem::BindToHandler failed: {hr_data:#x}"));
            }

            let _ = ReleaseCapture();
            if let Some(h) = hwnd {
                let _ = ShowWindow(h, SW_HIDE);
            }

            let drop_src = Box::into_raw(Box::new(DropSource {
                vtbl: &DROP_SOURCE_VTBL,
                refs: std::sync::atomic::AtomicU32::new(1),
            })) as *mut std::ffi::c_void;
            let mut effect: u32 = 0;
            let hr_drag = DoDragDrop(
                data_obj,
                drop_src,
                DROPEFFECT_COPY | DROPEFFECT_LINK,
                &mut effect,
            );
            log::info!("shelf drag finished: hr={hr_drag:#x} effect={effect} path={norm}");

            if let Some(h) = hwnd {
                let _ = ShowWindow(h, SW_SHOWNOACTIVATE);
            }

            ds_release(drop_src);
            let data_vtbl = &*(*(data_obj as *mut *const IUnknownVtbl));
            (data_vtbl.release)(data_obj);
            (vtbl.base.release)(shell_item);
            if need_uninit {
                OleUninitialize();
            }
        }
        Ok(())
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

#[cfg(target_os = "macos")]
mod native {
    use std::path::Path;
    use std::process::Command;

    fn escape_applescript(value: &str) -> String {
        value.replace('\\', "\\\\").replace('"', "\\\"")
    }

    pub fn copy_files(paths: &[String]) -> Result<(), String> {
        if paths.is_empty() {
            return Err("No existing paths to copy.".to_string());
        }
        let items: Vec<String> = paths
            .iter()
            .map(|p| format!("(POSIX file \"{}\")", escape_applescript(p)))
            .collect();
        let script = if items.len() == 1 {
            format!("set the clipboard to {}", items[0])
        } else {
            format!("set the clipboard to {{{}}}", items.join(", "))
        };
        let status = Command::new("osascript")
            .args(["-e", &script])
            .status()
            .map_err(|error| format!("Could not run osascript: {error}"))?;
        if status.success() {
            Ok(())
        } else {
            Err("Could not put the files on the clipboard.".to_string())
        }
    }

    pub fn reveal_path(path: &Path) -> Result<(), String> {
        let status = Command::new("open")
            .args(["-R", &path.to_string_lossy()])
            .status()
            .map_err(|error| format!("Could not reveal file in Finder: {error}"))?;
        if status.success() {
            Ok(())
        } else {
            Err("Finder could not reveal that item.".to_string())
        }
    }

    pub fn start_drag(_hwnd: Option<isize>, _path: &Path) -> Result<(), String> {
        Err("Native drag-out on macOS arrives in Phase 2 (NSDraggingSession).".to_string())
    }
}

#[cfg(all(not(windows), not(target_os = "macos")))]
mod native {
    use std::path::Path;

    pub fn copy_files(_paths: &[String]) -> Result<(), String> {
        Err("Copying files is only available on Windows.".to_string())
    }
    pub fn reveal_path(_path: &Path) -> Result<(), String> {
        Err("Revealing files is only available on Windows.".to_string())
    }
    pub fn start_drag(_hwnd: Option<isize>, _path: &Path) -> Result<(), String> {
        Err("Dragging files is only available on Windows.".to_string())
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

#[tauri::command]
pub fn start_shelf_drag(app: tauri::AppHandle, path: String) -> Result<(), String> {
    use tauri::Manager;
    let cleaned = clean_path(&path);
    if cleaned.is_empty() {
        return Err("Path not found.".to_string());
    }
    let abs = absolute_path(&cleaned);
    if !abs.exists() {
        return Err("Path not found.".to_string());
    }
    let hwnd = app
        .get_webview_window("main")
        .and_then(|window| crate::widgets::raw_hwnd(&window));
    app.run_on_main_thread(move || {
        if let Err(err) = native::start_drag(hwnd, &abs) {
            log::warn!("Shelf drag error: {err}");
        }
    })
    .map_err(|error| error.to_string())
}
