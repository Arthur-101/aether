//! Native read/write access to `%APPDATA%\Aether\config.json`.
//!
//! Lets the overlay paint the user's exact layout (Full Bar vs Notch, opacity,
//! gauges, theme, tabs) on the very first frame without waiting on Python.

use serde_json::{Map, Value};
use std::fs;
use std::path::PathBuf;
use std::sync::Mutex;

const CONFIG_FILE: &str = "config.json";
static LOCK: Mutex<()> = Mutex::new(());

fn config_path() -> PathBuf {
    let base = std::env::var_os("APPDATA")
        .map(PathBuf::from)
        .unwrap_or_else(std::env::temp_dir);
    let dir = base.join("Aether");
    let _ = fs::create_dir_all(&dir);
    dir.join(CONFIG_FILE)
}

fn read_map() -> Map<String, Value> {
    let Ok(text) = fs::read_to_string(config_path()) else {
        return Map::new();
    };
    serde_json::from_str::<Value>(&text)
        .ok()
        .and_then(|v| v.as_object().cloned())
        .unwrap_or_default()
}

fn write_map(map: &Map<String, Value>) -> Result<(), String> {
    let path = config_path();
    let temp = path.with_extension("tmp");
    let data = serde_json::to_string_pretty(&Value::Object(map.clone()))
        .map_err(|error| error.to_string())?;
    fs::write(&temp, data).map_err(|error| error.to_string())?;
    fs::rename(&temp, &path).map_err(|error| error.to_string())
}

#[tauri::command]
pub fn read_config() -> Option<Value> {
    let _guard = LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let map = read_map();
    if map.is_empty() {
        None
    } else {
        Some(Value::Object(map))
    }
}

/// Reads one boolean preference with a fallback default (used at startup).
pub fn read_bool(section: &str, key: &str, default: bool) -> bool {
    let _guard = LOCK.lock().unwrap_or_else(|e| e.into_inner());
    read_map()
        .get(section)
        .and_then(|s| s.as_object())
        .and_then(|s| s.get(key))
        .and_then(Value::as_bool)
        .unwrap_or(default)
}

#[tauri::command]
pub fn update_config_value(section: String, key: String, value: Value) -> Result<(), String> {
    let _guard = LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let mut root = read_map();
    let entry = root
        .entry(section)
        .or_insert_with(|| Value::Object(Map::new()));
    if !entry.is_object() {
        *entry = Value::Object(Map::new());
    }
    if let Some(obj) = entry.as_object_mut() {
        obj.insert(key, value);
    }
    write_map(&root)
}
