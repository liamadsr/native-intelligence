//! A server job's model call, answered by the model the person picked on this
//! computer (docs/plans/models-and-jobs.md, phase 4: `local_models_call`).
//!
//! The job stays on Native Intelligence's server: its agent loop, its tools,
//! its data. Only its model calls come here, a few at a time, through the relay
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
//! - **Bounded.** Two calls at a time ([`CALLS_AT_ONCE`]), a request of at
//!   most [`MAX_REQUEST_BYTES`], an answer of at most [`MAX_REPLY_BYTES`],
//!   [`CALL_TIMEOUT`] in all; no proxy and no redirect.
//!
//! - **One model per job** ("Built: local models found for you, one per
//!   job"). A call may name a model (`model`): the server put there the one
//!   the person set the job to, read from their setting, never from the
//!   agent. It goes only to a model server ON THIS COMPUTER the person said
//!   yes to for jobs ([`Ctx::allowed`]: their own yes in a native confirm,
//!   kept in `allowedServers`; the chosen model's server is NOT a yes for
//!   its other models), that lists it as a local model right now: Ollama or
//!   LM Studio on its own port with its maker's process there, or an added
//!   server whose every address is loopback. Never a cloud model, never a
//!   server elsewhere on the network. An allowed Ollama whose signed app is
//!   installed but not running is opened first ([`super::installed::start`];
//!   LM Studio is never opened). A call with no model, or naming the chosen
//!   model, goes to the chosen one exactly as before (0.2.118): no yes for
//!   jobs needed, no check below.
//! - **A usable model.** Before a call to a job's own model (not the chosen
//!   one) the server is asked about the model ([`check_usable`]): it must
//!   call tools, run here (not on its maker's servers), and get at least
//!   [`MIN_CONTEXT`] tokens of context as the call will load it. The window
//!   read is kept ([`known_windows`]) so Settings can show it and the app can
//!   size a conversation's view by it.
//!
//! The code is for both systems, but on Windows the local agent is off:
//! the choice read there is always Native Intelligence's models, so a call
//! is refused with [`ON_RELAY`].

use std::collections::HashMap;
use std::sync::Mutex;
use std::time::Duration;

use serde_json::{Map, Value};

use super::servers::{AddedServer, Flavor};
use super::workers::{LocalServer, ModelChoice};

/// The least context a model must get (the agent on this computer's own
/// floor, web/agents/local-agent/lib/model.ts `MIN_LOCAL_MODEL_CONTEXT`).
pub const MIN_CONTEXT: u32 = 32_768;
/// A window past this counts as this much (the same file's `MAX_LOCAL_MODEL_CONTEXT`).
pub const MAX_CONTEXT: u32 = 2_000_000;
/// Asking the server about a model, at most.
const ASK_TIMEOUT: Duration = Duration::from_secs(5);
/// Loading a large model from disk takes a while.
const LOAD_TIMEOUT: Duration = Duration::from_secs(120);
/// Finding the server and model, starting its app and loading the model, at most.
const PREPARE_TIMEOUT: Duration = Duration::from_secs(180);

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
/// A call names a model that no allowed server on this computer lists now.
pub const NOT_HERE: &str = "the model this job is set to isn't on a model server you allowed on this computer right now (it may have \
                            been removed, or its app closed): pick it again in Settings › Models";
pub const NO_TOOLS: &str = "the model this job is set to can't call tools, so it can't do this job: pick another in Settings › Models";
pub const CLOUD: &str = "the model this job is set to runs on its maker's servers, not on this computer, so it isn't used";
pub const UNKNOWN_CONTEXT: &str = "how much context the model gets on this computer couldn't be read, so it isn't used: in LM Studio, \
                                   load it with a context length of at least 32768; in Ollama, set its context length to at least 32768";
pub const NOT_CHECKED: &str = "the model's server didn't say what the model can do, so it isn't used";
pub const NOT_LOADED: &str = "the model couldn't be loaded on this computer";

