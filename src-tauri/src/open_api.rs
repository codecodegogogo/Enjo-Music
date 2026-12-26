use axum::extract::{Query, State};
use axum::http::StatusCode;
use axum::response::sse::{Event, KeepAlive, Sse};
use axum::response::IntoResponse;
use axum::routing::get;
use axum::{Json, Router};
use futures_util::stream::Stream;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::{HashMap, VecDeque};
use std::convert::Infallible;
use std::net::SocketAddr;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, RwLock};
use tauri::{AppHandle, Emitter};
use tokio::sync::{broadcast, watch, Mutex};
use tokio_stream::StreamExt;
use tower_http::cors::{Any, CorsLayer};

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct PlayerStatusSnapshot {
    pub status: String,
    pub name: String,
    pub singer: String,
    pub album_name: String,
    pub lyric_line_text: String,
    pub duration: f64,
    pub progress: f64,
    pub playback_rate: f64,
    pub pic_url: String,
    pub lyric: String,
    pub tlyric: String,
    pub rlyric: String,
    pub lxlyric: String,
    pub volume: f64,
    pub is_mute: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OpenApiRuntimeStatus {
    pub running: bool,
    pub address: String,
    pub port: u16,
    pub bind_lan: bool,
}

#[derive(Clone)]
struct SharedState {
    snapshot: Arc<RwLock<PlayerStatusSnapshot>>,
    tx: broadcast::Sender<(String, Value)>,
    app: AppHandle,
    shutdown_rx: watch::Receiver<bool>,
}

struct RunningServer {
    shutdown_tx: watch::Sender<bool>,
    task: tokio::task::JoinHandle<()>,
}

fn mark_server_stopped_if_current(
    runtime: &RwLock<OpenApiRuntimeStatus>,
    runtime_generation: &AtomicU64,
    gen: u64,
) {
    let mut status = runtime.write().unwrap();
    if runtime_generation.load(Ordering::SeqCst) != gen {
        return;
    }
    status.running = false;
    status.address.clear();
}

pub struct OpenApiManager {
    snapshot: Arc<RwLock<PlayerStatusSnapshot>>,
    tx: broadcast::Sender<(String, Value)>,
    running_server: Mutex<Option<RunningServer>>,
    shutdown_signal: std::sync::Mutex<Option<watch::Sender<bool>>>,
    runtime: Arc<RwLock<OpenApiRuntimeStatus>>,
    runtime_generation: Arc<AtomicU64>,
}

impl OpenApiManager {
    pub fn new() -> Self {
        let (tx, _) = broadcast::channel(64);
        Self {
            snapshot: Arc::new(RwLock::new(PlayerStatusSnapshot {
                status: "stoped".to_string(),
                playback_rate: 1.0,
                volume: 0.8,
                ..Default::default()
            })),
            tx,
            running_server: Mutex::new(None),
            shutdown_signal: std::sync::Mutex::new(None),
            runtime: Arc::new(RwLock::new(OpenApiRuntimeStatus {
                running: false,
                address: String::new(),
                port: 23330,
                bind_lan: false,
            })),
            runtime_generation: Arc::new(AtomicU64::new(0)),
        }
    }

    pub fn signal_shutdown_nonblocking(&self) {
        if let Ok(mut sig) = self.shutdown_signal.lock() {
            if let Some(tx) = sig.take() {
                let _ = tx.send(true);
            }
        }
    }

    pub fn get_runtime_status(&self) -> OpenApiRuntimeStatus {
        self.runtime.read().unwrap().clone()
    }

    pub fn update_status(&self, next: PlayerStatusSnapshot) {
        let prev = {
            let mut guard = self.snapshot.write().unwrap();
            let old = guard.clone();
            *guard = next.clone();
            old
        };

        // Broadcast changed fields matching LX Music OpenAPI SSE protocol
        if prev.status != next.status {
            let _ = self.tx.send(("status".into(), json!(next.status)));
        }
        if prev.name != next.name {
            let _ = self.tx.send(("name".into(), json!(next.name)));
        }
        if prev.singer != next.singer {
            let _ = self.tx.send(("singer".into(), json!(next.singer)));
        }
        if prev.album_name != next.album_name {
            let _ = self.tx.send(("albumName".into(), json!(next.album_name)));
        }
        if prev.pic_url != next.pic_url {
            let _ = self.tx.send(("picUrl".into(), json!(next.pic_url)));
        }
        if prev.lyric_line_text != next.lyric_line_text {
            let _ = self
                .tx
                .send(("lyricLineText".into(), json!(next.lyric_line_text)));
        }
        if (prev.duration - next.duration).abs() > 0.2 {
            let _ = self.tx.send(("duration".into(), json!(next.duration)));
        }
        if (prev.progress - next.progress).abs() >= 0.45 {
            let _ = self.tx.send(("progress".into(), json!(next.progress)));
        }
    }

    async fn stop_running_server(slot: &mut Option<RunningServer>) {
        if let Some(mut running) = slot.take() {
            let _ = running.shutdown_tx.send(true);
            if tokio::time::timeout(std::time::Duration::from_millis(300), &mut running.task)
                .await
                .is_err()
            {
                running.task.abort();
                let _ = running.task.await;
            }
        }
    }

    pub async fn start(
        &self,
        app: AppHandle,
        port: u16,
        bind_lan: bool,
    ) -> Result<OpenApiRuntimeStatus, String> {
        let mut server_guard = self.running_server.lock().await;
        let gen = self.runtime_generation.fetch_add(1, Ordering::SeqCst) + 1;
        Self::stop_running_server(&mut server_guard).await;
        {
            let mut runtime = self.runtime.write().unwrap();
            runtime.running = false;
            runtime.address.clear();
        }

        let host = if bind_lan { [0, 0, 0, 0] } else { [127, 0, 0, 1] };
        let addr = SocketAddr::from((host, port));
        let listener = tokio::net::TcpListener::bind(addr)
            .await
            .map_err(|e| format!("OpenAPI 端口 {} 绑定失败: {}", port, e))?;

        let (tx_stop, rx_stop) = watch::channel(false);

        let shared = SharedState {
            snapshot: self.snapshot.clone(),
            tx: self.tx.clone(),
            app,
            shutdown_rx: rx_stop.clone(),
        };

        let cors = CorsLayer::new()
            .allow_origin(Any)
            .allow_methods(Any)
            .allow_headers(Any);

        let router = Router::new()
            .route("/status", get(handle_status))
            .route("/lyric", get(handle_lyric))
            .route("/lyric-all", get(handle_lyric_all))
            .route("/subscribe-player-status", get(handle_sse))
            .route("/play", get(handle_play))
            .route("/pause", get(handle_pause))
            .route("/skip-next", get(handle_skip_next))
            .route("/skip-prev", get(handle_skip_prev))
            .route("/seek", get(handle_seek))
            .route("/volume", get(handle_volume))
            .route("/mute", get(handle_mute))
            .route("/collect", get(handle_collect))
            .route("/uncollect", get(handle_uncollect))
            .layer(cors)
            .with_state(shared);

        let display_addr = format!(
            "http://{}:{}",
            if bind_lan { "0.0.0.0" } else { "127.0.0.1" },
            port
        );
        let status = OpenApiRuntimeStatus {
            running: true,
            address: display_addr,
            port,
            bind_lan,
        };
        {
            let mut guard = self.runtime.write().unwrap();
            *guard = status.clone();
        }
        if let Ok(mut sig) = self.shutdown_signal.lock() {
            *sig = Some(tx_stop.clone());
        }

        let mut server_stop_rx = rx_stop;
        let runtime = self.runtime.clone();
        let runtime_generation = self.runtime_generation.clone();
        let task = tokio::spawn(async move {
            let server = axum::serve(listener, router).with_graceful_shutdown(async move {
                while !*server_stop_rx.borrow() {
                    if server_stop_rx.changed().await.is_err() {
                        break;
                    }
                }
            });
            if let Err(e) = server.await {
                log::error!("OpenAPI server exited with error: {}", e);
            }
            mark_server_stopped_if_current(&runtime, &runtime_generation, gen);
        });
        *server_guard = Some(RunningServer {
            shutdown_tx: tx_stop,
            task,
        });

        Ok(status)
    }

    pub async fn stop(&self) {
        let mut server_guard = self.running_server.lock().await;
        self.runtime_generation.fetch_add(1, Ordering::SeqCst);
        if let Ok(mut sig) = self.shutdown_signal.lock() {
            sig.take();
        }
        Self::stop_running_server(&mut server_guard).await;
        let mut runtime = self.runtime.write().unwrap();
        runtime.running = false;
        runtime.address.clear();
    }
}

async fn handle_status(
    State(state): State<SharedState>,
    Query(params): Query<HashMap<String, String>>,
) -> impl IntoResponse {
    let snap = state.snapshot.read().unwrap().clone();
    let full = serde_json::to_value(&snap).unwrap_or_else(|_| json!({}));
    if let Some(filter) = params.get("filter") {
        let mut filtered = serde_json::Map::new();
        if let Some(obj) = full.as_object() {
            for key in filter.split(',').map(|k| k.trim()).filter(|k| !k.is_empty()) {
                if let Some(v) = obj.get(key) {
                    filtered.insert(key.to_string(), v.clone());
                }
            }
        }
        return Json(Value::Object(filtered));
    }
    Json(full)
}

async fn handle_lyric(State(state): State<SharedState>) -> impl IntoResponse {
    let snap = state.snapshot.read().unwrap();
    (StatusCode::OK, snap.lyric.clone())
}

async fn handle_lyric_all(State(state): State<SharedState>) -> impl IntoResponse {
    let snap = state.snapshot.read().unwrap();
    Json(json!({
        "lyric": snap.lyric,
        "tlyric": snap.tlyric,
        "rlyric": snap.rlyric,
        "lxlyric": snap.lxlyric,
    }))
}

fn snapshot_sse_events(snap: &PlayerStatusSnapshot) -> Vec<Event> {
    vec![
        Event::default().event("status").data(json!(snap.status).to_string()),
        Event::default().event("name").data(json!(snap.name).to_string()),
        Event::default().event("singer").data(json!(snap.singer).to_string()),
        Event::default()
            .event("albumName")
            .data(json!(snap.album_name).to_string()),
        Event::default()
            .event("picUrl")
            .data(json!(snap.pic_url).to_string()),
        Event::default()
            .event("duration")
            .data(json!(snap.duration).to_string()),
        Event::default()
            .event("progress")
            .data(json!(snap.progress).to_string()),
        Event::default()
            .event("playbackRate")
            .data(json!(snap.playback_rate).to_string()),
        Event::default()
            .event("lyricLineText")
            .data(json!(snap.lyric_line_text).to_string()),
        Event::default().event("lyric").data(json!(snap.lyric).to_string()),
        Event::default()
            .event("tlyric")
            .data(json!(snap.tlyric).to_string()),
        Event::default()
            .event("rlyric")
            .data(json!(snap.rlyric).to_string()),
        Event::default()
            .event("lxlyric")
            .data(json!(snap.lxlyric).to_string()),
        Event::default().event("volume").data(json!(snap.volume).to_string()),
        Event::default().event("mute").data(json!(snap.is_mute).to_string()),
    ]
}

async fn handle_sse(
    State(state): State<SharedState>,
) -> Sse<impl Stream<Item = Result<Event, Infallible>>> {
    let rx = state.tx.subscribe();
    let snap = state.snapshot.read().unwrap().clone();
    let initial = futures_util::stream::iter(
        snapshot_sse_events(&snap)
            .into_iter()
            .map(Ok::<Event, Infallible>),
    );

    let updates = futures_util::stream::unfold(
        (rx, state.snapshot.clone(), VecDeque::<Event>::new()),
        |(mut rx, snapshot, mut pending)| async move {
            loop {
                if let Some(event) = pending.pop_front() {
                    return Some((Ok(event), (rx, snapshot, pending)));
                }
                match rx.recv().await {
                    Ok((event_name, val)) => {
                        let event = Event::default().event(event_name).data(val.to_string());
                        return Some((Ok(event), (rx, snapshot, pending)));
                    }
                    Err(broadcast::error::RecvError::Lagged(_)) => {
                        let latest = snapshot.read().unwrap().clone();
                        pending.extend(snapshot_sse_events(&latest));
                    }
                    Err(broadcast::error::RecvError::Closed) => return None,
                }
            }
        },
    );

    let mut stop_rx = state.shutdown_rx.clone();
    let stop_fut = async move {
        while !*stop_rx.borrow() {
            if stop_rx.changed().await.is_err() {
                break;
            }
        }
    };

    let stream = futures_util::StreamExt::take_until(initial.chain(updates), stop_fut);
    Sse::new(stream).keep_alive(KeepAlive::default())
}

fn emit_control(app: &AppHandle, action: &str, payload: Value) -> (StatusCode, &'static str) {
    let _ = app.emit_to(
        "main",
        "lx://player-control",
        json!({ "action": action, "payload": payload }),
    );
    (StatusCode::OK, "OK")
}

async fn handle_play(State(state): State<SharedState>) -> impl IntoResponse {
    emit_control(&state.app, "play", json!({}))
}

async fn handle_pause(State(state): State<SharedState>) -> impl IntoResponse {
    emit_control(&state.app, "pause", json!({}))
}

async fn handle_skip_next(State(state): State<SharedState>) -> impl IntoResponse {
    emit_control(&state.app, "next", json!({}))
}

async fn handle_skip_prev(State(state): State<SharedState>) -> impl IntoResponse {
    emit_control(&state.app, "prev", json!({}))
}

async fn handle_seek(
    State(state): State<SharedState>,
    Query(params): Query<HashMap<String, String>>,
) -> impl IntoResponse {
    let Some(offset) = params
        .get("offset")
        .and_then(|v| v.parse::<f64>().ok())
        .filter(|v| v.is_finite() && *v >= 0.0)
    else {
        return (StatusCode::BAD_REQUEST, "Invalid offset");
    };
    emit_control(&state.app, "seek", json!({ "offset": offset }))
}

async fn handle_volume(
    State(state): State<SharedState>,
    Query(params): Query<HashMap<String, String>>,
) -> impl IntoResponse {
    let Some(volume) = params
        .get("volume")
        .and_then(|v| v.parse::<f64>().ok())
        .filter(|v| v.is_finite() && (0.0..=100.0).contains(v))
    else {
        return (StatusCode::BAD_REQUEST, "Invalid volume");
    };
    emit_control(
        &state.app,
        "volume",
        json!({ "volume": volume / 100.0, "scale": "unit" }),
    )
}

async fn handle_mute(State(state): State<SharedState>) -> impl IntoResponse {
    emit_control(&state.app, "mute", json!({}))
}

async fn handle_collect(State(state): State<SharedState>) -> impl IntoResponse {
    emit_control(&state.app, "collect", json!({}))
}

async fn handle_uncollect(State(state): State<SharedState>) -> impl IntoResponse {
    emit_control(&state.app, "uncollect", json!({}))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sse_snapshot_resync_includes_full_player_state() {
        let snapshot = PlayerStatusSnapshot {
            status: "playing".into(),
            name: "track".into(),
            singer: "artist".into(),
            album_name: "album".into(),
            lyric_line_text: "line".into(),
            lyric: "lrc".into(),
            tlyric: "translation".into(),
            rlyric: "roma".into(),
            lxlyric: "word".into(),
            ..Default::default()
        };
        assert_eq!(snapshot_sse_events(&snapshot).len(), 15);
    }

    #[test]
    fn stale_server_task_cannot_clear_new_server_status() {
        let runtime = RwLock::new(OpenApiRuntimeStatus {
            running: true,
            address: "http://127.0.0.1:23330".into(),
            port: 23330,
            bind_lan: false,
        });
        let generation = AtomicU64::new(4);

        mark_server_stopped_if_current(&runtime, &generation, 3);
        assert!(runtime.read().unwrap().running);
        assert_eq!(runtime.read().unwrap().address, "http://127.0.0.1:23330");

        mark_server_stopped_if_current(&runtime, &generation, 4);
        assert!(!runtime.read().unwrap().running);
        assert!(runtime.read().unwrap().address.is_empty());
    }
}
