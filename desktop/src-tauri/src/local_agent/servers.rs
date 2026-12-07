//! Model servers the person added by address (docs/plans/models-and-jobs.md,
//! phase 2): an Ollama or LM Studio on this computer on another port, or on
//! another machine of the person's own network.
//!
//! **Only a private address.** A server's URL is `http://<host>[:port]` and
//! nothing else (no credentials, path, query or fragment). Its host is
//! resolved here, and EVERY address it resolves to must be private: RFC 1918
//! (10/8, 172.16/12, 192.168/16), link-local (169.254/16, fe80::/10),
//! loopback (127/8, ::1) or unique-local IPv6 (fc00::/7). A public address,
//! a name that resolves to one, or a redirect anywhere is refused. The
//! connection is pinned to the checked address ([`probe`]), so a name can't
//! answer one address to the check and another to the call, and the
//! launcher gets the address, never the name ([`ResolvedServer::base`]).
//!
//! **Only with the person's yes on this computer.** The web page can ask
//! (`local_models_request_change`), never decide: the native confirm names
//! the server's URL and the model, and only its "Use it" writes model.json
//! ([`super::workers`]). A server added so is marked "Added by you"
//! wherever it is shown.
//!
//! **Only Ollama and LM Studio.** The launcher checks a model's tools and
//! context through the server's own API (`/api/show`, `/api/v0/models`), so
//! a server that is neither can't be checked and is refused, as a model
//! without tools or with a context under 32K is refused today (at its start).
//!
//! **Background jobs: this computer only.** A server job's model calls
//! (phase 4, [`super::model_calls`]) go only to a server on this computer:
//! a fixed-port one Rust checked, or an added one whose every address is
//! loopback ([`ResolvedServer::on_this_computer`]). A server elsewhere on
//! the network could be impersonated on another network (a laptop on a
//! café's Wi-Fi), so it stays for the agent on this computer only.
//!
//! The code is for both systems, but on Windows the local agent is off
//! (`LocalAgentService::spawn`: `enabled` is macOS only): model.json isn't
//! read, no server is looked for or added, a change is refused before any
//! confirm, and a server job's model call finds Native Intelligence's models
//! chosen and is refused.

use std::net::{IpAddr, Ipv4Addr, Ipv6Addr, SocketAddr};
use std::time::Duration;

use serde::{Deserialize, Serialize};

/// At most this many added servers are kept.
pub const MAX_ADDED: usize = 8;
/// A URL as the person typed it, at most.
const MAX_URL: usize = 200;
/// A probe's connect and total timeouts.
const CONNECT_TIMEOUT: Duration = Duration::from_millis(800);
const PROBE_TIMEOUT: Duration = Duration::from_secs(3);
/// A model list, at most.
const MAX_LIST_BYTES: usize = 1 << 20;

pub const NOT_PRIVATE: &str = "only a server on this computer or your own network can be added (a private address)";
pub const BAD_URL: &str = "a server's address is http://<name or address>:<port>, with nothing after it";
pub const REDIRECT: &str = "the server answered with a redirect, which isn't followed";
pub const UNKNOWN_KIND: &str = "only an Ollama or LM Studio server can be added: its models' tools and context can't be checked otherwise";
/// A server job's model call to an added server that isn't on this computer.
pub const ON_YOUR_NETWORK: &str =
    "background jobs can use only a model server on this computer; this one is on your network, so it is kept for the agent on this computer";

/// The two kinds of server the launcher can check (its `LOCAL_AGENT_LOCAL_MODEL_SERVER`).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Flavor {
    Ollama,
    Lmstudio,
}

impl Flavor {
    pub fn as_str(self) -> &'static str {
        match self {
            Flavor::Ollama => "ollama",
            Flavor::Lmstudio => "lmstudio",
        }
    }

    pub fn name(self) -> &'static str {
        match self {
            Flavor::Ollama => "Ollama",
            Flavor::Lmstudio => "LM Studio",
        }
    }
}