/// The window a model gets on this computer, too small for a job.
pub fn too_small(tokens: u32) -> String {
    format!(
        "the model gets only {tokens} tokens of context on this computer and a job needs at least {MIN_CONTEXT}: raise Ollama's \
         context length (its settings, or OLLAMA_CONTEXT_LENGTH=32768), or load it in LM Studio with a longer context"
    )
}

/// Where a call goes: a server checked now (an address, never a name), its
/// kind, its id (`ollama`, `lmstudio`, or an added server's URL) and the model.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Target {
    pub base: String,
    pub kind: Flavor,
    pub server_id: String,
    pub model: String,
}

/// What the actor holds that a call needs: the choice, the servers the
/// person said yes to for jobs, and the servers they added.
#[derive(Debug, Clone)]
pub struct Ctx {
    pub choice: Result<ModelChoice, String>,
    /// [`super::workers`]'s `allowedServers`, as stored.
    pub allowed_servers: Vec<String>,
    pub added: Vec<AddedServer>,
}

impl Ctx {
    /// The person said yes to `id`'s models for jobs, in a native confirm
    /// (`allowedServers`). The chosen model's server is not: the choice
    /// covers the chosen model only, which needs no yes for jobs ([`target`]).
    pub fn allowed(&self, id: &str) -> bool {
        self.allowed_servers.iter().any(|s| s == id)
    }

    /// The model chosen on this computer, if one is.
    fn chosen_model(&self) -> Option<&str> {
        match &self.choice {
            Ok(ModelChoice::Local { model, .. } | ModelChoice::Added { model, .. }) => Some(model.as_str()),
            _ => None,
        }
    }
}

fn flavor(server: LocalServer) -> Flavor {
    match server {
        LocalServer::Ollama => Flavor::Ollama,
        LocalServer::LmStudio => Flavor::Lmstudio,
    }
}

/// The windows read before calls, by (server id, model), for this app run.
static WINDOWS: Mutex<Option<HashMap<(String, String), u32>>> = Mutex::new(None);

fn remember_window(t: &Target, tokens: u32) {
    if let Ok(mut w) = WINDOWS.lock() {
        w.get_or_insert_with(HashMap::new).insert((t.server_id.clone(), t.model.clone()), tokens);
    }
}

/// The windows read so far: (server id, model, tokens).
pub fn known_windows() -> Vec<(String, String, u32)> {
    WINDOWS
        .lock()
        .ok()
        .and_then(|w| w.as_ref().map(|m| m.iter().map(|((s, m), t)| (s.clone(), m.clone(), *t)).collect()))
        .unwrap_or_default()
}

/// How many calls this computer answers at once. Two: a meeting's or a
/// person's call no longer waits minutes behind a background job's. The page
/// decides which calls get the slots (it keeps one for the calls a person is
/// waiting on) and learns the number from the status
/// ([`super::StatusReport::local_model_calls_at_once`]). Whether the two run
/// side by side or one waits inside the model server is that server's
/// setting (Ollama's `OLLAMA_NUM_PARALLEL`, LM Studio's "Max Concurrent
/// Predictions"): a third never reaches it from here.
pub const CALLS_AT_ONCE: usize = 2;
pub static AT_ONCE: tokio::sync::Semaphore = tokio::sync::Semaphore::const_new(CALLS_AT_ONCE);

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
pub async fn endpoint(choice: &Result<ModelChoice, String>) -> Result<Target, String> {
    match choice {
        Err(_) => Err(UNREADABLE_CHOICE.into()),
        Ok(ModelChoice::Relay) => Err(ON_RELAY.into()),
        Ok(ModelChoice::Local { server, model }) => {
            let found = super::workers::detect_all().await;
            if let Err(why) = super::workers::served(&found, *server, model) {
                crate::log_to_file(&format!("[local-agent] a server job's model call was refused: {why}"));
                return Err(MODEL_DOWN.into());
            }
            Ok(Target {
                base: server.base_url().to_string(),
                kind: flavor(*server),
                server_id: server.as_str().into(),
                model: model.clone(),
            })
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
            let (base, kind) = super::workers::added_serves_at(&resolved, model).await.map_err(refused)?;
            Ok(Target {
                base,
                kind,
                server_id: url.clone(),
                model: model.clone(),
            })
        }
    }
}

