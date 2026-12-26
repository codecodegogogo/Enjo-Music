use super::{
    build_unified_backup, build_webdav_client, is_webdav_json_file_url, parse_webdav_url, AppState,
};
use std::path::Path;
use tauri::State;
use tokio::io::AsyncWriteExt;

pub(super) fn cloud_target(base: &str, folder: &str, file: &str) -> Result<reqwest::Url, String> {
    if !file.starts_with("enjo-auto-")
        || !file.ends_with(".json")
        || !file
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || b"-.".contains(&c))
    {
        return Err("自动备份文件名无效".into());
    }
    let mut url = parse_webdav_url(base)?;
    let explicit = is_webdav_json_file_url(&url);
    let folder = folder.trim().trim_matches('/');
    if folder.contains(['\\', ':', '?', '#']) || folder.split('/').any(|s| s == "..") {
        return Err("请填写 WebDAV 目录下的相对路径".into());
    }
    {
        let mut parts = url.path_segments_mut().map_err(|_| "WebDAV 地址无效")?;
        if explicit {
            parts.pop();
        }
        parts.pop_if_empty();
        for segment in folder.split('/').filter(|s| !s.is_empty() && *s != ".") {
            parts.push(segment);
        }
        parts.push(file);
    }
    Ok(url)
}

async fn write_local(dir: &Path, file: &str, bytes: &[u8]) -> Result<(), String> {
    if !dir.is_absolute() || !dir.is_dir() {
        return Err("本地备份目录不可用，请重新选择".into());
    }
    let mut output = tokio::fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(dir.join(file))
        .await
        .map_err(|_| "无法新建备份文件，请检查目录权限")?;
    output
        .write_all(bytes)
        .await
        .map_err(|_| "备份写入失败，请检查可用空间")?;
    output.sync_all().await.map_err(|_| "备份未完整写入磁盘")?;
    Ok(())
}

#[tauri::command]
pub async fn run_auto_backup(
    state: State<'_, AppState>,
    target: String,
    stamp: String,
) -> Result<String, String> {
    if !matches!(target.as_str(), "local" | "webdav")
        || stamp.len() != 15
        || !stamp.bytes().enumerate().all(|(i, c)| {
            if i == 8 {
                c == b'-'
            } else {
                c.is_ascii_digit()
            }
        })
    {
        return Err("自动备份参数无效".into());
    }
    let settings = state.settings.get_all();
    let plan = &settings[format!("backup.auto.{target}")];
    if plan["enabled"].as_bool() != Some(true) {
        return Err("自动备份已关闭".into());
    }
    let folder = plan["path"].as_str().unwrap_or("").trim();
    if folder.is_empty() {
        return Err("请设置备份路径".into());
    }
    let file = format!("enjo-auto-{stamp}-{}.json", uuid::Uuid::new_v4().simple());
    let (payload, _) = build_unified_backup(
        &state,
        settings["backup.includeSettings"].as_bool().unwrap_or(true),
        settings["backup.includePlaylists"]
            .as_bool()
            .unwrap_or(true),
    )?;
    let bytes = serde_json::to_vec(&payload).map_err(|_| "生成备份失败")?;
    if target == "local" {
        write_local(Path::new(folder), &file, &bytes).await?;
    } else {
        let config = |field: &str| {
            settings[format!("backup.webdav.{field}")]
                .as_str()
                .unwrap_or("")
        };
        let url = cloud_target(config("url"), folder, &file)?;
        let client =
            build_webdav_client(&state.settings.get_proxy()).map_err(|_| "请检查网络代理配置")?;
        let mut req = client
            .put(url)
            .header("If-None-Match", "*")
            .header("Content-Type", "application/json; charset=utf-8")
            .body(bytes);
        if !config("username").is_empty() || !config("password").is_empty() {
            req = req.basic_auth(config("username"), Some(config("password")));
        }
        let status = req
            .send()
            .await
            .map_err(|_| "无法连接 WebDAV，请检查网络和地址")?
            .status();
        if !status.is_success() {
            return Err(match status.as_u16() {
                404 | 409 => "WebDAV 目录不存在，请选择已有目录".into(),
                401 | 403 => "WebDAV 认证失败或没有写入权限".into(),
                _ => format!("WebDAV 上传失败（{}）", status.as_u16()),
            });
        }
    }
    Ok(file)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[tokio::test]
    async fn local_create_only() {
        let dir = std::env::current_exe()
            .unwrap()
            .parent()
            .unwrap()
            .to_owned();
        let file = format!("sample-{}.json", uuid::Uuid::new_v4());
        let sample = br#"{"type":"enjo-music-backup","version":1,"userLists":[]}"#;
        write_local(&dir, &file, sample).await.unwrap();
        assert!(write_local(&dir, &file, b"changed").await.is_err());
        assert_eq!(std::fs::read(dir.join(file)).unwrap(), sample);
        assert!(write_local(Path::new("relative"), "unused", sample)
            .await
            .is_err());
    }
    #[test]
    fn cloud_paths() {
        let name = "enjo-auto-20261226-170000-123.json";
        for base in [
            "https://example.org/dav/",
            "https://example.org/dav",
            "https://example.org/dav/manual.json",
        ] {
            let url = cloud_target(base, "music/2026", name).unwrap();
            assert_eq!(url.path(), format!("/dav/music/2026/{name}"));
            assert_eq!(
                cloud_target(base, ".", name).unwrap().path(),
                format!("/dav/{name}")
            );
            assert!(cloud_target(base, "../other", name).is_err());
            assert!(cloud_target(base, "https://other.example", name).is_err());
            assert!(cloud_target(base, ".", "../manual.json").is_err());
        }
    }
}
