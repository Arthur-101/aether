//! Offline-first English dictionary lookup for Universal Input.
//!
//! Lookup order:
//!   1. Persistent user cache (`%APPDATA%\Aether\dictionary_cache.json`)
//!   2. Optional offline pack (`%LOCALAPPDATA%\Aether\components\dictionary\<letter>.json`)
//!      with a 1-slot letter-shard cache so idle RAM stays ~0 MB.
//!   3. Free `api.dictionaryapi.dev` fallback on miss (caches hits for offline reuse).

use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::HashMap;
use std::fs;
use std::path::PathBuf;
use std::sync::{Mutex, OnceLock};

const CACHE_FILE: &str = "dictionary_cache.json";
const PACK_SUBDIR: &str = "dictionary";
const MAX_MEANINGS: usize = 3;
const MAX_DEFS_PER_MEANING: usize = 3;
const MAX_RELATED: usize = 6;

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct DictDefinition {
    pub definition: String,
    #[serde(default)]
    pub example: Option<String>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct DictMeaning {
    pub part_of_speech: String,
    pub definitions: Vec<DictDefinition>,
    #[serde(default)]
    pub synonyms: Vec<String>,
    #[serde(default)]
    pub antonyms: Vec<String>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct DictEntry {
    pub word: String,
    #[serde(default)]
    pub phonetic: Option<String>,
    #[serde(default)]
    pub meanings: Vec<DictMeaning>,
    /// "cache" | "pack" | "api"
    #[serde(default)]
    pub source: String,
}

#[derive(Clone, Debug, Serialize)]
pub struct DictionaryStatus {
    pub pack_installed: bool,
    pub pack_version: Option<String>,
    pub cache_count: usize,
}

static CACHE_LOCK: OnceLock<Mutex<HashMap<String, DictEntry>>> = OnceLock::new();
static SHARD_LOCK: OnceLock<Mutex<Option<(char, HashMap<String, DictEntry>)>>> = OnceLock::new();

fn app_dir() -> PathBuf {
    let base = std::env::var_os("APPDATA")
        .map(PathBuf::from)
        .unwrap_or_else(std::env::temp_dir);
    let dir = base.join("Aether");
    let _ = fs::create_dir_all(&dir);
    dir
}

fn cache_path() -> PathBuf {
    app_dir().join(CACHE_FILE)
}

fn components_root() -> PathBuf {
    if let Some(cfg) = crate::config::read_config() {
        if let Some(custom) = cfg
            .get("storage")
            .and_then(|s| s.get("components_directory"))
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|s| !s.is_empty())
        {
            return PathBuf::from(custom);
        }
    }
    let base = std::env::var_os("LOCALAPPDATA")
        .map(PathBuf::from)
        .unwrap_or_else(std::env::temp_dir);
    base.join("Aether").join("components")
}

fn version_key(name: &str) -> Vec<u64> {
    let mut parts = Vec::new();
    let mut cur = String::new();
    for ch in name.chars() {
        if ch.is_ascii_digit() {
            cur.push(ch);
        } else if !cur.is_empty() {
            if let Ok(n) = cur.parse::<u64>() {
                parts.push(n);
            }
            cur.clear();
        }
    }
    if !cur.is_empty() {
        if let Ok(n) = cur.parse::<u64>() {
            parts.push(n);
        }
    }
    if parts.is_empty() {
        parts.push(0);
    }
    parts
}

/// Resolves the installed dictionary pack directory.
/// Supports both:
///   - versioned component layout: `<components>/dictionary/<version>/[dictionary/]`
///   - flat layout: `<components>/dictionary/`
fn pack_dir() -> PathBuf {
    let root = components_root().join(PACK_SUBDIR);
    if let Ok(entries) = fs::read_dir(&root) {
        let mut versions: Vec<(Vec<u64>, PathBuf)> = entries
            .flatten()
            .filter_map(|e| {
                let path = e.path();
                if !path.is_dir() {
                    return None;
                }
                let name = e.file_name().to_string_lossy().to_string();
                if name.ends_with(".tmp") {
                    return None;
                }
                let candidate = if path.join("a.json").is_file() {
                    path
                } else if path.join(PACK_SUBDIR).join("a.json").is_file() {
                    path.join(PACK_SUBDIR)
                } else {
                    return None;
                };
                Some((version_key(&name), candidate))
            })
            .collect();
        versions.sort_by(|a, b| a.0.cmp(&b.0));
        if let Some((_, latest)) = versions.pop() {
            return latest;
        }
    }
    root
}

fn cache_map() -> &'static Mutex<HashMap<String, DictEntry>> {
    CACHE_LOCK.get_or_init(|| {
        let loaded = fs::read_to_string(cache_path())
            .ok()
            .and_then(|text| serde_json::from_str::<HashMap<String, DictEntry>>(&text).ok())
            .unwrap_or_default();
        Mutex::new(loaded)
    })
}

