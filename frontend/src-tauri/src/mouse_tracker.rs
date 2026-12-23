//! Native Windows global cursor tracker for overlay click-through and
//! auto-hide reveal.
//!
//! Uses throttled `GetCursorPos` sampling (40 ms) instead of a low-level
//! `WH_MOUSE_LL` hook so cursor input in games and other apps is never
//! delayed, and emits `aether:mouse-position` only when the cursor moves.

use serde::Serialize;
use std::sync::atomic::{AtomicBool, Ordering};
use std::thread;
use std::time::Duration;
use tauri::Emitter;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
pub struct MousePosition {
    pub x: i32,
    pub y: i32,
}

#[cfg(windows)]
fn cursor_pos() -> Option<MousePosition> {
    use windows_sys::Win32::Foundation::POINT;
    use windows_sys::Win32::UI::WindowsAndMessaging::GetCursorPos;

    let mut pt = POINT { x: 0, y: 0 };
    if unsafe { GetCursorPos(&mut pt) } != 0 {
        Some(MousePosition { x: pt.x, y: pt.y })
    } else {
        None
    }
}

#[cfg(target_os = "macos")]
fn cursor_pos() -> Option<MousePosition> {
    use std::ffi::c_void;

    #[repr(C)]
    #[derive(Clone, Copy)]
    struct CGPoint {
        x: f64,
        y: f64,
    }

    #[link(name = "CoreGraphics", kind = "framework")]
    unsafe extern "C" {
        fn CGEventCreate(source: *const c_void) -> *mut c_void;
        fn CGEventGetLocation(event: *const c_void) -> CGPoint;
    }

    #[link(name = "CoreFoundation", kind = "framework")]
    unsafe extern "C" {
        fn CFRelease(cf: *const c_void);
    }

    unsafe {
        let ev = CGEventCreate(std::ptr::null());
        if ev.is_null() {
            return None;
        }
        let pt = CGEventGetLocation(ev);
        CFRelease(ev);
        Some(MousePosition {
            x: pt.x.round() as i32,
            y: pt.y.round() as i32,
        })
    }
}

#[cfg(all(not(windows), not(target_os = "macos")))]
fn cursor_pos() -> Option<MousePosition> {
    None
}

pub fn start_tracker(app: &tauri::AppHandle) {
    static STARTED: AtomicBool = AtomicBool::new(false);
    if STARTED.swap(true, Ordering::SeqCst) {
        return;
    }
    let handle = app.clone();
    thread::Builder::new()
        .name("aether-mouse".to_string())
        .spawn(move || {
            let mut last: Option<MousePosition> = None;
            loop {
                if let Some(pos) = cursor_pos() {
                    if last != Some(pos) {
                        last = Some(pos);
                        let _ = handle.emit("aether:mouse-position", pos);
                    }
                }
                thread::sleep(Duration::from_millis(40));
            }
        })
        .ok();
}
