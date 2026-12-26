use crate::db::{Database, DownloadTaskRecord};
use crate::store::ProxySettings;
use futures_util::StreamExt;
use lofty::config::WriteOptions;
use lofty::file::{AudioFile, TaggedFileExt};
use lofty::picture::{MimeType, Picture, PictureType};
use lofty::probe::Probe;
use lofty::tag::{Accessor, ItemKey, Tag};
use serde::{Deserialize, Serialize};
use serde_json::json;
use std::collections::HashMap;
use std::fs::{self, OpenOptions};
use std::io::{Read, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Emitter};
use tokio::sync::Notify;
use tokio::task::AbortHandle;

static NEXT_REPLACE_FILE_ID: AtomicU64 = AtomicU64::new(1);

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StartDownloadPayload {
    pub task: DownloadTaskRecord,
    pub lyric: Option<String>,
    pub pic_url: Option<String>,
    pub write_lrc: bool,
    pub write_tags: bool,
    pub embed_lyric: bool,
    pub embed_pic: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DownloadProgressEvent {
    pub id: String,
    pub status: String,
    pub status_text: String,
    pub is_complate: bool,
    pub progress_downloaded: i64,
    pub progress_total: i64,
    pub speed: u64,
    pub file_path: String,
}

struct ConcurrencyInner {
    active: usize,
    limit: usize,
}

struct DynamicConcurrency {
    inner: Mutex<ConcurrencyInner>,
    notify: Notify,
}

impl DynamicConcurrency {
    fn new(limit: usize) -> Self {
        Self {
            inner: Mutex::new(ConcurrencyInner {
                active: 0,
                limit: limit.clamp(1, 20),
            }),
            notify: Notify::new(),
        }
    }

    fn set_limit(&self, new_limit: usize) {
        let clamped = new_limit.clamp(1, 20);
        if let Ok(mut guard) = self.inner.lock() {
            guard.limit = clamped;
        }
        self.notify.notify_waiters();
    }

    async fn acquire(self: &Arc<Self>) -> ConcurrencyPermit {
        loop {
            let notified = self.notify.notified();
            tokio::pin!(notified);
            notified.as_mut().enable();
            {
                let mut guard = self.inner.lock().unwrap();
                if guard.active < guard.limit {
                    guard.active += 1;
                    return ConcurrencyPermit {
                        controller: self.clone(),
                    };
                }
            }
            notified.await;
        }
    }
}

struct ConcurrencyPermit {
    controller: Arc<DynamicConcurrency>,
}

impl Drop for ConcurrencyPermit {
    fn drop(&mut self) {
        if let Ok(mut guard) = self.controller.inner.lock() {
            guard.active = guard.active.saturating_sub(1);
        }
        self.controller.notify.notify_one();
    }
}

struct IntervalScheduler {
    interval_sec: AtomicU64,
    jitter_sec: AtomicU64,
    next_slot_ms: Mutex<Option<Instant>>,
}

impl IntervalScheduler {
    fn new(interval_sec: u64, jitter_sec: u64) -> Self {
        let iv = interval_sec.min(60);
        let jt = jitter_sec.min(iv);
        Self {
            interval_sec: AtomicU64::new(iv),
            jitter_sec: AtomicU64::new(jt),
            next_slot_ms: Mutex::new(None),
        }
    }

    fn update(&self, interval_sec: u64, jitter_sec: u64) {
        let iv = interval_sec.min(60);
        let jt = jitter_sec.min(iv);
        self.interval_sec.store(iv, Ordering::Relaxed);
        self.jitter_sec.store(jt, Ordering::Relaxed);
        if let Ok(mut slot) = self.next_slot_ms.lock() {
            if iv == 0 {
                *slot = None;
            } else if let Some(existing) = *slot {
                let max_allowed = Instant::now() + Duration::from_secs(iv + jt);
                if existing > max_allowed {
                    *slot = Some(max_allowed);
                }
            }
        }
    }

    fn reset(&self) {
        if let Ok(mut slot) = self.next_slot_ms.lock() {
            *slot = None;
        }
    }

    async fn wait_turn(&self) {
        let iv = self.interval_sec.load(Ordering::Relaxed);
        if iv == 0 {
            return;
        }
        let jt = self.jitter_sec.load(Ordering::Relaxed).min(iv);
        let sleep_dur = {
            let mut slot = self.next_slot_ms.lock().unwrap();
            let now = Instant::now();
            let start_at = match *slot {
                Some(t) if t > now => t,
                _ => now,
            };
            // Compute pseudo-random jitter in [-jt, +jt] without adding external rand crate
            let delta_ms: i64 = if jt > 0 {
                let nanos = SystemTime::now()
                    .duration_since(UNIX_EPOCH)
                    .map(|d| d.subsec_nanos() as u64)
                    .unwrap_or(0);
                let span = (jt * 2000).max(1);
                ((nanos % (span + 1)) as i64) - (jt * 1000) as i64
            } else {
                0
            };
            let spacing_ms = ((iv * 1000) as i64 + delta_ms).max(0) as u64;
            *slot = Some(start_at + Duration::from_millis(spacing_ms));
            start_at.saturating_duration_since(now)
        };
        if !sleep_dur.is_zero() {
            tokio::time::sleep(sleep_dur).await;
        }
    }
}

struct ActiveTaskEntry {
    gen: u64,
    file_path: String,
    abort: AbortHandle,
    join: tauri::async_runtime::JoinHandle<()>,
    cancelled: Arc<AtomicBool>,
}

struct TaskDoneGuard {
    handles_map: Arc<Mutex<HashMap<String, ActiveTaskEntry>>>,
    task_id: String,
    gen: u64,
}

impl Drop for TaskDoneGuard {
    fn drop(&mut self) {
        if let Ok(mut map) = self.handles_map.lock() {
            if map.get(&self.task_id).map(|e| e.gen) == Some(self.gen) {
                map.remove(&self.task_id);
            }
        }
    }
}

pub struct DownloadManager {
    active_handles: Arc<Mutex<HashMap<String, ActiveTaskEntry>>>,
    start_lock: tokio::sync::Mutex<()>,
    next_gen: AtomicU64,
    concurrency: Arc<DynamicConcurrency>,
    interval: Arc<IntervalScheduler>,
}

impl DownloadManager {
    pub fn new(max_concurrency: usize, interval_sec: u64, jitter_sec: u64) -> Self {
        Self {
            active_handles: Arc::new(Mutex::new(HashMap::new())),
            start_lock: tokio::sync::Mutex::new(()),
            next_gen: AtomicU64::new(1),
            concurrency: Arc::new(DynamicConcurrency::new(max_concurrency)),
            interval: Arc::new(IntervalScheduler::new(interval_sec, jitter_sec)),
        }
    }

    pub fn set_max_concurrency(&self, max_concurrency: usize) {
        self.concurrency.set_limit(max_concurrency);
    }

    pub fn set_interval(&self, interval_sec: u64, jitter_sec: u64) {
        self.interval.update(interval_sec, jitter_sec);
    }

    pub async fn start_download(
        &self,
        app: AppHandle,
        db: Arc<Database>,
        proxy: ProxySettings,
        payload: StartDownloadPayload,
    ) -> Result<(), String> {
        // Serialize task replacement so concurrent starts for one ID cannot both pass cancellation.
        let _start_guard = self.start_lock.lock().await;
        let task_id = payload.task.id.clone();

        // Cancel and await an existing task with this ID so .part file handles are released.
        self.cancel_and_wait_inner(&task_id).await;

        // Different task IDs may still target the same output path. Cancel those before
        // starting another writer for the shared .part file.
        let conflicting_ids = {
            let map = self.active_handles.lock().unwrap();
            map.iter()
                .filter(|(id, entry)| {
                    id.as_str() != task_id.as_str()
                        && entry.file_path == payload.task.file_path
                })
                .map(|(id, _)| id.clone())
                .collect::<Vec<_>>()
        };
        for id in conflicting_ids {
            self.cancel_and_wait_inner(&id).await;
        }

        let mut initial_task = payload.task.clone();
        initial_task.status = "waiting".to_string();
        initial_task.status_text = "等待下载".to_string();
        initial_task.is_complate = false;
        db.upsert_download_task(&initial_task)?;

        let handles_map = self.active_handles.clone();
        let concurrency = self.concurrency.clone();
        let interval = self.interval.clone();
        let task_id_clone = task_id.clone();
        let target_file_path = payload.task.file_path.clone();
        let gen = self.next_gen.fetch_add(1, Ordering::SeqCst);
        let cancelled = Arc::new(AtomicBool::new(false));
        let cancelled_task = cancelled.clone();

        // Hold map lock across spawn+insert so fast-exiting tasks always see their entry
        let mut map_guard = self.active_handles.lock().unwrap();
        let join = tauri::async_runtime::spawn(async move {
            let _done_guard = TaskDoneGuard {
                handles_map,
                task_id: task_id_clone.clone(),
                gen,
            };

            let _permit = concurrency.acquire().await;
            if cancelled_task.load(Ordering::SeqCst) {
                return;
            }
            interval.wait_turn().await;
            if cancelled_task.load(Ordering::SeqCst) {
                return;
            }

            let mut active_task = payload.task.clone();
            let res =
                run_single_download(&app, &db, &proxy, &mut active_task, &payload, &cancelled_task)
                    .await;
            if cancelled_task.load(Ordering::SeqCst) {
                return;
            }
            if let Err(err_msg) = res {
                active_task.status = "error".into();
                active_task.status_text = err_msg;
                active_task.is_complate = false;
                let _ = db.upsert_download_task(&active_task);
                emit_progress(&app, &active_task, 0);
            }
        });

        let abort = join.inner().abort_handle();
        map_guard.insert(
            task_id,
            ActiveTaskEntry {
                gen,
                file_path: target_file_path,
                abort,
                join,
                cancelled,
            },
        );
        Ok(())
    }

    pub fn pause_download(&self, id: &str) {
        let mut map = self.active_handles.lock().unwrap();
        if let Some(entry) = map.remove(id) {
            entry.cancelled.store(true, Ordering::SeqCst);
            entry.abort.abort();
        }
        if map.is_empty() {
            self.interval.reset();
        }
    }

    pub async fn cancel_and_wait(&self, id: &str) {
        let _start_guard = self.start_lock.lock().await;
        self.cancel_and_wait_inner(id).await;
    }

    async fn cancel_and_wait_inner(&self, id: &str) {
        let entry = {
            let mut map = self.active_handles.lock().unwrap();
            let removed = map.remove(id);
            if map.is_empty() {
                self.interval.reset();
            }
            removed
        };
        if let Some(entry) = entry {
            entry.cancelled.store(true, Ordering::SeqCst);
            entry.abort.abort();
            let _ = entry.join.await;
        }
    }

    pub fn pause_all(&self) {
        let mut map = self.active_handles.lock().unwrap();
        for (_, entry) in map.drain() {
            entry.cancelled.store(true, Ordering::SeqCst);
            entry.abort.abort();
        }
        self.interval.reset();
    }
}

fn replace_download_file(part_path: &Path, target_path: &Path) -> Result<(), String> {
    if !target_path.exists() {
        return fs::rename(part_path, target_path)
            .map_err(|e| format!("保存下载文件失败: {}", e));
    }

    let file_name = target_path
        .file_name()
        .and_then(|name| name.to_str())
        .unwrap_or("download");
    let backup_path = target_path.with_file_name(format!(
        ".{}.{}.{}.bak",
        file_name,
        std::process::id(),
        NEXT_REPLACE_FILE_ID.fetch_add(1, Ordering::Relaxed),
    ));
    fs::rename(target_path, &backup_path)
        .map_err(|e| format!("无法暂存原下载文件，原文件未更改: {}", e))?;

    match fs::rename(part_path, target_path) {
        Ok(()) => {
            if let Err(err) = fs::remove_file(&backup_path) {
                log::warn!(
                    "Download replaced successfully but old-file backup could not be removed ({}): {}",
                    backup_path.display(),
                    err
                );
            }
            Ok(())
        }
        Err(replace_err) => match fs::rename(&backup_path, target_path) {
            Ok(()) => Err(format!(
                "保存下载文件失败，已恢复原文件: {}",
                replace_err
            )),
            Err(restore_err) => Err(format!(
                "保存下载文件失败，原文件保留在 {}；恢复到目标路径也失败: {} (替换错误: {})",
                backup_path.display(),
                restore_err,
                replace_err
            )),
        },
    }
}

async fn run_single_download(
    app: &AppHandle,
    db: &Arc<Database>,
    proxy: &ProxySettings,
    task: &mut DownloadTaskRecord,
    payload: &StartDownloadPayload,
    cancelled: &AtomicBool,
) -> Result<(), String> {
    let url = task
        .url
        .clone()
        .filter(|u| !u.is_empty())
        .ok_or_else(|| "缺少音频下载链接".to_string())?;

    let target_path = PathBuf::from(&task.file_path);
    if let Some(parent) = target_path.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("无法创建下载目录: {}", e))?;
    }
    let part_path = PathBuf::from(format!("{}.part", task.file_path));

    let client = build_download_client(proxy)?;

    // Check existing partial file for 10-byte overlap resumable download (LX pattern)
    let mut existing_len: u64 = part_path.metadata().map(|m| m.len()).unwrap_or(0);
    let mut overlap_tail = Vec::new();
    let user_agent = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36";
    let mut req = client.get(&url).header("User-Agent", user_agent);

    if existing_len > 10 {
        let mut f = fs::File::open(&part_path).map_err(|e| e.to_string())?;
        f.seek(SeekFrom::End(-10)).map_err(|e| e.to_string())?;
        overlap_tail.resize(10, 0);
        f.read_exact(&mut overlap_tail).map_err(|e| e.to_string())?;
        req = req.header("Range", format!("bytes={}-", existing_len - 10));
    } else {
        existing_len = 0;
    }

    if cancelled.load(Ordering::SeqCst) {
        return Ok(());
    }

    task.status = "run".into();
    task.status_text = "正在下载".into();
    let _ = db.upsert_download_task(task);
    emit_progress(app, task, 0);

    let mut resp = req
        .send()
        .await
        .map_err(|e| format!("下载请求失败: {}", e))?;

    // If server rejects Range with HTTP 416, remove stale partial file and retry once from scratch
    if resp.status().as_u16() == 416 && existing_len > 10 {
        let _ = fs::remove_file(&part_path);
        existing_len = 0;
        overlap_tail.clear();
        resp = client
            .get(&url)
            .header("User-Agent", user_agent)
            .send()
            .await
            .map_err(|e| format!("下载重试失败: {}", e))?;
    }

    if !resp.status().is_success() && resp.status().as_u16() != 206 {
        return Err(format!("服务器返回状态码 {}", resp.status().as_u16()));
    }

    let is_resuming = resp.status().as_u16() == 206 && existing_len > 10;
    let total_size: i64 = if is_resuming {
        resp.content_length()
            .map(|c| (existing_len - 10 + c) as i64)
            .unwrap_or(task.progress_total)
    } else {
        existing_len = 0;
        overlap_tail.clear();
        resp.content_length().map(|c| c as i64).unwrap_or(0)
    };

    let mut file = if is_resuming {
        OpenOptions::new()
            .write(true)
            .append(true)
            .open(&part_path)
            .map_err(|e| format!("无法打开续传文件: {}", e))?
    } else {
        fs::File::create(&part_path).map_err(|e| format!("无法创建下载文件: {}", e))?
    };

    let mut downloaded: u64 = existing_len;
    task.progress_downloaded = downloaded as i64;
    task.progress_total = total_size.max(downloaded as i64);
    let mut overlap_checked = !is_resuming;
    let mut overlap_buf = Vec::new();
    let mut stream = resp.bytes_stream();
    let mut last_emit = Instant::now();
    let mut bytes_since_emit: u64 = 0;

    while let Some(chunk_res) = stream.next().await {
        let chunk = match chunk_res {
            Ok(c) => c,
            Err(e) => {
                let _ = file.flush();
                task.progress_downloaded = downloaded as i64;
                task.progress_total = total_size.max(downloaded as i64);
                return Err(format!("下载流中断: {}", e));
            }
        };
        if !overlap_checked {
            overlap_buf.extend_from_slice(&chunk);
            if overlap_buf.len() < 10 {
                continue;
            }
            if &overlap_buf[..10] != overlap_tail.as_slice() {
                drop(file);
                let _ = fs::remove_file(&part_path);
                return Err("远程文件校验不一致，请重试下载".into());
            }
            let remainder = &overlap_buf[10..];
            if !remainder.is_empty() {
                file.write_all(remainder)
                    .map_err(|e| format!("写入磁盘失败: {}", e))?;
                downloaded += remainder.len() as u64;
                bytes_since_emit += remainder.len() as u64;
            }
            overlap_buf.clear();
            overlap_checked = true;
        } else {
            file.write_all(&chunk)
                .map_err(|e| format!("写入磁盘失败: {}", e))?;
            downloaded += chunk.len() as u64;
            bytes_since_emit += chunk.len() as u64;
        }

        let elapsed = last_emit.elapsed();
        if elapsed >= Duration::from_millis(180) {
            let speed = ((bytes_since_emit as f64) / elapsed.as_secs_f64().max(0.05)) as u64;
            task.progress_downloaded = downloaded as i64;
            task.progress_total = total_size.max(downloaded as i64);
            emit_progress(app, &task, speed);
            last_emit = Instant::now();
            bytes_since_emit = 0;
        }
    }

    file.flush().map_err(|e| format!("刷盘失败: {}", e))?;
    file.sync_all().map_err(|e| format!("同步下载文件失败: {}", e))?;
    drop(file);

    if cancelled.load(Ordering::SeqCst) {
        return Ok(());
    }

    if !overlap_checked || (total_size > 0 && downloaded < total_size as u64) {
        let _ = fs::remove_file(&part_path);
        return Err("下载文件不完整，请重试".into());
    }

    replace_download_file(&part_path, &target_path)?;

    // Write external .lrc file if requested
    if payload.write_lrc {
        if let Some(lrc) = payload.lyric.as_deref().filter(|s| !s.trim().is_empty()) {
            let lrc_path = target_path.with_extension("lrc");
            let _ = fs::write(&lrc_path, lrc.as_bytes());
        }
    }

    // Write audio metadata tags / cover / embedded lyrics via lofty
    if payload.write_tags {
        let cover_bytes = if payload.embed_pic {
            if let Some(pic_url) = payload.pic_url.as_deref().filter(|u| u.starts_with("http")) {
                client
                    .get(pic_url)
                    .send()
                    .await
                    .ok()
                    .and_then(|r| if r.status().is_success() { Some(r) } else { None })
                    .map(|r| async move { r.bytes().await.ok().map(|b| b.to_vec()) })
            } else {
                None
            }
        } else {
            None
        };
        let cover_data = match cover_bytes {
            Some(fut) => fut.await,
            None => None,
        };

        let title = task
            .music_info
            .get("name")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string();
        let singer = task
            .music_info
            .get("singer")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string();
        let album = task
            .music_info
            .get("meta")
            .and_then(|m| m.get("albumName"))
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string();
        let embed_lyric = if payload.embed_lyric {
            payload.lyric.clone()
        } else {
            None
        };

        let _ = write_audio_tags(
            &target_path,
            &title,
            &singer,
            &album,
            embed_lyric.as_deref(),
            cover_data.as_deref(),
        );
    }

    if cancelled.load(Ordering::SeqCst) {
        return Ok(());
    }

    task.is_complate = true;
    task.status = "completed".into();
    task.status_text = "下载完成".into();
    task.progress_downloaded = downloaded as i64;
    task.progress_total = total_size.max(downloaded as i64);
    let _ = db.upsert_download_task(&task);
    emit_progress(app, &task, 0);

    let _ = app.emit(
        "lx://download-completed",
        json!({ "id": task.id, "filePath": task.file_path }),
    );
    Ok(())
}