fn save_cache(map: &HashMap<String, DictEntry>) {
    let path = cache_path();
    let temp = path.with_extension("tmp");
    if let Ok(json) = serde_json::to_string(map) {
        if fs::write(&temp, json).is_ok() {
            let _ = fs::rename(&temp, &path);
        }
    }
}

fn normalize_word(raw: &str) -> String {
    raw.trim().trim_matches(|c: char| !c.is_alphanumeric() && c != '-' && c != '\'').to_lowercase()
}

fn lookup_cache(key: &str) -> Option<DictEntry> {
    let guard = cache_map().lock().unwrap_or_else(|e| e.into_inner());
    guard.get(key).cloned().map(|mut entry| {
        entry.source = "cache".to_string();
        entry
    })
}

fn store_cache(key: String, entry: &DictEntry) {
    let mut stored = entry.clone();
    stored.source = "cache".to_string();
    let mut guard = cache_map().lock().unwrap_or_else(|e| e.into_inner());
    // Keep cache bounded so it never bloats disk or memory.
    if guard.len() > 2000 {
        if let Some(oldest_key) = guard.keys().next().cloned() {
            guard.remove(&oldest_key);
        }
    }
    guard.insert(key, stored);
    save_cache(&guard);
}

fn lookup_pack(key: &str) -> Option<DictEntry> {
    let first = key.chars().next()?;
    if !first.is_ascii_alphabetic() {
        return None;
    }
    let shard_path = pack_dir().join(format!("{first}.json"));
    if !shard_path.is_file() {
        return None;
    }
    let slot = SHARD_LOCK.get_or_init(|| Mutex::new(None));
    let mut guard = slot.lock().unwrap_or_else(|e| e.into_inner());
    let needs_load = guard
        .as_ref()
        .map(|(ch, _)| *ch != first)
        .unwrap_or(true);
    if needs_load {
        let text = fs::read_to_string(&shard_path).ok()?;
        let map = serde_json::from_str::<HashMap<String, DictEntry>>(&text).ok()?;
        *guard = Some((first, map));
    }
    guard.as_ref()?.1.get(key).cloned().map(|mut entry| {
        entry.source = "pack".to_string();
        entry
    })
}

