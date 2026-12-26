use std::fs;
use std::path::{Path, PathBuf};
use tauri::{AppHandle, Manager};

#[derive(Debug, Clone)]
pub struct AppPaths {
    pub data_dir: PathBuf,
    pub db_path: PathBuf,
    pub user_api_path: PathBuf,
    pub default_download_dir: PathBuf,
    pub legacy_lx_dir: Option<PathBuf>,
}

impl AppPaths {
    pub fn init(app: &AppHandle) -> Result<Self, String> {
        let isolated_data_dir = if cfg!(debug_assertions) {
            std::env::var_os("ENJO_MUSIC_DATA_DIR").map(PathBuf::from)
        } else {
            None
        };
        let data_dir = match &isolated_data_dir {
            Some(path) => path.clone(),
            None => Self::resolve_data_dir(app)?,
        };
        fs::create_dir_all(&data_dir)
            .map_err(|e| format!("Failed to create data directory {:?}: {}", data_dir, e))?;

        let db_path = data_dir.join("lx.data.db");
        let user_api_path = data_dir.join("user_api.json");

        let default_download_dir = if isolated_data_dir.is_some() {
            data_dir.join("Downloads")
        } else {
            app.path()
                .download_dir()
                .unwrap_or_else(|_| data_dir.join("Downloads"))
                .join("Enjo Music")
        };

        let legacy_lx_dir = if isolated_data_dir.is_some() {
            None
        } else {
            Self::detect_legacy_lx_dir()
        };

        Ok(Self {
            data_dir,
            db_path,
            user_api_path,
            default_download_dir,
            legacy_lx_dir,
        })
    }

    fn resolve_data_dir(app: &AppHandle) -> Result<PathBuf, String> {
        // Portable mode check (compatible with official LX Music Windows portable layout)
        if let Ok(exe_path) = std::env::current_exe() {
            if let Some(exe_dir) = exe_path.parent() {
                let portable_dir = exe_dir.join("portable");
                if portable_dir.is_dir() {
                    return Ok(portable_dir.join("userData").join("LxDatas"));
                }
            }
        }

        let base = app
            .path()
            .app_data_dir()
            .map_err(|e| format!("Failed to resolve app_data_dir: {}", e))?;
        Ok(base.join("LxDatas"))
    }

    fn detect_legacy_lx_dir() -> Option<PathBuf> {
        #[cfg(target_os = "windows")]
        {
            if let Ok(appdata) = std::env::var("APPDATA") {
                let candidate = Path::new(&appdata)
                    .join("lx-music-desktop")
                    .join("LxDatas");
                if candidate.is_dir() {
                    return Some(candidate);
                }
            }
        }
        #[cfg(not(target_os = "windows"))]
        {
            if let Ok(home) = std::env::var("HOME") {
                let linux_candidate = Path::new(&home)
                    .join(".config")
                    .join("lx-music-desktop")
                    .join("LxDatas");
                if linux_candidate.is_dir() {
                    return Some(linux_candidate);
                }
                let mac_candidate = Path::new(&home)
                    .join("Library")
                    .join("Application Support")
                    .join("lx-music-desktop")
                    .join("LxDatas");
                if mac_candidate.is_dir() {
                    return Some(mac_candidate);
                }
            }
        }
        None
    }
}
