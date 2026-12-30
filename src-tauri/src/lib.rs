#![recursion_limit = "256"]

mod auto_backup;
mod db;
mod downloader;
mod http_bridge;
mod local_music;
mod open_api;
mod paths;
mod playback_session;
mod store;
mod tray;
mod updates;
mod user_api;
mod usage_agreement;
mod window;

use db::{
    BackupRestoreReport, CacheStats, Database, DislikeRuleRecord, DownloadTaskRecord,
    LegacyImportReport, LyricInfoRecord, MusicInfoRecord, UserListRecord,
};
use downloader::{DownloadManager, StartDownloadPayload};
use http_bridge::{HttpBridge, HttpFetchRequest, HttpFetchResponse};
use open_api::{OpenApiManager, OpenApiRuntimeStatus, PlayerStatusSnapshot};
use paths::AppPaths;
use serde::Serialize;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use store::{ProxySettings, SettingsStore};
use tauri::{AppHandle, Emitter, Manager, State, WindowEvent};
use user_api::{UserApiManager, UserApiScript, UserApiSummary};
use window::DesktopLyricRuntime;

pub struct AppState {
    pub paths: AppPaths,
    pub settings: Arc<SettingsStore>,
    pub db: Arc<Database>,
    pub user_api: Arc<UserApiManager>,
    pub http: Arc<HttpBridge>,
    pub downloader: Arc<DownloadManager>,
    pub open_api: Arc<OpenApiManager>,
    pub lyric_runtime: Arc<DesktopLyricRuntime>,
    pub latest_lyric_payload: Mutex<Value>,
    pub latest_tray_payload: Mutex<Value>,
    next_tray_payload_seq: AtomicU64,
    applied_tray_payload_seq: AtomicU64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AppInfoResponse {
    pub version: String,
    pub data_dir: String,
    pub db_path: String,
    pub default_download_dir: String,
    pub legacy_lx_dir: Option<String>,
    pub platform: String,
}

// ==================== App Info & Settings ====================

#[tauri::command]
fn get_app_info(state: State<'_, AppState>) -> AppInfoResponse {
    AppInfoResponse {
        version: env!("CARGO_PKG_VERSION").to_string(),
        data_dir: state.paths.data_dir.to_string_lossy().to_string(),
        db_path: state.paths.db_path.to_string_lossy().to_string(),
        default_download_dir: state
            .paths
            .default_download_dir
            .to_string_lossy()
            .to_string(),
        legacy_lx_dir: state
            .paths
            .legacy_lx_dir
            .as_ref()
            .map(|p| p.to_string_lossy().to_string()),
        platform: std::env::consts::OS.to_string(),
    }
}

#[tauri::command]
fn get_settings(state: State<'_, AppState>) -> Value {
    state.settings.get_all()
}

#[tauri::command]
fn get_visual_performance_policy() -> Option<bool> { window::requires_balanced_graphics() }

fn resolve_is_dark(win: &tauri::WebviewWindow, theme: &str) -> bool {
    match theme {
        "light" => false,
        "dark" => true,
        _ => win
            .theme()
            .map(|t| matches!(t, tauri::Theme::Dark))
            .unwrap_or(true),
    }
}

fn apply_main_vibrancy_from_settings(win: &tauri::WebviewWindow, settings: &SettingsStore) {
    let reduce_effects = settings.get_bool("common.reduceEffects", false);
    let mode = if reduce_effects {
        "none".to_string()
    } else {
        settings.get_string("common.vibrancy", "mica")
    };
    let theme = settings.get_string("common.theme", "auto");
    let is_dark = resolve_is_dark(win, &theme);
    window::apply_window_vibrancy(win, &mode, is_dark);
}

#[tauri::command]
async fn update_settings(
    app: AppHandle,
    state: State<'_, AppState>,
    patch: Value,
) -> Result<Value, String> {
    let patch_obj = patch.as_object().cloned().unwrap_or_default();
    let has_vibrancy_change = patch_obj.contains_key("common.vibrancy")
        || patch_obj.contains_key("common.theme")
        || patch_obj.contains_key("common.reduceEffects");
    let has_launch_change = patch_obj.contains_key("common.launchAtLogin");
    let has_dl_concurrency = patch_obj.contains_key("download.maxDownloadNum");
    let has_dl_interval = patch_obj.contains_key("download.interval")
        || patch_obj.contains_key("download.intervalJitter");
    let has_lyric_top = patch_obj.contains_key("desktopLyric.isAlwaysOnTop");
    let has_lyric_lock = patch_obj.contains_key("desktopLyric.isLock");
    let has_lyric_hide_on_pause = patch_obj.contains_key("desktopLyric.hideOnPause");

    let updated = state.settings.update(patch)?;
    let _ = app.emit("lx://settings-updated", &updated);

    if has_vibrancy_change {
        if let Some(main_win) = app.get_webview_window("main") {
            apply_main_vibrancy_from_settings(&main_win, &state.settings);
        }
    }

    if has_launch_change {
        let enable = state.settings.get_bool("common.launchAtLogin", false);
        if let Err(err) = window::set_launch_at_login(enable) {
            log::warn!("Launch at login sync failed: {}", err);
            // Roll back persisted value if OS registry update failed
            let actual = window::get_launch_at_login();
            if let Ok(fixed) = state
                .settings
                .update(json!({ "common.launchAtLogin": actual }))
            {
                let _ = app.emit("lx://settings-updated", &fixed);
            }
            return Err(err);
        }
    }

    if has_dl_concurrency {
        let max_dl = state.settings.get_u64("download.maxDownloadNum", 3) as usize;
        state.downloader.set_max_concurrency(max_dl);
    }

    if has_dl_interval {
        let interval = state.settings.get_u64("download.interval", 0);
        let jitter = state.settings.get_u64("download.intervalJitter", 0);
        state.downloader.set_interval(interval, jitter);
    }

    if has_lyric_top || has_lyric_lock || has_lyric_hide_on_pause {
        let always_on_top = state.settings.get_bool("desktopLyric.isAlwaysOnTop", true);
        let locked = state.settings.get_bool("desktopLyric.isLock", false);
        if has_lyric_top {
            let _ = window::set_desktop_lyric_always_on_top(&app, always_on_top);
        }
        if has_lyric_lock {
            let _ = window::set_desktop_lyric_lock(&app, &state.lyric_runtime, locked);
        }
        if has_lyric_hide_on_pause {
            apply_desktop_lyric_hide_on_pause_from_cache(&app, &state);
        }
        let open = window::is_desktop_lyric_active(&app, &state.lyric_runtime);
        sync_tray_lyric_state_cache(&app, &state, open, locked);
        let _ = app.emit(
            "lx://desktop-lyric-state",
            json!({
                "open": open,
                "locked": locked,
                "alwaysOnTop": always_on_top,
            }),
        );
    }

    Ok(updated)
}

#[tauri::command]
fn get_launch_at_login() -> bool {
    window::get_launch_at_login()
}

#[tauri::command]
async fn get_app_data(state: State<'_, AppState>, key: String) -> Result<Option<Value>, String> {
    let settings = state.settings.clone();
    tauri::async_runtime::spawn_blocking(move || settings.get_app_data(&key)).await.map_err(|e| e.to_string())
}

#[tauri::command]
async fn set_app_data(state: State<'_, AppState>, key: String, value: Value) -> Result<(), String> {
    let settings = state.settings.clone();
    tauri::async_runtime::spawn_blocking(move || settings.set_app_data(&key, value)).await.map_err(|e| e.to_string())?
}

// ==================== HTTP Bridge ====================

#[tauri::command]
async fn lx_http_fetch(
    state: State<'_, AppState>,
    request: HttpFetchRequest,
) -> Result<HttpFetchResponse, String> {
    let proxy = state.settings.get_proxy();
    state.http.fetch(request, proxy).await
}

#[tauri::command]
fn lx_http_cancel(state: State<'_, AppState>, id: String) {
    state.http.cancel(&id);
}

// ==================== UserAPI Custom Sources ====================

#[tauri::command]
async fn user_api_list(state: State<'_, AppState>) -> Result<Vec<UserApiSummary>, String> {
    let api = state.user_api.clone();
    tauri::async_runtime::spawn_blocking(move || api.list_summaries()).await.map_err(|e| e.to_string())
}

#[tauri::command]
async fn user_api_get_script(state: State<'_, AppState>, id: String) -> Result<Option<UserApiScript>, String> {
    let api = state.user_api.clone();
    tauri::async_runtime::spawn_blocking(move || api.get_script(&id)).await.map_err(|e| e.to_string())
}

#[tauri::command]
fn user_api_import_text(
    state: State<'_, AppState>,
    script: String,
) -> Result<UserApiSummary, String> {
    state.user_api.import_script(&script)
}

#[tauri::command]
fn user_api_update_text(
    state: State<'_, AppState>,
    id: String,
    script: String,
) -> Result<UserApiSummary, String> {
    state.user_api.update_script(&id, &script)
}

#[tauri::command]
fn user_api_import_file(
    state: State<'_, AppState>,
    path: String,
) -> Result<UserApiSummary, String> {
    let content =
        std::fs::read_to_string(&path).map_err(|e| format!("读取脚本文件失败: {}", e))?;
    state.user_api.import_script(&content)
}

#[tauri::command]
async fn user_api_import_url(
    state: State<'_, AppState>,
    url: String,
) -> Result<UserApiSummary, String> {
    let proxy = state.settings.get_proxy();
    let resp = state
        .http
        .fetch(
            HttpFetchRequest {
                id: None,
                url,
                method: Some("GET".into()),
                headers: None,
                body: None,
                form: None,
                form_data: None,
                timeout: Some(20_000),
                follow_redirect: Some(true),
                binary: Some(false),
            },
            proxy,
        )
        .await?;
    if resp.status_code < 200 || resp.status_code >= 300 {
        return Err(format!("远程下载脚本失败，HTTP {}", resp.status_code));
    }
    state.user_api.import_script(&resp.body_text)
}

#[tauri::command]
fn user_api_remove(state: State<'_, AppState>, ids: Vec<String>) -> Result<(), String> {
    state.user_api.remove_scripts(&ids)
}

// ==================== SQLite Playlist / Cache Commands ====================

#[tauri::command]
async fn db_get_user_lists(state: State<'_, AppState>) -> Result<Vec<UserListRecord>, String> {
    let db = state.db.clone();
    tauri::async_runtime::spawn_blocking(move || db.get_user_lists()).await.map_err(|e| e.to_string())?
}

#[tauri::command]
fn db_create_user_list(state: State<'_, AppState>, list: UserListRecord) -> Result<(), String> {
    state.db.create_user_list(&list)
}

#[tauri::command]
fn db_rename_user_list(
    state: State<'_, AppState>,
    id: String,
    name: String,
) -> Result<(), String> {
    state.db.rename_user_list(&id, &name)
}

#[tauri::command]
fn db_delete_user_list(state: State<'_, AppState>, id: String) -> Result<(), String> {
    state.db.delete_user_list(&id)
}

#[tauri::command]
async fn db_get_list_musics(
    state: State<'_, AppState>,
    list_id: String,
    offset: u32,
    limit: u32,
) -> Result<Vec<MusicInfoRecord>, String> {
    let db = state.db.clone();
    tauri::async_runtime::spawn_blocking(move || db.get_list_musics(&list_id, offset, limit)).await.map_err(|e| e.to_string())?
}

#[tauri::command]
async fn db_get_list_covers(state: State<'_, AppState>, list_id: String) -> Result<Vec<String>, String> {
    let db = state.db.clone();
    tauri::async_runtime::spawn_blocking(move || db.get_list_covers(&list_id)).await.map_err(|e| e.to_string())?
}

#[tauri::command]
async fn db_get_love_ids(state: State<'_, AppState>) -> Result<Vec<String>, String> {
    let db = state.db.clone();
    tauri::async_runtime::spawn_blocking(move || db.get_love_ids()).await.map_err(|e| e.to_string())?
}

#[tauri::command]
async fn db_get_list_music_counts(state: State<'_, AppState>) -> Result<HashMap<String, usize>, String> {
    let db = state.db.clone();
    tauri::async_runtime::spawn_blocking(move || db.get_list_music_counts()).await.map_err(|e| e.to_string())?
}

#[tauri::command]
async fn db_add_list_musics(
    state: State<'_, AppState>,
    list_id: String,
    musics: Vec<MusicInfoRecord>,
    add_to_top: Option<bool>,
) -> Result<(), String> {
    state
        .db
        .add_list_musics(&list_id, &musics, add_to_top.unwrap_or(false))
}

#[tauri::command]
fn db_remove_list_musics(
    state: State<'_, AppState>,
    list_id: String,
    ids: Vec<String>,
) -> Result<(), String> {
    state.db.remove_list_musics(&list_id, &ids)
}

#[tauri::command]
fn db_clear_list_musics(state: State<'_, AppState>, list_id: String) -> Result<(), String> {
    state.db.clear_list_musics(&list_id)
}

#[tauri::command]
async fn db_get_music_url(state: State<'_, AppState>, id: String) -> Result<Option<String>, String> {
    let db = state.db.clone();
    tauri::async_runtime::spawn_blocking(move || db.get_music_url(&id)).await.map_err(|e| e.to_string())?
}

#[tauri::command]
async fn db_save_music_url(state: State<'_, AppState>, id: String, url: String) -> Result<(), String> {
    let db = state.db.clone();
    tauri::async_runtime::spawn_blocking(move || db.save_music_url(&id, &url)).await.map_err(|e| e.to_string())?
}

#[tauri::command]
fn db_clear_music_urls(state: State<'_, AppState>) -> Result<(), String> {
    state.db.clear_music_urls()
}

#[tauri::command]
fn db_get_lyric(
    state: State<'_, AppState>,
    id: String,
) -> Result<Option<LyricInfoRecord>, String> {
    state.db.get_lyric(&id)
}

#[tauri::command]
fn db_save_lyric(
    state: State<'_, AppState>,
    id: String,
    source: String,
    info: LyricInfoRecord,
) -> Result<(), String> {
    state.db.save_lyric(&id, &source, &info)
}

#[tauri::command]
fn db_clear_lyrics(state: State<'_, AppState>) -> Result<(), String> {
    state.db.clear_lyrics()
}

#[tauri::command]
fn db_get_other_source(
    state: State<'_, AppState>,
    source_id: String,
) -> Result<Vec<MusicInfoRecord>, String> {
    state.db.get_other_source(&source_id)
}

#[tauri::command]
fn db_save_other_source(
    state: State<'_, AppState>,
    source_id: String,
    musics: Vec<MusicInfoRecord>,
) -> Result<(), String> {
    state.db.save_other_source(&source_id, &musics)
}

#[tauri::command]
fn db_get_dislike_list(state: State<'_, AppState>) -> Result<Vec<DislikeRuleRecord>, String> {
    state.db.get_dislike_list()
}

#[tauri::command]
fn db_save_dislike_list(
    state: State<'_, AppState>,
    rules: Vec<DislikeRuleRecord>,
) -> Result<(), String> {
    state.db.save_dislike_list(&rules)
}

#[tauri::command]
fn get_cache_stats(state: State<'_, AppState>) -> Result<CacheStats, String> {
    state.db.get_cache_stats(&state.paths.db_path)
}

// ==================== Playlist Backup & WebDAV ====================

fn build_webdav_client(proxy: &ProxySettings) -> Result<reqwest::Client, String> {
    let mut builder = reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(12))
        .timeout(Duration::from_secs(30));
    if let Some(p) = store::build_reqwest_proxy(proxy)? {
        builder = builder.proxy(p);
    }
    builder.build().map_err(|e| e.to_string())
}

