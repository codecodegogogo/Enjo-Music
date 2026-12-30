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
    clients: Mutex<Option<ClientPool>>,
}

struct ClientPool {
    proxy: ProxySettings,
    following: Option<reqwest::Client>,
    direct: Option<reqwest::Client>,
}

impl HttpBridge {
    pub fn new() -> Self {
        Self {
            in_flight: Arc::new(Mutex::new(HashMap::new())),
            next_gen: AtomicU64::new(1),
            clients: Mutex::new(None),
        }
    }

    fn client_for(
        &self,
        proxy: &ProxySettings,
        follow_redirect: bool,
    ) -> Result<reqwest::Client, String> {
        let mut pool = self.clients.lock().map_err(|_| "网络连接池不可用")?;
        if pool.as_ref().map(|pool| &pool.proxy) != Some(proxy) {
            *pool = Some(ClientPool {
                proxy: proxy.clone(),
                following: None,
                direct: None,
            });
        }
        let pool = pool.as_mut().unwrap();
        let slot = if follow_redirect {
            &mut pool.following
        } else {
            &mut pool.direct
        };
        if let Some(client) = slot {
            return Ok(client.clone());
        }
        let mut builder = reqwest::Client::builder()
            .connect_timeout(Duration::from_secs(15))
            .pool_idle_timeout(Duration::from_secs(90))
            .pool_max_idle_per_host(8)
            .cookie_store(false)
            .danger_accept_invalid_certs(false);
        if !follow_redirect {
            builder = builder.redirect(reqwest::redirect::Policy::none());
        }
        if let Some(proxy) = crate::store::build_reqwest_proxy(proxy)? {
            builder = builder.proxy(proxy);
        }
        let client = builder
            .build()
            .map_err(|e| format!("无法创建 HTTP 客户端: {}", e))?;
        *slot = Some(client.clone());
        Ok(client)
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
        let client = self.client_for(&proxy, req.follow_redirect.unwrap_or(true))?;
        let join = tokio::spawn(async move {
            if task_cancelled.load(Ordering::SeqCst) {
                return Err("CANCELLED".to_string());
            }
            execute_fetch(req, client).await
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
    client: reqwest::Client,
) -> Result<HttpFetchResponse, String> {
    let timeout_ms = req.timeout.unwrap_or(15_000).clamp(1_000, 120_000);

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

    let mut req_builder = client
        .request(method, &req.url)
        .headers(header_map)
        .timeout(Duration::from_millis(timeout_ms));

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
    use std::sync::atomic::AtomicUsize;
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use tokio::sync::Notify;

    fn request(url: String, id: &str) -> HttpFetchRequest {
        HttpFetchRequest {
            id: Some(id.into()),
            url,
            method: None,
            headers: None,
            body: None,
            form: None,
            form_data: None,
            timeout: Some(5000),
            follow_redirect: None,
            binary: None,
        }
    }

    async fn server() -> (
        String,
        Arc<AtomicUsize>,
        Arc<Notify>,
        tokio::task::JoinHandle<()>,
    ) {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = format!("http://{}", listener.local_addr().unwrap());
        let connections = Arc::new(AtomicUsize::new(0));
        let slow = Arc::new(Notify::new());
        let count = connections.clone();
        let signal = slow.clone();
        let task = tokio::spawn(async move {
            while let Ok((mut socket, _)) = listener.accept().await {
                count.fetch_add(1, Ordering::SeqCst);
                let slow = signal.clone();
                tokio::spawn(async move {
                    let mut pending = Vec::new();
                    loop {
                        while !pending.windows(4).any(|w| w == b"\r\n\r\n") {
                            let mut buf = [0u8; 4096];
                            match socket.read(&mut buf).await {
                                Ok(0) | Err(_) => return,
                                Ok(n) => pending.extend_from_slice(&buf[..n]),
                            }
                        }
                        let end = pending.windows(4).position(|w| w == b"\r\n\r\n").unwrap() + 4;
                        let headers = String::from_utf8_lossy(&pending[..end]).to_string();
                        pending.drain(..end);
                        let path = headers
                            .lines()
                            .next()
                            .unwrap()
                            .split_whitespace()
                            .nth(1)
                            .unwrap();
                        if path == "/slow" {
                            slow.notify_one();
                            tokio::time::sleep(Duration::from_millis(1500)).await;
                        }
                        let reply = if path == "/redirect" {
                            "HTTP/1.1 302 Found\r\nLocation: /ok\r\nContent-Length: 0\r\n\r\n"
                        } else {
                            "HTTP/1.1 200 OK\r\nContent-Type: text/plain\r\nContent-Length: 2\r\n\r\nok"
                        };
                        if socket.write_all(reply.as_bytes()).await.is_err() {
                            return;
                        }
                    }
                });
            }
        });
        (url, connections, slow, task)
    }

    #[tokio::test]
    async fn requests_with_different_timeouts_reuse_one_connection() {
        let (url, connections, _, server) = server().await;
        let bridge = HttpBridge::new();
        for (index, timeout) in [1000, 5000, 12000].into_iter().enumerate() {
            let mut req = request(format!("{url}/ok"), &format!("reuse-{index}"));
            req.timeout = Some(timeout);
            let result = bridge.fetch(req, ProxySettings::default()).await.unwrap();
            assert_eq!(result.body_text, "ok");
        }
        assert_eq!(connections.load(Ordering::SeqCst), 1);
        server.abort();
    }

    #[tokio::test]
    async fn redirect_policies_stay_separate_with_pooled_connections() {
        let (url, _, _, server) = server().await;
        let bridge = HttpBridge::new();
        let mut direct = request(format!("{url}/redirect"), "no-redirect");
        direct.follow_redirect = Some(false);
        assert_eq!(
            bridge
                .fetch(direct, ProxySettings::default())
                .await
                .unwrap()
                .status_code,
            302
        );
        let following = request(format!("{url}/redirect"), "redirect");
        let result = bridge
            .fetch(following, ProxySettings::default())
            .await
            .unwrap();
        assert_eq!(result.status_code, 200);
        assert_eq!(result.final_url, format!("{url}/ok"));
        server.abort();
    }

    #[tokio::test]
    async fn cancel_one_request_does_not_cancel_other_pooled_requests() {
        let (url, _, slow, server) = server().await;
        let bridge = Arc::new(HttpBridge::new());
        let background = bridge.clone();
        let req = request(format!("{url}/slow"), "cancel-me");
        let cancelled =
            tokio::spawn(async move { background.fetch(req, ProxySettings::default()).await });
        tokio::time::timeout(Duration::from_secs(3), slow.notified())
            .await
            .unwrap();
        let result = bridge
            .fetch(
                request(format!("{url}/ok"), "keep-playing"),
                ProxySettings::default(),
            )
            .await
            .unwrap();
        assert_eq!(result.body_text, "ok");
        bridge.cancel("cancel-me");
        assert_eq!(cancelled.await.unwrap().unwrap_err(), "CANCELLED");
        assert_eq!(
            bridge
                .fetch(
                    request(format!("{url}/ok"), "next"),
                    ProxySettings::default()
                )
                .await
                .unwrap()
                .body_text,
            "ok"
        );
        server.abort();
    }

    #[tokio::test]
    async fn pooled_client_still_honors_each_requests_timeout() {
        let (url, _, _, server) = server().await;
        let bridge = HttpBridge::new();
        bridge
            .fetch(
                request(format!("{url}/ok"), "warm"),
                ProxySettings::default(),
            )
            .await
            .unwrap();
        let mut short = request(format!("{url}/slow"), "timeout");
        short.timeout = Some(1000);
        assert!(bridge
            .fetch(short, ProxySettings::default())
            .await
            .unwrap_err()
            .contains("ETIMEDOUT"));
        server.abort();
    }

    #[tokio::test]
    async fn changing_proxy_routes_new_requests_to_the_new_proxy() {
        let (first_url, first_count, _, first_server) = server().await;
        let (next_url, next_count, _, next_server) = server().await;
        let first_port = reqwest::Url::parse(&first_url).unwrap().port().unwrap();
        let next_port = reqwest::Url::parse(&next_url).unwrap().port().unwrap();
        let bridge = HttpBridge::new();
        let mut proxy = ProxySettings {
            enable: true,
            port: first_port,
            ..ProxySettings::default()
        };
        bridge
            .fetch(
                request("http://enjo-test.invalid/ok".into(), "first-proxy"),
                proxy.clone(),
            )
            .await
            .unwrap();
        proxy.port = next_port;
        bridge
            .fetch(
                request("http://enjo-test.invalid/ok".into(), "next-proxy"),
                proxy,
            )
            .await
            .unwrap();
        assert_eq!(first_count.load(Ordering::SeqCst), 1);
        assert_eq!(next_count.load(Ordering::SeqCst), 1);
        first_server.abort();
        next_server.abort();
    }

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