/// A server's address, checked for its shape (not yet resolved).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ServerUrl {
    /// `http://<host>:<port>`, the form model.json keeps and the page shows.
    pub url: String,
    /// The host as written (a name, an IPv4 address, or an IPv6 address without brackets).
    pub host: String,
    pub port: u16,
}

/// One added server in model.json's `servers` (`{"url", "kind"}`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct AddedServer {
    pub url: String,
    pub kind: Flavor,
}

impl AddedServer {
    /// A well-formed entry of model.json's raw `servers`; anything else (a hand
    /// edit, a newer build's entry) is none, and is kept as it is.
    pub fn from_stored(v: &serde_json::Value) -> Option<AddedServer> {
        let s: AddedServer = serde_json::from_value(v.clone()).ok()?;
        check_url(&s.url).ok().filter(|u| u.url == s.url).map(|_| s)
    }
}

/// A private-network address: RFC 1918, link-local, loopback, or
/// unique-local IPv6 (an IPv4-mapped IPv6 address by its IPv4 one).
pub fn is_private(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(v4) => private_v4(v4),
        IpAddr::V6(v6) => {
            if let Some(v4) = v6.to_ipv4_mapped() {
                return private_v4(v4);
            }
            let first = v6.segments()[0];
            v6 == Ipv6Addr::LOCALHOST || (first & 0xffc0) == 0xfe80 || (first & 0xfe00) == 0xfc00
        }
    }
}

/// This computer itself: 127/8, ::1, or an IPv4-mapped 127/8.
pub fn is_loopback(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(v4) => v4.octets()[0] == 127,
        IpAddr::V6(v6) => v6 == Ipv6Addr::LOCALHOST || v6.to_ipv4_mapped().is_some_and(|v4| v4.octets()[0] == 127),
    }
}

/// Every address is this computer's (none at all is not).
pub fn all_loopback(addrs: &[IpAddr]) -> bool {
    !addrs.is_empty() && addrs.iter().all(|ip| is_loopback(*ip))
}

fn private_v4(ip: Ipv4Addr) -> bool {
    let [a, b, ..] = ip.octets();
    a == 10 || (a == 172 && (16..=31).contains(&b)) || (a == 192 && b == 168) || (a == 169 && b == 254) || a == 127
}

/// The address's shape: `http://<host>[:port][/]` (an optional trailing
/// `/v1` is taken off, as the servers document their URL with it). No
/// credentials, query or fragment; a port, else 80. Not resolved here.
pub fn check_url(raw: &str) -> Result<ServerUrl, String> {
    let raw = raw.trim();
    if raw.is_empty() || raw.len() > MAX_URL || raw.chars().any(|c| c.is_control() || c.is_whitespace()) {
        return Err(BAD_URL.into());
    }
    let parsed = url::Url::parse(raw).map_err(|_| BAD_URL.to_string())?;
    if parsed.scheme() != "http" {
        return Err(BAD_URL.into());
    }
    if !parsed.username().is_empty() || parsed.password().is_some() {
        return Err("a server's address may not hold a name or password".into());
    }
    if parsed.query().is_some() || parsed.fragment().is_some() {
        return Err(BAD_URL.into());
    }
    let path = parsed.path().trim_end_matches('/');
    if !path.is_empty() && path != "/v1" {
        return Err(BAD_URL.into());
    }
    let host = match parsed.host() {
        Some(url::Host::Domain(d)) => d.to_ascii_lowercase(),
        Some(url::Host::Ipv4(ip)) => ip.to_string(),
        Some(url::Host::Ipv6(ip)) => ip.to_string(),
        None => return Err(BAD_URL.into()),
    };
    let port = parsed.port_or_known_default().ok_or_else(|| BAD_URL.to_string())?;
    let shown = if host.contains(':') { format!("[{host}]") } else { host.clone() };
    Ok(ServerUrl {
        url: format!("http://{shown}:{port}"),
        host,
        port,
    })
}

