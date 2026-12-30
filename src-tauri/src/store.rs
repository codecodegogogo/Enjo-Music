use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Mutex, RwLock};
use std::thread;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

static TMP_WRITE_SEQ: AtomicU64 = AtomicU64::new(1);

/// Settings keys excluded from portable settings backup/restore (credentials & machine-bound state)
const SETTINGS_BACKUP_EXCLUDED_KEYS: &[&str] = &[
    "backup.auto.local",
    "backup.auto.webdav",
    "backup.webdav.url",
    "backup.webdav.username",
    "backup.webdav.password",
    "backup.settingsWebdav.url",
    "backup.settingsWebdav.username",
    "backup.settingsWebdav.password",
    "network.proxy.username",
    "network.proxy.password",
    "common.launchAtLogin",
    "player.audioOutputDevice",
    "desktopLyric.x",
    "desktopLyric.y",
];

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProxySettings {
    pub enable: bool,
    pub host: String,
    pub port: u16,
    pub username: String,
    pub password: String,
}

impl Default for ProxySettings {
    fn default() -> Self {
        Self {
            enable: false,
            host: "127.0.0.1".to_string(),
            port: 7890,
            username: String::new(),
            password: String::new(),
        }
    }
}

pub fn build_reqwest_proxy(proxy: &ProxySettings) -> Result<Option<reqwest::Proxy>, String> {
    if !proxy.enable {
        return Ok(None);
    }
    let raw_host = proxy.host.trim();
    if raw_host.is_empty() {
        return Ok(None);
    }

    let mut url = if raw_host.contains("://") {
        reqwest::Url::parse(raw_host)
            .map_err(|e| format!("无效的代理地址 {}: {}", raw_host, e))?
    } else {
        // Bracket-wrap bare IPv6 literal (e.g. "::1") if it contains ':' and isn't already bracketed
        let host_part = if raw_host.starts_with('[') {
            raw_host.to_string()
        } else if raw_host.matches(':').count() >= 2 {
            format!("[{}]", raw_host)
        } else {
            raw_host.to_string()
        };
        let candidate = if proxy.port > 0 && !host_part.contains("]:") && !(host_part.matches(':').count() == 1 && !host_part.starts_with('[')) {
            format!("http://{}:{}", host_part, proxy.port)
        } else {
            format!("http://{}", host_part)
        };
        reqwest::Url::parse(&candidate)
            .map_err(|e| format!("无效的代理地址 {}: {}", candidate, e))?
    };

    if url.port().is_none() && proxy.port > 0 {
        let _ = url.set_port(Some(proxy.port));
    }

    let mut p = reqwest::Proxy::all(url.as_str())
        .map_err(|e| format!("无效的代理配置 {}: {}", url, e))?;
    if !proxy.username.is_empty() || !proxy.password.is_empty() {
        p = p.basic_auth(&proxy.username, &proxy.password);
    }
    Ok(Some(p))
}

fn read_to_string_retry(path: &Path) -> Result<String, std::io::Error> {
    let delays = [10u64, 25, 50, 100];
    let mut last_err = None;
    for (idx, delay_ms) in delays.iter().enumerate() {
        match fs::read_to_string(path) {
            Ok(s) => return Ok(s),
            Err(err) => {
                if err.kind() == std::io::ErrorKind::NotFound {
                    return Err(err);
                }
                last_err = Some(err);
                if idx + 1 < delays.len() {
                    thread::sleep(Duration::from_millis(*delay_ms));
                }
            }
        }
    }
    Err(last_err.unwrap_or_else(|| std::io::Error::other("read failed")))
}

pub struct SettingsStore {
    config_path: PathBuf,
    data_path: PathBuf,
    settings: RwLock<Value>,
    io_lock: Mutex<()>,
}

