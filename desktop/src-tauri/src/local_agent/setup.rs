//! One-click setup of a coding agent for background jobs (the owner's
//! decision, 2026-12-09): `local_agent_background_request { allow: true }`
//! from Settings › Model providers, in this order
//! ([`super::LocalAgentService::background_request`]):
//!
//!   1. **Installed:** its CLI is on the login shell's PATH (looked for
//!      now; no process).
//!   2. **The person's yes**, in the native confirm
//!      ([`super::prompts::background_prompt`]). Nothing of the agent runs
//!      before it: a page can't make the person's CLI start. A no (or no
//!      answer) holds the next ask for that agent back for
//!      [`super::Timing::worker_backoff`]; a setup counts toward the hour's
//!      cap on launches ([`super::starts`]).
//!   3. **Signed in:** the adapter in check mode (`LOCAL_AGENT_CHECK=signin`,
//!      the README in `web/agents/local-agent/workers/`): it starts the CLI
//!      as a job would, asks whether a login is there (Claude Code: the
//!      `initialize` handshake's token source) and answers one line. Within
//!      [`SIGN_IN_WITHIN`].
//!   4. **A test message**, `LOCAL_AGENT_CHECK=turn`: one restricted turn
//!      ("Reply with OK"), no folder of this computer's (an empty scratch
//!      folder, as a background job gets), Native Intelligence's tools only.
//!      Within [`TURN_WITHIN`].
//!
//! The yes is kept only after both checks pass; a failed check returns its
//! sentence and keeps nothing.
//!
//! Each check is a run of the adapter made by the actor exactly as a
//! background job's launch is (its own job folder, fence markers, scratch
//! folder and environment), and ended like one: the fence swept and the
//! logins returned ([`super::fence::end_of_run`]), its folders removed. Its
//! process group is ended whatever happens: stdin closed (the adapter tears
//! down), then SIGTERM, then SIGKILL ([`run`]). The actor knows each running
//! check: switching Local Agents off, removing the agent, or quitting kills
//! its group at once. One the app crashed during is found by its id
//! (`setup-<agent>-<uuid>`) at the next start: swept, its logins returned,
//! its folders removed.

use std::ffi::OsString;
use std::path::PathBuf;
use std::process::Stdio;
use std::sync::Arc;
use std::time::Duration;

use serde_json::Value;
use tokio::io::{AsyncBufReadExt, BufReader};
use tokio::process::Command;

use crate::sidecar::NoConsole;

use super::fence::LoginReturn;
use super::supervisor::{signal_group, Signal};

/// How long the sign-in check may take, the CLI's start included.
pub const SIGN_IN_WITHIN: Duration = Duration::from_secs(30);
/// How long the test message may take.
pub const TURN_WITHIN: Duration = Duration::from_secs(60);
/// After the answer (or the time), how long the adapter gets to tear down
/// once its stdin closes, before its group is sent SIGTERM…
const EXIT_GRACE: Duration = Duration::from_secs(3);
/// …and then SIGKILL.
const KILL_AFTER: Duration = Duration::from_secs(2);
/// The most stdout lines read before the answer (events the adapter wrote).
const MAX_LINES: usize = 10_000;

/// One check of the setup.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Probe {
    SignIn,
    Turn,
}

impl Probe {
    /// `LOCAL_AGENT_CHECK`'s value.
    pub fn env(self) -> &'static str {
        match self {
            Probe::SignIn => "signin",
            Probe::Turn => "turn",
        }
    }

    pub fn within(self) -> Duration {
        match self {
            Probe::SignIn => SIGN_IN_WITHIN,
            Probe::Turn => TURN_WITHIN,
        }
    }
}

/// A check run as the actor made it ([`super::workers::Cmd::ProbePrepare`]).
#[derive(Debug, Clone)]
pub struct ProbeRun {
    pub job_id: String,
    pub program: PathBuf,
    pub args: Vec<OsString>,
    pub cwd: PathBuf,
    pub env: Vec<(String, String)>,
    /// How its logins go back after the sweep.
    pub logins: LoginReturn,
    /// The actor's stop (Local Agents off, the agent removed, the app
    /// quitting): its reason, once set.
    pub stop: Option<tokio::sync::watch::Receiver<Option<String>>>,
}

/// Tests: the checks' outcome without an adapter (`Err` with the adapter's
/// sentence); `None`: the adapter runs after all. None in the app.
pub type FakeProbe = Arc<dyn Fn(Probe, &str) -> Option<Result<(), String>> + Send + Sync>;

