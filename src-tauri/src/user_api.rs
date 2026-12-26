use crate::store::atomic_write_json;
use base64::engine::general_purpose::STANDARD as BASE64;
use base64::Engine;
use flate2::read::ZlibDecoder;
use flate2::write::ZlibEncoder;
use flate2::Compression;
use regex::Regex;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::fs;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::sync::{Mutex, RwLock};
use uuid::Uuid;

const MAX_USER_API_SCRIPT_BYTES: usize = 5 * 1024 * 1024;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UserApiSummary {
    pub id: String,
    pub name: String,
    pub description: String,
    pub version: String,
    pub author: String,
    pub homepage: String,
    pub allow_show_update_alert: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UserApiScript {
    pub id: String,
    pub name: String,
    pub description: String,
    pub version: String,
    pub author: String,
    pub homepage: String,
    pub allow_show_update_alert: bool,
    pub script: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct StoredUserApiEntry {
    #[serde(default)]
    id: String,
    #[serde(default)]
    name: String,
    #[serde(default)]
    description: String,
    #[serde(default)]
    version: String,
    #[serde(default)]
    author: String,
    #[serde(default)]
    homepage: String,
    #[serde(default = "default_true")]
    allow_show_update_alert: bool,
    script: String,
}

fn default_true() -> bool {
    true
}

pub struct UserApiManager {
    file_path: PathBuf,
    entries: RwLock<Vec<UserApiScript>>,
    io_lock: Mutex<()>,
}

impl UserApiManager {
    pub fn load(file_path: &Path) -> Result<Self, String> {
        let entries = if file_path.exists() {
            let raw = fs::read_to_string(file_path).map_err(|e| {
                format!(
                    "Failed to read existing user_api.json (refusing to overwrite): {}",
                    e
                )
            })?;
            match Self::parse_entries_from_str(&raw) {
                Ok(list) => list,
                Err(err) => {
                    log::error!(
                        "Failed to parse user_api.json ({}), backing up corrupt file",
                        err
                    );
                    let backup_path = file_path.with_extension("json.corrupt.bak");
                    let _ = fs::copy(file_path, &backup_path);
                    Vec::new()
                }
            }
        } else {
            Vec::new()
        };
        Ok(Self {
            file_path: file_path.to_path_buf(),
            entries: RwLock::new(entries),
            io_lock: Mutex::new(()),
        })
    }

    fn read_entries_from_file(path: &Path) -> Result<Vec<UserApiScript>, String> {
        let raw = fs::read_to_string(path).map_err(|e| e.to_string())?;
        Self::parse_entries_from_str(&raw)
    }

    fn parse_entries_from_str(raw: &str) -> Result<Vec<UserApiScript>, String> {
        let parsed: Value = serde_json::from_str(raw).map_err(|e| e.to_string())?;

        // LX Music stores `{ "apiList": [...] }` or `{ "userApis": [...] }` or array directly
        let arr_opt = parsed
            .get("apiList")
            .or_else(|| parsed.get("userApis"))
            .and_then(|v| v.as_array())
            .or_else(|| parsed.as_array());

        let Some(arr) = arr_opt else {
            return Ok(Vec::new());
        };

        let mut list = Vec::new();
        for item in arr {
            if let Ok(stored) = serde_json::from_value::<StoredUserApiEntry>(item.clone()) {
                let decoded_script = decompress_script(&stored.script).unwrap_or(stored.script);
                let parsed_meta = parse_script_metadata(&decoded_script);
                list.push(UserApiScript {
                    id: normalize_user_api_id(&stored.id),
                    name: if !stored.name.is_empty() {
                        stored.name
                    } else {
                        parsed_meta.name
                    },
                    description: if !stored.description.is_empty() {
                        stored.description
                    } else {
                        parsed_meta.description
                    },
                    version: if !stored.version.is_empty() {
                        stored.version
                    } else {
                        parsed_meta.version
                    },
                    author: if !stored.author.is_empty() {
                        stored.author
                    } else {
                        parsed_meta.author
                    },
                    homepage: if !stored.homepage.is_empty() {
                        stored.homepage
                    } else {
                        parsed_meta.homepage
                    },
                    allow_show_update_alert: stored.allow_show_update_alert,
                    script: decoded_script,
                });
            }
        }
        Ok(list)
    }

    fn persist_entries(&self, list: &[UserApiScript]) -> Result<(), String> {
        let stored: Vec<StoredUserApiEntry> = list
            .iter()
            .map(|e| StoredUserApiEntry {
                id: e.id.clone(),
                name: e.name.clone(),
                description: e.description.clone(),
                version: e.version.clone(),
                author: e.author.clone(),
                homepage: e.homepage.clone(),
                allow_show_update_alert: e.allow_show_update_alert,
                script: compress_script(&e.script).unwrap_or_else(|_| e.script.clone()),
            })
            .collect();
        let payload = json!({ "apiList": stored });
        atomic_write_json(&self.file_path, &payload)
    }

    pub fn list_summaries(&self) -> Vec<UserApiSummary> {
        self.entries
            .read()
            .unwrap()
            .iter()
            .map(|e| UserApiSummary {
                id: e.id.clone(),
                name: e.name.clone(),
                description: e.description.clone(),
                version: e.version.clone(),
                author: e.author.clone(),
                homepage: e.homepage.clone(),
                allow_show_update_alert: e.allow_show_update_alert,
            })
            .collect()
    }

    pub fn get_script(&self, id: &str) -> Option<UserApiScript> {
        self.entries
            .read()
            .unwrap()
            .iter()
            .find(|e| e.id == id)
            .cloned()
    }

    pub fn import_script(&self, raw_script: &str) -> Result<UserApiSummary, String> {
        let trimmed = raw_script.trim();
        if trimmed.is_empty() {
            return Err("脚本内容不能为空".to_string());
        }
        let script = decompress_script(trimmed).unwrap_or_else(|_| trimmed.to_string());
        let meta = parse_script_metadata(&script);
        let id = format!("user_api_{}", Uuid::new_v4().simple());

        let item = UserApiScript {
            id: id.clone(),
            name: meta.name,
            description: meta.description,
            version: meta.version,
            author: meta.author,
            homepage: meta.homepage,
            allow_show_update_alert: true,
            script,
        };
        let summary = UserApiSummary {
            id: item.id.clone(),
            name: item.name.clone(),
            description: item.description.clone(),
            version: item.version.clone(),
            author: item.author.clone(),
            homepage: item.homepage.clone(),
            allow_show_update_alert: item.allow_show_update_alert,
        };

        let _io_guard = self.io_lock.lock().unwrap();
        let mut candidate = self.entries.read().unwrap().clone();
        candidate.push(item);
        self.persist_entries(&candidate)?;
        *self.entries.write().unwrap() = candidate;
        Ok(summary)
    }

    pub fn update_script(
        &self,
        id: &str,
        raw_script: &str,
    ) -> Result<UserApiSummary, String> {
        let trimmed = raw_script.trim();
        if trimmed.is_empty() {
            return Err("脚本内容不能为空".to_string());
        }
        let script = decompress_script(trimmed).unwrap_or_else(|_| trimmed.to_string());
        let meta = parse_script_metadata(&script);

        let _io_guard = self.io_lock.lock().unwrap();
        let mut candidate = self.entries.read().unwrap().clone();
        let item = candidate
            .iter_mut()
            .find(|entry| entry.id == id)
            .ok_or_else(|| "未找到要编辑的自定义音源".to_string())?;
        item.name = meta.name;
        item.description = meta.description;
        item.version = meta.version;
        item.author = meta.author;
        item.homepage = meta.homepage;
        item.script = script;
        let summary = UserApiSummary {
            id: item.id.clone(),
            name: item.name.clone(),
            description: item.description.clone(),
            version: item.version.clone(),
            author: item.author.clone(),
            homepage: item.homepage.clone(),
            allow_show_update_alert: item.allow_show_update_alert,
        };

        self.persist_entries(&candidate)?;
        *self.entries.write().unwrap() = candidate;
        Ok(summary)
    }

    pub fn remove_scripts(&self, ids: &[String]) -> Result<(), String> {
        let _io_guard = self.io_lock.lock().unwrap();
        let mut candidate = self.entries.read().unwrap().clone();
        candidate.retain(|e| !ids.contains(&e.id));
        self.persist_entries(&candidate)?;
        *self.entries.write().unwrap() = candidate;
        Ok(())
    }

    pub fn import_from_legacy_file(&self, legacy_user_api_path: &Path) -> Result<usize, String> {
        if !legacy_user_api_path.exists() {
            return Ok(0);
        }
        let legacy_entries = Self::read_entries_from_file(legacy_user_api_path)?;
        if legacy_entries.is_empty() {
            return Ok(0);
        }
        let _io_guard = self.io_lock.lock().unwrap();
        let mut candidate = self.entries.read().unwrap().clone();
        let mut added = 0usize;
        for entry in legacy_entries {
            let duplicate = candidate
                .iter()
                .any(|e| e.id == entry.id || (e.name == entry.name && e.script == entry.script));
            if !duplicate {
                candidate.push(entry);
                added += 1;
            }
        }
        if added > 0 {
            self.persist_entries(&candidate)?;
            *self.entries.write().unwrap() = candidate;
        }
        Ok(added)
    }
}

pub struct ParsedMeta {
    name: String,
    description: String,
    version: String,
    author: String,
    homepage: String,
}

pub fn parse_script_metadata(script: &str) -> ParsedMeta {
    // Match official LX Music JSDoc comment block (`/** ... */`) near top of script
    let trimmed = script.trim_start_matches('\u{feff}').trim_start();
    let header = if let Some(after_open) = trimmed.strip_prefix("/**") {
        if let Some(end_idx) = after_open.find("*/") {
            after_open[..end_idx].to_string()
        } else {
            after_open.lines().take(60).collect::<Vec<_>>().join("\n")
        }
    } else {
        script.lines().take(60).collect::<Vec<_>>().join("\n")
    };
    let extract = |tag: &str| -> String {
        let pattern = format!(r"(?m)^\s*\*?\s*@{}\s+(.+?)\s*$", regex::escape(tag));
        Regex::new(&pattern)
            .ok()
            .and_then(|re| re.captures(&header))
            .and_then(|cap| cap.get(1))
            .map(|m| m.as_str().trim().trim_end_matches("*/").trim().to_string())
            .unwrap_or_default()
    };

    let mut name = extract("name");
    if name.is_empty() {
        name = "自定义音源".to_string();
    }
    ParsedMeta {
        name,
        description: extract("description"),
        version: extract("version"),
        author: extract("author"),
        homepage: extract("homepage"),
    }
}

fn normalize_user_api_id(raw: &str) -> String {
    if raw.starts_with("user_api_") {
        raw.to_string()
    } else if raw.is_empty() {
        format!("user_api_{}", Uuid::new_v4().simple())
    } else {
        format!("user_api_{}", raw)
    }
}

pub fn compress_script(script: &str) -> Result<String, String> {
    let mut encoder = ZlibEncoder::new(Vec::new(), Compression::default());
    encoder
        .write_all(script.as_bytes())
        .map_err(|e| e.to_string())?;
    let compressed = encoder.finish().map_err(|e| e.to_string())?;
    Ok(format!("gz_{}", BASE64.encode(compressed)))
}

pub fn decompress_script(raw: &str) -> Result<String, String> {
    if let Some(b64) = raw.strip_prefix("gz_") {
        let bytes = BASE64.decode(b64.trim()).map_err(|e| e.to_string())?;
        let decoder = ZlibDecoder::new(&bytes[..]);
        let mut limited = decoder.take((MAX_USER_API_SCRIPT_BYTES + 1) as u64);
        let mut out = Vec::new();
        limited.read_to_end(&mut out).map_err(|e| e.to_string())?;
        if out.len() > MAX_USER_API_SCRIPT_BYTES {
            return Err("脚本解压后体积超出限制".to_string());
        }
        String::from_utf8(out).map_err(|e| e.to_string())
    } else {
        Ok(raw.to_string())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_script_compression_and_jsdoc_parse() {
        let sample = r#"/**
 * @name 测试自定义音源
 * @description 支持全网无损解析
 * @version 1.2.3
 * @author LXDev
 * @homepage https://example.com
 */
globalThis.lx.send(globalThis.lx.EVENT_NAMES.inited, { status: true, sources: {} });
"#;
        let meta = parse_script_metadata(sample);
        assert_eq!(meta.name, "测试自定义音源");
        assert_eq!(meta.description, "支持全网无损解析");
        assert_eq!(meta.version, "1.2.3");
        assert_eq!(meta.author, "LXDev");
        assert_eq!(meta.homepage, "https://example.com");

        let gz = compress_script(sample).unwrap();
        assert!(gz.starts_with("gz_"));
        let decoded = decompress_script(&gz).unwrap();
        assert_eq!(decoded, sample);
    }
}