impl SettingsStore {
    pub fn new(data_dir: &Path, default_download_dir: &Path) -> Result<Self, String> {
        let config_path = data_dir.join("config_v2.json");
        let data_path = data_dir.join("data.json");

        let mut defaults = Self::default_settings(default_download_dir);
        if config_path.exists() {
            match read_to_string_retry(&config_path) {
                Ok(content) => match serde_json::from_str::<Value>(&content) {
                    Ok(parsed) => {
                        // Compatible with LX Music config_v2.json (`{ setting: {...} }`) or flat JSON
                        if let Some(inner) = parsed.get("setting").and_then(|v| v.as_object()) {
                            deep_merge(&mut defaults, &Value::Object(inner.clone()));
                        } else if parsed.is_object() {
                            deep_merge(&mut defaults, &parsed);
                        }
                        // Normalize legacy closeBehavior ("exit_app" -> "exit") and sync with closeToTray
                        if let Some(obj) = defaults.as_object_mut() {
                            let raw_behavior = parsed
                                .get("setting")
                                .and_then(|s| s.get("common.closeBehavior"))
                                .or_else(|| parsed.get("common.closeBehavior"))
                                .and_then(|v| v.as_str())
                                .map(|s| s.to_string());
                            if let Some(behavior) = raw_behavior {
                                let normalized = if behavior == "exit_app" || behavior == "exit" {
                                    "exit"
                                } else {
                                    "minimize"
                                };
                                obj.insert(
                                    "common.closeBehavior".to_string(),
                                    Value::String(normalized.to_string()),
                                );
                                obj.insert(
                                    "common.closeToTray".to_string(),
                                    Value::Bool(normalized != "exit"),
                                );
                            } else {
                                let close_to_tray = obj
                                    .get("common.closeToTray")
                                    .and_then(|v| v.as_bool())
                                    .unwrap_or(true);
                                obj.insert(
                                    "common.closeBehavior".to_string(),
                                    Value::String(if close_to_tray {
                                        "minimize".to_string()
                                    } else {
                                        "exit".to_string()
                                    }),
                                );
                            }
                        }
                    }
                    Err(err) => {
                        log::error!(
                            "Failed to parse config_v2.json ({}), backing up corrupt file before restoring defaults",
                            err
                        );
                        let backup_path = config_path.with_extension("json.corrupt.bak");
                        let _ = fs::copy(&config_path, &backup_path);
                    }
                },
                Err(err) => {
                    return Err(format!(
                        "Failed to read existing config_v2.json (refusing to overwrite with defaults): {}",
                        err
                    ));
                }
            }
        }

        let store = Self {
            config_path,
            data_path,
            settings: RwLock::new(defaults),
            io_lock: Mutex::new(()),
        };
        let _io_guard = store.io_lock.lock().unwrap();
        store.persist_locked()?;
        drop(_io_guard);
        Ok(store)
    }