/// The adapter's answer in one stdout line: `{"type":"check","ok":true}`,
/// `{"type":"check","ok":false,"message":…}`, or a `fatal` (it couldn't
/// start). Any other line is not an answer.
pub fn answer_in(line: &str) -> Option<Result<(), String>> {
    let v: Value = serde_json::from_str(line.trim()).ok()?;
    let said = |v: &Value| {
        v.get("message")
            .and_then(Value::as_str)
            .map(|m| m.chars().filter(|c| !c.is_control()).take(600).collect::<String>())
            .filter(|m| !m.trim().is_empty())
    };
    match v.get("type").and_then(Value::as_str)? {
        "check" => Some(match v.get("ok").and_then(Value::as_bool) {
            Some(true) => Ok(()),
            _ => Err(said(&v).unwrap_or_else(|| "it gave no reason".into())),
        }),
        "fatal" => Some(Err(said(&v).unwrap_or_else(|| "it could not start".into()))),
        // An adapter from before check mode starts a job instead: don't wait it out.
        "ready" => Some(Err("its adapter in this app is too old to check it".into())),
        _ => None,
    }
}

/// Run one check: its answer within `within`, else a sentence. `started`
/// gets its process (group) id as soon as it runs. The adapter's process
/// group is gone when this returns; at once when the actor stops it.
pub async fn run(run: &ProbeRun, within: Duration, started: impl FnOnce(Option<u32>)) -> Result<(), String> {
    let mut cmd = Command::new(&run.program);
    cmd.no_console();
    cmd.args(&run.args)
        .current_dir(&run.cwd)
        .env_clear()
        .envs(run.env.iter().map(|(k, v)| (k.as_str(), v.as_str())))
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true);
    #[cfg(unix)]
    cmd.process_group(0);
    let mut child = cmd.spawn().map_err(|e| format!("its check could not start ({e})"))?;
    let pid = child.id();
    started(pid);
    let job = run.job_id.clone();
    // Kept open until the answer: its end tells the adapter to tear down.
    let stdin = child.stdin.take();
    if let Some(err) = child.stderr.take() {
        let job = job.clone();
        tokio::spawn(async move {
            let mut lines = BufReader::new(err).lines();
            while let Ok(Some(l)) = lines.next_line().await {
                crate::log_to_file(&format!("[local-agent:{job}] {}", l.chars().take(500).collect::<String>()));
            }
        });
    }
    let stdout = child.stdout.take();
    let read = async move {
        let Some(out) = stdout else {
            return Err("its check had no output".to_string());
        };
        let mut lines = BufReader::new(out).lines();
        for _ in 0..MAX_LINES {
            match lines.next_line().await {
                Ok(Some(line)) => {
                    if let Some(answer) = answer_in(&line) {
                        return answer;
                    }
                }
                _ => break,
            }
        }
        Err("its check ended without an answer".to_string())
    };
    let mut stop = run.stop.clone();
    let stopped = async move {
        let Some(stop) = stop.as_mut() else {
            return std::future::pending::<String>().await;
        };
        loop {
            if let Some(why) = stop.borrow_and_update().clone() {
                return why;
            }
            if stop.changed().await.is_err() {
                return std::future::pending::<String>().await;
            }
        }
    };
    let (answer, cut) = tokio::select! {
        a = tokio::time::timeout(within, read) => (match a {
            Ok(a) => a,
            Err(_) => Err(format!("it didn't answer within {} seconds", within.as_secs())),
        }, false),
        why = stopped => (Err(why), true),
    };
    if cut {
        if let Some(pid) = pid {
            signal_group(pid, Signal::Kill);
        }
        let _ = child.kill().await;
    }
    drop(stdin);
    // The adapter tears down on its stdin's end; then its group is ended.
    if tokio::time::timeout(EXIT_GRACE, child.wait()).await.is_err() {
        if let Some(pid) = pid {
            signal_group(pid, Signal::Term);
        }
        if tokio::time::timeout(KILL_AFTER, child.wait()).await.is_err() {
            if let Some(pid) = pid {
                signal_group(pid, Signal::Kill);
            }
            let _ = child.kill().await;
        }
    }
    // What it started in its group and left behind.
    if let Some(pid) = pid {
        signal_group(pid, Signal::Kill);
    }
    crate::log_to_file(&format!(
        "[local-agent:{job}] setup check: {}",
        match &answer {
            Ok(()) => "passed".to_string(),
            Err(e) => format!("failed ({e})"),
        }
    ));
    answer
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_adapters_answer_is_its_check_or_fatal_line_only() {
        assert_eq!(answer_in(r#"{"type":"check","ok":true,"step":"signin"}"#), Some(Ok(())));
        assert_eq!(
            answer_in(r#"{"type":"check","ok":false,"message":"Claude Code isn't signed in on this Mac."}"#),
            Some(Err("Claude Code isn't signed in on this Mac.".into()))
        );
        assert_eq!(answer_in(r#"{"type":"fatal","message":"nope\u0007"}"#), Some(Err("nope".into())));
        assert_eq!(answer_in(r#"{"type":"check","ok":"yes"}"#), Some(Err("it gave no reason".into())));
        assert_eq!(answer_in(r#"{"type":"event","event":{"kind":"text"}}"#), None);
        assert_eq!(answer_in("not json"), None);
        assert_eq!(
            answer_in(r#"{"type":"ready","port":0}"#),
            Some(Err("its adapter in this app is too old to check it".into()))
        );
    }

    fn sh(script: &str) -> ProbeRun {
        let dir = std::env::temp_dir();
        ProbeRun {
            job_id: "setup-test".into(),
            program: "/bin/sh".into(),
            args: vec!["-c".into(), script.into()],
            cwd: dir.clone(),
            env: vec![("PATH".into(), "/usr/bin:/bin".into())],
            logins: LoginReturn {
                program: "/bin/true".into(),
                args: Vec::new(),
                cwd: dir,
                env: Vec::new(),
            },
            stop: None,
        }
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn a_check_answers_or_runs_out_of_time_and_leaves_nothing_running() {
        let ok = sh(r#"echo '{"type":"event"}'; echo '{"type":"check","ok":true}'; cat >/dev/null"#);
        assert_eq!(run(&ok, Duration::from_secs(5), |_| {}).await, Ok(()));
        let no = sh(r#"echo '{"type":"check","ok":false,"message":"not signed in"}'"#);
        assert_eq!(run(&no, Duration::from_secs(5), |_| {}).await, Err("not signed in".into()));
        let silent = sh("exit 0");
        assert_eq!(
            run(&silent, Duration::from_secs(5), |_| {}).await,
            Err("its check ended without an answer".into())
        );
        // One that never answers and ignores its stdin and SIGTERM: killed.
        let pidfile = std::env::temp_dir().join(format!("ni-setup-{}.pid", std::process::id()));
        let stuck = sh(&format!(
            "trap '' TERM; sleep 30 & echo $! > {}; wait",
            pidfile.display()
        ));
        let started = std::time::Instant::now();
        assert_eq!(
            run(&stuck, Duration::from_millis(300), |_| {}).await,
            Err("it didn't answer within 0 seconds".into())
        );
        assert!(started.elapsed() < Duration::from_secs(8));
        #[cfg(target_os = "macos")]
        {
            let pid: i32 = std::fs::read_to_string(&pidfile).unwrap().trim().parse().unwrap();
            std::thread::sleep(Duration::from_millis(100));
            // SAFETY: signal 0 only asks whether the pid exists.
            let alive = unsafe { libc::kill(pid, 0) } == 0;
            assert!(!alive, "the check's child was left running");
        }
        let _ = std::fs::remove_file(pidfile);
        // Stopped by the actor: at once, its group with it, its reason as the answer.
        let pidfile = std::env::temp_dir().join(format!("ni-setup-stop-{}.pid", std::process::id()));
        let mut held = sh(&format!("sleep 30 & echo $! > {}; wait", pidfile.display()));
        let (stop, stopped) = tokio::sync::watch::channel(None);
        held.stop = Some(stopped);
        let started = std::time::Instant::now();
        let stopper = async {
            tokio::time::sleep(Duration::from_millis(300)).await;
            let _ = stop.send(Some("Local Agents were switched off".to_string()));
        };
        let (got, ()) = tokio::join!(run(&held, Duration::from_secs(30), |_| {}), stopper);
        assert_eq!(got, Err("Local Agents were switched off".into()));
        assert!(started.elapsed() < Duration::from_secs(3), "not waited out");
        #[cfg(target_os = "macos")]
        {
            let pid: i32 = std::fs::read_to_string(&pidfile).unwrap().trim().parse().unwrap();
            std::thread::sleep(Duration::from_millis(100));
            // SAFETY: signal 0 only asks whether the pid exists.
            assert!(unsafe { libc::kill(pid, 0) } != 0, "the stopped check's child was left running");
        }
        let _ = std::fs::remove_file(pidfile);
    }
}