/// A job's own model (`model`), on a server on this computer the person said
/// yes to that lists it now as a local model. Fixed-port servers first (their
/// maker's process on the port, cloud models dropped), then the added ones
/// whose every address is loopback. An allowed fixed-port server that isn't
/// running, whose maker's app is installed with the model on disk, is opened
/// first and waited for (Ollama only: [`super::installed::can_start`]). The
/// why of a refusal goes to the app log.
pub async fn per_job_target(ctx: &Ctx, model: &str) -> Result<Target, String> {
    super::workers::check_model_id(model).map_err(|_| NOT_HERE.to_string())?;
    let note = |why: String| crate::log_to_file(&format!("[local-agent] a job's model {model}: {why}"));
    let mut down = None;
    for server in LocalServer::ALL {
        if !ctx.allowed(server.as_str()) {
            continue;
        }
        let mut found = super::workers::detect_checked_one(server).await;
        if let Some(refused) = found.refused {
            note(format!("{} isn't used ({refused})", server.name()));
            continue;
        }
        if !found.running {
            if !super::installed::can_start(server) {
                continue;
            }
            let installed = super::installed::scan_here().await;
            let app = installed
                .into_iter()
                .find(|i| i.server == server && i.models.iter().any(|m| m == model))
                .and_then(|i| i.app);
            let Some(app) = app else { continue };
            if let Err(why) = super::installed::start(server, &app).await {
                note(why);
                down = Some(format!("{} isn't running on this computer and couldn't be opened: open it, then try again", server.name()));
                continue;
            }
            found = super::workers::detect_checked_one(server).await;
        }
        if super::workers::served(std::slice::from_ref(&found), server, model).is_ok() {
            return Ok(Target {
                base: server.base_url().into(),
                kind: flavor(server),
                server_id: server.as_str().into(),
                model: model.into(),
            });
        }
    }
    for added in &ctx.added {
        if !ctx.allowed(&added.url) {
            continue;
        }
        let Ok(resolved) = super::workers::resolve_added(&added.url).await else { continue };
        if !resolved.on_this_computer {
            continue;
        }
        if let Ok((base, kind)) = super::workers::added_serves_at(&resolved, model).await {
            return Ok(Target {
                base,
                kind,
                server_id: added.url.clone(),
                model: model.into(),
            });
        }
    }
    Err(down.unwrap_or_else(|| NOT_HERE.into()))
}

fn ask_client() -> Result<reqwest::Client, String> {
    reqwest::Client::builder()
        .no_proxy()
        .redirect(reqwest::redirect::Policy::none())
        .connect_timeout(CONNECT_TIMEOUT)
        .timeout(ASK_TIMEOUT)
        .build()
        .map_err(|e| format!("couldn't make a client: {e}"))
}

/// A whole number of tokens from a server's answer.
fn tokens(v: Option<&Value>) -> Option<u32> {
    v.and_then(Value::as_u64).filter(|n| *n > 0).map(|n| n.min(u64::from(u32::MAX)) as u32)
}

/// Ollama's `num_ctx` from a model's Modelfile parameters (`/api/show` `parameters`).
pub fn modelfile_num_ctx(show: &Value) -> Option<u32> {
    let params = show.get("parameters")?.as_str()?;
    params.lines().find_map(|l| {
        let mut words = l.split_whitespace();
        (words.next() == Some("num_ctx")).then(|| words.next()?.parse::<u32>().ok().filter(|n| *n > 0))?
    })
}