    pub fn default_settings(default_download_dir: &Path) -> Value {
        let mut base = json!({
            "common.theme": "auto",
            "common.uiStyle": "liquid-glass",
            "common.vibrancy": "mica",
            "common.accentColor": "",
            "common.apiSource": "",
            "common.sourceNameType": "alias",
            "common.closeToTray": true,
            "common.closeBehavior": "minimize",
            "common.launchAtLogin": false,
            "common.reduceEffects": false,
            "common.maxHistoryLength": 30,
            "common.musicListHideColumns": [],
            "common.sidebarHideItems": [],
            "common.showSidebarSource": true,
            "common.localMusicMatch": false,
            "common.autoSwitchSource": true,
            "common.updateMode": "prompt",
            "player.togglePlayMethod": "listLoop",
            "player.highQuality": true,
            "player.quality": "320k",
            "player.preferLocalDownload": false,
            "player.whenQualityMissing": "lower",
            "player.clickMusicList": "replace",
            "player.playError": "pause",
            "player.playErrorRetryDelay": 5,
            "player.playErrorMaxFailures": 3,
            "player.crossfade": false,
            "player.crossfadeDuration": 4,
            "player.audioOutputDevice": "",
            "player.whenDeviceRemoved": "pause",
            "player.caseSensitiveInSearch": false,
            "player.volume": 0.8,
            "player.isMute": false,
            "player.isShowLyricTranslation": true,
            "player.isShowLyricRoma": false,
            "player.isPlayLxlrc": true,
            "player.startupAutoPlay": false,
            "player.eqEnable": false,
            "player.eqGains": [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
        });
        base["common.lightweightMode"] = json!(false);
        let play_detail = json!({
            "playDetail.lyricFontSize": 28,
            "playDetail.lyricLineGap": 20,
            "playDetail.lyricFontFamily": "",
            "playDetail.lyricFontWeight": 800,
            "playDetail.activeTab": "lyrics",
            "playDetail.showVisualizer": true,
            "playDetail.danmakuColor": "#ffffff",
            "playDetail.danmakuFontSize": 22,
            "playDetail.danmakuDensity": 5,
            "playDetail.danmakuSpeed": 100,
        });
        let download_and_net = json!({
            "download.savePath": default_download_dir.to_string_lossy().to_string(),
            "download.quality": "follow",
            "download.whenQualityMissing": "lower",
            "download.fileName": "歌名 - 歌手",
            "download.maxDownloadNum": 3,
            "download.interval": 0,
            "download.intervalJitter": 0,
            "download.isDownloadLrc": true,
            "download.isEmbedLyric": true,
            "download.isEmbedPic": true,
            "download.writeTags": true,
            "localMusic.minDurationSec": 0,
            "network.proxy.enable": false,
            "network.proxy.host": "127.0.0.1",
            "network.proxy.port": 7890,
            "network.proxy.username": "",
            "network.proxy.password": "",
            "openAPI.enable": false,
            "openAPI.port": 23330,
            "openAPI.bindLan": false,
            "shortcut.enableLocal": true,
            "shortcut.enableGlobal": false,
            "shortcut.bindings": {
                "playPause": { "local": "Space", "global": "Alt+P" },
                "skipNext": { "local": "Ctrl+ArrowRight", "global": "Alt+Right" },
                "skipPrevious": { "local": "Ctrl+ArrowLeft", "global": "Alt+Left" },
                "volumeUp": { "local": "Ctrl+ArrowUp", "global": "Alt+Up" },
                "volumeDown": { "local": "Ctrl+ArrowDown", "global": "Alt+Down" },
                "toggleDesktopLyric": { "local": "Ctrl+L", "global": "Alt+L" },
                "toggleDesktopLyricLock": { "local": "Ctrl+Shift+L", "global": "Alt+Shift+L" },
                "toggleLove": { "local": "Ctrl+D", "global": "" }
            },
            "backup.includeSettings": true,
            "backup.includePlaylists": true,
            "backup.resumeBehavior": "append",
            "backup.auto.local": { "enabled": false, "hours": 24, "path": "", "since": 0, "last": 0, "file": "" },
            "backup.auto.webdav": { "enabled": false, "hours": 24, "path": ".", "since": 0, "last": 0, "file": "" },
            "backup.webdav.url": "",
            "backup.webdav.username": "",
            "backup.webdav.password": "",
            "backup.settingsWebdav.url": "",
            "backup.settingsWebdav.username": "",
            "backup.settingsWebdav.password": ""
        });
        let desktop_lyric = json!({
            "desktopLyric.enable": false,
            "desktopLyric.isLock": false,
            "desktopLyric.isAlwaysOnTop": true,
            "desktopLyric.x": Value::Null,
            "desktopLyric.y": Value::Null,
            "desktopLyric.width": 840.0,
            "desktopLyric.height": 168.0,
            "desktopLyric.fontSize": 28,
            "desktopLyric.fontFamily": "system",
            "desktopLyric.fontWeight": 700,
            "desktopLyric.opacity": 96,
            "desktopLyric.playedColor": "#fa3a51",
            "desktopLyric.unplayColor": "#ffffff",
            "desktopLyric.strokeColor": "#000000",
            "desktopLyric.strokeWidth": 1.5,
            "desktopLyric.shadow": true,
            "desktopLyric.align": "center",
            "desktopLyric.layout": "double",
            "desktopLyric.displayStyle": "karaoke",
            "desktopLyric.hideOnPause": false,
            "desktopLyric.showTranslation": true,
            "desktopLyric.showRoma": false,
            "desktopLyric.hoverBg": true
        });
        for section in [play_detail, download_and_net, desktop_lyric] {
            if let (Some(dst), Value::Object(src)) = (base.as_object_mut(), section) {
                dst.extend(src);
            }
        }
        base
    }

    pub fn get_all(&self) -> Value {
        self.settings.read().unwrap().clone()
    }

    pub fn export_settings_backup(&self) -> (Value, usize) {
        let current = self.get_all();
        let canonical = Self::default_settings(Path::new(""));
        let mut filtered = Map::new();
        if let (Some(curr_obj), Some(canon_obj)) = (current.as_object(), canonical.as_object()) {
            for (k, expected) in canon_obj {
                if SETTINGS_BACKUP_EXCLUDED_KEYS.contains(&k.as_str()) {
                    continue;
                }
                let Some(v) = curr_obj.get(k) else {
                    continue;
                };
                if let Some(sanitized) = sanitize_setting_value(k, expected, v, false) {
                    filtered.insert(k.clone(), sanitized);
                }
            }
        }
        let count = filtered.len();
        let exported_at = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_millis() as u64)
            .unwrap_or(0);
        let payload = json!({
            "version": 1,
            "type": "lx-music-tauri-settings-backup",
            "exportedAt": exported_at,
            "settings": Value::Object(filtered),
        });
        (payload, count)
    }

