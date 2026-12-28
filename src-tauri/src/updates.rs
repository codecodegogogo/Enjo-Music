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

fn release_version(release: &Release) -> Result<Version, String> {
    let tag = release.tag_name.trim().trim_start_matches(['v', 'V']);
    if let Ok(version) = Version::parse(tag) {
        return Ok(version);
    }
    // Older releases use tags such as v0.01, while their installer names
    // contain the actual application version (Enjo.Music_0.0.1_x64-setup.exe).
    // Do not reinterpret v0.01 as 0.1.0 and offer an accidental downgrade.
    let pattern = regex::Regex::new(
        r"(?i)(?:^|[_-])([0-9]+\.[0-9]+\.[0-9]+(?:-[0-9a-z.-]+)?(?:\+[0-9a-z.-]+)?)[_-](?:x64|arm64|x86)-setup\.exe$",
    )
    .expect("valid installer version pattern");
    let mut version = None;
    for asset in &release.assets {
        if !asset.browser_download_url.starts_with(DOWNLOAD)
            || !asset.name.to_ascii_lowercase().contains("enjo")
        {
            continue;
        }
        let Some(captures) = pattern.captures(&asset.name) else { continue };
        let Ok(candidate) = Version::parse(&captures[1]) else { continue };
        if version.as_ref().is_some_and(|known| known != &candidate) {
            return Err("发布安装包版本不一致，请前往最新发布页下载".into());
        }
        version = Some(candidate);
    }
    version.ok_or_else(|| "无法识别发布版本，请前往最新发布页下载".into())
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
    let version = release_version(&release)?;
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

#[cfg(test)]
mod tests {
    use super::*;

    fn release(tag: &str, names: &[&str]) -> Release {
        Release {
            tag_name: tag.into(),
            assets: names.iter().map(|name| Asset {
                name: (*name).into(),
                browser_download_url: format!("{DOWNLOAD}{tag}/{name}"),
                digest: None, size: 1,
            }).collect(),
            draft: false, prerelease: false,
        }
    }

    #[test]
    fn standard_release_tag() {
        for tag in ["v0.0.3", "V0.0.3", "0.0.3", " v0.0.3 "] {
            assert_eq!(release_version(&release(tag, &[])).unwrap(), Version::new(0, 0, 3));
        }
    }

    #[test]
    fn legacy_tag_uses_installer_version_without_downgrading() {
        let version = release_version(&release("v0.01", &["Enjo.Music_0.0.1_x64-setup.exe"])).unwrap();
        assert_eq!(version, Version::new(0, 0, 1));
        assert!(version < Version::new(0, 0, 2));
    }

    #[test]
    fn future_versions_and_architectures() {
        for name in ["Enjo.Music_0.1.0_x64-setup.exe", "Enjo-Music-0.1.0-arm64-setup.exe", "Enjo.Music_0.1.0_x86-setup.exe"] {
            assert_eq!(release_version(&release("latest", &[name])).unwrap(), Version::new(0, 1, 0));
        }
    }

    #[test]
    fn rejects_ambiguous_or_untrusted_fallback() {
        assert!(release_version(&release("v0.01", &[])).is_err());
        assert!(release_version(&release("v0.01", &["Enjo.Music_0.0.1_x64-setup.exe", "Enjo.Music_0.0.2_arm64-setup.exe"])).is_err());
        let mut untrusted = release("v0.01", &["Enjo.Music_0.0.1_x64-setup.exe"]);
        untrusted.assets[0].browser_download_url = "https://example.com/installer.exe".into();
        assert!(release_version(&untrusted).is_err());
    }
}
