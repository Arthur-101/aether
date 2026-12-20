//! Native window for the settings screen.

use std::sync::Mutex;

use tauri::{AppHandle, Emitter, Manager, WebviewUrl, WebviewWindowBuilder};

pub const SETTINGS_WINDOW_LABEL: &str = "settings";

static OPEN_LOCK: Mutex<()> = Mutex::new(());

/// Builds the webview URL for the settings screen, carrying the requested tab
/// only when it is a plain identifier.
pub fn build_settings_url(tab: Option<&str>) -> String {
    let clean: String = tab
        .unwrap_or("")
        .trim()
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_')
        .collect();
    if clean.is_empty() {
        "index.html".to_string()
    } else {
        format!("index.html?settingsTab={clean}")
    }
}

/// Opens (or focuses) the standalone settings window.
///
/// Must NOT be called synchronously from a Tauri IPC handler on Windows:
/// building a new WebView2 window on the WebView2 UI thread deadlocks it.
/// The `#[tauri::command]` wrapper is `async fn` so it runs on Tauri's worker
/// thread, and `tray.rs` calls this from `std::thread::spawn`.
pub fn open_settings_window_sync(app: AppHandle, tab: Option<String>) -> Result<(), String> {
    let _guard = OPEN_LOCK
        .lock()
        .map_err(|_| "The settings window lock was poisoned".to_string())?;

    if let Some(existing) = app.get_webview_window(SETTINGS_WINDOW_LABEL) {
        let _ = existing.unminimize();
        let _ = existing.show();
        let _ = existing.set_focus();
        if let Some(t) = tab.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
            let _ = app.emit_to(SETTINGS_WINDOW_LABEL, "aether:settings-tab", t.to_string());
        }
        return Ok(());
    }

    let url = build_settings_url(tab.as_deref());
    let builder = WebviewWindowBuilder::new(&app, SETTINGS_WINDOW_LABEL, WebviewUrl::App(url.into()))
        .title("Aether Settings")
        .inner_size(1020.0, 700.0)
        .min_inner_size(760.0, 540.0)
        .center()
        .decorations(false)
        .shadow(true)
        .transparent(false)
        .resizable(true)
        .always_on_top(false)
        .skip_taskbar(false)
        .focused(true);
    #[cfg(windows)]
    let builder = builder.additional_browser_args(crate::WEBVIEW2_ARGS);
    builder
        .build()
        .map_err(|error| error.to_string())?;
    Ok(())
}

#[tauri::command]
pub async fn open_settings_window(app: AppHandle, tab: Option<String>) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || open_settings_window_sync(app, tab))
        .await
        .map_err(|error| error.to_string())?
}

#[tauri::command]
pub async fn close_settings_window(app: AppHandle) -> Result<(), String> {
    if let Some(window) = app.get_webview_window(SETTINGS_WINDOW_LABEL) {
        window.close().map_err(|error| error.to_string())?;
    }
    Ok(())
}