    pub fn parse_settings_backup(&self, data: &Value) -> Result<(Value, usize, usize), String> {
        let root = data
            .as_object()
            .ok_or_else(|| "设置备份文件根结构必须是 JSON 对象".to_string())?;

        let backup_type = root.get("type").and_then(|v| v.as_str()).unwrap_or("");
        if backup_type == "lx-music-tauri-backup"
            || ((root.contains_key("defaultList")
                || root.contains_key("loveList")
                || root.contains_key("userLists")
                || root.contains_key("musicSheets"))
                && !root.contains_key("settings")
                && !root.contains_key("setting"))
        {
            return Err("该文件是歌单备份，请在「歌单备份」中导入".to_string());
        }

        let source_map = if let Some(obj) = root.get("settings").and_then(|v| v.as_object()) {
            obj
        } else if let Some(obj) = root.get("setting").and_then(|v| v.as_object()) {
            obj
        } else if root.keys().any(|k| {
            k.starts_with("common.")
                || k.starts_with("player.")
                || k.starts_with("playDetail.")
                || k.starts_with("desktopLyric.")
                || k.starts_with("download.")
                || k.starts_with("shortcut.")
                || k.starts_with("network.")
                || k.starts_with("openAPI.")
                || k.starts_with("localMusic.")
                || k.starts_with("backup.")
        }) {
            root
        } else {
            return Err("无法识别的设置备份文件格式".to_string());
        };

        let canonical = Self::default_settings(Path::new(""));
        let known = canonical
            .as_object()
            .ok_or_else(|| "默认设置定义异常".to_string())?;

        let mut patch = Map::new();
        let mut skipped = 0usize;

        for (k, v) in source_map {
            if SETTINGS_BACKUP_EXCLUDED_KEYS.contains(&k.as_str()) {
                skipped += 1;
                continue;
            }
            let Some(expected) = known.get(k) else {
                skipped += 1;
                continue;
            };
            let Some(sanitized) = sanitize_setting_value(k, expected, v, true) else {
                skipped += 1;
                continue;
            };
            patch.insert(k.clone(), sanitized);
        }

        if patch.is_empty() {
            return Err("备份文件中没有可恢复的有效设置项".to_string());
        }

        let restored = patch.len();
        Ok((Value::Object(patch), restored, skipped))
    }

    pub fn get_string(&self, key: &str, fallback: &str) -> String {
        self.settings
            .read()
            .unwrap()
            .get(key)
            .and_then(|v| v.as_str())
            .map(|s| s.to_string())
            .unwrap_or_else(|| fallback.to_string())
    }

    pub fn get_bool(&self, key: &str, fallback: bool) -> bool {
        self.settings
            .read()
            .unwrap()
            .get(key)
            .and_then(|v| v.as_bool())
            .unwrap_or(fallback)
    }

    pub fn get_u64(&self, key: &str, fallback: u64) -> u64 {
        self.settings
            .read()
            .unwrap()
            .get(key)
            .and_then(|v| {
                v.as_u64()
                    .or_else(|| v.as_i64().filter(|&n| n >= 0).map(|n| n as u64))
                    .or_else(|| v.as_f64().filter(|&f| f >= 0.0).map(|f| f as u64))
                    .or_else(|| v.as_str().and_then(|s| s.trim().parse::<u64>().ok()))
            })
            .unwrap_or(fallback)
    }

    pub fn get_i32(&self, key: &str) -> Option<i32> {
        self.settings.read().unwrap().get(key).and_then(|v| {
            v.as_i64()
                .and_then(|n| i32::try_from(n).ok())
                .or_else(|| v.as_f64().map(|f| f.round() as i32))
        })
    }

    pub fn get_f64(&self, key: &str, fallback: f64) -> f64 {
        self.settings
            .read()
            .unwrap()
            .get(key)
            .and_then(|v| {
                v.as_f64()
                    .or_else(|| v.as_i64().map(|n| n as f64))
                    .or_else(|| v.as_u64().map(|n| n as f64))
            })
            .filter(|f| f.is_finite())
            .unwrap_or(fallback)
    }

    pub fn get_proxy(&self) -> ProxySettings {
        let map = self.settings.read().unwrap();
        let port = map
            .get("network.proxy.port")
            .and_then(|v| {
                v.as_u64()
                    .or_else(|| v.as_str().and_then(|s| s.trim().parse::<u64>().ok()))
            })
            .filter(|&p| p > 0 && p <= 65535)
            .unwrap_or(7890) as u16;
        let user = map
            .get("network.proxy.username")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string();
        let pass = map
            .get("network.proxy.password")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string();
        ProxySettings {
            enable: map
                .get("network.proxy.enable")
                .and_then(|v| v.as_bool())
                .unwrap_or(false),
            host: map
                .get("network.proxy.host")
                .and_then(|v| v.as_str())
                .unwrap_or("127.0.0.1")
                .trim()
                .to_string(),
            port,
            username: user,
            password: pass,
        }
    }

