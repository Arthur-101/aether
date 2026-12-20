//! Reserves a strip at the top of the primary monitor through the Windows
//! shell AppBar API, so maximized windows stop at the Full Bar overlay instead
//! of sliding underneath it.
//!
//! The registration is owned by a dedicated hidden helper window. Registering
//! the main overlay HWND instead would let `ABM_SETPOS` move/resize the main
//! window behind `overlay.rs`'s back, fighting its dynamic dashboard and
//! notification resizes.

use std::sync::Mutex;

use tauri::{AppHandle, Manager};

#[derive(Clone, Copy, PartialEq, Eq)]
struct Applied {
    height: i32,
    x: i32,
    y: i32,
    width: i32,
}

struct State {
    registered: bool,
    applied: Option<Applied>,
}

static STATE: Mutex<State> = Mutex::new(State {
    registered: false,
    applied: None,
});

#[cfg(windows)]
mod native {
    use std::sync::atomic::{AtomicIsize, Ordering};

    use windows_sys::Win32::Foundation::{HWND, LPARAM, LRESULT, RECT, WPARAM};
    use windows_sys::Win32::System::LibraryLoader::GetModuleHandleW;
    use windows_sys::Win32::UI::Shell::{
        ABE_TOP, ABM_NEW, ABM_QUERYPOS, ABM_REMOVE, ABM_SETPOS, APPBARDATA, SHAppBarMessage,
    };
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        CreateWindowExW, DefWindowProcW, RegisterClassExW, WNDCLASSEXW, WS_EX_NOACTIVATE,
        WS_EX_TOOLWINDOW, WS_POPUP,
    };

    use super::{Applied, STATE};

    static HELPER_HWND: AtomicIsize = AtomicIsize::new(0);

    unsafe extern "system" fn window_proc(
        hwnd: HWND,
        msg: u32,
        wparam: WPARAM,
        lparam: LPARAM,
    ) -> LRESULT {
        unsafe { DefWindowProcW(hwnd, msg, wparam, lparam) }
    }

    /// Lazily creates the hidden helper window on the main thread. It is never
    /// shown, never activates, and only exists so the AppBar registration has
    /// an HWND distinct from the main overlay.
    fn helper_hwnd() -> Option<HWND> {
        let existing = HELPER_HWND.load(Ordering::SeqCst);
        if existing != 0 {
            return Some(existing as HWND);
        }
        unsafe {
            let instance = GetModuleHandleW(std::ptr::null());
            let class_name: Vec<u16> = "AetherAppBarHelper\0".encode_utf16().collect();
            let class = WNDCLASSEXW {
                cbSize: std::mem::size_of::<WNDCLASSEXW>() as u32,
                lpfnWndProc: Some(window_proc),
                hInstance: instance,
                lpszClassName: class_name.as_ptr(),
                ..Default::default()
            };
            // Fails harmlessly when the class already exists from an earlier
            // attempt; CreateWindowExW is the real check.
            RegisterClassExW(&class);
            let hwnd = CreateWindowExW(
                WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE,
                class_name.as_ptr(),
                class_name.as_ptr(),
                WS_POPUP,
                0,
                0,
                0,
                0,
                std::ptr::null_mut(),
                std::ptr::null_mut(),
                instance,
                std::ptr::null(),
            );
            if hwnd.is_null() {
                return None;
            }
            HELPER_HWND.store(hwnd as isize, Ordering::SeqCst);
            Some(hwnd)
        }
    }

    fn remove(hwnd: HWND) {
        let mut data = APPBARDATA {
            cbSize: std::mem::size_of::<APPBARDATA>() as u32,
            hWnd: hwnd,
            ..Default::default()
        };
        unsafe {
            SHAppBarMessage(ABM_REMOVE, &mut data);
        }
    }

    fn reassert(main_hwnd: isize, target_y: Option<i32>) {
        if main_hwnd != 0 {
            if let Some(target_y) = target_y {
                crate::overlay::reassert_top(main_hwnd, target_y);
            }
        }
    }

    pub fn apply(
        height: i32,
        x: i32,
        y: i32,
        width: i32,
        main_hwnd: isize,
        target_y: Option<i32>,
    ) -> bool {
        let mut state = STATE.lock().unwrap_or_else(|error| error.into_inner());

        if height <= 0 {
            let mut changed = false;
            if state.registered {
                if let Some(hwnd) = helper_hwnd() {
                    remove(hwnd);
                }
                state.registered = false;
                state.applied = None;
                changed = true;
            }
            reassert(main_hwnd, target_y);
            return changed;
        }

        let target = Applied {
            height,
            x,
            y,
            width,
        };
        if state.registered && state.applied == Some(target) {
            reassert(main_hwnd, target_y);
            return false;
        }

        let Some(hwnd) = helper_hwnd() else {
            log::warn!("Could not create the AppBar helper window");
            return false;
        };

        let mut data = APPBARDATA {
            cbSize: std::mem::size_of::<APPBARDATA>() as u32,
            hWnd: hwnd,
            uCallbackMessage: 0,
            uEdge: ABE_TOP,
            rc: RECT {
                left: x,
                top: y,
                right: x.saturating_add(width),
                bottom: y.saturating_add(height),
            },
            lParam: 0,
        };

        if !state.registered {
            let ok = unsafe { SHAppBarMessage(ABM_NEW, &mut data) };
            if ok == 0 {
                log::warn!("SHAppBarMessage(ABM_NEW) failed");
                return false;
            }
            state.registered = true;
        }

        unsafe {
            SHAppBarMessage(ABM_QUERYPOS, &mut data);
            data.rc.left = x;
            data.rc.right = x.saturating_add(width);
            data.rc.bottom = data.rc.top.saturating_add(height);
            if SHAppBarMessage(ABM_SETPOS, &mut data) == 0 {
                log::warn!("SHAppBarMessage(ABM_SETPOS) failed");
                remove(hwnd);
                state.registered = false;
                state.applied = None;
                reassert(main_hwnd, target_y);
                return true;
            }
        }

        state.applied = Some(target);
        reassert(main_hwnd, target_y);
        true
    }

    pub fn clear() {
        let mut state = STATE.lock().unwrap_or_else(|error| error.into_inner());
        if state.registered {
            if let Some(hwnd) = helper_hwnd() {
                remove(hwnd);
            }
            state.registered = false;
            state.applied = None;
        }
    }
}

