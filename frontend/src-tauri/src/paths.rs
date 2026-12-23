//! Cross-platform application directory resolution for Aether.
//!
//! Mirrors `backend/config_manager.py` (which uses `platformdirs`):
//!   - Windows: `%APPDATA%\Aether`, `%LOCALAPPDATA%\Aether`, `%LOCALAPPDATA%\Aether\Logs`
//!   - macOS:   `~/Library/Application Support/Aether`, `~/Library/Logs/Aether`
//!   - Linux:   `$XDG_DATA_HOME/Aether` (or `~/.local/share/Aether`)

use std::fs;
use std::path::PathBuf;

const APP_DIR_NAME: &str = "Aether";

fn ensure_dir(path: PathBuf) -> PathBuf {
    let _ = fs::create_dir_all(&path);
    path
}

#[cfg(windows)]
fn roaming_base() -> PathBuf {
    std::env::var_os("APPDATA")
        .map(PathBuf::from)
        .unwrap_or_else(std::env::temp_dir)
}

#[cfg(windows)]
fn local_base() -> PathBuf {
    std::env::var_os("LOCALAPPDATA")
        .map(PathBuf::from)
        .unwrap_or_else(std::env::temp_dir)
}

#[cfg(target_os = "macos")]
fn home_dir() -> PathBuf {
    std::env::var_os("HOME")
        .map(PathBuf::from)
        .unwrap_or_else(std::env::temp_dir)
}

#[cfg(all(not(windows), not(target_os = "macos")))]
fn xdg_data_base() -> PathBuf {
    std::env::var_os("XDG_DATA_HOME")
        .filter(|v| !v.is_empty())
        .map(PathBuf::from)
        .or_else(|| {
            std::env::var_os("HOME").map(|h| PathBuf::from(h).join(".local").join("share"))
        })
        .unwrap_or_else(std::env::temp_dir)
}

/// User configuration and persistent data directory (`config.json`, `shelf.json`, etc.).
pub fn app_data_dir() -> PathBuf {
    #[cfg(windows)]
    let dir = roaming_base().join(APP_DIR_NAME);
    #[cfg(target_os = "macos")]
    let dir = home_dir()
        .join("Library")
        .join("Application Support")
        .join(APP_DIR_NAME);
    #[cfg(all(not(windows), not(target_os = "macos")))]
    let dir = xdg_data_base().join(APP_DIR_NAME);
    ensure_dir(dir)
}

/// Machine-local data directory (optional component packs, caches).
pub fn local_data_dir() -> PathBuf {
    #[cfg(windows)]
    let dir = local_base().join(APP_DIR_NAME);
    #[cfg(target_os = "macos")]
    let dir = home_dir()
        .join("Library")
        .join("Application Support")
        .join(APP_DIR_NAME);
    #[cfg(all(not(windows), not(target_os = "macos")))]
    let dir = xdg_data_base().join(APP_DIR_NAME);
    ensure_dir(dir)
}

/// Rotating overlay log directory.
pub fn logs_dir() -> PathBuf {
    #[cfg(windows)]
    let dir = local_base().join(APP_DIR_NAME).join("Logs");
    #[cfg(target_os = "macos")]
    let dir = home_dir().join("Library").join("Logs").join(APP_DIR_NAME);
    #[cfg(all(not(windows), not(target_os = "macos")))]
    let dir = xdg_data_base().join(APP_DIR_NAME).join("Logs");
    ensure_dir(dir)
}

/// Default directory for optional downloadable component packs.
pub fn components_dir() -> PathBuf {
    local_data_dir().join("components")
}