/// Every address resolved must be private; none at all is an error.
pub fn check_resolved(addrs: &[IpAddr]) -> Result<(), String> {
    if addrs.is_empty() {
        return Err("the server's name doesn't resolve to an address".into());
    }
    if let Some(public) = addrs.iter().find(|ip| !is_private(**ip)) {
        return Err(format!("{NOT_PRIVATE}; it resolves to {public}"));
    }
    Ok(())
}

/// A server whose name resolved to private addresses only, pinned to the first.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ResolvedServer {
    pub url: ServerUrl,
    pub addr: SocketAddr,
    /// Every address the name resolved to is loopback: the server is on this
    /// computer, so a background job's model calls may go to it.
    pub on_this_computer: bool,
}

impl ResolvedServer {
    /// The launcher's base URL: the checked address, never the name.
    pub fn base(&self) -> String {
        match self.addr.ip() {
            IpAddr::V4(ip) => format!("http://{ip}:{}/v1", self.addr.port()),
            IpAddr::V6(ip) => format!("http://[{ip}]:{}/v1", self.addr.port()),
        }
    }
}

/// Resolve the host (an address resolves to itself) and check every answer.
pub async fn resolve_private(url: &ServerUrl) -> Result<ResolvedServer, String> {
    let addrs: Vec<SocketAddr> = match url.host.parse::<IpAddr>() {
        Ok(ip) => vec![SocketAddr::new(ip, url.port)],
        Err(_) => tokio::time::timeout(PROBE_TIMEOUT, tokio::net::lookup_host((url.host.as_str(), url.port)))
            .await
            .map_err(|_| "the server's name took too long to resolve".to_string())?
            .map_err(|_| "the server's name doesn't resolve".to_string())?
            .collect(),
    };
    let ips = addrs.iter().map(SocketAddr::ip).collect::<Vec<_>>();
    check_resolved(&ips)?;
    Ok(ResolvedServer {
        url: url.clone(),
        addr: addrs[0],
        on_this_computer: all_loopback(&ips),
    })
}

/// What a probe found: the kind of server and its chat models.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Probed {
    pub kind: Flavor,
    pub models: Vec<String>,
}

fn client_for(server: &ResolvedServer) -> Result<reqwest::Client, String> {
    let mut b = reqwest::Client::builder()
        .no_proxy()
        .redirect(reqwest::redirect::Policy::none())
        .connect_timeout(CONNECT_TIMEOUT)
        .timeout(PROBE_TIMEOUT);
    // Pinned: the name is connected to on the address that was checked.
    if server.url.host.parse::<IpAddr>().is_err() {
        b = b.resolve(&server.url.host, server.addr);
    }
    b.build().map_err(|e| format!("couldn't make a client: {e}"))
}

async fn get(client: &reqwest::Client, url: String) -> Result<Option<Vec<u8>>, String> {
    let Ok(mut resp) = client.get(url).send().await else {
        return Ok(None);
    };
    if resp.status().is_redirection() {
        return Err(REDIRECT.into());
    }
    if !resp.status().is_success() {
        return Ok(None);
    }
    let mut body = Vec::new();
    loop {
        match resp.chunk().await {
            Ok(Some(chunk)) if body.len() + chunk.len() <= MAX_LIST_BYTES => body.extend_from_slice(&chunk),
            Ok(None) => return Ok(Some(body)),
            Ok(Some(_)) | Err(_) => return Ok(None),
        }
    }
}

/// Ask the server what it is and which models it lists (the OpenAI list,
/// cloud models dropped by their tag). `Err` when it doesn't answer as
/// Ollama or LM Studio, or redirects.
pub async fn probe(server: &ResolvedServer) -> Result<Probed, String> {
    let client = client_for(server)?;
    let origin = server.base();
    let origin = origin.trim_end_matches("/v1");
    let list = get(&client, format!("{origin}/v1/models"))
        .await?
        .ok_or_else(|| format!("nothing answers as a model server at {}", server.url.url))?;
    let models = super::workers::parse_models(&list).ok_or_else(|| format!("{} doesn't list models", server.url.url))?;
    let kind = if get(&client, format!("{origin}/api/version")).await?.is_some() {
        Flavor::Ollama
    } else if get(&client, format!("{origin}/api/v0/models")).await?.is_some() {
        Flavor::Lmstudio
    } else {
        return Err(UNKNOWN_KIND.into());
    };
    let models = models
        .into_iter()
        .filter(|m| !(kind == Flavor::Ollama && (m.ends_with("-cloud") || m.ends_with(":cloud"))))
        .collect();
    Ok(Probed { kind, models })
}