#[cfg(not(windows))]
mod native {
    pub fn apply(
        _height: i32,
        _x: i32,
        _y: i32,
        _width: i32,
        _main_hwnd: isize,
        _target_y: Option<i32>,
    ) -> bool {
        false
    }
    pub fn clear() {}
}

fn run_apply(
    app: AppHandle,
    height: i32,
    x: i32,
    y: i32,
    width: i32,
    main_hwnd: isize,
    target_y: Option<i32>,
) -> Result<(), String> {
    let follow_app = app.clone();
    app.run_on_main_thread(move || {
        let changed = native::apply(height, x, y, width, main_hwnd, target_y);
        if changed && main_hwnd != 0 {
            if let Some(target_y) = target_y {
                std::thread::spawn(move || {
                    for delay in [80u64, 220, 450] {
                        std::thread::sleep(std::time::Duration::from_millis(delay));
                        let app_handle = follow_app.clone();
                        let _ = app_handle.run_on_main_thread(move || {
                            crate::overlay::reassert_top(main_hwnd, target_y);
                        });
                    }
                });
            }
        }
    })
    .map_err(|error| error.to_string())
}

/// Reserves `height` physical pixels at the top of the primary monitor, or
/// releases the reservation when `height <= 0`.
#[tauri::command]
pub async fn set_appbar_reserved(app: AppHandle, height: f64) -> Result<(), String> {
    let window = app.get_webview_window("main");
    let main_hwnd = window
        .as_ref()
        .and_then(|w| crate::widgets::raw_hwnd(w))
        .unwrap_or(0);

    if !height.is_finite() || height.round() as i32 <= 0 {
        let target_y = window
            .as_ref()
            .and_then(|w| w.primary_monitor().ok().flatten())
            .map(|monitor| monitor.position().y - 1);
        return run_apply(app, 0, 0, 0, 0, main_hwnd, target_y);
    }

    let height = height.round() as i32;
    let window = window.ok_or_else(|| "The main window is not available".to_string())?;
    let monitor = window
        .primary_monitor()
        .map_err(|error| error.to_string())?
        .ok_or_else(|| "The primary monitor is not available".to_string())?;
    let origin = monitor.position();
    let size = monitor.size();
    let x = origin.x;
    let y = origin.y;
    let width = size.width as i32;
    let target_y = Some(origin.y - 1);

    run_apply(app, height, x, y, width, main_hwnd, target_y)
}

/// Releases the AppBar reservation. Called synchronously from `RunEvent::Exit`
/// (on the main thread) so Windows immediately restores the screen space.
pub fn clear(_app: &AppHandle) {
    native::clear();
}
