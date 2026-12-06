//! A server job's model call, answered by the model the person picked on this
//! computer (docs/plans/models-and-jobs.md, phase 4: `local_models_call`).
//!
//! The job stays on Native Intelligence's server: its agent loop, its tools,
//! its data. Only one model call at a time comes here, through the relay
//! (the page claims it from the app, hands its request to this command, and
//! posts the answer back). This side:
//!
//! - **Only the confirmed server and model.** The request goes to the server
//!   and model in model.json (what the person said yes to on this computer,
//!   [`super::workers`]): a fixed-port Ollama or LM Studio that Rust found and
//!   checked (its maker's signature on macOS), or a server added by address
//!   whose every address is LOOPBACK, checked again now (resolved once and
//!   pinned to the checked address: [`super::servers`]). An added server
//!   elsewhere on the network is refused ([`super::servers::ON_YOUR_NETWORK`]):
//!   on another network the same address can be anyone's, and a job's data
//!   would go to it. The agent on this computer still uses it. A request
//!   that names another model, or carries any address, is refused; Native
//!   Intelligence's models (the relay) are no model to answer with.
//! - **Only the request's own fields.** An allowlist ([`ALLOWED_FIELDS`]):
//!   nothing else in the page's JSON reaches the server. The model is set to
//!   the chosen one and `stream` to false. The POST carries
//!   `content-type: application/json` and nothing else: no key, no cookie, no
//!   header of the app's.
//! - **Bounded.** One call at a time ([`ONE_AT_A_TIME`]), a request of at
//!   most [`MAX_REQUEST_BYTES`], an answer of at most [`MAX_REPLY_BYTES`],
//!   [`CALL_TIMEOUT`] in all; no proxy and no redirect.
//!
//! The code is for both systems, but on Windows the local agent is off:
//! the choice read there is always Native Intelligence's models, so a call
//! is refused with [`ON_RELAY`].

use std::time::Duration;

use serde_json::{Map, Value};

use super::workers::ModelChoice;

/// The request the app hands over, at most (the app's own cap is the same: 4 MiB).
pub const MAX_REQUEST_BYTES: usize = 4 * 1024 * 1024;
/// The model's answer, at most (the app refuses one past 1 MiB too).
pub const MAX_REPLY_BYTES: usize = 1024 * 1024;
/// A call in all: a long generation on a slow computer (the app gives up at 5 minutes).
pub const CALL_TIMEOUT: Duration = Duration::from_secs(290);
const CONNECT_TIMEOUT: Duration = Duration::from_secs(2);

/// What a request may carry to the model server. Anything else is dropped.
pub const ALLOWED_FIELDS: &[&str] = &[
    "messages",
    "tools",
    "tool_choice",
    "temperature",
    "top_p",
    "max_tokens",
    "max_completion_tokens",
    "stop",
    "seed",
    "response_format",
    "presence_penalty",
    "frequency_penalty",
    "parallel_tool_calls",
];

/// Fields that would point the call somewhere: refused outright, never dropped quietly.
const ADDRESS_FIELDS: &[&str] = &["base_url", "baseURL", "baseUrl", "url", "api_base", "endpoint", "host", "server", "headers", "api_key", "apiKey"];

pub const ON_RELAY: &str = "this computer uses Native Intelligence's models, so it has no model of its own to answer with: pick one in \
                            Settings › Models";
pub const UNREADABLE_CHOICE: &str = "this computer's model choice can't be read by this version of the app: pick a model again";
pub const OTHER_MODEL: &str = "the call names a model other than the one picked on this computer, so it isn't sent";
pub const HAS_ADDRESS: &str = "the call names an address or headers of its own, so it isn't sent: it only goes to the server picked here";
pub const TOO_LARGE: &str = "the call is too large to send";
pub const REPLY_TOO_LARGE: &str = "the model's answer was too large";
pub const NOT_JSON: &str = "the model's answer wasn't JSON";
pub const MODEL_DOWN: &str = "the model picked on this computer isn't available right now (is its app running?)";

/// One call at a time on this computer: a local model answers one call at a
/// time anyway, and a second would only wait inside the server.
pub static ONE_AT_A_TIME: tokio::sync::Semaphore = tokio::sync::Semaphore::const_new(1);

