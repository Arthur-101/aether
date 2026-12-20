//! Best-effort sweep of `%TEMP%`, matching `backend/os_hooks/temp_clean.py`.
//!
//! Skips symlinks and entries modified within the last 10 minutes, and reports
//! locked/protected entries as `skipped` instead of failing the sweep.

use serde::Serialize;
use std::fs;
use std::path::Path;
use std::time::{Duration, SystemTime};

const MIN_AGE_SECS: u64 = 10 * 60;

#[derive(Clone, Debug, Serialize)]
pub struct TempCleanResult {
    pub path: String,
    pub freed_bytes: u64,
    pub deleted: u64,
    pub skipped: u64,
}

fn scan(path: &Path) -> Option<(u64, SystemTime)> {
    let meta = fs::symlink_metadata(path).ok()?;
    if meta.file_type().is_symlink() {
        return None;
    }
    if meta.is_dir() {
        let mut total: u64 = 0;
        let mut newest: Option<SystemTime> = None;
        let mut stack = vec![path.to_path_buf()];
        while let Some(dir) = stack.pop() {
            let entries = fs::read_dir(&dir).ok()?;
            for entry in entries.flatten() {
                let child = entry.path();
                let Ok(cm) = fs::symlink_metadata(&child) else {
                    return None;
                };
                if cm.file_type().is_symlink() {
                    continue;
                }
                if cm.is_dir() {
                    stack.push(child);
                } else if cm.is_file() {
                    total = total.saturating_add(cm.len());
                    if let Ok(mtime) = cm.modified() {
                        newest = Some(match newest {
                            Some(prev) if prev >= mtime => prev,
                            _ => mtime,
                        });
                    }
                }
            }
        }
        let stamp = newest.or_else(|| meta.modified().ok())?;
        return Some((total, stamp));
    }
    Some((meta.len(), meta.modified().ok()?))
}

fn clean_sync() -> Result<TempCleanResult, String> {
    let root = fs::canonicalize(std::env::temp_dir())
        .map_err(|_| "The temp folder could not be resolved.".to_string())?;
    if !root.is_dir() || root.parent().is_none() {
        return Err("The temp folder could not be resolved.".to_string());
    }
    let cutoff = SystemTime::now()
        .checked_sub(Duration::from_secs(MIN_AGE_SECS))
        .unwrap_or(SystemTime::UNIX_EPOCH);

    let mut freed_bytes: u64 = 0;
    let mut deleted: u64 = 0;
    let mut skipped: u64 = 0;

    let entries: Vec<_> = fs::read_dir(&root)
        .map_err(|e| e.to_string())?
        .flatten()
        .map(|e| e.path())
        .collect();

    for entry in entries {
        let Some((size, newest)) = scan(&entry) else {
            skipped += 1;
            continue;
        };
        if newest > cutoff {
            skipped += 1;
            continue;
        }
        let removed = if entry.is_dir() {
            fs::remove_dir_all(&entry)
        } else {
            fs::remove_file(&entry)
        };
        if removed.is_ok() {
            freed_bytes = freed_bytes.saturating_add(size);
            deleted += 1;
        } else {
            skipped += 1;
        }
    }

    let path_str = root
        .to_string_lossy()
        .strip_prefix("\\\\?\\")
        .map(str::to_string)
        .unwrap_or_else(|| root.to_string_lossy().to_string());

    Ok(TempCleanResult {
        path: path_str,
        freed_bytes,
        deleted,
        skipped,
    })
}

#[tauri::command]
pub async fn clean_temp_files() -> Result<TempCleanResult, String> {
    tauri::async_runtime::spawn_blocking(clean_sync)
        .await
        .map_err(|error| error.to_string())?
}