    pub fn update(&self, patch: Value) -> Result<Value, String> {
        let _io_guard = self.io_lock.lock().unwrap();
        // Stage changes on a clone and persist BEFORE committing to in-memory state
        let mut candidate = self.settings.read().unwrap().clone();
        deep_merge(&mut candidate, &patch);
        // Keep closeBehavior and closeToTray synchronized
        if let (Some(dst), Some(patch_obj)) = (candidate.as_object_mut(), patch.as_object()) {
            if let Some(behavior) = patch_obj.get("common.closeBehavior").and_then(|v| v.as_str()) {
                let normalized = if behavior == "exit_app" || behavior == "exit" {
                    "exit"
                } else {
                    "minimize"
                };
                dst.insert(
                    "common.closeBehavior".to_string(),
                    Value::String(normalized.to_string()),
                );
                dst.insert(
                    "common.closeToTray".to_string(),
                    Value::Bool(normalized != "exit"),
                );
            } else if let Some(close_to_tray) =
                patch_obj.get("common.closeToTray").and_then(|v| v.as_bool())
            {
                dst.insert(
                    "common.closeBehavior".to_string(),
                    Value::String(if close_to_tray {
                        "minimize".to_string()
                    } else {
                        "exit".to_string()
                    }),
                );
            }
        }
        let wrapped = json!({
            "version": "2",
            "setting": candidate.clone()
        });
        atomic_write_json(&self.config_path, &wrapped)?;
        {
            let mut guard = self.settings.write().unwrap();
            *guard = candidate.clone();
        }
        Ok(candidate)
    }

    fn persist_locked(&self) -> Result<(), String> {
        let wrapped = json!({
            "version": "2",
            "setting": self.settings.read().unwrap().clone()
        });
        atomic_write_json(&self.config_path, &wrapped)
    }

    pub fn get_app_data(&self, key: &str) -> Option<Value> {
        let _io_guard = self.io_lock.lock().unwrap();
        if !self.data_path.exists() {
            return None;
        }
        let content = read_to_string_retry(&self.data_path).ok()?;
        let map: Value = serde_json::from_str(&content).ok()?;
        map.get(key).cloned()
    }

    pub fn set_app_data(&self, key: &str, value: Value) -> Result<(), String> {
        let _io_guard = self.io_lock.lock().unwrap();
        let mut root = if self.data_path.exists() {
            let content = read_to_string_retry(&self.data_path)
                .map_err(|e| format!("Failed to read data.json: {}", e))?;
            match serde_json::from_str::<Value>(&content) {
                Ok(v) if v.is_object() => v,
                _ => {
                    let backup_path = self.data_path.with_extension("json.corrupt.bak");
                    let _ = fs::copy(&self.data_path, &backup_path);
                    json!({})
                }
            }
        } else {
            json!({})
        };
        if let Some(obj) = root.as_object_mut() {
            obj.insert(key.to_string(), value);
        }
        atomic_write_json(&self.data_path, &root)
    }
}

pub fn atomic_write_json(path: &Path, value: &Value) -> Result<(), String> {
    let serialized = serde_json::to_string_pretty(value)
        .map_err(|e| format!("Failed to serialize JSON: {}", e))?;
    atomic_write_bytes(path, serialized.as_bytes())
}

pub fn atomic_write_bytes(path: &Path, bytes: &[u8]) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)
            .map_err(|e| format!("Failed to create parent dir {:?}: {}", parent, e))?;
    }
    let file_name = path
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("data");
    let seq = TMP_WRITE_SEQ.fetch_add(1, Ordering::Relaxed);
    let pid = std::process::id();
    let tmp = path.with_file_name(format!("{}.{}.{}.tmp", file_name, pid, seq));

    let write_res = (|| -> std::io::Result<()> {
        use std::io::Write;
        let mut f = fs::File::create(&tmp)?;
        f.write_all(bytes)?;
        f.sync_all()?;
        Ok(())
    })();
    if let Err(err) = write_res {
        let _ = fs::remove_file(&tmp);
        return Err(format!("Failed to write temp file {:?}: {}", tmp, err));
    }

    let retry_delays_ms = [10u64, 20, 40, 80, 120, 200];
    let mut last_err = None;
    for (idx, delay_ms) in retry_delays_ms.iter().enumerate() {
        match fs::rename(&tmp, path) {
            Ok(()) => return Ok(()),
            Err(err) => {
                last_err = Some(err);
                if idx + 1 < retry_delays_ms.len() {
                    thread::sleep(Duration::from_millis(*delay_ms));
                }
            }
        }
    }

    let _ = fs::remove_file(&tmp);
    Err(format!(
        "Failed to commit file {:?}: {}",
        path,
        last_err
            .map(|e| e.to_string())
            .unwrap_or_else(|| "unknown error".to_string())
    ))
}

