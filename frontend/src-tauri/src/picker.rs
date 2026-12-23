//! Native Windows open-file and folder picker dialogs.
//!
//! Mirrors `backend/system_api.py`'s Win32 `GetOpenFileNameW` and
//! `IFileOpenDialog` (`FOS_PICKFOLDERS`) dialogs without needing Python or Tk.

use std::sync::Mutex;

static DIALOG_LOCK: Mutex<()> = Mutex::new(());

#[cfg(windows)]
mod native {
    use std::ffi::c_void;
    use windows_sys::Win32::Foundation::HWND;

    const OFN_FILEMUSTEXIST: u32 = 0x0000_1000;
    const OFN_PATHMUSTEXIST: u32 = 0x0000_0800;
    const OFN_NOCHANGEDIR: u32 = 0x0000_0008;
    const OFN_EXPLORER: u32 = 0x0008_0000;

    const COINIT_APARTMENTTHREADED: u32 = 0x2;
    const CLSCTX_INPROC_SERVER: u32 = 0x1;
    const FOS_PICKFOLDERS: u32 = 0x0000_0020;
    const FOS_FORCEFILESYSTEM: u32 = 0x0000_0040;
    const FOS_PATHMUSTEXIST: u32 = 0x0000_0800;
    const SIGDN_FILESYSPATH: u32 = 0x8005_8000;

    #[repr(C)]
    struct Guid {
        data1: u32,
        data2: u16,
        data3: u16,
        data4: [u8; 8],
    }

    const CLSID_FILE_OPEN_DIALOG: Guid = Guid {
        data1: 0xDC1C_5A9C,
        data2: 0xE88A,
        data3: 0x4DDE,
        data4: [0xA5, 0xA1, 0x60, 0xF8, 0x2A, 0x20, 0xAE, 0xF7],
    };
    const IID_IFILE_OPEN_DIALOG: Guid = Guid {
        data1: 0xD57C_7288,
        data2: 0xD4AD,
        data3: 0x4768,
        data4: [0xBE, 0x02, 0x9D, 0x96, 0x95, 0x32, 0xD9, 0x60],
    };

    #[repr(C)]
    struct OpenFileNameW {
        l_struct_size: u32,
        hwnd_owner: HWND,
        h_instance: *mut c_void,
        lpstr_filter: *const u16,
        lpstr_custom_filter: *mut u16,
        n_max_cust_filter: u32,
        n_filter_index: u32,
        lpstr_file: *mut u16,
        n_max_file: u32,
        lpstr_file_title: *mut u16,
        n_max_file_title: u32,
        lpstr_initial_dir: *const u16,
        lpstr_title: *const u16,
        flags: u32,
        n_file_offset: u16,
        n_file_extension: u16,
        lpstr_def_ext: *const u16,
        l_cust_data: isize,
        lpfn_hook: *const c_void,
        lp_template_name: *const u16,
        pv_reserved: *mut c_void,
        dw_reserved: u32,
        flags_ex: u32,
    }

    #[link(name = "comdlg32")]
    unsafe extern "system" {
        fn GetOpenFileNameW(lpofn: *mut OpenFileNameW) -> i32;
    }

    #[link(name = "ole32")]
    unsafe extern "system" {
        fn CoInitializeEx(pv_reserved: *mut c_void, dw_co_init: u32) -> i32;
        fn CoUninitialize();
        fn CoCreateInstance(
            rclsid: *const Guid,
            p_unk_outer: *mut c_void,
            dw_cls_context: u32,
            riid: *const Guid,
            ppv: *mut *mut c_void,
        ) -> i32;
        fn CoTaskMemFree(pv: *mut c_void);
    }

    fn to_wide_null(s: &str) -> Vec<u16> {
        s.encode_utf16().chain(std::iter::once(0)).collect()
    }

