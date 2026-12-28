use crate::store::SettingsStore;
use crate::AppState;
use serde::Serialize;
use serde_json::{json, Value};
use std::sync::Mutex;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use tauri::State;

const RECORD_KEY: &str = "enjo.usageAgreement";
const WAIT: Duration = Duration::from_secs(10);
fn wait_complete(started: Option<&Instant>) -> bool {
    started.map(|instant| instant.elapsed() >= WAIT).unwrap_or(false)
}

#[derive(Default)]
pub struct UsageAgreementState(pub Mutex<Option<Instant>>);

fn version() -> String {
    let agreement: Value = serde_json::from_str(include_str!("../../src/core/usageAgreement.json"))
        .expect("usage agreement must be valid JSON");
    agreement["version"].as_str().expect("usage agreement version is required").to_string()
}

pub fn has_accepted(settings: &SettingsStore) -> bool {
    settings.get_app_data(RECORD_KEY)
        .map(|record| record["version"].as_str() == Some(version().as_str()) && record["acceptedAt"].as_u64().is_some())
        .unwrap_or(false)
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AgreementStatus {
    accepted: bool,
    version: String,
    remaining_ms: u64,
}

#[tauri::command]
pub fn usage_agreement_status(state: State<'_, AppState>, gate: State<'_, UsageAgreementState>) -> Result<AgreementStatus, String> {
    let accepted = has_accepted(&state.settings);
    let mut started = gate.0.lock().map_err(|_| "无法读取协议等待状态")?;
    let remaining = if accepted { Duration::ZERO } else { WAIT.saturating_sub(started.get_or_insert_with(Instant::now).elapsed()) };
    Ok(AgreementStatus { accepted, version: version(), remaining_ms: remaining.as_millis() as u64 })
}

#[tauri::command]
pub fn usage_agreement_accept(state: State<'_, AppState>, gate: State<'_, UsageAgreementState>, agreement_version: String) -> Result<(), String> {
    if agreement_version != version() { return Err("协议版本已变化，请重新阅读".into()); }
    if has_accepted(&state.settings) { return Ok(()); }
    let started = gate.0.lock().map_err(|_| "无法读取协议等待状态")?;
    if !wait_complete(started.as_ref()) {
        return Err("请阅读协议并等待至少 10 秒".into());
    }
    let accepted_at = SystemTime::now().duration_since(UNIX_EPOCH).map_err(|_| "系统时间无效")?.as_millis() as u64;
    state.settings.set_app_data(RECORD_KEY, json!({ "version": agreement_version, "acceptedAt": accepted_at }))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn agreement_version_and_wait_are_valid() {
        assert!(!version().is_empty());
        assert_eq!(WAIT.as_secs(), 10);
        assert!(WAIT.saturating_sub(Duration::from_secs(9)) > Duration::ZERO);
        assert_eq!(WAIT.saturating_sub(Duration::from_secs(10)), Duration::ZERO);
        assert!(!wait_complete(None));
        let now = Instant::now();
        assert!(!wait_complete(Some(&now)));
        assert!(!wait_complete(now.checked_sub(Duration::from_secs(9)).as_ref()));
        assert!(wait_complete(now.checked_sub(Duration::from_secs(10)).as_ref()));
    }
}