fn parse_api_entry(raw_word: &str, root: &Value) -> Option<DictEntry> {
    let arr = root.as_array()?;
    let first = arr.first()?;
    let word = first
        .get("word")
        .and_then(Value::as_str)
        .unwrap_or(raw_word)
        .to_string();
    let phonetic = first
        .get("phonetic")
        .and_then(Value::as_str)
        .filter(|s| !s.trim().is_empty())
        .map(str::to_string)
        .or_else(|| {
            first
                .get("phonetics")
                .and_then(Value::as_array)
                .and_then(|items| {
                    items
                        .iter()
                        .find_map(|item| item.get("text").and_then(Value::as_str))
                })
                .filter(|s| !s.trim().is_empty())
                .map(str::to_string)
        });

    let mut meanings: Vec<DictMeaning> = Vec::new();
    if let Some(raw_meanings) = first.get("meanings").and_then(Value::as_array) {
        for m in raw_meanings.iter().take(MAX_MEANINGS) {
            let pos = m
                .get("partOfSpeech")
                .and_then(Value::as_str)
                .unwrap_or("")
                .trim()
                .to_string();
            let mut defs: Vec<DictDefinition> = Vec::new();
            if let Some(raw_defs) = m.get("definitions").and_then(Value::as_array) {
                for d in raw_defs.iter().take(MAX_DEFS_PER_MEANING) {
                    if let Some(text) = d.get("definition").and_then(Value::as_str) {
                        let cleaned = text.trim();
                        if !cleaned.is_empty() {
                            let example = d
                                .get("example")
                                .and_then(Value::as_str)
                                .map(str::trim)
                                .filter(|s| !s.is_empty())
                                .map(str::to_string);
                            defs.push(DictDefinition {
                                definition: cleaned.to_string(),
                                example,
                            });
                        }
                    }
                }
            }
            if defs.is_empty() {
                continue;
            }
            let synonyms: Vec<String> = m
                .get("synonyms")
                .and_then(Value::as_array)
                .map(|list| {
                    list.iter()
                        .filter_map(Value::as_str)
                        .map(str::trim)
                        .filter(|s| !s.is_empty())
                        .take(MAX_RELATED)
                        .map(str::to_string)
                        .collect()
                })
                .unwrap_or_default();
            let antonyms: Vec<String> = m
                .get("antonyms")
                .and_then(Value::as_array)
                .map(|list| {
                    list.iter()
                        .filter_map(Value::as_str)
                        .map(str::trim)
                        .filter(|s| !s.is_empty())
                        .take(MAX_RELATED)
                        .map(str::to_string)
                        .collect()
                })
                .unwrap_or_default();
            meanings.push(DictMeaning {
                part_of_speech: pos,
                definitions: defs,
                synonyms,
                antonyms,
            });
        }
    }

    if meanings.is_empty() {
        return None;
    }

    Some(DictEntry {
        word,
        phonetic,
        meanings,
        source: "api".to_string(),
    })
}

async fn lookup_online(key: &str) -> Option<DictEntry> {
    let encoded: String = key
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '\'')
        .collect();
    if encoded.is_empty() {
        return None;
    }
    let url = format!("https://api.dictionaryapi.dev/api/v2/entries/en/{encoded}");
    let key_owned = key.to_string();
    // Use Windows' built-in curl.exe (zero extra TLS crates / binary bloat).
    let output = tauri::async_runtime::spawn_blocking(move || {
        let mut cmd = std::process::Command::new("curl");
        cmd.args(["-fsSL", "--max-time", "5", &url])
            .stdout(std::process::Stdio::piped())
            .stderr(std::process::Stdio::null());
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            cmd.creation_flags(0x0800_0000);
        }
        cmd.output().ok()
    })
    .await
    .ok()??;
    if !output.status.success() {
        return None;
    }
    let json = serde_json::from_slice::<Value>(&output.stdout).ok()?;
    parse_api_entry(&key_owned, &json)
}

#[tauri::command]
pub async fn lookup_word(word: String, allow_online: Option<bool>) -> Result<Option<DictEntry>, String> {
    let key = normalize_word(&word);
    if key.is_empty() || key.len() > 64 {
        return Ok(None);
    }
    if let Some(cached) = lookup_cache(&key) {
        return Ok(Some(cached));
    }
    let key_for_pack = key.clone();
    if let Ok(Some(from_pack)) =
        tauri::async_runtime::spawn_blocking(move || lookup_pack(&key_for_pack)).await
    {
        return Ok(Some(from_pack));
    }
    if !allow_online.unwrap_or(true) {
        return Ok(None);
    }
    if let Some(online) = lookup_online(&key).await {
        store_cache(key, &online);
        return Ok(Some(online));
    }
    Ok(None)
}

#[tauri::command]
pub fn dictionary_status() -> DictionaryStatus {
    let dir = pack_dir();
    let meta_path = dir.join("pack.json");
    let pack_installed = dir.join("a.json").is_file();
    let pack_version = fs::read_to_string(meta_path)
        .ok()
        .and_then(|t| serde_json::from_str::<Value>(&t).ok())
        .and_then(|v| v.get("version").and_then(Value::as_str).map(str::to_string));
    let cache_count = cache_map().lock().map(|m| m.len()).unwrap_or(0);
    DictionaryStatus {
        pack_installed,
        pack_version,
        cache_count,
    }
}
