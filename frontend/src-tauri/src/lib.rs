use std::path::PathBuf;

use tauri::{Manager, PhysicalPosition, PhysicalSize};

mod appbar;
mod autostart;
mod backend;
mod config;
mod dictionary;
mod external_window;
mod mouse_tracker;
mod overlay;
mod picker;
mod power;
mod settings_window;
mod shelf;
mod taskbar;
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

/// Shared WebView2 browser flags passed identically to `main`, `settings`, and
/// every widget window so they share a single `EBWebView` environment and
/// renderer process in both dev and release builds.
#[cfg(windows)]
pub const WEBVIEW2_ARGS: &str = "--autoplay-policy=no-user-gesture-required --disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection,Translate,OptimizationHints,MediaRouter,CalculateNativeWinOcclusion --js-flags=--max-old-space-size=64 --process-per-site --disable-site-isolation-trials --renderer-process-limit=1";

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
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
      backend::ensure_backend_running,
      backend::stop_backend,
      backend::is_backend_running,
      config::read_config,
      config::update_config_value,
      dictionary::lookup_word,
      dictionary::dictionary_status,
      shelf::list_shelf,
      shelf::add_shelf_paths,
      shelf::remove_shelf_item,
      shelf::clear_shelf,
      shelf::copy_shelf_files,
      shelf::reveal_shelf_path,
      taskbar::list_taskbar_apps,
      taskbar::launch_taskbar_app,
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

      // Default sign-in autostart to ON for packaged builds unless the user
      // explicitly turned it off in Settings.
      autostart::sync_startup_default(config::read_bool("general", "start_on_startup", true));

      // Release installers carry the daemon; skip startup when lazy_backend
      // is enabled so idle Aether runs natively without Python (~500 MB saved).
      if config::read_bool("general", "lazy_backend", false) {
        log::info!("Lazy backend enabled: skipping daemon startup until requested.");
      } else {
        backend::start(app.handle());
      }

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