fn parse_webdav_url(raw: &str) -> Result<reqwest::Url, String> {
    let url = reqwest::Url::parse(raw.trim())
        .map_err(|e| format!("WebDAV 地址格式无效: {}", e))?;
    if url.scheme() != "http" && url.scheme() != "https" {
        return Err("WebDAV 地址须以 http:// 或 https:// 开头".into());
    }
    Ok(url)
}

fn is_webdav_json_file_url(url: &reqwest::Url) -> bool {
    let path = url.path();
    if path.ends_with('/') {
        return false;
    }
    path.rsplit('/')
        .next()
        .map(|seg| seg.to_ascii_lowercase().ends_with(".json"))
        .unwrap_or(false)
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SettingsBackupRestoreReport {
    pub restored_count: usize,
    pub skipped_count: usize,
    pub warnings: Vec<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UnifiedBackupExportReport {
    pub settings_count: usize,
    pub musics_count: usize,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UnifiedBackupRestoreReport {
    pub settings_restored: usize,
    pub settings_skipped: usize,
    pub settings_included: bool,
    pub settings_warnings: Vec<String>,
    pub lists_restored: usize,
    pub musics_restored: usize,
    pub skipped_local: usize,
    pub playlists_included: bool,
}

fn build_webdav_file_url(base_url: &str, default_filename: &str) -> Result<String, String> {
    let mut url = parse_webdav_url(base_url)?;
    if !is_webdav_json_file_url(&url) {
        let mut segments = url
            .path_segments_mut()
            .map_err(|_| "WebDAV 地址不支持拼接文件路径".to_string())?;
        segments.pop_if_empty();
        segments.push(default_filename);
    }
    Ok(url.to_string())
}

async fn apply_restored_settings(
    app: &AppHandle,
    state: &AppState,
    data: &Value,
) -> Result<SettingsBackupRestoreReport, String> {
    let (patch, restored_count, skipped_count) = state.settings.parse_settings_backup(data)?;
    let updated = state.settings.update(patch)?;
    let _ = app.emit("lx://settings-updated", &updated);

    if let Some(main_win) = app.get_webview_window("main") {
        apply_main_vibrancy_from_settings(&main_win, &state.settings);
    }

    let max_dl = state.settings.get_u64("download.maxDownloadNum", 3) as usize;
    state.downloader.set_max_concurrency(max_dl);
    let dl_interval = state.settings.get_u64("download.interval", 0);
    let dl_jitter = state.settings.get_u64("download.intervalJitter", 0);
    state.downloader.set_interval(dl_interval, dl_jitter);

    let always_on_top = state.settings.get_bool("desktopLyric.isAlwaysOnTop", true);
    let locked = state.settings.get_bool("desktopLyric.isLock", false);
    let want_lyric = state.settings.get_bool("desktopLyric.enable", false);
    let mut warnings: Vec<String> = Vec::new();
    if let Err(err) = window::sync_desktop_lyric_from_settings(
        app,
        &state.lyric_runtime,
        &state.settings,
        want_lyric,
        always_on_top,
        locked,
    ) {
        log::warn!("Desktop lyric sync after settings restore failed: {}", err);
        warnings.push(format!("桌面歌词同步失败：{}", err));
    }
    apply_desktop_lyric_hide_on_pause_from_cache(app, state);
    let open = window::is_desktop_lyric_active(app, &state.lyric_runtime);
    sync_tray_lyric_state_cache(app, state, open, locked);
    let _ = app.emit(
        "lx://desktop-lyric-state",
        json!({
            "open": open,
            "locked": locked,
            "alwaysOnTop": always_on_top,
        }),
    );

    let want_open_api = state.settings.get_bool("openAPI.enable", false);
    let open_api_port = state.settings.get_u64("openAPI.port", 23330).clamp(1024, 65535) as u16;
    let open_api_bind_lan = state.settings.get_bool("openAPI.bindLan", false);
    let current_status = state.open_api.get_runtime_status();
    if want_open_api {
        if !current_status.running
            || current_status.port != open_api_port
            || current_status.bind_lan != open_api_bind_lan
        {
            if let Err(err) = state
                .open_api
                .start(app.clone(), open_api_port, open_api_bind_lan)
                .await
            {
                log::warn!("OpenAPI sync after settings restore failed: {}", err);
                warnings.push(format!("OpenAPI 启动失败：{}", err));
            }
        }
    } else if current_status.running {
        state.open_api.stop().await;
    }

    Ok(SettingsBackupRestoreReport {
        restored_count,
        skipped_count,
        warnings,
    })
}

#[tauri::command]
fn backup_export_settings_file(state: State<'_, AppState>, path: String) -> Result<usize, String> {
    let (payload, count) = state.settings.export_settings_backup();
    let bytes = serde_json::to_vec_pretty(&payload).map_err(|e| e.to_string())?;
    let target = PathBuf::from(&path);
    store::atomic_write_bytes(&target, &bytes)
        .map_err(|e| format!("写入设置备份文件失败: {}", e))?;
    Ok(count)
}

#[tauri::command]
async fn backup_import_settings_file(
    app: AppHandle,
    state: State<'_, AppState>,
    path: String,
) -> Result<SettingsBackupRestoreReport, String> {
    let content =
        std::fs::read_to_string(&path).map_err(|e| format!("读取设置备份文件失败: {}", e))?;
    let data: Value =
        serde_json::from_str(&content).map_err(|e| format!("设置备份文件 JSON 格式错误: {}", e))?;
    apply_restored_settings(&app, &state, &data).await
}

#[tauri::command]
async fn backup_webdav_upload_settings(
    state: State<'_, AppState>,
    url: String,
    username: String,
    password: String,
) -> Result<usize, String> {
    let file_url = build_webdav_file_url(&url, "lx-music-settings.json")?;
    let (payload, count) = state.settings.export_settings_backup();
    let bytes = serde_json::to_vec_pretty(&payload).map_err(|e| e.to_string())?;
    let proxy = state.settings.get_proxy();
    let client = build_webdav_client(&proxy)?;
    let mut req = client
        .put(&file_url)
        .header("Content-Type", "application/json; charset=utf-8")
        .body(bytes);
    if !username.trim().is_empty() || !password.is_empty() {
        req = req.basic_auth(username.trim(), Some(password));
    }
    let resp = req
        .send()
        .await
        .map_err(|e| format!("上传设置到 WebDAV 失败: {}", e))?;
    if !resp.status().is_success() {
        return Err(format!(
            "上传设置到 WebDAV 失败 (HTTP {})",
            resp.status().as_u16()
        ));
    }
    Ok(count)
}

#[tauri::command]
async fn backup_webdav_download_settings(
    app: AppHandle,
    state: State<'_, AppState>,
    url: String,
    username: String,
    password: String,
) -> Result<SettingsBackupRestoreReport, String> {
    let file_url = build_webdav_file_url(&url, "lx-music-settings.json")?;
    let proxy = state.settings.get_proxy();
    let client = build_webdav_client(&proxy)?;
    let mut req = client.get(&file_url);
    if !username.trim().is_empty() || !password.is_empty() {
        req = req.basic_auth(username.trim(), Some(password));
    }
    let resp = req
        .send()
        .await
        .map_err(|e| format!("从 WebDAV 获取设置备份失败: {}", e))?;
    if !resp.status().is_success() {
        return Err(format!(
            "从 WebDAV 获取设置备份失败 (HTTP {})",
            resp.status().as_u16()
        ));
    }
    let text = resp
        .text()
        .await
        .map_err(|e| format!("读取 WebDAV 响应失败: {}", e))?;
    let data: Value =
        serde_json::from_str(&text).map_err(|e| format!("WebDAV 设置备份 JSON 格式错误: {}", e))?;
    apply_restored_settings(&app, &state, &data).await
}

#[tauri::command]
fn backup_export_file(state: State<'_, AppState>, path: String) -> Result<usize, String> {
    let (payload, total_musics) = state.db.export_playlists_backup()?;
    let bytes = serde_json::to_vec_pretty(&payload).map_err(|e| e.to_string())?;
    let target = PathBuf::from(&path);
    store::atomic_write_bytes(&target, &bytes)
        .map_err(|e| format!("写入备份文件失败: {}", e))?;
    Ok(total_musics)
}

#[tauri::command]
fn backup_import_file(
    state: State<'_, AppState>,
    path: String,
    overwrite: bool,
) -> Result<BackupRestoreReport, String> {
    let content =
        std::fs::read_to_string(&path).map_err(|e| format!("读取备份文件失败: {}", e))?;
    let data: Value =
        serde_json::from_str(&content).map_err(|e| format!("备份文件 JSON 格式错误: {}", e))?;
    state.db.import_playlists_backup(&data, overwrite)
}

#[tauri::command]
async fn backup_webdav_test(
    state: State<'_, AppState>,
    url: String,
    username: String,
    password: String,
) -> Result<String, String> {
    let parsed = parse_webdav_url(&url)?;
    let proxy = state.settings.get_proxy();
    let client = build_webdav_client(&proxy)?;
    let method = reqwest::Method::from_bytes(b"PROPFIND").map_err(|e| e.to_string())?;

    let send_propfind = |target: &reqwest::Url| {
        let mut req = client.request(method.clone(), target.as_str()).header("Depth", "0");
        if !username.trim().is_empty() || !password.is_empty() {
            req = req.basic_auth(username.trim(), Some(password.clone()));
        }
        req.send()
    };

    let mut resp = send_propfind(&parsed)
        .await
        .map_err(|e| format!("连接 WebDAV 失败: {}", e))?;
    let mut status = resp.status().as_u16();

    // If user entered a new .json file URL that doesn't exist yet, verify its parent collection instead
    if status == 404 && is_webdav_json_file_url(&parsed) {
        let mut parent = parsed.clone();
        if let Ok(mut segs) = parent.path_segments_mut() {
            segs.pop();
            segs.push("");
        }
        resp = send_propfind(&parent)
            .await
            .map_err(|e| format!("连接 WebDAV 失败: {}", e))?;
        status = resp.status().as_u16();
    }

    if status == 200 || status == 207 || status == 204 {
        Ok("WebDAV 连接成功".into())
    } else if status == 401 || status == 403 {
        Err(format!("WebDAV 认证失败 (HTTP {})，请检查账号密码", status))
    } else if status == 404 {
        Err("WebDAV 路径不存在 (HTTP 404)".into())
    } else {
        Err(format!("WebDAV 返回状态码 HTTP {}", status))
    }
}

#[tauri::command]
async fn backup_webdav_upload(
    state: State<'_, AppState>,
    url: String,
    username: String,
    password: String,
) -> Result<usize, String> {
    let file_url = build_webdav_file_url(&url, "lx-music-backup.json")?;
    let (payload, total_musics) = state.db.export_playlists_backup()?;
    let bytes = serde_json::to_vec_pretty(&payload).map_err(|e| e.to_string())?;
    let proxy = state.settings.get_proxy();
    let client = build_webdav_client(&proxy)?;
    let mut req = client
        .put(&file_url)
        .header("Content-Type", "application/json; charset=utf-8")
        .body(bytes);
    if !username.trim().is_empty() || !password.is_empty() {
        req = req.basic_auth(username.trim(), Some(password));
    }
    let resp = req
        .send()
        .await
        .map_err(|e| format!("上传 WebDAV 失败: {}", e))?;
    if !resp.status().is_success() {
        return Err(format!("上传 WebDAV 失败 (HTTP {})", resp.status().as_u16()));
    }
    Ok(total_musics)
}

#[tauri::command]
async fn backup_webdav_download(
    state: State<'_, AppState>,
    url: String,
    username: String,
    password: String,
    overwrite: bool,
) -> Result<BackupRestoreReport, String> {
    let file_url = build_webdav_file_url(&url, "lx-music-backup.json")?;
    let proxy = state.settings.get_proxy();
    let client = build_webdav_client(&proxy)?;
    let mut req = client.get(&file_url);
    if !username.trim().is_empty() || !password.is_empty() {
        req = req.basic_auth(username.trim(), Some(password));
    }
    let resp = req
        .send()
        .await
        .map_err(|e| format!("从 WebDAV 获取备份失败: {}", e))?;
    if !resp.status().is_success() {
        return Err(format!(
            "从 WebDAV 获取备份失败 (HTTP {})",
            resp.status().as_u16()
        ));
    }
    let text = resp
        .text()
        .await
        .map_err(|e| format!("读取 WebDAV 响应失败: {}", e))?;
    let data: Value =
        serde_json::from_str(&text).map_err(|e| format!("WebDAV 备份 JSON 格式错误: {}", e))?;
    state.db.import_playlists_backup(&data, overwrite)
}

fn payload_has_settings(data: &Value) -> bool {
    let Some(root) = data.as_object() else {
        return false;
    };
    if root.get("settings").and_then(|v| v.as_object()).is_some()
        || root.get("setting").and_then(|v| v.as_object()).is_some()
    {
        return true;
    }
    root.keys().any(|k| {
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
    })
}

fn payload_has_playlists(data: &Value) -> bool {
    let Some(root) = data.as_object() else {
        return false;
    };
    root.contains_key("defaultList")
        || root.contains_key("loveList")
        || root.contains_key("userLists")
        || root.contains_key("musicSheets")
}

fn build_unified_backup(
    state: &AppState,
    include_settings: bool,
    include_playlists: bool,
) -> Result<(Value, UnifiedBackupExportReport), String> {
    if !include_settings && !include_playlists {
        return Err("请至少选择一项备份内容（设置或歌单）".to_string());
    }

    let exported_at = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0);

    let mut root = serde_json::Map::new();
    root.insert("version".into(), json!(1));
    root.insert("type".into(), json!("enjo-music-backup"));
    root.insert("exportedAt".into(), json!(exported_at));
    root.insert(
        "includes".into(),
        json!({
            "settings": include_settings,
            "playlists": include_playlists,
        }),
    );

    let mut settings_count = 0usize;
    let mut musics_count = 0usize;

    if include_settings {
        let (settings_payload, count) = state.settings.export_settings_backup();
        settings_count = count;
        if let Some(settings_obj) = settings_payload.get("settings") {
            root.insert("settings".into(), settings_obj.clone());
        }
    }

    if include_playlists {
        let (playlist_payload, total_musics) = state.db.export_playlists_backup()?;
        musics_count = total_musics;
        for key in ["defaultList", "loveList", "userLists"] {
            if let Some(val) = playlist_payload.get(key) {
                root.insert(key.into(), val.clone());
            }
        }
    }

    Ok((
        Value::Object(root),
        UnifiedBackupExportReport {
            settings_count,
            musics_count,
        },
    ))
}

async fn restore_unified_backup(
    app: &AppHandle,
    state: &AppState,
    data: &Value,
    include_settings: bool,
    include_playlists: bool,
    overwrite: bool,
) -> Result<UnifiedBackupRestoreReport, String> {
    if !include_settings && !include_playlists {
        return Err("请至少选择一项要恢复的内容（设置或歌单）".to_string());
    }

    let has_settings = payload_has_settings(data);
    let has_playlists = payload_has_playlists(data);
    let do_settings = include_settings && has_settings;
    let do_playlists = include_playlists && has_playlists;

    if !do_settings && !do_playlists {
        if include_settings && !include_playlists && has_playlists {
            return Err("该备份文件仅包含歌单数据，请勾选「备份歌单」后重试".to_string());
        }
        if include_playlists && !include_settings && has_settings {
            return Err("该备份文件仅包含设置数据，请勾选「备份设置」后重试".to_string());
        }
        return Err("备份文件中没有可恢复的设置或歌单数据".to_string());
    }

    // Validate every selected payload before mutating settings or the database.
    if do_settings {
        let _ = state.settings.parse_settings_backup(data)?;
    }
    if do_playlists {
        state.db.validate_playlists_backup(data)?;
    }

    let previous_settings = do_settings.then(|| state.settings.get_all());
    let mut report = UnifiedBackupRestoreReport {
        settings_restored: 0,
        settings_skipped: 0,
        settings_included: false,
        settings_warnings: Vec::new(),
        lists_restored: 0,
        musics_restored: 0,
        skipped_local: 0,
        playlists_included: false,
    };

    // Apply settings BEFORE mutating playlists so a settings failure does not leave playlists partially mutated
    if do_settings {
        let sr = apply_restored_settings(app, state, data).await?;
        report.settings_included = true;
        report.settings_restored = sr.restored_count;
        report.settings_skipped = sr.skipped_count;
        report.settings_warnings = sr.warnings;
    }

    if do_playlists {
        let pr = match state.db.import_playlists_backup(data, overwrite) {
            Ok(report) => report,
            Err(import_err) => {
                if let Some(previous_settings) = previous_settings {
                    let rollback_payload = json!({
                        "type": "lx-music-tauri-settings-backup",
                        "settings": previous_settings,
                    });
                    if let Err(rollback_err) =
                        apply_restored_settings(app, state, &rollback_payload).await
                    {
                        return Err(format!(
                            "歌单恢复失败: {}; 恢复原设置也失败: {}",
                            import_err, rollback_err
                        ));
                    }
                }
                return Err(import_err);
            }
        };
        report.playlists_included = true;
        report.lists_restored = pr.lists_restored;
        report.musics_restored = pr.musics_restored;
        report.skipped_local = pr.skipped_local;
    }

    Ok(report)
}

#[tauri::command]
fn backup_export_bundle_file(
    state: State<'_, AppState>,
    path: String,
    include_settings: bool,
    include_playlists: bool,
) -> Result<UnifiedBackupExportReport, String> {
    let (payload, report) = build_unified_backup(&state, include_settings, include_playlists)?;
    let bytes = serde_json::to_vec_pretty(&payload).map_err(|e| e.to_string())?;
    let target = PathBuf::from(&path);
    store::atomic_write_bytes(&target, &bytes)
        .map_err(|e| format!("写入备份文件失败: {}", e))?;
    Ok(report)
}

#[tauri::command]
async fn backup_import_bundle_file(
    app: AppHandle,
    state: State<'_, AppState>,
    path: String,
    include_settings: bool,
    include_playlists: bool,
    overwrite: bool,
) -> Result<UnifiedBackupRestoreReport, String> {
    let content =
        std::fs::read_to_string(&path).map_err(|e| format!("读取备份文件失败: {}", e))?;
    let data: Value =
        serde_json::from_str(&content).map_err(|e| format!("备份文件 JSON 格式错误: {}", e))?;
    restore_unified_backup(&app, &state, &data, include_settings, include_playlists, overwrite)
        .await
}

#[tauri::command]
async fn backup_webdav_upload_bundle(
    state: State<'_, AppState>,
    url: String,
    username: String,
    password: String,
    include_settings: bool,
    include_playlists: bool,
) -> Result<UnifiedBackupExportReport, String> {
    let file_url = build_webdav_file_url(&url, "enjo-music-backup.json")?;
    let (payload, report) = build_unified_backup(&state, include_settings, include_playlists)?;
    let bytes = serde_json::to_vec_pretty(&payload).map_err(|e| e.to_string())?;
    let proxy = state.settings.get_proxy();
    let client = build_webdav_client(&proxy)?;
    let mut req = client
        .put(&file_url)
        .header("Content-Type", "application/json; charset=utf-8")
        .body(bytes);
    if !username.trim().is_empty() || !password.is_empty() {
        req = req.basic_auth(username.trim(), Some(password));
    }
    let resp = req
        .send()
        .await
        .map_err(|e| format!("上传 WebDAV 失败: {}", e))?;
    if !resp.status().is_success() {
        return Err(format!("上传 WebDAV 失败 (HTTP {})", resp.status().as_u16()));
    }
    Ok(report)
}

#[tauri::command]
async fn backup_webdav_download_bundle(
    app: AppHandle,
    state: State<'_, AppState>,
    url: String,
    username: String,
    password: String,
    include_settings: bool,
    include_playlists: bool,
    overwrite: bool,
    auto_file: Option<String>,
) -> Result<UnifiedBackupRestoreReport, String> {
    let url = if let Some(file) = auto_file {
        let settings = state.settings.get_all();
        let plan = &settings["backup.auto.webdav"];
        if plan["file"].as_str() != Some(file.as_str()) {
            return Err("最近一次自动备份已变化，请重新选择".into());
        }
        auto_backup::cloud_target(&url, plan["path"].as_str().unwrap_or("."), &file)?.to_string()
    } else { url };
    let parsed_input = parse_webdav_url(&url)?;
    let is_explicit_file = is_webdav_json_file_url(&parsed_input);
    let proxy = state.settings.get_proxy();
    let client = build_webdav_client(&proxy)?;

    let candidates: Vec<String> = if is_explicit_file {
        vec![parsed_input.to_string()]
    } else if include_settings && !include_playlists {
        vec![
            build_webdav_file_url(&url, "enjo-music-backup.json")?,
            build_webdav_file_url(&url, "enjo-backup.json")?,
            build_webdav_file_url(&url, "music-backup.json")?,
            build_webdav_file_url(&url, "lx-music-settings.json")?,
            build_webdav_file_url(&url, "lx-music-backup.json")?,
        ]
    } else {
        vec![
            build_webdav_file_url(&url, "enjo-music-backup.json")?,
            build_webdav_file_url(&url, "enjo-backup.json")?,
            build_webdav_file_url(&url, "music-backup.json")?,
            build_webdav_file_url(&url, "lx-music-backup.json")?,
            build_webdav_file_url(&url, "lx-music-settings.json")?,
        ]
    };

    let mut fetched_text: Option<String> = None;
    let mut last_status: Option<u16> = None;
    for candidate_url in &candidates {
        let mut req = client.get(candidate_url);
        if !username.trim().is_empty() || !password.is_empty() {
            req = req.basic_auth(username.trim(), Some(password.clone()));
        }
        let resp = req
            .send()
            .await
            .map_err(|e| format!("从 WebDAV 获取备份失败: {}", e))?;
        let status = resp.status().as_u16();
        if resp.status().is_success() {
            let text = resp
                .text()
                .await
                .map_err(|e| format!("读取 WebDAV 响应失败: {}", e))?;
            fetched_text = Some(text);
            break;
        }
        last_status = Some(status);
        if status != 404 {
            return Err(format!("从 WebDAV 获取备份失败 (HTTP {})", status));
        }
    }

    let text = fetched_text.ok_or_else(|| {
        format!(
            "从 WebDAV 获取备份失败 (HTTP {})",
            last_status.unwrap_or(404)
        )
    })?;
    let data: Value =
        serde_json::from_str(&text).map_err(|e| format!("WebDAV 备份 JSON 格式错误: {}", e))?;
    restore_unified_backup(&app, &state, &data, include_settings, include_playlists, overwrite)
        .await
}

// ==================== Legacy LX Music One-Click Importer ====================

#[tauri::command]
fn import_legacy_lx_data(
    state: State<'_, AppState>,
    custom_dir: Option<String>,
) -> Result<LegacyImportReport, String> {
    let source_dir = match custom_dir.filter(|s| !s.trim().is_empty()) {
        Some(dir) => PathBuf::from(dir),
        None => state
            .paths
            .legacy_lx_dir
            .clone()
            .ok_or_else(|| "未检测到本机旧版 LX Music 数据目录，请手动选择 LxDatas 目录".to_string())?,
    };

    if !source_dir.is_dir() {
        return Err(format!("目录不存在: {:?}", source_dir));
    }

    let legacy_db = source_dir.join("lx.data.db");
    let (lists_imported, musics_imported, lyrics_imported, dislikes_imported) =
        state.db.import_legacy_db(&legacy_db)?;

    let legacy_user_api = source_dir.join("user_api.json");
    let user_apis_imported = state.user_api.import_from_legacy_file(&legacy_user_api)?;

    Ok(LegacyImportReport {
        lists_imported,
        musics_imported,
        lyrics_imported,
        dislikes_imported,
        user_apis_imported,
        source_dir: source_dir.to_string_lossy().to_string(),
    })
}

// ==================== Downloads ====================

#[tauri::command]
async fn download_get_list(state: State<'_, AppState>) -> Result<Vec<DownloadTaskRecord>, String> {
    let db = state.db.clone();
    tauri::async_runtime::spawn_blocking(move || db.get_download_list()).await.map_err(|e| e.to_string())?
}

#[tauri::command]
async fn download_start(
    app: AppHandle,
    state: State<'_, AppState>,
    payload: StartDownloadPayload,
) -> Result<(), String> {
    let proxy = state.settings.get_proxy();
    state
        .downloader
        .start_download(app, state.db.clone(), proxy, payload)
        .await
}

#[tauri::command]
async fn download_pause(
    app: AppHandle,
    state: State<'_, AppState>,
    id: String,
) -> Result<(), String> {
    state.downloader.cancel_and_wait(&id).await;
    if let Ok(list) = state.db.get_download_list() {
        if let Some(mut task) = list.into_iter().find(|t| t.id == id) {
            if !task.is_complate {
                task.status = "pause".into();
                task.status_text = "已暂停".into();
                let _ = state.db.upsert_download_task(&task);
                downloader::emit_progress(&app, &task, 0);
            }
        }
    }
    Ok(())
}

#[tauri::command]
async fn download_remove(
    state: State<'_, AppState>,
    ids: Vec<String>,
    delete_file: Option<bool>,
) -> Result<(), String> {
    let tasks = state.db.get_download_list().unwrap_or_default();
    for id in &ids {
        state.downloader.cancel_and_wait(id).await;
        if delete_file.unwrap_or(false) {
            if let Some(t) = tasks.iter().find(|x| &x.id == id) {
                let _ = std::fs::remove_file(&t.file_path);
                let _ = std::fs::remove_file(format!("{}.part", t.file_path));
            }
        }
    }
    state.db.remove_download_tasks(&ids)
}

// ==================== Local Music ====================

#[tauri::command]
fn scan_local_music(dir: String) -> Result<Vec<MusicInfoRecord>, String> {
    local_music::scan_local_directory(&PathBuf::from(dir))
}

#[tauri::command]
fn get_local_music_cover(path: String) -> Option<String> {
    local_music::read_local_cover_data_url(&PathBuf::from(path))
}

#[tauri::command]
fn get_local_music_lyric(path: String) -> Option<String> {
    local_music::read_local_lyric(&PathBuf::from(path))
}

#[tauri::command]
fn reveal_file_in_folder(path: String) -> Result<(), String> {
    local_music::reveal_file_in_folder(&PathBuf::from(path))
}

#[tauri::command]
fn delete_local_music_file(path: String) -> Result<(), String> {
    local_music::delete_local_audio_file(&PathBuf::from(path))
}

#[tauri::command]
fn check_local_file_exists(path: String) -> bool {
    let trimmed = path.trim();
    !trimmed.is_empty() && PathBuf::from(trimmed).is_file()
}

// ==================== OpenAPI & Desktop Lyric & Window ====================

#[tauri::command]
fn openapi_update_status(
    state: State<'_, AppState>,
    snapshot: PlayerStatusSnapshot,
) {
    state.open_api.update_status(snapshot);
}

fn is_paused_or_stopped_status(status: &str) -> bool {
    matches!(status, "paused" | "stoped" | "stopped" | "idle")
}

fn apply_desktop_lyric_hide_on_pause_for_status(app: &AppHandle, state: &AppState, status: &str) {
    let hide_on_pause = state.settings.get_bool("desktopLyric.hideOnPause", false);
    let enabled = state.settings.get_bool("desktopLyric.enable", false);
    if !enabled {
        state.lyric_runtime.clear_paused_hidden();
        return;
    }
    let should_hide = hide_on_pause && is_paused_or_stopped_status(status);
    window::set_desktop_lyric_pause_hidden(app, &state.lyric_runtime, &state.settings, should_hide);
}

fn apply_desktop_lyric_hide_on_pause_from_cache(app: &AppHandle, state: &AppState) {
    let status = state
        .latest_lyric_payload
        .lock()
        .ok()
        .and_then(|g| g.get("status").and_then(|v| v.as_str()).map(|s| s.to_string()))
        .unwrap_or_else(|| "idle".to_string());
    apply_desktop_lyric_hide_on_pause_for_status(app, state, &status);
}

#[tauri::command]
async fn desktop_lyric_sync(
    app: AppHandle,
    state: State<'_, AppState>,
    payload: Value,
) -> Result<(), String> {
    let status = payload
        .get("status")
        .and_then(|v| v.as_str())
        .unwrap_or("idle")
        .to_string();
    if let Ok(mut guard) = state.latest_lyric_payload.lock() {
        *guard = payload.clone();
    }
    apply_desktop_lyric_hide_on_pause_for_status(&app, &state, &status);
    let _ = app.emit_to("desktop-lyric", "lx://desktop-lyric-sync", &payload);
    Ok(())
}

#[tauri::command]
fn desktop_lyric_control(app: AppHandle, action: String) {
    let _ = app.emit_to(
        "main",
        "lx://player-control",
        json!({
            "action": action,
            "payload": {},
        }),
    );
}

#[tauri::command]
fn desktop_lyric_get_latest(state: State<'_, AppState>) -> Value {
    state
        .latest_lyric_payload
        .lock()
        .map(|g| {
            if g.as_object().map(|m| !m.is_empty()).unwrap_or(false) {
                g.clone()
            } else {
                Value::Null
            }
        })
        .unwrap_or(Value::Null)
}

#[tauri::command]
fn set_desktop_lyric_unlock_zone(
    app: AppHandle,
    state: State<'_, AppState>,
    x: f64,
    y: f64,
    width: f64,
    height: f64,
    pixel_ratio: Option<f64>,
) -> bool {
    window::set_desktop_lyric_unlock_zone(&app, &state.lyric_runtime, window::LogicalRect { x, y, width, height }, pixel_ratio)
}

#[tauri::command]
fn reset_desktop_lyric_bounds(
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<Value, String> {
    let updated = window::reset_desktop_lyric_bounds(
        &app,
        &state.lyric_runtime,
        &state.settings,
    )?;
    let _ = app.emit("lx://settings-updated", &updated);
    Ok(updated)
}

#[tauri::command]
async fn open_desktop_lyric_settings(app: AppHandle) -> Result<(), String> {
    if let Some(main_win) = app.get_webview_window("main") {
        let _ = main_win.unminimize();
        let _ = main_win.show();
        let _ = main_win.set_focus();
    }
    let _ = app.emit_to("main", "lx://open-lyric-settings", json!({}));
    Ok(())
}

#[tauri::command]
fn openapi_get_status(state: State<'_, AppState>) -> OpenApiRuntimeStatus {
    state.open_api.get_runtime_status()
}

#[tauri::command]
async fn openapi_set_server(
    app: AppHandle,
    state: State<'_, AppState>,
    enable: bool,
    port: u16,
    bind_lan: bool,
) -> Result<OpenApiRuntimeStatus, String> {
    if enable {
        state.open_api.start(app, port, bind_lan).await
    } else {
        state.open_api.stop().await;
        Ok(state.open_api.get_runtime_status())
    }
}

fn next_tray_payload_seq(state: &AppState) -> u64 {
    state.next_tray_payload_seq.fetch_add(1, Ordering::SeqCst)
}

fn store_tray_payload(state: &AppState, seq: u64, payload: Value) -> Option<Value> {
    let mut guard = state.latest_tray_payload.lock().ok()?;
    if seq < state.applied_tray_payload_seq.load(Ordering::SeqCst) {
        return None;
    }
    *guard = payload.clone();
    state.applied_tray_payload_seq.store(seq, Ordering::SeqCst);
    Some(payload)
}

fn sync_tray_lyric_state_cache(app: &AppHandle, state: &AppState, open: bool, locked: bool) {
    let seq = next_tray_payload_seq(state);
    if let Ok(mut guard) = state.latest_tray_payload.lock() {
        if seq < state.applied_tray_payload_seq.load(Ordering::SeqCst) {
            return;
        }
        if !guard.is_object() {
            *guard = json!({});
        }
        if let Some(obj) = guard.as_object_mut() {
            obj.insert("desktopLyricOpen".to_string(), Value::Bool(open));
            obj.insert("desktopLyricLocked".to_string(), Value::Bool(locked));
        }
        state.applied_tray_payload_seq.store(seq, Ordering::SeqCst);
        let _ = app.emit_to(tray::TRAY_MENU_LABEL, "lx://tray-menu-sync", &*guard);
    }
}

fn perform_toggle_desktop_lyric(
    app: &AppHandle,
    state: &AppState,
    show: bool,
) -> Result<bool, String> {
    let always_on_top = state.settings.get_bool("desktopLyric.isAlwaysOnTop", true);
    let locked = state.settings.get_bool("desktopLyric.isLock", false);
    let shown = window::toggle_desktop_lyric_window(
        app,
        &state.lyric_runtime,
        &state.settings,
        show,
        always_on_top,
        locked,
    )?;
    if let Ok(updated) = state
        .settings
        .update(json!({ "desktopLyric.enable": shown }))
    {
        let _ = app.emit("lx://settings-updated", &updated);
    }
    sync_tray_lyric_state_cache(app, state, shown, locked);
    let _ = app.emit(
        "lx://desktop-lyric-state",
        json!({
            "open": shown,
            "locked": locked,
            "alwaysOnTop": always_on_top,
        }),
    );
    if shown {
        if let Ok(guard) = state.latest_lyric_payload.lock() {
            if !guard.is_null() && guard.as_object().map(|m| !m.is_empty()).unwrap_or(false) {
                let _ = app.emit_to("desktop-lyric", "lx://desktop-lyric-sync", &*guard);
            }
        }
    }
    Ok(shown)
}

fn perform_set_desktop_lyric_lock(
    app: &AppHandle,
    state: &AppState,
    locked: bool,
) -> Result<(), String> {
    window::set_desktop_lyric_lock(app, &state.lyric_runtime, locked)?;
    if let Ok(updated) = state
        .settings
        .update(json!({ "desktopLyric.isLock": locked }))
    {
        let _ = app.emit("lx://settings-updated", &updated);
    }
    let open = window::is_desktop_lyric_active(app, &state.lyric_runtime);
    let always_on_top = state.settings.get_bool("desktopLyric.isAlwaysOnTop", true);
    sync_tray_lyric_state_cache(app, state, open, locked);
    let _ = app.emit(
        "lx://desktop-lyric-state",
        json!({
            "open": open,
            "locked": locked,
            "alwaysOnTop": always_on_top,
        }),
    );
    Ok(())
}

#[tauri::command]
async fn toggle_desktop_lyric(
    app: AppHandle,
    state: State<'_, AppState>,
    show: bool,
) -> Result<bool, String> {
    perform_toggle_desktop_lyric(&app, &state, show)
}

#[tauri::command]
async fn set_desktop_lyric_lock(
    app: AppHandle,
    state: State<'_, AppState>,
    locked: bool,
) -> Result<(), String> {
    perform_set_desktop_lyric_lock(&app, &state, locked)
}

#[tauri::command]
fn set_vibrancy_mode(app: AppHandle, state: State<'_, AppState>, mode: String, is_dark: bool) {
    if let Some(win) = app.get_webview_window("main") {
        let effective = if state.settings.get_bool("common.reduceEffects", false) {
            "none"
        } else {
            mode.as_str()
        };
        window::apply_window_vibrancy(&win, effective, is_dark);
    }
}

// ==================== Custom Tray Menu Window ====================

#[tauri::command]
fn tray_menu_sync(app: AppHandle, state: State<'_, AppState>, mut payload: Value) {
    let seq = next_tray_payload_seq(&state);
    // Always stamp real desktop lyric window active/lock state so stale frontend snapshots
    // cannot overwrite the authoritative backend state.
    if let Some(obj) = payload.as_object_mut() {
        obj.insert(
            "desktopLyricOpen".to_string(),
            Value::Bool(window::is_desktop_lyric_active(&app, &state.lyric_runtime)),
        );
        obj.insert(
            "desktopLyricLocked".to_string(),
            Value::Bool(state.lyric_runtime.is_locked()),
        );
    }
    if let Some(payload) = store_tray_payload(&state, seq, payload) {
        let _ = app.emit_to(tray::TRAY_MENU_LABEL, "lx://tray-menu-sync", &payload);
    }
}

#[tauri::command]
fn tray_menu_get_latest(app: AppHandle, state: State<'_, AppState>) -> Value {
    let mut snapshot = state
        .latest_tray_payload
        .lock()
        .map(|g| {
            if g.as_object().map(|m| !m.is_empty()).unwrap_or(false) {
                g.clone()
            } else {
                Value::Null
            }
        })
        .unwrap_or(Value::Null);
    if let Some(obj) = snapshot.as_object_mut() {
        obj.insert(
            "desktopLyricOpen".to_string(),
            Value::Bool(window::is_desktop_lyric_active(&app, &state.lyric_runtime)),
        );
        obj.insert(
            "desktopLyricLocked".to_string(),
            Value::Bool(state.lyric_runtime.is_locked()),
        );
    }
    snapshot
}

#[tauri::command]
fn tray_menu_hide(app: AppHandle) {
    tray::hide_tray_menu(&app);
}

#[tauri::command]
async fn tray_menu_action(
    app: AppHandle,
    state: State<'_, AppState>,
    action: String,
    payload: Option<Value>,
) -> Result<(), String> {
    // Handle desktop lyric visibility/lock directly against real window state (single source of truth)
    if !usage_agreement::has_accepted(&state.settings) {
        tray::show_main_window(&app);
        return Err("请先阅读并同意使用协议".into());
    }
    // so tray toggles work reliably even when main window is hidden/throttled and never drift out of sync.
    if action == "toggleDesktopLyric" {
        let next_open = !window::is_desktop_lyric_active(&app, &state.lyric_runtime);
        let _ = perform_toggle_desktop_lyric(&app, &state, next_open);
        tray::hide_tray_menu(&app);
        return Ok(());
    }
    if action == "toggleDesktopLyricLock" {
        let next_locked = !state.lyric_runtime.is_locked();
        let _ = perform_set_desktop_lyric_lock(&app, &state, next_locked);
        tray::hide_tray_menu(&app);
        return Ok(());
    }
    let _ = app.emit_to(
        "main",
        "lx://player-control",
        json!({
            "action": action,
            "payload": payload.unwrap_or_else(|| json!({})),
        }),
    );
    Ok(())
}

#[tauri::command]
fn tray_open_settings(app: AppHandle) {
    tray::hide_tray_menu(&app);
    tray::show_main_window(&app);
    let _ = app.emit_to("main", "lx://open-settings", json!({}));
}

#[tauri::command]
fn tray_show_main(app: AppHandle) {
    tray::hide_tray_menu(&app);
    tray::show_main_window(&app);
}

#[tauri::command]
fn tray_quit_app(app: AppHandle) {
    playback_session::request_exit(&app);
}

#[tauri::command]
fn window_show_main(app: AppHandle) {
    if let Some(main_win) = app.get_webview_window("main") {
        if !main_win.is_visible().unwrap_or(false) {
            let _ = main_win.show();
            let _ = main_win.emit("lx://main-interface-suspended", false);
            let _ = main_win.set_focus();
        }
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    env_logger::init();

    // Prevent launching duplicate processes (which would create duplicate tray icons and frozen desktop lyric windows)
    let Some(_single_instance_guard) = window::acquire_single_instance() else {
        return;
    };

    tauri::Builder::default()
        .manage(usage_agreement::UsageAgreementState::default())
        .manage(playback_session::ExitCheckpoint::default())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .setup(|app| {
            let handle = app.handle().clone();
            let paths = AppPaths::init(&handle).map_err(|e| e.to_string())?;
            let settings = Arc::new(
                SettingsStore::new(&paths.data_dir, &paths.default_download_dir)
                    .map_err(|e| e.to_string())?,
            );
            let db = Arc::new(Database::open(&paths.db_path).map_err(|e| e.to_string())?);
            let _ = db.pause_unfinished_downloads();
            let user_api =
                Arc::new(UserApiManager::load(&paths.user_api_path).map_err(|e| e.to_string())?);
            let http = Arc::new(HttpBridge::new());
            let max_dl = settings.get_u64("download.maxDownloadNum", 3) as usize;
            let dl_interval = settings.get_u64("download.interval", 0);
            let dl_jitter = settings.get_u64("download.intervalJitter", 0);
            let downloader = Arc::new(DownloadManager::new(max_dl, dl_interval, dl_jitter));
            let open_api = Arc::new(OpenApiManager::new());
            let lyric_runtime = Arc::new(DesktopLyricRuntime::new());

            // Sync launch-at-login real OS state on startup if needed
            let actual_launch = window::get_launch_at_login();
            if settings.get_bool("common.launchAtLogin", false) != actual_launch {
                let _ = settings.update(json!({ "common.launchAtLogin": actual_launch }));
            }

            // Apply initial Mica/Acrylic vibrancy & remove Windows 11 DWM outer border
            if let Some(main_win) = app.get_webview_window("main") {
                #[cfg(target_os = "macos")]
                let _ = main_win.set_shadow(true);
                apply_main_vibrancy_from_settings(&main_win, &settings);
            }

            // Setup native system tray
            let _ = tray::setup_tray(&handle);

            // Auto-start OpenAPI server if enabled in saved settings
            if usage_agreement::has_accepted(&settings) && settings.get_bool("openAPI.enable", false) {
                let port = settings.get_u64("openAPI.port", 23330).clamp(1024, 65535) as u16;
                let bind_lan = settings.get_bool("openAPI.bindLan", false);
                let api_mgr = open_api.clone();
                let app_clone = handle.clone();
                tauri::async_runtime::spawn(async move {
                    let _ = api_mgr.start(app_clone, port, bind_lan).await;
                });
            }

            let restore_lyric = usage_agreement::has_accepted(&settings) && settings.get_bool("desktopLyric.enable", false);
            let lyric_top = settings.get_bool("desktopLyric.isAlwaysOnTop", true);
            let lyric_lock = settings.get_bool("desktopLyric.isLock", false);
            let lyric_hide_on_pause = settings.get_bool("desktopLyric.hideOnPause", false);

            app.manage(AppState {
                paths,
                settings: settings.clone(),
                db,
                user_api,
                http,
                downloader,
                open_api,
                lyric_runtime: lyric_runtime.clone(),
                latest_lyric_payload: Mutex::new(json!({})),
                latest_tray_payload: Mutex::new(json!({})),
                next_tray_payload_seq: AtomicU64::new(1),
                applied_tray_payload_seq: AtomicU64::new(0),
            });

            // The tray click handler creates this WebView on demand. Creating a second
            // browser during main-window startup competes with the first interactive frame.

            // Safety fallback: ensure main window is revealed even if frontend fails to signal ready
            {
                let fallback_handle = handle.clone();
                tauri::async_runtime::spawn(async move {
                    tokio::time::sleep(std::time::Duration::from_secs(3)).await;
                    if let Some(main_win) = fallback_handle.get_webview_window("main") {
                        if !main_win.is_visible().unwrap_or(false) {
                            let _ = main_win.show();
                            let _ = main_win.set_focus();
                        }
                    }
                });
            }

            // Restore desktop lyric window automatically if it was left open on last exit
            if restore_lyric {
                if lyric_hide_on_pause {
                    lyric_runtime.set_paused_hidden(true);
                    if let Some(app_state) = handle.try_state::<AppState>() {
                        sync_tray_lyric_state_cache(&handle, &app_state, true, lyric_lock);
                    }
                } else if let Ok(shown) = window::toggle_desktop_lyric_window(
                    &handle,
                    &lyric_runtime,
                    &settings,
                    true,
                    lyric_top,
                    lyric_lock,
                ) {
                    if let Some(app_state) = handle.try_state::<AppState>() {
                        sync_tray_lyric_state_cache(&handle, &app_state, shown, lyric_lock);
                    }
                }
            }

            Ok(())
        })
        .on_window_event(|win, event| {
            let app_handle = win.app_handle();
            if win.label() == "main" {
                match event {
                    WindowEvent::Focused(true) => {
                        // Also restore when Windows activates the existing instance.
                        let _ = win.emit("lx://main-interface-suspended", false);
                    }
                    WindowEvent::ThemeChanged(new_theme) => {
                        if let Some(state) = app_handle.try_state::<AppState>() {
                            if state.settings.get_string("common.theme", "auto") == "auto" {
                                if let Some(main_win) = app_handle.get_webview_window("main") {
                                    apply_main_vibrancy_from_settings(&main_win, &state.settings);
                                }
                                let resolved = match new_theme {
                                    tauri::Theme::Light => "light",
                                    _ => "dark",
                                };
                                let seq = next_tray_payload_seq(&state);
                                if let Ok(mut guard) = state.latest_tray_payload.lock() {
                                    if seq < state.applied_tray_payload_seq.load(Ordering::SeqCst) {
                                        return;
                                    }
                                    if let Some(obj) = guard.as_object_mut() {
                                        obj.insert(
                                            "resolvedTheme".to_string(),
                                            Value::String(resolved.to_string()),
                                        );
                                    }
                                    state.applied_tray_payload_seq.store(seq, Ordering::SeqCst);
                                    let _ = app_handle.emit_to(
                                        tray::TRAY_MENU_LABEL,
                                        "lx://tray-menu-sync",
                                        &*guard,
                                    );
                                }
                            }
                        }
                    }
                    WindowEvent::CloseRequested { api, .. } => {
                        if app_handle.try_state::<AppState>().map(|s| !usage_agreement::has_accepted(&s.settings)).unwrap_or(true) {
                            app_handle.exit(0);
                            return;
                        }
                        let close_behavior = app_handle
                            .try_state::<AppState>()
                            .map(|s| {
                                let b = s.settings.get_string("common.closeBehavior", "");
                                if b == "exit" || b == "minimize" {
                                    b
                                } else if s.settings.get_bool("common.closeToTray", true) {
                                    "minimize".to_string()
                                } else {
                                    "exit".to_string()
                                }
                            })
                            .unwrap_or_else(|| "minimize".to_string());

                        if close_behavior == "minimize" {
                            api.prevent_close();
                            if win.hide().is_ok() {
                                let lightweight = app_handle
                                    .try_state::<AppState>()
                                    .map(|s| s.settings.get_bool("common.lightweightMode", false))
                                    .unwrap_or(false);
                                if lightweight {
                                    let _ = win.emit("lx://main-interface-suspended", true);
                                }
                            }
                        } else {
                            api.prevent_close();
                            playback_session::request_exit(app_handle);
                        }
                    }
                    _ => {}
                }
            } else if win.label() == "desktop-lyric" {
                match event {
                    WindowEvent::Moved(_) | WindowEvent::Resized(_) => {
                        if let Some(state) = app_handle.try_state::<AppState>() {
                            if let Some(lyric_win) = app_handle.get_webview_window("desktop-lyric")
                            {
                                window::on_desktop_lyric_bounds_changed(
                                    app_handle,
                                    &lyric_win,
                                    &state.lyric_runtime,
                                    &state.settings,
                                );
                            }
                        }
                    }
                    WindowEvent::CloseRequested { api, .. } => {
                        api.prevent_close();
                        if let Some(state) = app_handle.try_state::<AppState>() {
                            window::flush_desktop_lyric_bounds(
                                app_handle,
                                &state.lyric_runtime,
                                &state.settings,
                            );
                            state.lyric_runtime.stop_hover_monitor();
                            state.lyric_runtime.clear_paused_hidden();
                            if let Ok(updated) = state
                                .settings
                                .update(json!({ "desktopLyric.enable": false }))
                            {
                                let _ = app_handle.emit("lx://settings-updated", &updated);
                            }
                            let always_on_top =
                                state.settings.get_bool("desktopLyric.isAlwaysOnTop", true);
                            let locked = state.settings.get_bool("desktopLyric.isLock", false);
                            sync_tray_lyric_state_cache(app_handle, &state, false, locked);
                            let _ = app_handle.emit(
                                "lx://desktop-lyric-state",
                                json!({
                                    "open": false,
                                    "locked": locked,
                                    "alwaysOnTop": always_on_top,
                                }),
                            );
                        }
                        let _ = win.hide();
                    }
                    _ => {}
                }
            } else if win.label() == tray::TRAY_MENU_LABEL {
                match event {
                    WindowEvent::Focused(false) => {
                        if !tray::should_ignore_tray_menu_blur() {
                            tray::mark_tray_menu_hidden_by_blur();
                            let _ = win.hide();
                        }
                    }
                    WindowEvent::CloseRequested { api, .. } => {
                        api.prevent_close();
                        let _ = win.hide();
                    }
                    _ => {}
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            get_visual_performance_policy,
            playback_session::cache_playback_cover,
            get_app_info,
            usage_agreement::usage_agreement_status,
            usage_agreement::usage_agreement_accept,
            playback_session::get_playback_session,
            playback_session::save_playback_session,
            playback_session::playback_session_exit_ready,
            updates::check_release,
            updates::install_release,
            get_settings,
            update_settings,
            get_launch_at_login,
            get_app_data,
            set_app_data,
            lx_http_fetch,
            lx_http_cancel,
            user_api_list,
            user_api_get_script,
            user_api_import_text,
            user_api_update_text,
            user_api_import_file,
            user_api_import_url,
            user_api_remove,
            db_get_user_lists,
            db_create_user_list,
            db_rename_user_list,
            db_delete_user_list,
            db_get_list_musics,
            db_get_list_covers,
            db_get_love_ids,
            db_get_list_music_counts,
            db_add_list_musics,
            db_remove_list_musics,
            db_clear_list_musics,
            db_get_music_url,
            db_save_music_url,
            db_clear_music_urls,
            db_get_lyric,
            db_save_lyric,
            db_clear_lyrics,
            db_get_other_source,
            db_save_other_source,
            db_get_dislike_list,
            db_save_dislike_list,
            get_cache_stats,
            backup_export_settings_file,
            backup_import_settings_file,
            backup_webdav_upload_settings,
            backup_webdav_download_settings,
            backup_export_file,
            backup_import_file,
            backup_webdav_test,
            backup_webdav_upload,
            backup_webdav_download,
            backup_export_bundle_file,
            auto_backup::run_auto_backup,
            backup_import_bundle_file,
            backup_webdav_upload_bundle,
            backup_webdav_download_bundle,
            import_legacy_lx_data,
            download_get_list,
            download_start,
            download_pause,
            download_remove,
            scan_local_music,
            get_local_music_cover,
            get_local_music_lyric,
            reveal_file_in_folder,
            delete_local_music_file,
            check_local_file_exists,
            openapi_update_status,
            openapi_get_status,
            openapi_set_server,
            desktop_lyric_sync,
            desktop_lyric_control,
            desktop_lyric_get_latest,
            set_desktop_lyric_unlock_zone,
            reset_desktop_lyric_bounds,
            open_desktop_lyric_settings,
            toggle_desktop_lyric,
            set_desktop_lyric_lock,
            set_vibrancy_mode,
            tray_menu_sync,
            tray_menu_get_latest,
            tray_menu_hide,
            tray_menu_action,
            tray_open_settings,
            tray_show_main,
            tray_quit_app,
            window_show_main,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Enjo Music");
}