pub fn emit_progress(app: &AppHandle, task: &DownloadTaskRecord, speed: u64) {
    let _ = app.emit(
        "lx://download-progress",
        DownloadProgressEvent {
            id: task.id.clone(),
            status: task.status.clone(),
            status_text: task.status_text.clone(),
            is_complate: task.is_complate,
            progress_downloaded: task.progress_downloaded,
            progress_total: task.progress_total,
            speed,
            file_path: task.file_path.clone(),
        },
    );
}

fn write_audio_tags(
    path: &Path,
    title: &str,
    artist: &str,
    album: &str,
    lyric: Option<&str>,
    cover: Option<&[u8]>,
) -> Result<(), String> {
    let mut tagged = Probe::open(path)
        .map_err(|e| e.to_string())?
        .read()
        .map_err(|e| e.to_string())?;

    let tag_type = tagged.primary_tag_type();
    if tagged.tag(tag_type).is_none() {
        tagged.insert_tag(Tag::new(tag_type));
    }

    if let Some(tag) = tagged.tag_mut(tag_type) {
        if !title.is_empty() {
            tag.set_title(title.to_string());
        }
        if !artist.is_empty() {
            tag.set_artist(artist.to_string());
        }
        if !album.is_empty() {
            tag.set_album(album.to_string());
        }
        if let Some(lrc) = lyric.filter(|s| !s.trim().is_empty()) {
            tag.insert_text(ItemKey::Lyrics, lrc.to_string());
        }
        if let Some(bytes) = cover.filter(|b| !b.is_empty()) {
            let mime = if bytes.starts_with(&[0x89, 0x50, 0x4E, 0x47]) {
                MimeType::Png
            } else {
                MimeType::Jpeg
            };
            let pic = Picture::new_unchecked(
                PictureType::CoverFront,
                Some(mime),
                None,
                bytes.to_vec(),
            );
            tag.push_picture(pic);
        }
    }

    tagged
        .save_to_path(path, WriteOptions::default())
        .map_err(|e| e.to_string())
}

fn build_download_client(proxy: &ProxySettings) -> Result<reqwest::Client, String> {
    let mut builder = reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(15))
        .timeout(Duration::from_secs(600));
    if let Some(p) = crate::store::build_reqwest_proxy(proxy)? {
        builder = builder.proxy(p);
    }
    builder.build().map_err(|e| e.to_string())
}
