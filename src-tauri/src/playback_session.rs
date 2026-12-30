use crate::{store, tray, usage_agreement, AppState};
use base64::{engine::general_purpose::STANDARD as BASE64, Engine};
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager, State};
use tokio::sync::Notify;

const SESSION_FILE: &str = "playback-session.json";
const MAX_COVER_BYTES: usize = 2 * 1024 * 1024;

fn cover_path(data_dir: &Path, url: &str) -> PathBuf {
    let key: String = Sha256::digest(url.as_bytes())
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect();
    data_dir.join("playback-covers").join(format!("{key}.txt"))
}

fn attach_cached_cover(session: &mut Value, data_dir: &Path) {
    let url = session
        .get("picUrl")
        .and_then(Value::as_str)
        .unwrap_or_default();
    if let Ok(cover) = std::fs::read_to_string(cover_path(data_dir, url)) {
        if cover.starts_with("data:image/") && session.is_object() {
            session["cachedCover"] = Value::String(cover);
        }
    }
}

#[tauri::command]
pub async fn cache_playback_cover(
    state: State<'_, AppState>,
    url: String,
) -> Result<String, String> {
    let path = cover_path(&state.paths.data_dir, &url);
    cache_cover(path, url, state.settings.get_proxy()).await
}

async fn cache_cover(
    path: PathBuf,
    url: String,
    proxy: store::ProxySettings,
) -> Result<String, String> {
    let parsed = reqwest::Url::parse(&url).map_err(|_| "无效封面地址")?;
    if !matches!(parsed.scheme(), "http" | "https") {
        return Err("不支持的封面地址".into());
    }
    let read_path = path.clone();
    if let Ok(Ok(cover)) =
        tauri::async_runtime::spawn_blocking(move || std::fs::read_to_string(read_path)).await
    {
        return Ok(cover);
    }
    let mut builder = reqwest::Client::builder().timeout(Duration::from_secs(8));
    if proxy.enable {
        let mut configured = reqwest::Proxy::all(format!("http://{}:{}", proxy.host, proxy.port))
            .map_err(|e| e.to_string())?;
        if !proxy.username.is_empty() {
            configured = configured.basic_auth(&proxy.username, &proxy.password);
        }
        builder = builder.proxy(configured);
    }
    let mut response = builder
        .build()
        .map_err(|e| e.to_string())?
        .get(parsed)
        .send()
        .await
        .map_err(|_| "封面下载失败")?
        .error_for_status()
        .map_err(|_| "封面下载失败")?;
    let mime = response
        .headers()
        .get(reqwest::header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .unwrap_or("")
        .split(';')
        .next()
        .unwrap_or("")
        .trim()
        .to_string();
    if !matches!(
        mime.as_str(),
        "image/jpeg" | "image/png" | "image/webp" | "image/gif" | "image/avif"
    ) {
        return Err("不支持的封面格式".into());
    }
    if response.content_length().unwrap_or(0) > MAX_COVER_BYTES as u64 {
        return Err("封面过大".into());
    }
    let mut bytes = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(|_| "封面下载失败")? {
        if bytes.len() + chunk.len() > MAX_COVER_BYTES {
            return Err("封面过大".into());
        }
        bytes.extend_from_slice(&chunk);
    }
    let cover = format!("data:{mime};base64,{}", BASE64.encode(bytes));
    let saved = cover.clone();
    tauri::async_runtime::spawn_blocking(move || {
        std::fs::create_dir_all(path.parent().unwrap()).map_err(|e| e.to_string())?;
        store::atomic_write_bytes(&path, saved.as_bytes())
    })
    .await
    .map_err(|e| e.to_string())??;
    Ok(cover)
}

#[cfg(test)]
mod tests {
    use super::*;
    use tokio::io::{AsyncReadExt, AsyncWriteExt};

    #[tokio::test]
    async fn artwork_survives_offline_restart_without_another_download() {
        let root = std::env::var_os("ENJO_TEST_OUTPUT_DIR")
            .map(PathBuf::from)
            .unwrap_or_else(|| {
                PathBuf::from(env!("CARGO_MANIFEST_DIR"))
                    .parent()
                    .unwrap()
                    .join("草稿")
                    .join(format!("v{}_封面测试", env!("CARGO_PKG_VERSION")))
            });
        let data_dir = PathBuf::from(root).join(uuid::Uuid::new_v4().to_string());
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = format!("http://{}/cover.png", listener.local_addr().unwrap());
        let image = BASE64.decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aK1sAAAAASUVORK5CYII=").unwrap();
        let server = tokio::spawn(async move {
            let (mut stream, _) = listener.accept().await.unwrap();
            let mut request = [0; 4096];
            let _ = stream.read(&mut request).await.unwrap();
            let header = format!("HTTP/1.1 200 OK\r\nContent-Type: image/png\r\nContent-Length: {}\r\nConnection: close\r\n\r\n", image.len());
            stream.write_all(header.as_bytes()).await.unwrap();
            stream.write_all(&image).await.unwrap();
        });
        let path = cover_path(&data_dir, &url);
        let cover = cache_cover(path.clone(), url.clone(), store::ProxySettings::default())
            .await
            .unwrap();
        server.await.unwrap(); // The server is gone; the second request must use disk.
        assert_eq!(
            cache_cover(path, url.clone(), store::ProxySettings::default())
                .await
                .unwrap(),
            cover
        );
        let mut session = serde_json::json!({ "version": 1, "picUrl": url });
        attach_cached_cover(&mut session, &data_dir);
        assert_eq!(session["cachedCover"], cover);
        assert_eq!(session["picUrl"], url);
        let mut other_song =
            serde_json::json!({ "version": 1, "picUrl": "https://example.test/other.png" });
        attach_cached_cover(&mut other_song, &data_dir);
        assert!(other_song.get("cachedCover").is_none());
    }
}

#[derive(Default)]
pub struct ExitCheckpoint {
    requested: AtomicBool,
    saved: Notify,
}

#[tauri::command]
pub async fn get_playback_session(state: State<'_, AppState>) -> Result<Option<Value>, String> {
    let path = state.paths.data_dir.join(SESSION_FILE);
    let data_dir = state.paths.data_dir.clone();
    tauri::async_runtime::spawn_blocking(move || match std::fs::read(path) {
        Ok(bytes) => serde_json::from_slice(&bytes)
            .map(|mut session| {
                attach_cached_cover(&mut session, &data_dir);
                Some(session)
            })
            .map_err(|err| err.to_string()),
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(err) => Err(err.to_string()),
    })
    .await
    .map_err(|err| err.to_string())?
}

#[tauri::command]
pub async fn save_playback_session(
    state: State<'_, AppState>,
    snapshot: String,
) -> Result<(), String> {
    let path = state.paths.data_dir.join(SESSION_FILE);
    tauri::async_runtime::spawn_blocking(move || {
        store::atomic_write_bytes(&path, snapshot.as_bytes())
    })
    .await
    .map_err(|err| err.to_string())?
}

#[tauri::command]
pub fn playback_session_exit_ready(state: State<'_, ExitCheckpoint>) {
    if state.requested.load(Ordering::Acquire) {
        state.saved.notify_one();
    }
}

pub fn request_exit(app: &AppHandle) {
    let Some(state) = app.try_state::<AppState>() else {
        tray::quit_app(app);
        return;
    };
    if !usage_agreement::has_accepted(&state.settings) {
        tray::quit_app(app);
        return;
    }

    let checkpoint = app.state::<ExitCheckpoint>();
    if checkpoint.requested.swap(true, Ordering::AcqRel) {
        return;
    }
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        let checkpoint = app.state::<ExitCheckpoint>();
        if let Some(main) = app.get_webview_window("main") {
            if main
                .emit_to("main", "lx://save-playback-before-exit", ())
                .is_ok()
            {
                let _ =
                    tokio::time::timeout(Duration::from_millis(1200), checkpoint.saved.notified())
                        .await;
            }
        }
        tray::quit_app(&app);
    });
}
