use crate::AppState;
use semver::Version;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::time::Duration;
use tauri::State;

const API: &str = "https://api.github.com/repos/codecodegogogo/Enjo-Music/releases";
const DOWNLOAD: &str = "https://github.com/codecodegogogo/Enjo-Music/releases/download/";

#[derive(Deserialize)]
struct Release {
    tag_name: String,
    assets: Vec<Asset>,
    draft: bool,
    prerelease: bool,
}
#[derive(Deserialize)]
struct Asset {
    name: String,
    browser_download_url: String,
    digest: Option<String>,
    size: u64,
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReleaseStatus {
    version: String,
    newer: bool,
    installable: bool,
}

fn installer(asset: &Asset) -> bool {
    let name = asset.name.to_ascii_lowercase();
    let arch = match std::env::consts::ARCH {
        "x86_64" => "x64",
        "aarch64" => "arm64",
        "x86" => "x86",
        _ => return false,
    };
    cfg!(windows)
        && name.contains("enjo")
        && name.contains(arch)
        && name.ends_with("-setup.exe")
        && asset.browser_download_url.starts_with(DOWNLOAD)
        && asset.size > 0
        && asset.size <= 512 * 1024 * 1024
        && asset
            .digest
            .as_deref()
            .and_then(|d| d.strip_prefix("sha256:"))
            .is_some_and(|s| s.len() == 64 && s.bytes().all(|b| b.is_ascii_hexdigit()))
}

async fn latest() -> Result<Option<(ReleaseStatus, Option<Asset>)>, String> {
    let client = reqwest::Client::builder()
        .user_agent("Enjo-Music-Update")
        .timeout(Duration::from_secs(12))
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .map_err(|e| e.to_string())?;
    let response = client
        .get(format!("{API}/latest"))
        .send()
        .await
        .map_err(|_| "无法连接 GitHub，请稍后重试")?;
    if response.status() == reqwest::StatusCode::NOT_FOUND {
        let releases = client
            .get(format!("{API}?per_page=1"))
            .send()
            .await
            .map_err(|_| "无法访问发布列表")?;
        if releases.status().is_success() {
            return Ok(None);
        }
        return Err("无法访问 Enjo Music 发布仓库".into());
    }
    if !response.status().is_success() {
        return Err(format!("检查更新失败（{}）", response.status()));
    }
    let release: Release = response.json().await.map_err(|_| "无法读取发布信息")?;
    if release.draft || release.prerelease {
        return Ok(None);
    }
    let version = Version::parse(release.tag_name.trim().trim_start_matches(['v', 'V']))
        .map_err(|_| "发布标签格式无法识别")?;
    let current = Version::parse(env!("CARGO_PKG_VERSION")).map_err(|_| "当前版本格式无法识别")?;
    let mut candidates = release.assets.into_iter().filter(installer);
    let mut asset = candidates.next();
    if candidates.next().is_some() {
        asset = None;
    }
    Ok(Some((
        ReleaseStatus {
            version: version.to_string(),
            newer: version.cmp_precedence(&current).is_gt(),
            installable: asset.is_some(),
        },
        asset,
    )))
}

#[tauri::command]
pub async fn check_release() -> Result<Option<ReleaseStatus>, String> {
    Ok(latest().await?.map(|(status, _)| status))
}

#[tauri::command]
pub async fn install_release(
    state: State<'_, AppState>,
    version: String,
    automatic: bool,
) -> Result<(), String> {
    let allowed =
        || !automatic || state.settings.get_string("common.updateMode", "prompt") == "auto";
    if !allowed() {
        return Err("自动更新已关闭".into());
    }
    let (status, asset) = latest().await?.ok_or("暂无正式版本")?;
    if !status.newer || version != status.version {
        return Err("发布版本已变化，请重新检查".into());
    }
    let asset = asset.ok_or("请在发布页选择适用的安装包")?;
    let mut response = reqwest::Client::builder()
        .user_agent("Enjo-Music-Update")
        .https_only(true)
        .timeout(Duration::from_secs(180))
        .build()
        .map_err(|e| e.to_string())?
        .get(&asset.browser_download_url)
        .send()
        .await
        .and_then(|r| r.error_for_status())
        .map_err(|_| "安装包下载失败")?;
    let mut bytes = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(|_| "下载中断")? {
        if bytes.len() + chunk.len() > asset.size as usize {
            return Err("安装包大小异常".into());
        }
        bytes.extend_from_slice(&chunk);
    }
    let mut hash = String::from("sha256:");
    for byte in Sha256::digest(&bytes) {
        use std::fmt::Write;
        write!(&mut hash, "{byte:02x}").expect("writing to a string");
    }
    if bytes.len() as u64 != asset.size || asset.digest.as_ref() != Some(&hash) {
        return Err("安装包校验失败".into());
    }
    if !allowed() {
        return Err("自动更新已关闭".into());
    }
    let dir = state.paths.data_dir.join("updates");
    tokio::fs::create_dir_all(&dir)
        .await
        .map_err(|_| "无法创建更新目录")?;
    let path = dir.join(format!("Enjo-Music-{}-setup.exe", status.version));
    if path.exists() {
        if tokio::fs::read(&path)
            .await
            .map_err(|_| "无法读取已有安装包")?
            != bytes
        {
            return Err("已有安装包校验失败".into());
        }
    } else {
        use tokio::io::AsyncWriteExt;
        let mut file = tokio::fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&path)
            .await
            .map_err(|_| "无法创建安装包")?;
        file.write_all(&bytes).await.map_err(|_| "无法保存安装包")?;
        file.sync_all().await.map_err(|_| "无法写入安装包")?;
    }
    if !allowed() {
        return Err("自动更新已关闭".into());
    }
    std::process::Command::new(path)
        .spawn()
        .map_err(|_| "无法启动安装程序，请前往发布页更新")?;
    Ok(())
}