fn deep_merge(target: &mut Value, patch: &Value) {
    match (target, patch) {
        (Value::Object(target_map), Value::Object(patch_map)) => {
            for (k, v) in patch_map {
                match (target_map.get_mut(k), v) {
                    (Some(existing @ Value::Object(_)), Value::Object(_)) => {
                        deep_merge(existing, v);
                    }
                    _ => {
                        target_map.insert(k.clone(), v.clone());
                    }
                }
            }
        }
        (target_slot, patch_val) => {
            *target_slot = patch_val.clone();
        }
    }
}

fn strip_url_userinfo(raw: &str) -> String {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return String::new();
    }
    if trimmed.contains("://") {
        if let Ok(mut url) = reqwest::Url::parse(trimmed) {
            if !url.username().is_empty() || url.password().is_some() {
                let _ = url.set_username("");
                let _ = url.set_password(None);
                return url.to_string();
            }
        }
        return trimmed.to_string();
    }
    if let Some((_, host_part)) = trimmed.rsplit_once('@') {
        return host_part.trim().to_string();
    }
    trimmed.to_string()
}

fn parse_port_value(v: &Value, min_port: u16, max_port: u16) -> Option<u16> {
    let raw = if let Some(n) = v.as_u64() {
        Some(n)
    } else if let Some(n) = v.as_i64() {
        (n >= 0).then_some(n as u64)
    } else if let Some(f) = v.as_f64() {
        (f.is_finite() && f >= 0.0 && f.fract() == 0.0 && f <= u16::MAX as f64).then_some(f as u64)
    } else if let Some(s) = v.as_str() {
        s.trim().parse::<u64>().ok()
    } else {
        None
    }?;
    if raw >= min_port as u64 && raw <= max_port as u64 {
        Some(raw as u16)
    } else {
        None
    }
}