/// Who the confirm names: a fixed-port server Rust found and checked, or an
/// address the person typed (not probed until after the yes, so its kind
/// isn't known yet).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ConfirmFor<'a> {
    Found { kind: Flavor, url: &'a str },
    Added { url: &'a str },
}

/// What a yes sends, said plainly ([`confirm_text`]).
pub const SENDS: &str = "The agent on this computer, and any background job set to this computer's model, will send \
                         what it is working with to this server. That can include your mail, contacts and notes.";
/// An added server: nothing vouches for what answers there.
pub const MAKER_UNCHECKED: &str = "Added by you: its maker could not be checked, so make sure it is a server you run.";
/// An added server: background jobs use it only on this computer.
pub const JOBS_HERE_ONLY: &str = "Background jobs use it only if it is on this computer.";
pub const ONLY_YOU: &str = "The request came from Native Intelligence's settings; only you can say yes here.";

/// The native confirm's title and body: the server's URL and the model, what
/// a yes sends there, and, for an added server, that its maker could not be
/// checked.
pub fn confirm_text(target: ConfirmFor<'_>, model: Option<&str>) -> (String, String) {
    let title = match (model, target) {
        (Some(m), _) => format!("Use {} on this computer?", short(m, 60)),
        (None, ConfirmFor::Added { url }) => format!("Add the model server at {}?", short(url, 80)),
        (None, ConfirmFor::Found { kind, .. }) => format!("Add {}?", kind.name()),
    };
    let mut body = match target {
        ConfirmFor::Found { kind, url } => format!("{} at {url}.", kind.name()),
        ConfirmFor::Added { url } => format!("The model server at {}. {MAKER_UNCHECKED}", short(url, 80)),
    };
    if model.is_some() {
        body.push(' ');
        body.push_str(SENDS);
    } else {
        body.push_str(" Its models will be offered in Settings › Models; nothing is sent to it until one is picked.");
    }
    if matches!(target, ConfirmFor::Added { .. }) {
        body.push(' ');
        body.push_str(JOBS_HERE_ONLY);
    }
    body.push(' ');
    body.push_str(ONLY_YOU);
    (title, body)
}

/// Who the jobs confirm names ([`jobs_confirm_text`]).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum JobsServer {
    /// Ollama or LM Studio on its own port, its maker checked; `opens`: its
    /// app may be opened for a job when it isn't running (Ollama only).
    Found { opens: bool },
    /// An address the person added (loopback, checked now): nothing vouches for what answers there.
    Added,
}

/// The one confirm per model server for jobs: what a yes lets through, and where to.
pub fn jobs_confirm_text(name: &str, url: &str, server: JobsServer) -> (String, String) {
    let name = short(name, 60);
    let mut body = format!(
        "{name} at {}. The background jobs and conversations you set to one of its models will send their text to it: \
         the job's instructions, your messages and what the job reads, which can include your mail, contacts and notes.",
        short(url, 80)
    );
    match server {
        JobsServer::Found { opens } => {
            body.push_str(" It stays on this computer.");
            if opens {
                body.push_str(&format!(" If {name} isn't running, Native Intelligence may open it for a job."));
            }
        }
        JobsServer::Added => {
            body.push(' ');
            body.push_str(MAKER_UNCHECKED);
            body.push(' ');
            body.push_str(JOBS_HERE_ONLY);
        }
    }
    body.push_str(&format!(" Each job's model is picked in Settings › Models. {ONLY_YOU}"));
    (format!("Let Native Intelligence use the models in {name} on this computer?"), body)
}