    fn filter_pairs(key: &str) -> &'static [(&'static str, &'static str)] {
        match key {
            "gguf" => &[("GGUF models", "*.gguf"), ("All files", "*.*")],
            "onnx" => &[("ONNX models", "*.onnx"), ("All files", "*.*")],
            "audio" => &[("Audio files", "*.wav;*.mp3;*.flac"), ("All files", "*.*")],
            "image" => &[("Images", "*.png;*.jpg;*.jpeg;*.webp"), ("All files", "*.*")],
            "widget_media" => &[
                (
                    "Images and videos",
                    "*.png;*.jpg;*.jpeg;*.gif;*.webp;*.bmp;*.svg;*.mp4;*.webm;*.mov;*.m4v",
                ),
                ("Images", "*.png;*.jpg;*.jpeg;*.gif;*.webp;*.bmp;*.svg"),
                ("Videos", "*.mp4;*.webm;*.mov;*.m4v"),
                ("All files", "*.*"),
            ],
            "document" => &[("Documents", "*.pdf;*.docx;*.md"), ("All files", "*.*")],
            "app" => &[("Apps and shortcuts", "*.exe;*.lnk"), ("All files", "*.*")],
            _ => &[("All files", "*.*")],
        }
    }

    fn build_filter_wide(key: &str) -> Vec<u16> {
        let mut wide: Vec<u16> = Vec::new();
        for (label, pattern) in filter_pairs(key) {
            wide.extend(label.encode_utf16());
            wide.push(0);
            wide.extend(pattern.encode_utf16());
            wide.push(0);
        }
        wide.push(0);
        wide
    }

    pub fn open_file(title: &str, filter_key: &str) -> Option<String> {
        let filter = build_filter_wide(filter_key);
        let title_w = to_wide_null(title);
        let mut file_buf = vec![0u16; 32768];
        let mut ofn: OpenFileNameW = unsafe { std::mem::zeroed() };
        ofn.l_struct_size = std::mem::size_of::<OpenFileNameW>() as u32;
        ofn.lpstr_filter = filter.as_ptr();
        ofn.n_filter_index = 1;
        ofn.lpstr_file = file_buf.as_mut_ptr();
        ofn.n_max_file = file_buf.len() as u32;
        ofn.lpstr_title = title_w.as_ptr();
        ofn.flags = OFN_EXPLORER | OFN_FILEMUSTEXIST | OFN_PATHMUSTEXIST | OFN_NOCHANGEDIR;

        let ok = unsafe { GetOpenFileNameW(&mut ofn) };
        if ok == 0 {
            return None;
        }
        let len = file_buf.iter().position(|&c| c == 0).unwrap_or(0);
        if len == 0 {
            None
        } else {
            Some(String::from_utf16_lossy(&file_buf[..len]))
        }
    }

    unsafe fn vtbl_fn(obj: *mut c_void, index: usize) -> *const c_void {
        let vtbl = unsafe { *(obj as *const *const *const c_void) };
        unsafe { *vtbl.add(index) }
    }

    pub fn open_folder(title: &str) -> Option<String> {
        unsafe {
            let co_hr = CoInitializeEx(std::ptr::null_mut(), COINIT_APARTMENTTHREADED);
            let should_uninit = co_hr >= 0;
            let mut dialog: *mut c_void = std::ptr::null_mut();
            let hr = CoCreateInstance(
                &CLSID_FILE_OPEN_DIALOG,
                std::ptr::null_mut(),
                CLSCTX_INPROC_SERVER,
                &IID_IFILE_OPEN_DIALOG,
                &mut dialog,
            );
            if hr < 0 || dialog.is_null() {
                if should_uninit {
                    CoUninitialize();
                }
                return None;
            }

            type ReleaseFn = unsafe extern "system" fn(*mut c_void) -> u32;
            type ShowFn = unsafe extern "system" fn(*mut c_void, HWND) -> i32;
            type GetOptsFn = unsafe extern "system" fn(*mut c_void, *mut u32) -> i32;
            type SetOptsFn = unsafe extern "system" fn(*mut c_void, u32) -> i32;
            type SetTitleFn = unsafe extern "system" fn(*mut c_void, *const u16) -> i32;
            type GetResultFn = unsafe extern "system" fn(*mut c_void, *mut *mut c_void) -> i32;
            type GetDisplayNameFn =
                unsafe extern "system" fn(*mut c_void, u32, *mut *mut u16) -> i32;

            let release_dialog: ReleaseFn = std::mem::transmute(vtbl_fn(dialog, 2));
            let get_opts: GetOptsFn = std::mem::transmute(vtbl_fn(dialog, 10));
            let set_opts: SetOptsFn = std::mem::transmute(vtbl_fn(dialog, 9));
            let set_title: SetTitleFn = std::mem::transmute(vtbl_fn(dialog, 17));
            let show: ShowFn = std::mem::transmute(vtbl_fn(dialog, 3));
            let get_result: GetResultFn = std::mem::transmute(vtbl_fn(dialog, 20));

            let mut opts: u32 = 0;
            if get_opts(dialog, &mut opts) >= 0 {
                set_opts(
                    dialog,
                    opts | FOS_PICKFOLDERS | FOS_FORCEFILESYSTEM | FOS_PATHMUSTEXIST,
                );
            }
            let title_w = to_wide_null(title);
            let _ = set_title(dialog, title_w.as_ptr());

            let mut out: Option<String> = None;
            if show(dialog, std::ptr::null_mut()) >= 0 {
                let mut item: *mut c_void = std::ptr::null_mut();
                if get_result(dialog, &mut item) >= 0 && !item.is_null() {
                    let release_item: ReleaseFn = std::mem::transmute(vtbl_fn(item, 2));
                    let get_name: GetDisplayNameFn = std::mem::transmute(vtbl_fn(item, 5));
                    let mut raw_ptr: *mut u16 = std::ptr::null_mut();
                    if get_name(item, SIGDN_FILESYSPATH, &mut raw_ptr) >= 0 && !raw_ptr.is_null() {
                        let mut len = 0usize;
                        while *raw_ptr.add(len) != 0 {
                            len += 1;
                        }
                        if len > 0 {
                            out = Some(String::from_utf16_lossy(std::slice::from_raw_parts(
                                raw_ptr, len,
                            )));
                        }
                        CoTaskMemFree(raw_ptr.cast());
                    }
                    release_item(item);
                }
            }

            release_dialog(dialog);
            if should_uninit {
                CoUninitialize();
            }
            out
        }
    }
}