/// What `/api/show` (Ollama) or `/api/v0/models/<id>` (LM Studio) says, as a refusal or nothing.
pub fn refuse_by_info(kind: Flavor, info: &Value) -> Result<(), String> {
    if info.get("remote_host").is_some() || info.get("remote_model").is_some() {
        return Err(CLOUD.into());
    }
    if let Some(caps) = info.get("capabilities").and_then(Value::as_array) {
        let tool = match kind {
            Flavor::Ollama => "tools",
            Flavor::Lmstudio => "tool_use",
        };
        if !caps.iter().any(|c| c.as_str() == Some(tool)) {
            return Err(NO_TOOLS.into());
        }
    }
    Ok(())
}

/// LM Studio's window for a model: as loaded, else (not loaded yet) the most it can get.
pub fn lmstudio_window(info: &Value) -> Option<u32> {
    tokens(info.get("loaded_context_length")).or_else(|| tokens(info.get("max_context_length")))
}

/// The window a model gets, checked: at least [`MIN_CONTEXT`], counted at most [`MAX_CONTEXT`].
pub fn check_window(tokens: Option<u32>) -> Result<u32, String> {
    match tokens {
        None => Err(UNKNOWN_CONTEXT.into()),
        Some(n) if n < MIN_CONTEXT => Err(too_small(n)),
        Some(n) => Ok(n.min(MAX_CONTEXT)),
    }
}

async fn get_json(req: reqwest::RequestBuilder) -> Option<Value> {
    let resp = req.send().await.ok()?;
    if !resp.status().is_success() {
        return None;
    }
    let bytes = resp.bytes().await.ok()?;
    if bytes.len() > MAX_REPLY_BYTES {
        return None;
    }
    serde_json::from_slice(&bytes).ok()
}