fn short(s: &str, max: usize) -> String {
    let mut out: String = s.chars().filter(|c| !c.is_control()).take(max).collect();
    if s.chars().count() > max {
        out.push('…');
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn private_addresses_are_rfc1918_link_local_loopback_and_unique_local() {
        for ok in [
            "10.1.2.3",
            "172.16.0.1",
            "172.31.255.255",
            "192.168.1.20",
            "169.254.10.1",
            "127.0.0.1",
            "::1",
            "fe80::1",
            "fd12:3456::1",
            "::ffff:192.168.1.2",
        ] {
            assert!(is_private(ok.parse().unwrap()), "{ok}");
        }
        for bad in ["8.8.8.8", "172.32.0.1", "172.15.0.1", "192.169.0.1", "100.64.0.1", "2001:db8::1", "::ffff:8.8.8.8", "0.0.0.0", "::"] {
            assert!(!is_private(bad.parse().unwrap()), "{bad}");
        }
    }

    #[test]
    fn a_servers_address_is_plain_http_and_nothing_more() {
        let u = check_url("http://Box.local:11434").unwrap();
        assert_eq!((u.url.as_str(), u.host.as_str(), u.port), ("http://box.local:11434", "box.local", 11434));
        assert_eq!(check_url("http://192.168.1.20:1234/v1/").unwrap().url, "http://192.168.1.20:1234");
        assert_eq!(check_url("http://[fd00::5]:11434").unwrap().url, "http://[fd00::5]:11434");
        assert_eq!(check_url("http://10.0.0.2").unwrap().port, 80);
        for bad in [
            "https://10.0.0.2",
            "http://user:pw@10.0.0.2:11434",
            "http://10.0.0.2:11434/api",
            "http://10.0.0.2:11434/?x=1",
            "http://10.0.0.2:11434/#a",
            "file:///etc/passwd",
            "10.0.0.2:11434",
            "",
            "http://10.0.0.2 :1",
        ] {
            assert!(check_url(bad).is_err(), "{bad}");
        }
    }

    #[test]
    fn every_resolved_address_must_be_private() {
        let ips = |v: &[&str]| v.iter().map(|s| s.parse().unwrap()).collect::<Vec<IpAddr>>();
        assert!(check_resolved(&ips(&["192.168.1.20", "fd00::2"])).is_ok());
        assert!(check_resolved(&ips(&["192.168.1.20", "93.184.216.34"])).unwrap_err().contains("93.184.216.34"));
        assert!(check_resolved(&[]).is_err());
    }

    #[tokio::test]
    async fn an_address_resolves_to_itself_and_a_public_one_is_refused() {
        let r = resolve_private(&check_url("http://192.168.1.20:11434").unwrap()).await.unwrap();
        assert_eq!(r.base(), "http://192.168.1.20:11434/v1");
        let v6 = resolve_private(&check_url("http://[fd00::5]:1234").unwrap()).await.unwrap();
        assert_eq!(v6.base(), "http://[fd00::5]:1234/v1");
        assert!(resolve_private(&check_url("http://8.8.8.8:11434").unwrap()).await.unwrap_err().contains("private"));
    }

    #[test]
    fn a_stored_server_reads_only_in_its_own_shape() {
        let ok = serde_json::json!({ "url": "http://192.168.1.20:11434", "kind": "ollama" });
        assert_eq!(AddedServer::from_stored(&ok).unwrap().kind, Flavor::Ollama);
        for bad in [
            serde_json::json!({ "url": "http://192.168.1.20:11434/v1", "kind": "ollama" }),
            serde_json::json!({ "url": "http://192.168.1.20:11434", "kind": "vllm" }),
            serde_json::json!("http://192.168.1.20:11434"),
        ] {
            assert!(AddedServer::from_stored(&bad).is_none(), "{bad}");
        }
    }

    #[test]
    fn the_confirm_says_what_is_sent_and_that_an_added_servers_maker_is_unchecked() {
        let (title, body) = confirm_text(ConfirmFor::Added { url: "http://192.168.1.20:11434" }, Some("qwen3:32b"));
        assert_eq!(title, "Use qwen3:32b on this computer?");
        assert!(body.starts_with("The model server at http://192.168.1.20:11434. Added by you: its maker could not be checked"));
        assert!(body.contains("any background job set to this computer's model, will send what it is working with"));
        assert!(body.contains("mail, contacts and notes"));
        assert!(body.contains(JOBS_HERE_ONLY));
        assert!(body.ends_with("only you can say yes here."));

        let (title, body) = confirm_text(ConfirmFor::Found { kind: Flavor::Ollama, url: "http://127.0.0.1:11434" }, Some("qwen3:32b"));
        assert_eq!(title, "Use qwen3:32b on this computer?");
        assert!(body.starts_with("Ollama at http://127.0.0.1:11434. The agent on this computer"));
        assert!(!body.contains("maker could not be checked") && !body.contains(JOBS_HERE_ONLY));

        let (title, body) = confirm_text(ConfirmFor::Added { url: "http://127.0.0.1:8080" }, None);
        assert_eq!(title, "Add the model server at http://127.0.0.1:8080?");
        assert!(body.contains("maker could not be checked") && body.contains("nothing is sent to it until one is picked"));
        assert!(!body.contains(SENDS));
    }

    #[test]
    fn the_jobs_confirm_names_the_server_and_says_what_is_sent() {
        let (title, body) = jobs_confirm_text("Ollama", "http://127.0.0.1:11434", JobsServer::Found { opens: true });
        assert_eq!(title, "Let Native Intelligence use the models in Ollama on this computer?");
        assert!(body.starts_with("Ollama at http://127.0.0.1:11434. The background jobs and conversations you set"));
        assert!(body.contains("mail, contacts and notes") && body.ends_with("only you can say yes here."));
        assert!(body.contains("It stays on this computer. If Ollama isn't running, Native Intelligence may open it for a job."), "{body}");
        // A server never opened (LM Studio): no such sentence.
        let (_, body) = jobs_confirm_text("LM Studio", "http://127.0.0.1:1234", JobsServer::Found { opens: false });
        assert!(body.contains("It stays on this computer.") && !body.contains("may open it"), "{body}");
    }

    #[test]
    fn the_jobs_confirm_for_an_added_server_says_its_maker_is_unchecked_and_promises_no_more() {
        let (_, body) = jobs_confirm_text("Ollama (added by you)", "http://127.0.0.1:9", JobsServer::Added);
        assert!(body.contains(MAKER_UNCHECKED) && body.contains(JOBS_HERE_ONLY), "{body}");
        assert!(!body.contains("It stays on this computer") && !body.contains("may open it"), "{body}");
        assert!(body.ends_with("only you can say yes here."));
    }

    #[test]
    fn only_loopback_is_this_computer() {
        for here in ["127.0.0.1", "127.8.9.10", "::1", "::ffff:127.0.0.1"] {
            assert!(is_loopback(here.parse().unwrap()), "{here}");
        }
        for away in ["192.168.1.20", "10.0.0.2", "169.254.1.1", "fe80::1", "fd00::5", "::ffff:192.168.1.2", "0.0.0.0", "::"] {
            assert!(!is_loopback(away.parse().unwrap()), "{away}");
        }
        let ips = |v: &[&str]| v.iter().map(|s| s.parse().unwrap()).collect::<Vec<IpAddr>>();
        assert!(all_loopback(&ips(&["127.0.0.1", "::1"])));
        assert!(!all_loopback(&ips(&["127.0.0.1", "192.168.1.20"])), "one address elsewhere is enough");
        assert!(!all_loopback(&[]));
    }

    #[tokio::test]
    async fn a_resolved_server_says_whether_it_is_on_this_computer() {
        assert!(resolve_private(&check_url("http://127.0.0.1:8080").unwrap()).await.unwrap().on_this_computer);
        assert!(resolve_private(&check_url("http://[::1]:8080").unwrap()).await.unwrap().on_this_computer);
        assert!(!resolve_private(&check_url("http://192.168.1.20:11434").unwrap()).await.unwrap().on_this_computer);
    }
}
