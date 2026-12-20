use std::path::PathBuf;

use tauri::{Manager, PhysicalPosition, PhysicalSize};

mod appbar;
mod autostart;
mod backend;
mod external_window;
mod mouse_tracker;
mod overlay;
mod picker;
mod power;
mod settings_window;
mod shelf;
mod telemetry;
mod temp_clean;
mod tray;
mod webview_memory;
mod widgets;
mod windows_bar;

/// Rotating overlay logs live beside the daemon's, under `%LOCALAPPDATA%\Aether\Logs`.
/// A windowed release build discards stderr, so this is the only place quit-time and
/// crash-adjacent messages survive.
fn overlay_log_dir() -> PathBuf {
  std::env::var_os("LOCALAPPDATA")
    .map(PathBuf::from)
    .unwrap_or_else(std::env::temp_dir)
    .join("Aether")
    .join("Logs")
}

#[cfg(windows)]
fn configure_webview2_memory_flags() {
  const DEFAULT_ARGS: &[&str] = &[
    "--js-flags=--max-old-space-size=64",
    "--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection,Translate,OptimizationHints,MediaRouter,CalculateNativeWinOcclusion",
    "--process-per-site",
    "--disable-site-isolation-trials",
    "--renderer-process-limit=1",
  ];
  let existing = std::env::var("WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS").unwrap_or_default();
  let mut parts: Vec<String> = existing.split_whitespace().map(str::to_string).collect();
  for flag in DEFAULT_ARGS {
    let key = flag.split('=').next().unwrap_or(flag);
    if !parts.iter().any(|item| item == flag || item.starts_with(&format!("{key}="))) {
      parts.push((*flag).to_string());
    }
  }
  // Called before Tauri spawns any WebView2 environment or worker threads.
  unsafe {
    std::env::set_var("WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS", parts.join(" "));
  }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
  #[cfg(windows)]
  configure_webview2_memory_flags();

  tauri::Builder::default()
    // Must be the first plugin: a second launch should hand its argv to the
    // running overlay and exit instead of stacking another always-on-top window.
    .plugin(tauri_plugin_single_instance::init(|app, _argv, _cwd| {
      if let Some(window) = app.get_webview_window("main") {
        let _ = window.show();
        let _ = window.set_focus();
      }
    }))
    // The update check is driven by the webview (it owns the prompt and the
    // progress UI); process is only used to relaunch after an install.
    .plugin(tauri_plugin_updater::Builder::new().build())
    .plugin(tauri_plugin_process::init())
    .invoke_handler(tauri::generate_handler![
      appbar::set_appbar_reserved,
      autostart::get_autostart,
      autostart::set_autostart,
      external_window::open_external,
      external_window::remember_foreground_window,
      external_window::restore_foreground_window,
      overlay::set_overlay_bounds,
      picker::pick_native_path,
      power::run_power_action,
      backend::reap_backend_for_update,
      backend::resume_backend_after_failed_update,
      shelf::list_shelf,
      shelf::add_shelf_paths,
      shelf::remove_shelf_item,
      shelf::clear_shelf,
      shelf::copy_shelf_files,
      shelf::reveal_shelf_path,
      telemetry::get_native_telemetry,
      temp_clean::clean_temp_files,
      tray::set_tray_visible,
      settings_window::open_settings_window,
      settings_window::close_settings_window,
      webview_memory::set_webview_memory_level,
      widgets::sync_widgets,
      widgets::ensure_on_top,
      windows_bar::list_open_windows,
      windows_bar::focus_open_window
    ])
    .setup(|app| {
      app.manage(backend::BackendProcess::new());

      app.handle().plugin(
        tauri_plugin_log::Builder::default()
          .level(log::LevelFilter::Info)
          .max_file_size(2 * 1024 * 1024)
          .rotation_strategy(tauri_plugin_log::RotationStrategy::KeepSome(3))
          .targets([
            tauri_plugin_log::Target::new(tauri_plugin_log::TargetKind::Stdout),
            tauri_plugin_log::Target::new(tauri_plugin_log::TargetKind::Folder {
              path: overlay_log_dir(),
              file_name: Some("aether-overlay".into()),
            }),
          ])
          .build(),
      )?;

      if let Some(window) = app.get_webview_window("main") {
        // Windows 11 draws a 1px DWM frame along the top of transparent,
        // borderless windows when they lose focus. Cover the full monitor
        // bounds, then shift the window one pixel upward so that frame is
        // rendered off-screen instead of flashing across the desktop.
        if let Some(monitor) = window.primary_monitor()? {
          let origin = monitor.position();
          let size = monitor.size();
          window.set_position(PhysicalPosition::new(origin.x, origin.y - 1))?;
          window.set_size(PhysicalSize::new(size.width, size.height + 1))?;
        }
        window.set_always_on_top(true)?;
        // Stay hidden until React mounts and asks to be shown. If the webview
        // cannot load (for example a dev build started without the Vite
        // server), showing here would paint WebView2's error page fullscreen
        // over the desktop.
      }

      // Composition changes (Win+D and friends) can leave stale opaque pixels
      // at the widgets' rounded corners; repaint them whenever the foreground
      // window changes.
      widgets::install_repaint_hook();
      windows_bar::install_hook(app.handle());
      telemetry::start_emitter(app.handle());
      mouse_tracker::start_tracker(app.handle());

      if let Some(window) = app.get_webview_window("main") {
        webview_memory::apply_to_window(&window, true);
      }

      // A missing tray must not stop the overlay from starting; the General
      // settings toggle can rebuild it later in the session.
      if let Err(error) = tray::install(app.handle()) {
        log::warn!("Could not create the Aether tray icon: {error}");
      }

      // Release installers carry the daemon, so start it before the webview
      // connects. Debug builds expect start_aether.bat to have done it.
      backend::start(app.handle());

      Ok(())
    })
    .build(tauri::generate_context!())
    .expect("error while building tauri application")
    .run(|app, event| {
      // Safety net for a quit that did not go through the tray's KILL_APP
      // flow (for example, the webview crashed): never leave the daemon
      // listening after the overlay is gone.
      if matches!(event, tauri::RunEvent::Exit) {
        appbar::clear(app);
        backend::stop(app);
      }
    });
}
