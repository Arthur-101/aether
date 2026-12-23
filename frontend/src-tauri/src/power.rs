//! Safe Windows power actions executed directly in Rust.
//!
//! Mirrors `backend/os_hooks/power_controls.py` with identical response shape
//! and explicit confirmation enforcement for destructive actions.

use serde::Serialize;

#[derive(Clone, Debug, Serialize)]
pub struct PowerActionResult {
    pub ok: bool,
    pub action: String,
    pub message: String,
}

#[cfg(windows)]
mod native {
    use std::os::windows::process::CommandExt;
    use std::process::{Command, Stdio};
    use windows_sys::Win32::System::LibraryLoader::{GetProcAddress, LoadLibraryW};
    use windows_sys::Win32::System::Shutdown::LockWorkStation;

    const CREATE_NO_WINDOW: u32 = 0x0800_0000;

    type FnSetSuspendState = unsafe extern "system" fn(u8, u8, u8) -> u8;

    pub fn lock() -> bool {
        unsafe { LockWorkStation() != 0 }
    }

    pub fn sleep() -> bool {
        let name: Vec<u16> = "powrprof.dll\0".encode_utf16().collect();
        let module = unsafe { LoadLibraryW(name.as_ptr()) };
        if module.is_null() {
            return false;
        }
        let Some(ptr) = (unsafe { GetProcAddress(module, b"SetSuspendState\0".as_ptr()) }) else {
            return false;
        };
        let func: FnSetSuspendState = unsafe { std::mem::transmute(ptr) };
        unsafe { func(0, 0, 0) != 0 }
    }

    pub fn spawn_shutdown(args: &[&str]) -> bool {
        Command::new("shutdown.exe")
            .args(args)
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .creation_flags(CREATE_NO_WINDOW)
            .spawn()
            .is_ok()
    }
}

#[cfg(windows)]
fn execute(normalized: &str) -> (bool, &'static str) {
    match normalized {
        "lock" => {
            let ok = native::lock();
            (
                ok,
                if ok {
                    "Locking this PC."
                } else {
                    "Windows rejected the lock request."
                },
            )
        }
        "sleep" => {
            let ok = native::sleep();
            (
                ok,
                if ok {
                    "Putting this PC to sleep."
                } else {
                    "Windows rejected the sleep request."
                },
            )
        }
        "restart" => {
            let ok = native::spawn_shutdown(&["/r", "/t", "0"]);
            (
                ok,
                if ok {
                    "Restart command sent."
                } else {
                    "Could not start the restart command."
                },
            )
        }
        _ => {
            let ok = native::spawn_shutdown(&["/s", "/t", "0"]);
            (
                ok,
                if ok {
                    "Shut down command sent."
                } else {
                    "Could not start the shutdown command."
                },
            )
        }
    }
}

#[cfg(target_os = "macos")]
fn execute(normalized: &str) -> (bool, &'static str) {
    use std::process::{Command, Stdio};

    let (program, args, ok_msg, err_msg): (&str, &[&str], &'static str, &'static str) =
        match normalized {
            "lock" => (
                "pmset",
                &["displaysleepnow"],
                "Locking this Mac.",
                "macOS rejected the lock request.",
            ),
            "sleep" => (
                "pmset",
                &["sleepnow"],
                "Putting this Mac to sleep.",
                "macOS rejected the sleep request.",
            ),
            "restart" => (
                "osascript",
                &["-e", "tell application \"System Events\" to restart"],
                "Restart command sent.",
                "Could not start the restart command.",
            ),
            _ => (
                "osascript",
                &["-e", "tell application \"System Events\" to shut down"],
                "Shut down command sent.",
                "Could not start the shutdown command.",
            ),
        };
    let ok = Command::new(program)
        .args(args)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status()
        .map(|s| s.success())
        .unwrap_or(false);
    if ok {
        (true, ok_msg)
    } else {
        (false, err_msg)
    }
}

#[cfg(all(not(windows), not(target_os = "macos")))]
fn execute(_normalized: &str) -> (bool, &'static str) {
    (false, "Power actions are only available on Windows and macOS.")
}

#[tauri::command]
pub async fn run_power_action(action: String, confirm: Option<bool>) -> Result<PowerActionResult, String> {
    let normalized = action.trim().to_lowercase();
    if !matches!(normalized.as_str(), "lock" | "sleep" | "restart" | "shutdown") {
        return Ok(PowerActionResult {
            ok: false,
            action: normalized,
            message: "Unknown power action.".to_string(),
        });
    }
    if matches!(normalized.as_str(), "restart" | "shutdown") && !confirm.unwrap_or(false) {
        return Ok(PowerActionResult {
            ok: false,
            action: normalized,
            message: "This action requires confirmation.".to_string(),
        });
    }
    let action_copy = normalized.clone();
    let (ok, message) = tauri::async_runtime::spawn_blocking(move || execute(&action_copy))
        .await
        .map_err(|error| error.to_string())?;
    Ok(PowerActionResult {
        ok,
        action: normalized,
        message: message.to_string(),
    })
}