/// Ask the server about the model before a call, as the agent on this
/// computer does before its first request (web/agents/local-agent/lib/model.ts
/// `probeLocalModel`): it calls tools, it runs here, and the context it gets
/// as this call will load it (Ollama: loaded with no options, as the call
/// is, then `/api/ps`, else the Modelfile's `num_ctx`; LM Studio: its
/// `loaded_context_length`, else, for a model not loaded yet, its
/// `max_context_length`) is at least [`MIN_CONTEXT`]. Model information
/// and a load only, never a generation. The window, remembered.
pub async fn check_usable(t: &Target) -> Result<u32, String> {
    let client = ask_client()?;
    let origin = t.base.trim_end_matches('/').trim_end_matches("/v1").to_string();
    let window = match t.kind {
        Flavor::Ollama => {
            let show = get_json(client.post(format!("{origin}/api/show")).json(&serde_json::json!({ "model": t.model })))
                .await
                .ok_or(NOT_CHECKED)?;
            refuse_by_info(t.kind, &show)?;
            let load = client
                .post(format!("{origin}/api/generate"))
                .timeout(LOAD_TIMEOUT)
                .json(&serde_json::json!({ "model": t.model, "prompt": "", "stream": false }))
                .send()
                .await;
            if !load.is_ok_and(|r| r.status().is_success()) {
                return Err(NOT_LOADED.into());
            }
            let ps = get_json(client.get(format!("{origin}/api/ps"))).await;
            let loaded = ps
                .as_ref()
                .and_then(|p| p.get("models"))
                .and_then(Value::as_array)
                .and_then(|ms| {
                    ms.iter().find(|m| {
                        m.get("name").and_then(Value::as_str) == Some(t.model.as_str()) || m.get("model").and_then(Value::as_str) == Some(t.model.as_str())
                    })
                })
                .and_then(|m| tokens(m.get("context_length")));
            check_window(loaded.or_else(|| modelfile_num_ctx(&show)))?
        }
        Flavor::Lmstudio => {
            let id: String = url::form_urlencoded::byte_serialize(t.model.as_bytes()).collect();
            let info = get_json(client.get(format!("{origin}/api/v0/models/{id}"))).await.ok_or(NOT_CHECKED)?;
            refuse_by_info(t.kind, &info)?;
            check_window(lmstudio_window(&info))?
        }
    };
    remember_window(t, window);
    Ok(window)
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

/// The model a call names (`model`), if any: the job's own.
fn asked_model(request: &Value) -> Result<Option<String>, String> {
    match request.get("model") {
        None | Some(Value::Null) => Ok(None),
        Some(Value::String(m)) => Ok(Some(m.clone())),
        Some(_) => Err(OTHER_MODEL.into()),
    }
}

/// Where a call goes, and whether it is a job's own model (checked before
/// the call): the chosen model (no model named, or the chosen one named),
/// as in 0.2.118, else the job's own on a server allowed for jobs here.
pub async fn target(ctx: &Ctx, request: &Value) -> Result<(Target, bool), String> {
    match asked_model(request)? {
        None => Ok((endpoint(&ctx.choice).await?, false)),
        Some(m) if Some(m.as_str()) == ctx.chosen_model() => Ok((endpoint(&ctx.choice).await?, false)),
        Some(m) => Ok((per_job_target(ctx, &m).await?, true)),
    }
}

/// The whole call: at most [`CALLS_AT_ONCE`] at a time, to a server and model the person said
/// yes to on this computer (a job's own model checked usable first), and
/// nowhere else.
pub async fn call(ctx: Ctx, request: &Value) -> Result<Value, String> {
    let _turn = tokio::time::timeout(CALL_TIMEOUT, AT_ONCE.acquire())
        .await
        .map_err(|_| "this computer's model is busy with other calls".to_string())?
        .map_err(|_| "this computer's model is busy with other calls".to_string())?;
    let prepared = tokio::time::timeout(PREPARE_TIMEOUT, async {
        let (t, per_job) = target(&ctx, request).await?;
        // The chosen model works as it did: only a job's own model is checked.
        if per_job {
            check_usable(&t).await?;
        }
        Ok::<_, String>(t)
    })
    .await
    .map_err(|_| "the model on this computer took too long to get ready".to_string())??;
    let body = prepare_body(request, &prepared.model)?;
    send(&prepared.base, body).await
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
    /// `job:<model>` is a job's own model: nothing chosen on this computer,
    /// the servers in `NI_LIVE_TRY_ALLOW` (comma-separated ids) allowed, and
    /// the request naming the model as the app's route names it.
    /// With `NI_LIVE_TRY_BASE` and `NI_LIVE_TRY_MODEL` instead (the fake
    /// variant: an unsigned loopback server a real check would refuse) it runs
    /// [`prepare_body`] and [`send`], the same body and POST.
    #[tokio::test]
    #[ignore = "the live try: run by web/scripts/local-model-live-try.ts"]
    async fn live_try() {
        let mut request: Value = serde_json::from_slice(&std::fs::read(std::env::var("NI_LIVE_TRY_REQUEST").unwrap()).unwrap()).unwrap();
        let ctx = |choice: ModelChoice| Ctx {
            choice: Ok(choice),
            allowed_servers: std::env::var("NI_LIVE_TRY_ALLOW").unwrap_or_default().split(',').filter(|s| !s.is_empty()).map(String::from).collect(),
            added: Vec::new(),
        };
        let out = if let Some(m) = std::env::var("NI_LIVE_TRY_CHOICE").ok().and_then(|c| c.strip_prefix("job:").map(String::from)) {
            request["model"] = json!(m);
            let started = std::time::Instant::now();
            let out = call(ctx(ModelChoice::Relay), &request).await;
            eprintln!("[live-try] job's own model {m}: {:?} in {:?}; windows read: {:?}", out.as_ref().map(|_| "answered"), started.elapsed(), known_windows());
            out
        } else if let Ok(choice) = std::env::var("NI_LIVE_TRY_CHOICE") {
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
            call(ctx(choice), &request).await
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

    /// What this computer's detection reports (a real try: never in a normal
    /// run): the servers installed in their standard places with their
    /// models on disk, and the servers answering on their ports, checked.
    #[tokio::test]
    #[ignore = "a real try on this computer"]
    async fn live_detect() {
        for i in super::super::installed::scan_here().await {
            eprintln!(
                "[live-detect] installed {}: app {:?}, command only {}, models on disk {:?}",
                i.server.name(),
                i.app,
                i.command_only,
                i.models
            );
        }
        for d in super::super::workers::detect_all().await {
            eprintln!("[live-detect] answering {} running {} models {:?} refused {:?}", d.server.name(), d.running, d.models, d.refused);
        }
    }

    fn ctx(choice: ModelChoice, allowed: &[&str]) -> Ctx {
        Ctx {
            choice: Ok(choice),
            allowed_servers: allowed.iter().map(|s| s.to_string()).collect(),
            added: Vec::new(),
        }
    }

    #[test]
    fn a_server_is_allowed_for_jobs_only_by_its_own_yes_never_by_the_chosen_model_on_it() {
        let none = ctx(ModelChoice::Relay, &[]);
        assert!(!none.allowed("ollama") && !none.allowed("lmstudio"));
        let yes = ctx(ModelChoice::Relay, &["lmstudio"]);
        assert!(yes.allowed("lmstudio") && !yes.allowed("ollama"));
        // The chosen model's server: its other models still need the yes.
        let chosen = ctx(ModelChoice::Local { server: LocalServer::Ollama, model: "qwen3:8b".into() }, &[]);
        assert!(!chosen.allowed("ollama") && !chosen.allowed("lmstudio"));
        assert!(ctx(ModelChoice::Local { server: LocalServer::Ollama, model: "qwen3:8b".into() }, &["ollama"]).allowed("ollama"));
        let added = ctx(ModelChoice::Added { url: "http://127.0.0.1:8080".into(), model: "m".into() }, &[]);
        assert!(!added.allowed("http://127.0.0.1:8080") && !added.allowed("ollama"));
        let unreadable = Ctx { choice: Err("x".into()), allowed_servers: vec![], added: vec![] };
        assert!(!unreadable.allowed("ollama"));
    }

    #[tokio::test]
    async fn a_jobs_model_on_no_allowed_server_is_refused_before_any_server_is_asked() {
        // Nothing allowed: no port is looked at, no app opened.
        let mut r = req();
        r["model"] = json!("qwen3:8b");
        assert_eq!(target(&ctx(ModelChoice::Relay, &[]), &r).await, Err(NOT_HERE.into()));
        // The chosen model's server alone isn't a yes for another of its models.
        let on_ollama = ctx(ModelChoice::Local { server: LocalServer::Ollama, model: "qwen3:32b".into() }, &[]);
        assert_eq!(target(&on_ollama, &r).await, Err(NOT_HERE.into()));
        r["model"] = json!(" bad id");
        assert_eq!(target(&ctx(ModelChoice::Relay, &["ollama"]), &r).await, Err(NOT_HERE.into()));
        r["model"] = json!(7);
        assert_eq!(target(&ctx(ModelChoice::Relay, &["ollama"]), &r).await, Err(OTHER_MODEL.into()));
        // No model named: the chosen one, as before (here: none, so refused as before).
        assert_eq!(target(&ctx(ModelChoice::Relay, &["ollama"]), &req()).await, Err(ON_RELAY.into()));
    }

    #[test]
    fn a_model_must_call_tools_run_here_and_get_32k() {
        assert_eq!(refuse_by_info(Flavor::Ollama, &json!({ "remote_host": "https://ollama.com" })), Err(CLOUD.into()));
        assert_eq!(refuse_by_info(Flavor::Ollama, &json!({ "remote_model": "gpt-oss:120b" })), Err(CLOUD.into()));
        assert_eq!(refuse_by_info(Flavor::Ollama, &json!({ "capabilities": ["completion"] })), Err(NO_TOOLS.into()));
        assert!(refuse_by_info(Flavor::Ollama, &json!({ "capabilities": ["completion", "tools"] })).is_ok());
        assert_eq!(refuse_by_info(Flavor::Lmstudio, &json!({ "capabilities": ["tools"] })), Err(NO_TOOLS.into()));
        assert!(refuse_by_info(Flavor::Lmstudio, &json!({ "capabilities": ["tool_use"] })).is_ok());
        assert_eq!(check_window(None), Err(UNKNOWN_CONTEXT.into()));
        assert_eq!(check_window(Some(4096)), Err(too_small(4096)));
        assert_eq!(check_window(Some(32_768)), Ok(32_768));
        assert_eq!(check_window(Some(10_000_000)), Ok(MAX_CONTEXT));
        assert_eq!(modelfile_num_ctx(&json!({ "parameters": "stop \"<|end|>\"\nnum_ctx                        65536" })), Some(65_536));
        assert_eq!(modelfile_num_ctx(&json!({ "parameters": "temperature 0.7" })), None);
        // LM Studio: as loaded, else (not loaded yet) the most it can get.
        assert_eq!(lmstudio_window(&json!({ "loaded_context_length": 8192, "max_context_length": 131_072 })), Some(8192));
        assert_eq!(lmstudio_window(&json!({ "state": "not-loaded", "max_context_length": 131_072 })), Some(131_072));
        assert_eq!(lmstudio_window(&json!({ "state": "not-loaded" })), None);
    }

    /// A fake Ollama on loopback answering by path, as many requests as come.
    async fn fake_ollama(show: Value, loaded: Option<u32>) -> String {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        tokio::spawn(async move {
            loop {
                let Ok((mut sock, _)) = listener.accept().await else { return };
                let show = show.clone();
                tokio::spawn(async move {
                    let mut seen = Vec::new();
                    let mut buf = [0u8; 8192];
                    loop {
                        let n = sock.read(&mut buf).await.unwrap_or(0);
                        seen.extend_from_slice(&buf[..n]);
                        let text = String::from_utf8_lossy(&seen).to_string();
                        if let Some(end) = text.find("\r\n\r\n") {
                            let len = text[..end]
                                .lines()
                                .find_map(|l| l.to_ascii_lowercase().strip_prefix("content-length:").map(|v| v.trim().parse::<usize>().unwrap()))
                                .unwrap_or(0);
                            if seen.len() >= end + 4 + len {
                                break;
                            }
                        }
                        if n == 0 {
                            break;
                        }
                    }
                    let text = String::from_utf8_lossy(&seen).to_string();
                    let path = text.split_whitespace().nth(1).unwrap_or("").to_string();
                    let body = match path.as_str() {
                        "/api/show" => show.to_string(),
                        "/api/generate" => json!({ "done": true }).to_string(),
                        "/api/ps" => json!({ "models": loaded.map(|c| vec![json!({ "name": "qwen3:1.7b", "model": "qwen3:1.7b", "context_length": c })]).unwrap_or_default() }).to_string(),
                        "/v1/models" => json!({ "data": [{ "id": "qwen3:1.7b" }] }).to_string(),
                        "/api/version" => json!({ "version": "0.9.0" }).to_string(),
                        "/v1/chat/completions" => json!({ "choices": [{ "message": { "role": "assistant", "content": "Done." } }] }).to_string(),
                        _ => "{}".into(),
                    };
                    let head = format!("HTTP/1.1 200 OK\r\ncontent-type: application/json\r\ncontent-length: {}\r\nconnection: close\r\n\r\n", body.len());
                    let _ = sock.write_all(head.as_bytes()).await;
                    let _ = sock.write_all(body.as_bytes()).await;
                });
            }
        });
        format!("http://{addr}/v1")
    }

    fn ollama_at(base: String) -> Target {
        Target { base, kind: Flavor::Ollama, server_id: "ollama".into(), model: "qwen3:1.7b".into() }
    }

    #[tokio::test]
    async fn the_window_is_what_the_server_gives_the_model_as_the_call_loads_it() {
        let tools = json!({ "capabilities": ["completion", "tools"] });
        let t = ollama_at(fake_ollama(tools.clone(), Some(40_960)).await);
        assert_eq!(check_usable(&t).await, Ok(40_960));
        assert!(known_windows().contains(&(t.server_id.clone(), t.model.clone(), 40_960)), "remembered for Settings");
        // Ollama's default context: refused with what to change.
        assert_eq!(check_usable(&ollama_at(fake_ollama(tools.clone(), Some(4096)).await)).await, Err(too_small(4096)));
        // Not in /api/ps: the Modelfile's num_ctx, else unknown.
        let with_ctx = json!({ "capabilities": ["tools"], "parameters": "num_ctx 65536" });
        assert_eq!(check_usable(&ollama_at(fake_ollama(with_ctx, None).await)).await, Ok(65_536));
        assert_eq!(check_usable(&ollama_at(fake_ollama(tools, None).await)).await, Err(UNKNOWN_CONTEXT.into()));
        // No tools, or a cloud model: refused before any load.
        assert_eq!(check_usable(&ollama_at(fake_ollama(json!({ "capabilities": ["completion"] }), Some(65_536)).await)).await, Err(NO_TOOLS.into()));
        assert_eq!(check_usable(&ollama_at(fake_ollama(json!({ "remote_host": "x" }), Some(65_536)).await)).await, Err(CLOUD.into()));
    }

    #[tokio::test]
    async fn the_chosen_model_is_called_unchecked_as_before_and_only_a_jobs_own_model_is_checked() {
        // An added Ollama on loopback whose model has no tools and Ollama's default 4K context.
        let base = fake_ollama(json!({ "capabilities": ["completion"] }), Some(4096)).await;
        let url = base.trim_end_matches("/v1").to_string();
        let added = vec![AddedServer { url: url.clone(), kind: Flavor::Ollama }];
        let named = |m: &str| {
            let mut r = req();
            r["model"] = json!(m);
            r
        };
        // Chosen there: no model named, or the chosen one named, answers as in 0.2.118 (no check).
        let chosen = Ctx { choice: Ok(ModelChoice::Added { url: url.clone(), model: "qwen3:1.7b".into() }), allowed_servers: vec![], added: added.clone() };
        assert_eq!(call(chosen.clone(), &req()).await.unwrap()["choices"][0]["message"]["content"], "Done.");
        assert!(call(chosen, &named("qwen3:1.7b")).await.is_ok());
        // A job's own model there (another model chosen): needs the server's yes for jobs, then the check.
        let other = |allowed: Vec<String>| Ctx { choice: Ok(ModelChoice::Relay), allowed_servers: allowed, added: added.clone() };
        assert_eq!(call(other(vec![]), &named("qwen3:1.7b")).await, Err(NOT_HERE.into()));
        assert_eq!(call(other(vec![url.clone()]), &named("qwen3:1.7b")).await, Err(NO_TOOLS.into()));
    }

    #[tokio::test]
    async fn a_server_that_says_nothing_of_the_model_is_not_used() {
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = listener.local_addr().unwrap();
        drop(listener);
        assert_eq!(check_usable(&ollama_at(format!("http://{addr}/v1"))).await, Err(NOT_CHECKED.into()));
    }

    #[tokio::test]
    async fn two_calls_at_a_time_and_no_more() {
        let held = AT_ONCE.acquire_many(CALLS_AT_ONCE as u32).await.unwrap();
        assert!(AT_ONCE.try_acquire().is_err());
        drop(held);
        // Free again (another test's call may take a slot for a moment: waited for, not tried once).
        assert!(tokio::time::timeout(CALL_TIMEOUT, AT_ONCE.acquire()).await.is_ok_and(|p| p.is_ok()));
    }
}
