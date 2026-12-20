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

#[cfg(not(windows))]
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
