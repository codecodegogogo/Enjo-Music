use crate::store::ProxySettings;
use base64::engine::general_purpose::STANDARD as BASE64;
use base64::Engine;
use reqwest::header::{HeaderMap, HeaderName, HeaderValue};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::HashMap;
use std::str::FromStr;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tokio::task::AbortHandle;

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HttpFetchRequest {
    pub id: Option<String>,
    pub url: String,
    pub method: Option<String>,
    pub headers: Option<HashMap<String, Value>>,
    pub body: Option<Value>,
    pub form: Option<HashMap<String, Value>>,
    pub form_data: Option<HashMap<String, Value>>,
    pub timeout: Option<u64>,
    pub follow_redirect: Option<bool>,
    pub binary: Option<bool>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HttpFetchResponse {
    pub status_code: u16,
    pub status_message: String,
    pub headers: HashMap<String, String>,
    pub body_text: String,
    pub raw_base64: String,
    pub final_url: String,
}

struct InFlightEntry {
    gen: u64,
    cancelled: Arc<AtomicBool>,
    abort: Option<AbortHandle>,
}

struct InFlightGuard {
    map: Arc<Mutex<HashMap<String, InFlightEntry>>>,
    id: String,
    gen: u64,
}

impl Drop for InFlightGuard {
    fn drop(&mut self) {
        if let Ok(mut guard) = self.map.lock() {
            if guard.get(&self.id).map(|entry| entry.gen) == Some(self.gen) {
                guard.remove(&self.id);
            }
        }
    }
}

pub struct HttpBridge {
    in_flight: Arc<Mutex<HashMap<String, InFlightEntry>>>,
    next_gen: AtomicU64,
}

impl HttpBridge {
    pub fn new() -> Self {
        Self {
            in_flight: Arc::new(Mutex::new(HashMap::new())),
            next_gen: AtomicU64::new(1),
        }
    }

    fn register_request(&self, id: &str, gen: u64, cancelled: Arc<AtomicBool>) -> InFlightGuard {
        let previous = self.in_flight.lock().unwrap().insert(
            id.to_string(),
            InFlightEntry {
                gen,
                cancelled,
                abort: None,
            },
        );
        if let Some(previous) = previous {
            previous.cancelled.store(true, Ordering::SeqCst);
            if let Some(handle) = previous.abort {
                handle.abort();
            }
        }
        InFlightGuard {
            map: self.in_flight.clone(),
            id: id.to_string(),
            gen,
        }
    }

    fn attach_abort_handle(
        &self,
        id: &str,
        gen: u64,
        cancelled: &AtomicBool,
        handle: AbortHandle,
    ) -> bool {
        let mut in_flight = self.in_flight.lock().unwrap();
        if let Some(entry) = in_flight.get_mut(id).filter(|entry| entry.gen == gen) {
            entry.abort = Some(handle);
            true
        } else {
            cancelled.store(true, Ordering::SeqCst);
            false
        }
    }

    pub fn cancel(&self, id: &str) {
        if let Some(entry) = self.in_flight.lock().unwrap().remove(id) {
            entry.cancelled.store(true, Ordering::SeqCst);
            if let Some(handle) = entry.abort {
                handle.abort();
            }
        }
    }

    pub async fn fetch(
        &self,
        req: HttpFetchRequest,
        proxy: ProxySettings,
    ) -> Result<HttpFetchResponse, String> {
        let req_id = req.id.clone();
        let gen = self.next_gen.fetch_add(1, Ordering::Relaxed);
        let cancelled = Arc::new(AtomicBool::new(false));

        // Register cancellation before spawning so an immediate cancel cannot miss the request.
        let _guard = req_id
            .as_ref()
            .map(|id| self.register_request(id, gen, cancelled.clone()));

        let task_cancelled = cancelled.clone();
        let join = tokio::spawn(async move {
            if task_cancelled.load(Ordering::SeqCst) {
                return Err("CANCELLED".to_string());
            }
            execute_fetch(req, proxy).await
        });

        if let Some(id) = req_id {
            let handle = join.abort_handle();
            if !self.attach_abort_handle(&id, gen, cancelled.as_ref(), handle.clone()) {
                handle.abort();
            }
        }

        let res = join.await;

        match res {
            Ok(inner) => inner,
            Err(join_err) if join_err.is_cancelled() => Err("CANCELLED".to_string()),
            Err(join_err) => Err(format!("HTTP task failed: {}", join_err)),
        }
    }
}

async fn execute_fetch(
    req: HttpFetchRequest,
    proxy: ProxySettings,
) -> Result<HttpFetchResponse, String> {
    let timeout_ms = req.timeout.unwrap_or(15_000).clamp(1_000, 120_000);
    let follow_redirect = req.follow_redirect.unwrap_or(true);

    let mut builder = reqwest::Client::builder()
        .connect_timeout(Duration::from_millis(timeout_ms.min(15_000)))
        .timeout(Duration::from_millis(timeout_ms))
        .cookie_store(false)
        .danger_accept_invalid_certs(false);

    if !follow_redirect {
        builder = builder.redirect(reqwest::redirect::Policy::none());
    }

    if let Some(p) = crate::store::build_reqwest_proxy(&proxy)? {
        builder = builder.proxy(p);
    }

    let client = builder
        .build()
        .map_err(|e| format!("无法创建 HTTP 客户端: {}", e))?;

    let method_str = req
        .method
        .as_deref()
        .unwrap_or("GET")
        .trim()
        .to_ascii_uppercase();
    let method = reqwest::Method::from_str(&method_str)
        .map_err(|e| format!("无效的 HTTP Method {}: {}", method_str, e))?;

    let mut header_map = HeaderMap::new();
    let mut has_ua = false;
    let mut has_content_type = false;

    if let Some(headers) = req.headers {
        for (k, v) in headers {
            let lower = k.to_ascii_lowercase();
            if lower == "host" || lower == "content-length" {
                continue;
            }
            if lower == "user-agent" {
                has_ua = true;
            }
            if lower == "content-type" {
                has_content_type = true;
            }
            let val_str = match v {
                Value::String(s) => s,
                Value::Array(arr) => arr
                    .iter()
                    .filter_map(|x| x.as_str())
                    .collect::<Vec<_>>()
                    .join(", "),
                Value::Null => continue,
                other => other.to_string(),
            };
            if let (Ok(name), Ok(val)) = (
                HeaderName::from_bytes(k.as_bytes()),
                HeaderValue::from_str(&val_str),
            ) {
                header_map.insert(name, val);
            }
        }
    }

    if !has_ua {
        header_map.insert(
            reqwest::header::USER_AGENT,
            HeaderValue::from_static(
                "Mozilla/5.0 (Windows NT 10.0; WOW64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36",
            ),
        );
    }

    let mut req_builder = client.request(method, &req.url).headers(header_map);

    if let Some(form_map) = req.form {
        let pairs: Vec<(String, String)> = form_map
            .into_iter()
            .map(|(k, v)| (k, value_to_param_string(v)))
            .collect();
        req_builder = req_builder.form(&pairs);
    } else if let Some(form_data_map) = req.form_data {
        let mut form = reqwest::multipart::Form::new();
        for (k, v) in form_data_map {
            form = form.text(k, value_to_param_string(v));
        }
        req_builder = req_builder.multipart(form);
    } else if let Some(body) = req.body {
        match body {
            Value::String(s) => {
                req_builder = req_builder.body(s);
            }
            Value::Null => {}
            other => {
                if !has_content_type {
                    req_builder = req_builder.header("Content-Type", "application/json");
                }
                req_builder = req_builder.body(other.to_string());
            }
        }
    }

    let response = req_builder.send().await.map_err(|e| {
        if e.is_timeout() {
            "ETIMEDOUT".to_string()
        } else if e.is_connect() {
            format!("ENOTFOUND: {}", e)
        } else {
            e.to_string()
        }
    })?;

    let status = response.status();
    let final_url = response.url().to_string();
    let mut resp_headers: HashMap<String, String> = HashMap::new();
    for (k, v) in response.headers() {
        if let Ok(s) = v.to_str() {
            let key = k.as_str().to_ascii_lowercase();
            let sep = if key == "set-cookie" { "\n" } else { ", " };
            resp_headers
                .entry(key)
                .and_modify(|existing| {
                    existing.push_str(sep);
                    existing.push_str(s);
                })
                .or_insert_with(|| s.to_string());
        }
    }

    let raw_bytes = response
        .bytes()
        .await
        .map_err(|e| format!("读取响应体失败: {}", e))?;

    let raw_base64 = BASE64.encode(&raw_bytes);
    let body_text = if req.binary.unwrap_or(false) {
        String::new()
    } else {
        String::from_utf8_lossy(&raw_bytes).to_string()
    };

    Ok(HttpFetchResponse {
        status_code: status.as_u16(),
        status_message: status.canonical_reason().unwrap_or("").to_string(),
        headers: resp_headers,
        body_text,
        raw_base64,
        final_url,
    })
}

fn value_to_param_string(v: Value) -> String {
    match v {
        Value::String(s) => s,
        Value::Null => String::new(),
        Value::Number(n) => n.to_string(),
        Value::Bool(b) => b.to_string(),
        other => other.to_string(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn cancel_before_abort_handle_attachment_is_not_lost() {
        let bridge = HttpBridge::new();
        let generation = bridge.next_gen.fetch_add(1, Ordering::Relaxed);
        let cancelled = Arc::new(AtomicBool::new(false));
        let _guard = bridge.register_request("race", generation, cancelled.clone());

        bridge.cancel("race");
        assert!(cancelled.load(Ordering::SeqCst));

        let task = tokio::spawn(std::future::pending::<()>());
        let handle = task.abort_handle();
        assert!(!bridge.attach_abort_handle(
            "race",
            generation,
            cancelled.as_ref(),
            handle.clone(),
        ));
        handle.abort();
        assert!(task.await.unwrap_err().is_cancelled());
    }
}
