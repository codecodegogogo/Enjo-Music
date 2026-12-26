use crate::db::MusicInfoRecord;
use base64::engine::general_purpose::STANDARD as BASE64;
use base64::Engine;
use lofty::file::{AudioFile, TaggedFileExt};
use lofty::probe::Probe;
use lofty::tag::{Accessor, ItemKey};
use serde_json::json;
use std::collections::hash_map::DefaultHasher;
use std::hash::{Hash, Hasher};
use std::path::Path;
use walkdir::WalkDir;

const SUPPORTED_EXTS: &[&str] = &["mp3", "flac", "wav", "ogg", "m4a", "aac", "opus", "wma"];

pub fn scan_local_directory(dir: &Path) -> Result<Vec<MusicInfoRecord>, String> {
    if !dir.is_dir() {
        return Err(format!("目录不存在: {:?}", dir));
    }

    let mut results = Vec::new();
    for entry in WalkDir::new(dir).follow_links(false) {
        let entry = match entry {
            Ok(entry) => entry,
            Err(err) => {
                let path = err.path().map(|path| path.display().to_string());
                log::warn!(
                    "跳过无法访问的本地音乐路径 {}: {}",
                    path.as_deref().unwrap_or("<unknown>"),
                    err
                );
                continue;
            }
        };
        let path = entry.path();
        if !path.is_file() {
            continue;
        }
        let ext = path
            .extension()
            .and_then(|s| s.to_str())
            .map(|s| s.to_ascii_lowercase())
            .unwrap_or_default();
        if !SUPPORTED_EXTS.contains(&ext.as_str()) {
            continue;
        }
        if let Some(rec) = read_local_track(path, &ext) {
            results.push(rec);
        }
    }

    Ok(results)
}

pub fn read_local_track(path: &Path, ext: &str) -> Option<MusicInfoRecord> {
    let file_stem = path
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or("Unknown")
        .to_string();

    let (fallback_name, fallback_singer) = parse_filename_artist_title(&file_stem);
    let mut name = fallback_name;
    let mut singer = fallback_singer;
    let mut album = String::new();
    let mut duration_secs: u64 = 0;

    if let Ok(tagged) = Probe::open(path).and_then(|p| p.read()) {
        duration_secs = tagged.properties().duration().as_secs();
        if let Some(tag) = tagged.primary_tag().or_else(|| tagged.first_tag()) {
            if let Some(t) = tag.title() {
                let s = t.trim();
                if !s.is_empty() {
                    name = s.to_string();
                }
            }
            if let Some(a) = tag.artist() {
                let s = a.trim();
                if !s.is_empty() {
                    singer = s.to_string();
                }
            }
            if let Some(al) = tag.album() {
                album = al.trim().to_string();
            }
        }
    }

    let path_str = path.to_string_lossy().to_string();
    let mut hasher = DefaultHasher::new();
    path_str.hash(&mut hasher);
    let id = format!("local_{:x}", hasher.finish());

    let interval = if duration_secs > 0 {
        Some(format!("{:02}:{:02}", duration_secs / 60, duration_secs % 60))
    } else {
        None
    };

    Some(MusicInfoRecord {
        id: id.clone(),
        name,
        singer,
        source: "local".to_string(),
        interval,
        meta: json!({
            "songId": id,
            "albumName": album,
            "filePath": path_str,
            "ext": ext,
            "picUrl": null,
            "qualitys": [{ "type": "local", "size": "" }]
        }),
    })
}

pub fn read_local_cover_data_url(path: &Path) -> Option<String> {
    let tagged = Probe::open(path).ok()?.read().ok()?;
    let tag = tagged.primary_tag().or_else(|| tagged.first_tag())?;
    let pic = tag.pictures().first()?;
    let mime = pic
        .mime_type()
        .map(|m| m.as_str())
        .unwrap_or("image/jpeg");
    Some(format!("data:{};base64,{}", mime, BASE64.encode(pic.data())))
}

pub fn read_local_lyric(path: &Path) -> Option<String> {
    // 1. Check sibling .lrc file first
    let lrc_path = path.with_extension("lrc");
    if lrc_path.is_file() {
        if let Ok(content) = std::fs::read_to_string(&lrc_path) {
            if !content.trim().is_empty() {
                return Some(content);
            }
        }
    }
    // 2. Fallback to embedded tag lyrics
    let tagged = Probe::open(path).ok()?.read().ok()?;
    let tag = tagged.primary_tag().or_else(|| tagged.first_tag())?;
    tag.get_string(&ItemKey::Lyrics).map(|s| s.to_string())
}

fn parse_filename_artist_title(stem: &str) -> (String, String) {
    if let Some((left, right)) = stem.split_once(" - ") {
        (left.trim().to_string(), right.trim().to_string())
    } else {
        (stem.trim().to_string(), "本地音乐".to_string())
    }
}

pub fn reveal_file_in_folder(path: &Path) -> Result<(), String> {
    if !path.exists() {
        return Err(format!("本地文件不存在: {}", path.display()));
    }

    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        let normalized = path
            .to_string_lossy()
            .trim_start_matches(r"\\?\")
            .replace('/', "\\")
            .replace('"', "");
        std::process::Command::new("explorer.exe")
            .raw_arg(format!("/select,\"{}\"", normalized))
            .spawn()
            .map_err(|e| format!("打开资源管理器失败: {}", e))?;
        return Ok(());
    }

    #[cfg(target_os = "macos")]
    {
        std::process::Command::new("open")
            .arg("-R")
            .arg(path)
            .spawn()
            .map_err(|e| format!("打开访达失败: {}", e))?;
        return Ok(());
    }

    #[cfg(all(unix, not(target_os = "macos")))]
    {
        let target = path.parent().unwrap_or(path);
        std::process::Command::new("xdg-open")
            .arg(target)
            .spawn()
            .map_err(|e| format!("打开文件管理器失败: {}", e))?;
        return Ok(());
    }
}

pub fn delete_local_audio_file(path: &Path) -> Result<(), String> {
    if !path.is_file() {
        return Err(format!("本地文件不存在: {}", path.display()));
    }
    let ext = path
        .extension()
        .and_then(|s| s.to_str())
        .map(|s| s.to_ascii_lowercase())
        .unwrap_or_default();
    if !SUPPORTED_EXTS.contains(&ext.as_str()) {
        return Err(format!("不支持删除非音频文件: .{}", ext));
    }
    std::fs::remove_file(path).map_err(|e| format!("删除本地文件失败: {}", e))
}
