//! Lowers WebView2's memory usage target level while the island is collapsed
//! so Chromium/V8/Blink aggressively discard idle caches and run GC, then
//! restores the normal target level as soon as the dashboard expands.

use tauri::{AppHandle, Manager, WebviewWindow};

#[cfg(windows)]
pub fn apply_to_window(window: &WebviewWindow, low: bool) {
    use webview2_com::Microsoft::Web::WebView2::Win32::{
        ICoreWebView2_19, COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_LOW,
        COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_NORMAL,
    };
    use windows_core::Interface;

    let target = if low {
        COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_LOW
    } else {
        COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_NORMAL
    };

    let result = window.with_webview(move |webview| unsafe {
        let controller = webview.controller();
        let Ok(core) = controller.CoreWebView2() else {
            return;
        };
        let Ok(wv19) = core.cast::<ICoreWebView2_19>() else {
            log::debug!("ICoreWebView2_19 unavailable on this WebView2 runtime");
            return;
        };
        if let Err(error) = wv19.SetMemoryUsageTargetLevel(target) {
            log::debug!("SetMemoryUsageTargetLevel failed: {error}");
        }
    });
    if let Err(error) = result {
        log::debug!("with_webview failed for memory target level: {error}");
    }
}

#[cfg(not(windows))]
pub fn apply_to_window(_window: &WebviewWindow, _low: bool) {}

/// Adjusts the main overlay's WebView2 memory target level (`LOW` when idle,
/// `NORMAL` when expanded).
#[tauri::command]
pub fn set_webview_memory_level(app: AppHandle, low: bool) -> Result<(), String> {
    if let Some(window) = app.get_webview_window("main") {
        apply_to_window(&window, low);
    }
    Ok(())
}