/// The body sent to the model server: the request's allowed fields, the
/// chosen model, `stream: false`. `Err` with a sentence when it is refused.
pub fn prepare_body(request: &Value, chosen_model: &str) -> Result<Vec<u8>, String> {
    let Some(obj) = request.as_object() else {
        return Err("the call isn't a request".into());
    };
    if ADDRESS_FIELDS.iter().any(|k| obj.contains_key(*k)) {
        return Err(HAS_ADDRESS.into());
    }
    match obj.get("model") {
        None | Some(Value::Null) => {}
        Some(Value::String(m)) if m == chosen_model => {}
        Some(_) => return Err(OTHER_MODEL.into()),
    }
    if !obj.get("messages").is_some_and(Value::is_array) {
        return Err("the call has no messages".into());
    }
    let mut out = Map::new();
    out.insert("model".into(), Value::String(chosen_model.into()));
    for k in ALLOWED_FIELDS {
        if let Some(v) = obj.get(*k) {
            out.insert((*k).into(), v.clone());
        }
    }
    out.insert("stream".into(), Value::Bool(false));
    let body = serde_json::to_vec(&Value::Object(out)).map_err(|_| "the call couldn't be written".to_string())?;
    if body.len() > MAX_REQUEST_BYTES {
        return Err(TOO_LARGE.into());
    }
    Ok(body)
}

/// The model's answer, read whole: JSON, an object, at most [`MAX_REPLY_BYTES`].
pub fn check_reply(bytes: &[u8]) -> Result<Value, String> {
    if bytes.len() > MAX_REPLY_BYTES {
        return Err(REPLY_TOO_LARGE.into());
    }
    match serde_json::from_slice::<Value>(bytes) {
        Ok(v @ Value::Object(_)) => Ok(v),
        _ => Err(NOT_JSON.into()),
    }
}

/// The chosen model's server base (`http://<address>:<port>/v1`) and its
/// model id, checked now. `Err` with a sentence; the why for the app log
/// goes there.
pub async fn endpoint(choice: &Result<ModelChoice, String>) -> Result<(String, String), String> {
    match choice {
        Err(_) => Err(UNREADABLE_CHOICE.into()),
        Ok(ModelChoice::Relay) => Err(ON_RELAY.into()),
        Ok(ModelChoice::Local { server, model }) => {
            let found = super::workers::detect_all().await;
            if let Err(why) = super::workers::served(&found, *server, model) {
                crate::log_to_file(&format!("[local-agent] a server job's model call was refused: {why}"));
                return Err(MODEL_DOWN.into());
            }
            Ok((server.base_url().to_string(), model.clone()))
        }
        Ok(ModelChoice::Added { url, model }) => {
            let refused = |why: String| {
                crate::log_to_file(&format!("[local-agent] a server job's model call was refused: {why}"));
                MODEL_DOWN.to_string()
            };
            // Resolved once: the loopback check and the call use the same address.
            let resolved = super::workers::resolve_added(url).await.map_err(refused)?;
            if !resolved.on_this_computer {
                crate::log_to_file(&format!("[local-agent] a server job's model call was refused: {url} isn't on this computer"));
                return Err(super::servers::ON_YOUR_NETWORK.into());
            }
            let (base, _) = super::workers::added_serves_at(&resolved, model).await.map_err(refused)?;
            Ok((base, model.clone()))
        }
    }
}

/// POST the body to `<base>/chat/completions` and read the answer whole.
/// `base` is an address Rust checked (never a name), so nothing resolves
/// here. No proxy, no redirect, `content-type` only.
pub async fn send(base: &str, body: Vec<u8>) -> Result<Value, String> {
    let client = reqwest::Client::builder()
        .no_proxy()
        .redirect(reqwest::redirect::Policy::none())
        .connect_timeout(CONNECT_TIMEOUT)
        .timeout(CALL_TIMEOUT)
        .build()
        .map_err(|e| format!("couldn't make a client: {e}"))?;
    let mut resp = client
        .post(format!("{}/chat/completions", base.trim_end_matches('/')))
        .header(reqwest::header::CONTENT_TYPE, "application/json")
        .body(body)
        .send()
        .await
        // No connection in time is the model being down, not a slow answer:
        // Windows keeps retrying a closed port past the connect timeout
        // where macOS refuses at once.
        .map_err(|e| if e.is_timeout() && !e.is_connect() { "the model took too long to answer".to_string() } else { MODEL_DOWN.to_string() })?;
    if resp.status().is_redirection() {
        return Err(super::servers::REDIRECT.into());
    }
    let status = resp.status();
    let mut bytes = Vec::new();
    loop {
        match resp.chunk().await {
            Ok(Some(chunk)) => {
                if bytes.len() + chunk.len() > MAX_REPLY_BYTES {
                    return Err(REPLY_TOO_LARGE.into());
                }
                bytes.extend_from_slice(&chunk);
            }
            Ok(None) => break,
            Err(e) if e.is_timeout() => return Err("the model took too long to answer".into()),
            Err(_) => return Err("the model's answer was cut off".into()),
        }
    }
    if !status.is_success() {
        return Err(format!("the model's server answered {}", status.as_u16()));
    }
    check_reply(&bytes)
}