#[cfg(target_os = "macos")]
mod native {
    use std::process::Command;

    fn escape_applescript(s: &str) -> String {
        s.replace('\\', "\\\\")
            .replace('"', "\\\"")
            .replace(['\r', '\n'], " ")
    }

    fn run(script: &str) -> Option<String> {
        let out = Command::new("osascript")
            .arg("-e")
            .arg(script)
            .output()
            .ok()?;
        if !out.status.success() {
            return None;
        }
        let path = String::from_utf8(out.stdout).ok()?;
        let path = path.trim_end_matches(['\r', '\n']).to_string();
        if path.is_empty() {
            None
        } else {
            Some(path)
        }
    }

    fn type_clause(filter_key: &str) -> &'static str {
        match filter_key {
            "gguf" => r#" of type {"gguf"}"#,
            "onnx" => r#" of type {"onnx"}"#,
            "image" => {
                r#" of type {"png", "jpg", "jpeg", "webp", "gif", "bmp", "tif", "tiff", "heic", "svg"}"#
            }
            "video" => r#" of type {"mp4", "mov", "mkv", "avi", "webm", "m4v"}"#,
            "media" => {
                r#" of type {"mp4", "mov", "mkv", "avi", "webm", "m4v", "mp3", "wav", "flac", "aac", "m4a", "ogg", "png", "jpg", "jpeg", "webp", "gif"}"#
            }
            "notes" => r#" of type {"txt", "md", "markdown", "rtf", "rtfd"}"#,
            "pdf" => r#" of type {"pdf"}"#,
            _ => "",
        }
    }

    pub fn open_file(title: &str, filter_key: &str) -> Option<String> {
        let prompt = escape_applescript(title);
        let script = format!(
            "POSIX path of (choose file with prompt \"{}\"{})",
            prompt,
            type_clause(filter_key)
        );
        run(&script)
    }

    pub fn open_folder(title: &str) -> Option<String> {
        let prompt = escape_applescript(title);
        let script = format!("POSIX path of (choose folder with prompt \"{}\")", prompt);
        run(&script)
    }
}

#[cfg(all(not(windows), not(target_os = "macos")))]
mod native {
    pub fn open_file(_title: &str, _filter_key: &str) -> Option<String> {
        None
    }
    pub fn open_folder(_title: &str) -> Option<String> {
        None
    }
}

#[tauri::command]
pub async fn pick_native_path(
    kind: String,
    filter: Option<String>,
    title: Option<String>,
) -> Result<Option<String>, String> {
    let filter_key = filter.unwrap_or_else(|| "gguf".to_string());
    let is_dir = kind.eq_ignore_ascii_case("directory") || kind.eq_ignore_ascii_case("folder");
    let dialog_title = title.unwrap_or_else(|| {
        if is_dir {
            "Select folder".to_string()
        } else {
            "Select file".to_string()
        }
    });
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = DIALOG_LOCK.lock().unwrap_or_else(|e| e.into_inner());
        if is_dir {
            native::open_folder(&dialog_title)
        } else {
            native::open_file(&dialog_title, &filter_key)
        }
    })
    .await
    .map_err(|error| error.to_string())
}