fn sanitize_setting_value(
    key: &str,
    expected: &Value,
    incoming: &Value,
    validate_fs_path: bool,
) -> Option<Value> {
    match key {
        "openAPI.port" => parse_port_value(incoming, 1024, 65535).map(|p| Value::Number(p.into())),
        "network.proxy.port" => {
            parse_port_value(incoming, 1, 65535).map(|p| Value::Number(p.into()))
        }
        "network.proxy.host" => incoming
            .as_str()
            .map(|s| Value::String(strip_url_userinfo(s))),
        "player.eqGains" => {
            let arr = incoming.as_array()?;
            if arr.len() != 10 {
                return None;
            }
            let mut out = Vec::with_capacity(10);
            for item in arr {
                let n = item.as_f64()?;
                if !n.is_finite() {
                    return None;
                }
                let clamped = n.clamp(-12.0, 12.0);
                out.push(serde_json::Number::from_f64(clamped).map(Value::Number)?);
            }
            Some(Value::Array(out))
        }
        "player.volume" => {
            let n = incoming.as_f64()?;
            if !n.is_finite() {
                return None;
            }
            let clamped = n.clamp(0.0, 1.0);
            serde_json::Number::from_f64(clamped).map(Value::Number)
        }
        "player.crossfadeDuration" => {
            let n = incoming.as_f64()?;
            if !n.is_finite() {
                return None;
            }
            let rounded = n.round().clamp(1.0, 12.0) as u64;
            Some(Value::Number(rounded.into()))
        }
        "desktopLyric.width" => {
            let n = incoming.as_f64()?;
            if !n.is_finite() || n <= 0.0 {
                return None;
            }
            serde_json::Number::from_f64(n.clamp(240.0, 4000.0)).map(Value::Number)
        }
        "desktopLyric.height" => {
            let n = incoming.as_f64()?;
            if !n.is_finite() || n <= 0.0 {
                return None;
            }
            serde_json::Number::from_f64(n.clamp(72.0, 2000.0)).map(Value::Number)
        }
        "desktopLyric.displayStyle" => match incoming.as_str() {
            Some("karaoke") | Some("dissolve") | Some("fade") | Some("alternate") => {
                Some(Value::String(incoming.as_str().unwrap().to_string()))
            }
            _ => None,
        },
        "common.uiStyle" => match incoming.as_str() {
            Some("classic") => Some(Value::String("classic".to_string())),
            Some("liquid-glass") => Some(Value::String("liquid-glass".to_string())),
            _ => None,
        },
        "common.musicListHideColumns" => {
            let arr = incoming.as_array()?;
            if !arr.iter().all(|v| v.is_string()) {
                return None;
            }
            Some(incoming.clone())
        }
        "common.sidebarHideItems" => {
            let arr = incoming.as_array()?;
            let mut out = Vec::new();
            for item in arr {
                let s = item.as_str()?;
                if matches!(
                    s,
                    "recommend"
                        | "statistics"
                        | "discover"
                        | "leaderboard"
                        | "love"
                        | "recent"
                        | "local"
                        | "default"
                ) && !out.iter().any(|v: &Value| v.as_str() == Some(s))
                {
                    out.push(Value::String(s.to_string()));
                }
            }
            Some(Value::Array(out))
        }
        "shortcut.bindings" => {
            let incoming_map = incoming.as_object()?;
            let default_map = expected.as_object()?;
            let mut merged = default_map.clone();
            let mut valid_entries = 0usize;
            for (action, default_entry) in default_map {
                let Some(raw_entry) = incoming_map.get(action) else {
                    continue;
                };
                let Some(entry_obj) = raw_entry.as_object() else {
                    continue;
                };
                let mut next_entry = default_entry.as_object()?.clone();
                let mut entry_valid = false;
                if let Some(local_val) = entry_obj.get("local") {
                    if let Some(s) = local_val.as_str() {
                        next_entry.insert("local".to_string(), Value::String(s.to_string()));
                        entry_valid = true;
                    } else {
                        continue;
                    }
                }
                if let Some(global_val) = entry_obj.get("global") {
                    if let Some(s) = global_val.as_str() {
                        next_entry.insert("global".to_string(), Value::String(s.to_string()));
                        entry_valid = true;
                    } else {
                        continue;
                    }
                }
                if entry_valid {
                    merged.insert(action.clone(), Value::Object(next_entry));
                    valid_entries += 1;
                }
            }
            if valid_entries == 0 {
                return None;
            }
            Some(Value::Object(merged))
        }
        "download.savePath" => {
            let trimmed = incoming.as_str()?.trim();
            if validate_fs_path {
                if trimmed.is_empty() {
                    return None;
                }
                let p = Path::new(trimmed);
                if p.exists() && !p.is_dir() {
                    return None;
                }
                let valid_dir = p.is_dir() || p.parent().map(|par| par.is_dir()).unwrap_or(false);
                if !valid_dir {
                    return None;
                }
            }
            Some(Value::String(trimmed.to_string()))
        }
        _ => {
            if is_compatible_setting_value(expected, incoming) {
                Some(incoming.clone())
            } else {
                None
            }
        }
    }
}