/// The whole call: one at a time, to the confirmed server and model only.
pub async fn call(choice: Result<ModelChoice, String>, request: &Value) -> Result<Value, String> {
    let _turn = tokio::time::timeout(CALL_TIMEOUT, ONE_AT_A_TIME.acquire())
        .await
        .map_err(|_| "this computer's model is busy with another call".to_string())?
        .map_err(|_| "this computer's model is busy with another call".to_string())?;
    let (base, model) = endpoint(&choice).await?;
    let body = prepare_body(request, &model)?;
    send(&base, body).await
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use tokio::io::{AsyncReadExt, AsyncWriteExt};

    fn req() -> Value {
        json!({ "messages": [{ "role": "user", "content": "What is due?" }], "tools": [], "temperature": 0.2 })
    }

    #[test]
    fn the_body_keeps_only_the_allowed_fields_sets_the_model_and_never_streams() {
        let mut r = req();
        r["stream"] = json!(true);
        r["stream_options"] = json!({ "include_usage": true });
        r["user"] = json!("ana@example.com");
        r["metadata"] = json!({ "workspace": "x" });
        let body: Value = serde_json::from_slice(&prepare_body(&r, "qwen3:32b").unwrap()).unwrap();
        assert_eq!(body["model"], "qwen3:32b");
        assert_eq!(body["stream"], false);
        let keys: Vec<&str> = body.as_object().unwrap().keys().map(String::as_str).collect();
        for k in &keys {
            assert!(*k == "model" || *k == "stream" || ALLOWED_FIELDS.contains(k), "{k} passed through");
        }
        assert!(!keys.contains(&"user") && !keys.contains(&"metadata") && !keys.contains(&"stream_options"));
    }

    #[test]
    fn another_model_or_any_address_is_refused() {
        let mut r = req();
        r["model"] = json!("llama3.1:70b");
        assert_eq!(prepare_body(&r, "qwen3:32b"), Err(OTHER_MODEL.into()));
        r["model"] = json!("qwen3:32b");
        assert!(prepare_body(&r, "qwen3:32b").is_ok());
        for k in ["base_url", "baseURL", "url", "endpoint", "headers", "api_key"] {
            let mut r = req();
            r[k] = json!("http://203.0.113.9:11434/v1");
            assert_eq!(prepare_body(&r, "qwen3:32b"), Err(HAS_ADDRESS.into()), "{k}");
        }
        assert!(prepare_body(&json!("hi"), "qwen3:32b").is_err());
        assert!(prepare_body(&json!({ "prompt": "hi" }), "qwen3:32b").is_err());
    }

    #[test]
    fn a_request_past_4_mib_is_refused() {
        let r = json!({ "messages": [{ "role": "user", "content": "x".repeat(MAX_REQUEST_BYTES) }] });
        assert_eq!(prepare_body(&r, "qwen3:32b"), Err(TOO_LARGE.into()));
    }

    #[test]
    fn the_answer_must_be_a_json_object_within_1_mib() {
        assert!(check_reply(br#"{"choices":[]}"#).is_ok());
        assert_eq!(check_reply(b"[1]"), Err(NOT_JSON.into()));
        assert_eq!(check_reply(b"<html>"), Err(NOT_JSON.into()));
        assert_eq!(check_reply(&vec![b' '; MAX_REPLY_BYTES + 1]), Err(REPLY_TOO_LARGE.into()));
    }

    #[tokio::test]
    async fn no_model_of_its_own_on_the_relay_or_an_unreadable_choice() {
        assert_eq!(endpoint(&Ok(ModelChoice::Relay)).await, Err(ON_RELAY.into()));
        assert_eq!(endpoint(&Err("x".into())).await, Err(UNREADABLE_CHOICE.into()));
    }

    #[tokio::test]
    async fn an_added_server_on_a_public_address_is_refused_before_any_call() {
        let choice = Ok(ModelChoice::Added { url: "http://203.0.113.9:11434".into(), model: "qwen3:32b".into() });
        assert_eq!(endpoint(&choice).await, Err(MODEL_DOWN.into()));
    }

    #[tokio::test]
    async fn an_added_server_on_the_network_is_for_the_agent_here_never_for_a_background_job() {
        for lan in ["http://192.168.1.20:11434", "http://10.0.0.2:1234", "http://[fd00::5]:11434", "http://169.254.3.4:8080"] {
            let choice = Ok(ModelChoice::Added { url: lan.into(), model: "qwen3:32b".into() });
            assert_eq!(endpoint(&choice).await, Err(super::super::servers::ON_YOUR_NETWORK.into()), "{lan}");
        }
    }

    #[tokio::test]
    async fn an_added_server_on_this_computer_passes_the_check_and_is_then_asked() {
        // Loopback, nothing listening: past the "this computer" check, then down.
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        drop(listener);
        let choice = Ok(ModelChoice::Added { url: format!("http://127.0.0.1:{port}"), model: "qwen3:32b".into() });
        assert_eq!(endpoint(&choice).await, Err(MODEL_DOWN.into()));
    }

    /// A fake OpenAI-compatible server on loopback: answers one request and
    /// hands back what it was sent (head and body).
    async fn fake_server(status: &'static str, reply: Vec<u8>) -> (String, tokio::task::JoinHandle<String>) {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        let task = tokio::spawn(async move {
            let (mut sock, _) = listener.accept().await.unwrap();
            let mut seen = Vec::new();
            let mut buf = [0u8; 8192];
            loop {
                let n = sock.read(&mut buf).await.unwrap();
                seen.extend_from_slice(&buf[..n]);
                let text = String::from_utf8_lossy(&seen).to_string();
                if let Some(head_end) = text.find("\r\n\r\n") {
                    let len = text[..head_end]
                        .lines()
                        .find_map(|l| l.to_ascii_lowercase().strip_prefix("content-length:").map(|v| v.trim().parse::<usize>().unwrap()))
                        .unwrap_or(0);
                    if seen.len() >= head_end + 4 + len {
                        break;
                    }
                }
                if n == 0 {
                    break;
                }
            }
            let head = format!("HTTP/1.1 {status}\r\ncontent-type: application/json\r\ncontent-length: {}\r\nconnection: close\r\n\r\n", reply.len());
            sock.write_all(head.as_bytes()).await.unwrap();
            sock.write_all(&reply).await.unwrap();
            String::from_utf8_lossy(&seen).to_string()
        });
        (format!("http://{addr}/v1"), task)
    }

    #[tokio::test]
    async fn one_call_goes_to_the_chosen_server_with_content_type_only_and_comes_back_whole() {
        let answer = br#"{"choices":[{"message":{"role":"assistant","content":"Two things."},"finish_reason":"stop"}],"usage":{"prompt_tokens":9,"completion_tokens":3}}"#.to_vec();
        let (base, seen) = fake_server("200 OK", answer).await;
        let body = prepare_body(&req(), "qwen3:32b").unwrap();
        let out = send(&base, body).await.unwrap();
        assert_eq!(out["choices"][0]["message"]["content"], "Two things.");
        let seen = seen.await.unwrap();
        let head = seen.split("\r\n\r\n").next().unwrap().to_ascii_lowercase();
        assert!(head.starts_with("post /v1/chat/completions http/1.1"));
        assert!(head.contains("content-type: application/json"));
        for banned in ["authorization", "cookie", "x-", "origin"] {
            assert!(!head.lines().any(|l| l.starts_with(banned)), "{banned} was sent: {head}");
        }
        assert!(seen.contains(r#""model":"qwen3:32b""#) && seen.contains(r#""stream":false"#));
    }

    #[tokio::test]
    async fn a_redirect_an_error_or_a_reply_too_large_is_refused() {
        let (base, _) = fake_server("302 Found", b"{}".to_vec()).await;
        assert_eq!(send(&base, b"{}".to_vec()).await, Err(super::super::servers::REDIRECT.into()));
        let (base, _) = fake_server("500 Internal Server Error", b"{}".to_vec()).await;
        assert_eq!(send(&base, b"{}".to_vec()).await, Err("the model's server answered 500".into()));
        let (base, _) = fake_server("200 OK", vec![b' '; MAX_REPLY_BYTES + 10]).await;
        assert_eq!(send(&base, b"{}".to_vec()).await, Err(REPLY_TOO_LARGE.into()));
        let (base, _) = fake_server("200 OK", b"not json".to_vec()).await;
        assert_eq!(send(&base, b"{}".to_vec()).await, Err(NOT_JSON.into()));
    }

    #[tokio::test]
    async fn nothing_listening_is_the_model_being_down() {
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = listener.local_addr().unwrap();
        drop(listener);
        assert_eq!(send(&format!("http://{addr}/v1"), b"{}".to_vec()).await, Err(MODEL_DOWN.into()));
    }

    /// The live try's desktop half (web/scripts/local-model-live-try.ts runs
    /// it; never in a normal run). Reads the request the app's wire code
    /// cleaned from `NI_LIVE_TRY_REQUEST` and writes the model's answer to
    /// `NI_LIVE_TRY_REPLY`. With `NI_LIVE_TRY_CHOICE` (`ollama:<model>`,
    /// `lmstudio:<model>` or `added:<http://host:port>:<model>`) it runs the
    /// whole [`call`]: the server found and checked as a real start does.
    /// With `NI_LIVE_TRY_BASE` and `NI_LIVE_TRY_MODEL` instead (the fake
    /// variant: an unsigned loopback server a real check would refuse) it runs
    /// [`prepare_body`] and [`send`], the same body and POST.
    #[tokio::test]
    #[ignore = "the live try: run by web/scripts/local-model-live-try.ts"]
    async fn live_try() {
        let request: Value = serde_json::from_slice(&std::fs::read(std::env::var("NI_LIVE_TRY_REQUEST").unwrap()).unwrap()).unwrap();
        let out = if let Ok(choice) = std::env::var("NI_LIVE_TRY_CHOICE") {
            let choice = if let Some(m) = choice.strip_prefix("ollama:") {
                ModelChoice::Local { server: super::super::workers::LocalServer::Ollama, model: m.into() }
            } else if let Some(m) = choice.strip_prefix("lmstudio:") {
                ModelChoice::Local { server: super::super::workers::LocalServer::LmStudio, model: m.into() }
            } else if let Some(rest) = choice.strip_prefix("added:") {
                let (url, model) = rest.rsplit_once(':').expect("added:<url>:<model>");
                ModelChoice::Added { url: url.into(), model: model.into() }
            } else {
                panic!("NI_LIVE_TRY_CHOICE is ollama:<model>, lmstudio:<model> or added:<url>:<model>")
            };
            call(Ok(choice), &request).await
        } else {
            let base = std::env::var("NI_LIVE_TRY_BASE").unwrap();
            let host = base.trim_start_matches("http://").split(['/', ':']).next().unwrap().to_string();
            assert_eq!(host, "127.0.0.1", "the fake variant only talks to loopback");
            let body = prepare_body(&request, &std::env::var("NI_LIVE_TRY_MODEL").unwrap());
            match body {
                Ok(body) => send(&base, body).await,
                Err(e) => Err(e),
            }
        };
        let written = match out {
            Ok(reply) => json!({ "reply": reply }),
            Err(reason) => json!({ "reason": reason }),
        };
        std::fs::write(std::env::var("NI_LIVE_TRY_REPLY").unwrap(), serde_json::to_vec(&written).unwrap()).unwrap();
    }

    #[tokio::test]
    async fn one_call_at_a_time() {
        let held = ONE_AT_A_TIME.acquire().await.unwrap();
        assert!(ONE_AT_A_TIME.try_acquire().is_err());
        drop(held);
        assert!(ONE_AT_A_TIME.try_acquire().is_ok());
    }
}
