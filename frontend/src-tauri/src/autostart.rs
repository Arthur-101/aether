//! Windows sign-in autostart.
//!
//! Tauri does not ship a cross-platform autostart plugin in this project, and
//! Aether only targets Windows. Writing the per-user Run value directly keeps
//! the installer lighter and avoids a second dependency tree.

#[cfg(windows)]
mod platform {
    use std::ptr::{null, null_mut};

    use windows_sys::Win32::System::Registry::{
        RegCloseKey, RegCreateKeyExW, RegDeleteValueW, RegOpenKeyExW, RegQueryValueExW,
        RegSetValueExW, HKEY, HKEY_CURRENT_USER, KEY_QUERY_VALUE, KEY_SET_VALUE,
        REG_OPTION_NON_VOLATILE, REG_SZ,
    };

    const RUN_KEY: &str = r"Software\Microsoft\Windows\CurrentVersion\Run";
    const VALUE_NAME: &str = "Aether";

    fn wide(value: &str) -> Vec<u16> {
        value.encode_utf16().chain(std::iter::once(0)).collect()
    }

    pub fn is_enabled() -> Result<bool, String> {
        let subkey = wide(RUN_KEY);
        let name = wide(VALUE_NAME);
        let mut key: HKEY = null_mut();

        let open = unsafe {
            RegOpenKeyExW(
                HKEY_CURRENT_USER,
                subkey.as_ptr(),
                0,
                KEY_QUERY_VALUE,
                &mut key,
            )
        };
        if open != 0 {
            return Ok(false);
        }

        let mut kind = 0u32;
        let mut size = 0u32;
        let query = unsafe {
            RegQueryValueExW(
                key,
                name.as_ptr(),
                null(),
                &mut kind,
                null_mut(),
                &mut size,
            )
        };
        unsafe {
            RegCloseKey(key);
        }
        Ok(query == 0 && kind == REG_SZ && size > 0)
    }

    pub fn set_enabled(enabled: bool) -> Result<(), String> {
        if !enabled {
            return remove();
        }

        let executable = std::env::current_exe()
            .map_err(|error| format!("Could not locate the Aether executable: {error}"))?;
        let command = format!("\"{}\"", executable.display());
        let subkey = wide(RUN_KEY);
        let name = wide(VALUE_NAME);
        let value = wide(&command);
        let mut key: HKEY = null_mut();

        let create = unsafe {
            RegCreateKeyExW(
                HKEY_CURRENT_USER,
                subkey.as_ptr(),
                0,
                null(),
                REG_OPTION_NON_VOLATILE,
                KEY_SET_VALUE,
                null(),
                &mut key,
                null_mut(),
            )
        };
        if create != 0 {
            return Err(format!("Could not open the Windows startup registry key ({create})."));
        }

        let bytes = unsafe {
            std::slice::from_raw_parts(value.as_ptr() as *const u8, value.len() * 2)
        };
        let result = unsafe {
            RegSetValueExW(
                key,
                name.as_ptr(),
                0,
                REG_SZ,
                bytes.as_ptr(),
                bytes.len() as u32,
            )
        };
        unsafe {
            RegCloseKey(key);
        }
        if result != 0 {
            return Err(format!("Could not enable startup for Aether ({result})."));
        }
        Ok(())
    }

    fn remove() -> Result<(), String> {
        let subkey = wide(RUN_KEY);
        let name = wide(VALUE_NAME);
        let mut key: HKEY = null_mut();

        let open = unsafe {
            RegOpenKeyExW(
                HKEY_CURRENT_USER,
                subkey.as_ptr(),
                0,
                KEY_SET_VALUE,
                &mut key,
            )
        };
        if open != 0 {
            // No Run key at all means Aether is already disabled.
            return Ok(());
        }

        let result = unsafe { RegDeleteValueW(key, name.as_ptr()) };
        unsafe {
            RegCloseKey(key);
        }
        // 2 = ERROR_FILE_NOT_FOUND, i.e. the value was already absent.
        if result != 0 && result != 2 {
            return Err(format!("Could not disable startup for Aether ({result})."));
        }
        Ok(())
    }
}