fn is_compatible_setting_value(existing: &Value, incoming: &Value) -> bool {
    if existing.is_null() {
        return incoming.is_null()
            || incoming.as_f64().map(|n| n.is_finite()).unwrap_or(false);
    }
    match (existing, incoming) {
        (Value::Bool(_), Value::Bool(_))
        | (Value::String(_), Value::String(_))
        | (Value::Array(_), Value::Array(_))
        | (Value::Object(_), Value::Object(_)) => true,
        (Value::Number(_), Value::Number(n)) => n.as_f64().map(|f| f.is_finite()).unwrap_or(false),
        _ => false,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn make_temp_store(tag: &str) -> (PathBuf, SettingsStore) {
        let dir = std::env::temp_dir().join(format!(
            "lx-music-store-test-{}-{}",
            tag,
            TMP_WRITE_SEQ.fetch_add(1, Ordering::Relaxed)
        ));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        let store = SettingsStore::new(&dir, &dir).unwrap();
        (dir, store)
    }

    #[test]
    fn export_whitelists_and_strips_proxy_url_credentials() {
        let (dir, store) = make_temp_store("export");
        store
            .update(json!({
                "network.proxy.host": "http://alice:demo-pass@proxy.example.com:8080",
                "network.proxy.password": "secret-pass",
                "backup.settingsWebdav.password": "wd-secret",
                "legacy.unknownKey": "should-not-export",
            }))
            .unwrap();

        let (payload, count) = store.export_settings_backup();
        let settings = payload["settings"].as_object().unwrap();
        assert_eq!(count, settings.len());
        assert_eq!(
            settings.get("network.proxy.host").and_then(|v| v.as_str()),
            Some("http://proxy.example.com:8080/")
        );
        assert!(!settings.contains_key("network.proxy.password"));
        assert!(!settings.contains_key("backup.settingsWebdav.password"));
        assert!(!settings.contains_key("legacy.unknownKey"));
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn parse_validates_against_canonical_schema_and_sanitizes() {
        let (dir, store) = make_temp_store("parse");
        // Simulate legacy config_v2.json string ports in live store
        store
            .update(json!({
                "openAPI.port": "23330",
                "network.proxy.port": "7890",
            }))
            .unwrap();

        let regular_file = dir.join("not-a-dir.txt");
        fs::write(&regular_file, "hi").unwrap();

        let incoming = json!({
            "setting": {
                "openAPI.port": "24444",
                "network.proxy.port": 8080,
                "network.proxy.host": "http://bob:pw@127.0.0.1:8080",
                "player.eqGains": ["bad", 0, 0, 0, 0, 0, 0, 0, 0, 0],
                "shortcut.bindings": {
                    "playPause": { "local": "KeyP", "global": "Alt+P" }
                },
                "download.savePath": regular_file.to_string_lossy().to_string(),
                "common.theme": "dark"
            }
        });

        let (patch, restored, skipped) = store.parse_settings_backup(&incoming).unwrap();
        let obj = patch.as_object().unwrap();
        assert_eq!(obj.get("openAPI.port").and_then(|v| v.as_u64()), Some(24444));
        assert_eq!(obj.get("network.proxy.port").and_then(|v| v.as_u64()), Some(8080));
        assert_eq!(
            obj.get("network.proxy.host").and_then(|v| v.as_str()),
            Some("http://127.0.0.1:8080/")
        );
        assert!(!obj.contains_key("player.eqGains"));
        assert!(!obj.contains_key("download.savePath"));
        let bindings = obj.get("shortcut.bindings").and_then(|v| v.as_object()).unwrap();
        assert_eq!(bindings["playPause"]["local"].as_str(), Some("KeyP"));
        assert!(bindings.contains_key("skipNext")); // default preserved
        assert_eq!(restored, 5);
        assert_eq!(skipped, 2);

        // Out-of-range port and empty bindings are skipped
        let bad = json!({
            "settings": {
                "openAPI.port": 70000,
                "shortcut.bindings": {},
                "download.savePath": format!("  {}  ", dir.to_string_lossy())
            }
        });
        let (patch2, restored2, skipped2) = store.parse_settings_backup(&bad).unwrap();
        let obj2 = patch2.as_object().unwrap();
        assert!(!obj2.contains_key("openAPI.port"));
        assert!(!obj2.contains_key("shortcut.bindings"));
        assert_eq!(
            obj2.get("download.savePath").and_then(|v| v.as_str()),
            Some(dir.to_string_lossy().as_ref())
        );
        assert_eq!(restored2, 1);
        assert_eq!(skipped2, 2);

        // Rejects playlist backup
        let playlist = json!({ "type": "lx-music-tauri-backup", "defaultList": [] });
        assert!(store.parse_settings_backup(&playlist).is_err());

        // Validates common.uiStyle enum values
        let ui_style_ok = json!({
            "settings": {
                "common.uiStyle": "classic"
            }
        });
        let (patch_ui, restored_ui, skipped_ui) = store.parse_settings_backup(&ui_style_ok).unwrap();
        assert_eq!(
            patch_ui.get("common.uiStyle").and_then(|v| v.as_str()),
            Some("classic")
        );
        assert_eq!(restored_ui, 1);
        assert_eq!(skipped_ui, 0);

        let ui_style_bad = json!({
            "settings": {
                "common.uiStyle": "unknown-style",
                "common.theme": "light"
            }
        });
        let (patch_ui_bad, restored_ui_bad, skipped_ui_bad) =
            store.parse_settings_backup(&ui_style_bad).unwrap();
        assert!(patch_ui_bad.get("common.uiStyle").is_none());
        assert_eq!(
            patch_ui_bad.get("common.theme").and_then(|v| v.as_str()),
            Some("light")
        );
        assert_eq!(restored_ui_bad, 1);
        assert_eq!(skipped_ui_bad, 1);

        // Validates player.crossfade and clamps player.crossfadeDuration
        let crossfade_in = json!({
            "settings": {
                "player.crossfade": true,
                "player.crossfadeDuration": 99
            }
        });
        let (patch_cf, restored_cf, skipped_cf) =
            store.parse_settings_backup(&crossfade_in).unwrap();
        assert_eq!(patch_cf.get("player.crossfade").and_then(|v| v.as_bool()), Some(true));
        assert_eq!(
            patch_cf.get("player.crossfadeDuration").and_then(|v| v.as_u64()),
            Some(12)
        );
        assert_eq!(restored_cf, 2);
        assert_eq!(skipped_cf, 0);

        let _ = fs::remove_dir_all(&dir);
    }
}