#[cfg(target_os = "macos")]
mod platform {
    use std::fs;
    use std::io;
    use std::path::PathBuf;

    const LABEL: &str = "com.aether.assistant";

    fn plist_path() -> Result<PathBuf, String> {
        let home = std::env::var_os("HOME")
            .ok_or_else(|| "HOME environment variable is not set".to_string())?;
        Ok(PathBuf::from(home)
            .join("Library")
            .join("LaunchAgents")
            .join("com.aether.assistant.plist"))
    }

    fn xml_escape(input: &str) -> String {
        let mut out = String::with_capacity(input.len());
        for c in input.chars() {
            match c {
                '&' => out.push_str("&amp;"),
                '<' => out.push_str("&lt;"),
                '>' => out.push_str("&gt;"),
                '"' => out.push_str("&quot;"),
                '\'' => out.push_str("&apos;"),
                _ => out.push(c),
            }
        }
        out
    }

    pub fn is_enabled() -> Result<bool, String> {
        let path = plist_path()?;
        match fs::metadata(&path) {
            Ok(metadata) => Ok(metadata.is_file()),
            Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(false),
            Err(e) => Err(format!(
                "failed to check launch agent {}: {e}",
                path.display()
            )),
        }
    }

    pub fn set_enabled(enabled: bool) -> Result<(), String> {
        let path = plist_path()?;

        if !enabled {
            return match fs::remove_file(&path) {
                Ok(()) => Ok(()),
                Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(()),
                Err(e) => Err(format!(
                    "failed to remove launch agent {}: {e}",
                    path.display()
                )),
            };
        }

        let exe = std::env::current_exe()
            .map_err(|e| format!("failed to resolve current executable: {e}"))?;
        let exe = xml_escape(&exe.to_string_lossy());

        if let Some(parent) = path.parent() {
            fs::create_dir_all(parent).map_err(|e| {
                format!(
                    "failed to create launch agents directory {}: {e}",
                    parent.display()
                )
            })?;
        }

        // RunAtLoad only — no KeepAlive so quitting Aether stays quit.
        let plist = format!(
            r#"<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
    <key>Label</key>
    <string>{}</string>
    <key>ProgramArguments</key>
    <array>
        <string>{}</string>
    </array>
    <key>RunAtLoad</key>
    <true/>
</dict>
</plist>
"#,
            LABEL, exe
        );

        fs::write(&path, plist)
            .map_err(|e| format!("failed to write launch agent {}: {e}", path.display()))
    }
}

#[cfg(all(not(windows), not(target_os = "macos")))]
mod platform {
    pub fn is_enabled() -> Result<bool, String> {
        Ok(false)
    }

    pub fn set_enabled(_enabled: bool) -> Result<(), String> {
        Err("Start on startup is only implemented on Windows and macOS.".into())
    }
}

#[tauri::command]
pub fn get_autostart() -> Result<bool, String> {
    // A dev build loads the Vite dev server, so it must never be launched by
    // the Windows Run key; report "off" even if an old entry still exists.
    if tauri::is_dev() {
        return Ok(false);
    }
    platform::is_enabled()
}

#[tauri::command]
pub fn set_autostart(enabled: bool) -> Result<(), String> {
    // The dev executable points at http://localhost:1420. Starting it at
    // sign-in without `npm run dev` only yields WebView2's connection-error
    // page, so refuse to register it and clear anything an older build wrote.
    if tauri::is_dev() {
        let _ = enabled;
        return platform::set_enabled(false);
    }
    platform::set_enabled(enabled)
}

/// Registers the packaged app in the Windows Run key on startup when
/// `general.start_on_startup` is enabled (or unset, since the default is on).
/// Dev builds are skipped so they never register a broken localhost entry.
pub fn sync_startup_default(enabled: bool) {
    if tauri::is_dev() {
        return;
    }
    if enabled {
        if let Err(error) = platform::set_enabled(true) {
            log::warn!("Could not register default startup entry: {error}");
        }
    }
}
