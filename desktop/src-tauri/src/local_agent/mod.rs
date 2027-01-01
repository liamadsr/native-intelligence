//! Local agents: our own eve agent running on the person's Mac, in one
//! folder they granted, driven by Rust over stdio (web
//! docs/plans/local-agents.md; the L0 contract's §1 protocol and §4 desktop,
//! and the L1 contract's section C).
//!
//! A standalone service, deliberately NOT a Local Module: those speak binary
//! protocol-v1 frames to download-verified sidecars, while the launcher here
//! is `node launcher.mjs` (the agent bundled in the app, on a pinned Node
//! downloaded on first use: [`runtime`]; [`config`] has dev.json's
//! alternative) speaking JSON lines. It reuses the modules' pieces
//! instead: stderr → `log_to_file`, `kill_on_drop`, the reap shape, and the
//! TTS service's wiring (`app.manage`, one actor task on Tauri's runtime,
//! shutdown at exit).
//!
//! The invariants this file keeps (plan §1):
//! - **Grants come only from the native folder dialog** Rust draws
//!   ([`commands::local_agent_pick_folder`], no path argument); the webview
//!   runs code our server sends, so it may ask for the picker and nothing
//!   more. [`folder`] refuses folders that are far too wide. A grant's mode
//!   comes only from the native confirm the picker shows for a git repo root
//!   ("Allow changes" / "Read only"); any other folder is read-only.
//! - **Jobs name a grant id, never a path.** Start and resume take the folder
//!   from the grant and re-check it (fresh realpath, same rules) every time.
//!   A job runs in at most its grant's mode.
//! - **Edit jobs never touch the person's checkout** ([`git`]): Rust makes a
//!   worktree under `~/.dial8/worktrees/<jobId>` on a new `dial8/…` branch,
//!   the launcher's folder is that worktree, and when the agent finishes,
//!   Rust commits there with hooks off. Nothing is pushed unless the person
//!   says yes to the native push prompt, and then only that branch
//!   ([`push`]).
//! - **An edit job's base is a local branch Rust checks** (environments plan
//!   §5): a start may name one (`baseBranch`), and Rust resolves only
//!   `refs/heads/<name>` to a sha ([`git::Git::resolve_base`]); the new
//!   worktree starts from that sha. Only a new edit job's worktree uses it:
//!   a read job drops it, and a job Rust has a record of keeps its worktree
//!   and its base without resolving the name again (rebuilt from the commit
//!   it started from if the person deleted both the worktree and the
//!   branch). The push prompt names it, the pull request goes to it rather
//!   than the remote's default branch, and a push is refused unasked when
//!   the remote has no such branch.
//! - **A push prompt says what the push sends** ([`push::what_it_sends`]):
//!   the commit, and any earlier commits the remote lacks (from the base
//!   branch or the checkout), since a push takes them all along.
//! - **Questions are asked natively** ([`prompts`], teammate C3): the
//!   launcher's `prompt` lines (a push; one more path to read, as fence
//!   grants are read-only) become a system alert Rust draws, never the
//!   webview, and each is answered exactly once with
//!   `prompt_answer`. Refused without asking: anything while local agents
//!   are off or the job is stopping, a second question while one is open,
//!   and anything its kind's checks refuse. Deny is the alert's default
//!   button, and just before the launcher's deadline (`timeoutMs`, else 5
//!   minutes) the alert closes and the answer is no; a later click never
//!   acts. A push asked while `finish`'s commit is pending commits as soon
//!   as no other tool call of the turn is running (the push tool itself
//!   waits on the answer, so the turn can't end).
//! - **No launch is silent or unbounded** ([`starts`], security review
//!   2026-10-31 P1-1): every start and resume comes from the webview, so
//!   none is the person's click. A job's first launch puts up a native
//!   banner (the folder, and that a cloud agent or a loop started it), at
//!   most [`starts::MAX_REMOTE_STARTS_PER_HOUR`] jobs start in any hour
//!   (kept in state.json), and a worker's launches run only after the
//!   person's yes in a native confirm, start and resume alike, each yes
//!   lasting an hour. The per-agent tick in the menu bar that a
//!   worker also needed was removed on the owner's
//!   decision of 2026-12-09: every coding agent the bundle's registry lists
//!   and this computer has installed is available. What consent remains is
//!   native and per use: the confirm before an agent first works in a
//!   folder (then remembered for that folder and agent), the confirm before
//!   it runs background jobs unattended (after checks that it is installed
//!   and signed in, and kept only if it answers a test message:
//!   [`setup`]), the hourly start cap, and turning agents off. Removing
//!   an agent in Settings › Model providers, or turning agents off on this Mac,
//!   takes its yeses back and stops its jobs. A page can ask for any of it,
//!   but nothing it asks runs a coding agent without one of those clicks.
//! - **The model URL is Rust's**: built from the app's own API origin
//!   ([`config::model_base_url`]); the webview passes only the server's
//!   per-session token.
//! - **The launcher's environment is built from scratch** (`env_clear`;
//!   [`config::launcher_env`]): nothing of the app's own env reaches it.
//! - **Jobs survive a webview reload**: nothing here hooks `on_page_load` or
//!   a webview's `Destroyed`. A reloaded page rebuilds from
//!   `local_agent_events` (the per-job [`ring`]).
//! - **Nothing outlives the app**: at exit (`ExitRequested`, and `Exit`,
//!   the only event a Cmd+Q produces) every job gets `stop` and stdin EOF;
//!   the launcher's own shutdown takes ~2.0 s at most, and at 2.6 s whatever
//!   is left is killed (its whole process group); all are marked and SAVED
//!   `interrupted` (resumable), inside 3 s. A job a crash left live is
//!   marked `interrupted` at the next launch.
//!
//! Commands ([`commands`]; args camelCase on the web side, Tauri's default):
//! - `local_agent_device` → `{ deviceId, name, platform, appVersion }`;
//! - `local_agent_status` → grants `{ id, path, label, mode, isGit, addedAt }`
//!   and jobs (with `mode`, `runId`, `branch`, `commit`), and `baseBranch:
//!   true` (this app takes a start's `baseBranch`);
//! - `local_agent_pick_folder` → the grant or null;
//!   `local_agent_remove_grant { grantId }`;
//! - `local_agent_start { grantId, request, jobId?, mode?, modelToken?,
//!   resume?: { eveSessionId, streamIndex }, worker?, localModel?,
//!   baseBranch?, model?, effort? }` → `{ jobId, runId }` (`worker`,
//!   `localModel`, and `model` / `effort` for a worker (721): [`workers`];
//!   `baseBranch`: a local branch for a new edit job to start from, [`git`]);
//! - `local_agent_resume { jobId, modelToken? }` → `{ jobId, runId }`;
//! - `local_agent_set_model_token { jobId, modelToken }`;
//! - `local_agent_send { jobId, text, policy: "steer"|"queue" }`,
//!   `local_agent_stop { jobId }`;
//! - `local_agent_events { jobId, sinceSeq } → [{ seq, runId, event }]`
//!   (exclusive: `seq > sinceSeq`; `sinceSeq: 0` is the whole ring).
//!
//! Event `local-agent://event` `{ jobId, seq, runId, event }`: `event` is the
//! launcher's `NormalizedEvent` as it sent it; an edit job's
//! `{ kind: "branch", branch, commit, filesChanged, insertions, deletions }`
//! after each commit (Rust's own, next `seq`); a native prompt's `{ kind:
//! "prompt", id, prompt: "push" | "fence", state: "asking" | "allowed" |
//! "denied" | "refused" | "expired", why? }` (so the chat can say it is waiting for
//! the person on their Mac; `why`, not `reason`, which marks an exit); after an allowed push, `{ kind: "pull_request",
//! ok, branch, remote, … }` ([`push::PushOutcome::event`]); or, when the
//! process exits,
//! `{ kind: "status", status, reason }` (the `reason` marks a process exit):
//! - after `local_agent_stop`: `cancelled` (the session is kept: resumable);
//! - the app quit: `interrupted`;
//! - the process went away on its own mid-job: `interrupted` (`failed` if it
//!   never reported a session, so there is nothing to resume); after a
//!   `fatal` line: `failed` with its message; after the job had ended
//!   (`completed`, say): that status again.
//!
//! Resume works on any job without a process that has a `sessionId`
//! (`cancelled`, `interrupted`, `completed`, `waiting`, `failed`). It answers
//! once the new launcher reports its session (or after 20 s, still starting),
//! and fails with a clear error when the launcher can't take the job's lock
//! because a leftover launcher still runs it (the job keeps its old status).
//! At most [`MAX_RUNNING`] launchers run (or are being prepared) at once.
//!
//! **Parking.** `finish` ends a turn, not the session, so an idle launcher
//! (`waiting`, no turn open, no commit pending) would hold a slot and ~400 MB
//! for ever. Two things park it: a start or resume that finds all slots taken
//! parks the least recently active idle job (a running one never), and any
//! job idle for [`Timing::idle_park_after`] (10 minutes) is parked. Parking
//! is a stop that keeps the job `waiting` with its session: its exit event is
//! `{ kind: "status", status: "waiting", reason: "parked" }`, and
//! `local_agent_status` shows it as `{ status: "waiting", live: false,
//! parked: true, sessionId, streamIndex }`. A resume (or a start under its
//! id) brings it back on the same session; a relaunch of the app leaves it
//! `waiting`, not `interrupted`. While a parked launcher shuts down (≤ 2 s)
//! it no longer counts toward the cap.
//!
//! **The command log** (plan §1, invariant 6): every tool call the agent
//! makes and everything Rust runs for a job (its worktree, commits, the push,
//! `gh`, the server's pull request), every prompt and answer, and each run's
//! start and end, appended with a timestamp to an owner-only file per job
//! ([`cmdlog`]).
//!
//! **The tray and the off switch** (plan §1, invariant 6). The actor
//! publishes a [`TrayView`] whenever it changes: the jobs with a launcher
//! (and starts being prepared), and whether local agents are off. The tray
//! draws what matters now: each working or asking job, with a Stop ("Claude
//! Code is working in <folder>"), "Turn On Agents on This Mac" while they are
//! off, and "Turn Off" while the hour's starts are used up; the app's own menu
//! has the switch whenever a folder is shared. While a turn runs, the menu bar
//! title says so too (plan §5). Turning it off is native only (no
//! command; the webview runs code our server sends): it stops every job
//! (`cancelled`, resumable), refuses starts, resumes and new folders, and
//! `local_agent_status` says `available: false` with [`OFF`], so the
//! relay stops heartbeating and the server sees the Mac as offline. It is
//! kept in state.json. Nothing is published once the app is quitting: the
//! menu is drawn on the main thread, which quitting holds.
//!
//! Threads: the command handlers (they also run git for a new edit job's
//! worktree, so a big checkout never holds the actor up); one actor task
//! ([`Actor`]) that owns the state, the rings and the job handles (no
//! locks); four tasks per running launcher ([`supervisor`]); one task per
//! commit. Channels: commands → actor (`Cmd`, unbounded); launchers and
//! commits → actor (`JobMsg`, bounded: backpressure into the pipe).

mod cmdlog;
pub mod commands;
mod config;
mod device;
mod fence;
pub(crate) mod model_calls;
mod folder;
mod git;
pub(crate) mod installed;
mod pr_text;
mod prompts;
mod protocol;
mod push;
mod ring;
pub(crate) mod runtime;
mod starts;
mod state;
mod supervisor;
// End-to-end against POSIX sh stand-ins; the local agent is macOS-only so far.
#[cfg(all(test, unix))]
mod tests;
pub(crate) mod servers;
mod setup;
pub(crate) mod workers;
mod workspace_tools;

use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::Duration;

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tauri::{AppHandle, Emitter, Manager};
use tokio::sync::mpsc::error::TrySendError;
use tokio::sync::{mpsc, oneshot, OnceCell};
use tokio::time::Instant;

use cmdlog::{CommandLog, Who};
use config::{LaunchConfig, LaunchEnv, Resolver};
pub use device::DeviceInfo;
use git::{CommitInfo, Git, Worktree};
use prompts::{Access, FenceAsk, FenceRules, NativePrompt, PushAsk};
use protocol::{prompt_answer_line, resume_line, send_line, start_line, token_line, Inbound, Policy, PromptKind};
use push::{PushCtx, PushOutcome, PushPlan};
use ring::{Entry, Ring, RING_CAP};
pub use git::JobDiff;
pub use runtime::RuntimeStatus;
use runtime::{Runtime, RuntimeSpec};
use starts::StartWindow;
use state::{create_private_dir, now_stamp, Grant, GrantMode, Job, JobStatus, PushMarker, StateFile};
use supervisor::{ExitInfo, Handle, JobEvent, JobMsg, SpawnSpec};

pub const EVENT: &str = "local-agent://event";
/// Launchers running at once (contract §4).
pub const MAX_RUNNING: usize = 3;
/// Longest request or message, in bytes.
const MAX_TEXT_BYTES: usize = 16 * 1024;
/// Longest model relay token, in bytes (l1-contract C3).
const MAX_TOKEN_BYTES: usize = 2 * 1024;
/// Shortest one: the launcher's own `MODEL_TOKEN` rule, so a token Rust
/// accepts is never silently dropped there.
const MIN_TOKEN_BYTES: usize = 16;
/// A start or resume without a model relay token, where one is required.
const NEEDS_TOKEN: &str = "local agents need a session from Native Intelligence";
/// Everything refused while the person has local agents turned off.
pub const OFF: &str = "agents are turned off on this Mac (turn them on from the Native Intelligence icon in the menu bar)";
/// Longest eve session id `resume` may name.
const MAX_SESSION_ID: usize = 256;
/// Largest single event kept and emitted. The launcher truncates tool input
/// to 2 KB and output to 4 KB, so this only catches a broken launcher.
const MAX_EVENT_BYTES: usize = 64 * 1024;
/// Event kinds only Rust writes: `branch` (a commit landed), `pull_request`
/// (a push's outcome) and `prompt` (a prompt asked and answered). The
/// launcher and the coding agents' adapter never send them (they ask with a
/// `prompt` LINE, not an event); one that arrives as an event is dropped.
const RUST_OWN_KINDS: &[&str] = &["branch", "pull_request", "prompt"];
/// Rings kept for jobs without a process (each up to [`RING_CAP`] events).
const MAX_RINGS: usize = 20;
/// Launcher messages queued toward the actor.
const JOB_MSG_CAPACITY: usize = 1024;
/// Everything `ExitRequested` waits for, at most.
const EXIT_TIMEOUT: Duration = Duration::from_secs(3);

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EventPayload {
    pub job_id: String,
    pub seq: u64,
    /// The launcher process the event belongs to (l1-contract C6).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub run_id: Option<String>,
    pub event: Value,
}

/// Where events go: the webviews in the app, a recorder in tests.
pub(crate) trait Host: Send + Sync + 'static {
    fn emit(&self, payload: &EventPayload);
    /// What the tray shows changed.
    fn tray(&self, _view: &TrayView) {}
    /// Ask the person, natively (invariant 5), for at most `timeout` (then
    /// the alert closes). `answer` gets true only for the allow button;
    /// dropping it is a no. `job`: the job it is about, so its row in the
    /// menu bar can bring the question to the front ([`prompts::bring_forward`]).
    fn ask(&self, job: Option<&str>, prompt: &NativePrompt, timeout: Duration, answer: oneshot::Sender<bool>);
    /// Tell the person, natively, what needs no answer: a launch a cloud
    /// agent or a loop started, the hour's cap reached ([`starts`]).
    fn notify(&self, _title: &str, _body: &str) {}
}

struct AppHost {
    app: AppHandle,
    /// The one thread that draws the tray's views, in order.
    tray: std::sync::mpsc::Sender<TrayView>,
}

impl AppHost {
    fn new(app: AppHandle) -> Self {
        let drawer = app.clone();
        let tray = latest_worker("ni-local-agent-tray", move |view| {
            crate::tray::set_local_agents(&drawer, view)
        });
        AppHost { app, tray }
    }
}

impl Host for AppHost {
    fn emit(&self, payload: &EventPayload) {
        let _ = self.app.emit(EVENT, payload);
    }

    /// Off the actor (drawing a menu waits on the main thread), and on one
    /// thread, so views are drawn in the order published: a stale "Working
    /// in X" never lands after a newer view.
    fn tray(&self, view: &TrayView) {
        let _ = self.tray.send(view.clone());
    }

    /// A `CFUserNotification` ([`prompts::show_alert`]): drawn by
    /// macOS, not the webview, on a thread of its own. It closes itself a
    /// little after `timeout`, so the actor's own deadline answers first.
    fn ask(&self, job: Option<&str>, prompt: &NativePrompt, timeout: Duration, answer: oneshot::Sender<bool>) {
        let p = prompt.clone();
        let front = prompts::Front::register(job);
        std::thread::spawn(move || {
            let _ = answer.send(prompts::show_alert(&p, timeout + Duration::from_secs(2), &front));
        });
    }

    /// A banner in Notification Center, in Rust's words
    /// ([`crate::notifications::show_native`]).
    fn notify(&self, title: &str, body: &str) {
        let id = format!("{}{}", crate::notifications::NATIVE_ID_PREFIX, uuid::Uuid::new_v4());
        let (title, body) = (title.to_string(), body.to_string());
        tauri::async_runtime::spawn(async move {
            if let Err(e) = crate::notifications::show_native(&id, &title, &body).await {
                crate::log_to_file(&format!("[local-agent] the banner \u{201C}{title}\u{201D} didn't go up: {e}"));
            }
        });
    }
}

/// A thread that runs `apply` on what is sent to it, in order, skipping to
/// the newest when several are waiting.
pub(crate) fn latest_worker<T: Send + 'static>(
    name: &str,
    mut apply: impl FnMut(T) + Send + 'static,
) -> std::sync::mpsc::Sender<T> {
    let (tx, rx) = std::sync::mpsc::channel::<T>();
    let spawned = std::thread::Builder::new().name(name.to_string()).spawn(move || {
        while let Ok(mut latest) = rx.recv() {
            while let Ok(newer) = rx.try_recv() {
                latest = newer;
            }
            apply(latest);
        }
    });
    if let Err(e) = spawned {
        crate::log_to_file(&format!("[local-agent] the {name} thread didn't start: {e}"));
    }
    tx
}

/// The menu bar's row for `job_id`: bring its open question to the front.
/// False: none is up. No command does this, and it answers nothing.
pub(crate) fn bring_question_forward(job_id: &str) -> bool {
    prompts::bring_forward(job_id)
}

/// The tray's local agents section (plan §5, "On the Mac").
#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct TrayView {
    /// Draw it: a folder is shared, or local agents are off (so the switch
    /// can turn them back on).
    pub shown: bool,
    pub off: bool,
    /// Jobs with a launcher, and starts being prepared; by folder.
    pub jobs: Vec<TrayJob>,
    /// The hour's starts are used up ([`starts`]).
    pub full: Option<StartsFull>,
}

/// No more starts in this hour: how many there were, and when (ms since the
/// epoch) there is room again. The tray checks the time itself.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct StartsFull {
    pub started: usize,
    pub until: u64,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TrayJob {
    pub id: String,
    /// The grant's folder name.
    pub label: String,
    /// The coding agent's name, from the bundle's registry; `None`: Native
    /// Intelligence's own ("Your agent").
    pub agent: Option<String>,
    /// A background job: it works in no folder of the person's.
    pub background: bool,
    pub state: TrayJobState,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum TrayJobState {
    /// Starting, or a turn is running.
    Working,
    /// Its turn ended; the launcher waits for a message.
    Waiting,
    /// A native prompt for it is open: it waits for the person.
    Asking,
    /// Asked to stop.
    Stopping,
}

#[derive(Debug, Clone)]
pub(crate) struct Timing {
    /// After `local_agent_stop`: SIGTERM the group this long after `stop`…
    pub stop_term_after: Duration,
    /// …and SIGKILL it this long after.
    pub stop_kill_after: Duration,
    /// At app exit: SIGKILL every group still alive this long after `stop`
    /// (after the launcher's own ~2.0 s EOF shutdown budget)…
    pub exit_kill_after: Duration,
    /// …and stop waiting for their exits this long after (inside 3 s).
    pub exit_give_up_after: Duration,
    /// `local_agent_resume` answers when the launcher reports its session, or
    /// at the latest after this long (it is still starting; events follow).
    pub resume_confirm_after: Duration,
    /// Park a launcher idle this long (no turn, no commit, no message).
    pub idle_park_after: Duration,
    /// How often idle launchers are looked for.
    pub idle_check_every: Duration,
    /// How long a prompt stays open when the launcher names no `timeoutMs`
    /// (the launcher's own default); then it is answered no.
    pub prompt_timeout: Duration,
    /// How long a worker's confirm waits for the person ([`starts`]); then
    /// the launch is refused. The server's claim lives on the Mac's
    /// heartbeat meanwhile (the job is reported live).
    pub worker_confirm: Duration,
    /// After a no (or no answer), how long a folder's workers aren't asked
    /// about again.
    pub worker_backoff: Duration,
}

impl Default for Timing {
    fn default() -> Self {
        Self {
            // The launcher cancels its turn and exits on stop; EOF alone
            // makes it exit within 3 s.
            stop_term_after: Duration::from_secs(5),
            stop_kill_after: Duration::from_secs(7),
            exit_kill_after: Duration::from_millis(2_600),
            exit_give_up_after: Duration::from_millis(2_900),
            resume_confirm_after: Duration::from_secs(20),
            idle_park_after: Duration::from_secs(10 * 60),
            idle_check_every: Duration::from_secs(30),
            prompt_timeout: Duration::from_secs(5 * 60),
            worker_confirm: Duration::from_secs(2 * 60),
            worker_backoff: Duration::from_secs(10 * 60),
        }
    }
}

pub(crate) struct Paths {
    /// `<app_data>/local-agent`: state.json, dev.json, jobs/<jobId>/,
    /// runtime/<version>/.
    pub root: PathBuf,
    /// Per-job TMPDIRs, outside HOME (the agent's Seatbelt profile denies
    /// reads under HOME) and canonical (Seatbelt matches realpaths).
    pub tmp_root: PathBuf,
    /// HOME, canonical.
    pub home: PathBuf,
    /// Never granted, nor anything inside or above them ([`folder`]).
    pub protected: Vec<PathBuf>,
}

fn canonical_or(p: PathBuf) -> PathBuf {
    std::fs::canonicalize(&p).unwrap_or(p)
}

impl Paths {
    /// `identifier`: the bundle id (`ai.dial8.desktop`).
    fn for_app(data_dir: &Path, identifier: &str) -> Paths {
        let home = dirs::home_dir()
            .map(canonical_or)
            .unwrap_or_else(|| PathBuf::from("/var/empty"));
        let tmp_root = canonical_or(std::env::temp_dir()).join("dial8-local-agent");
        let library = home.join("Library");
        let protected = vec![
            // state.json, dev.json and every job's eve session.
            canonical_or(data_dir.to_path_buf()),
            // The webviews' cookies and localStorage: the Native Intelligence session. The
            // bundled app keys them by bundle id, a bare dev binary by name.
            library.join("WebKit").join(identifier),
            library.join("WebKit/dial8-desktop"),
            library.join("Caches").join(identifier),
            tmp_root.clone(),
        ];
        Paths {
            root: data_dir.join("local-agent"),
            tmp_root,
            home,
            protected,
        }
    }

    fn state_file(&self) -> PathBuf {
        self.root.join("state.json")
    }

    /// The pinned Node's versions ([`runtime`]).
    fn runtime_root(&self) -> PathBuf {
        self.root.join("runtime")
    }

    fn job_dir(&self, id: &str) -> PathBuf {
        self.root.join("jobs").join(id)
    }

    fn job_tmp(&self, id: &str) -> PathBuf {
        self.tmp_root.join(id)
    }

    /// A worker's fence markers ([`fence`]): `<root>/fence/<jobId>` and
    /// `<jobId>.open`, beside `jobs/`, never inside a job's folder (the agent's
    /// private home is there, and writable to it).
    fn fence_dir(&self) -> PathBuf {
        self.root.join("fence")
    }

    /// Where edit jobs' worktrees live: `~/.dial8/worktrees/<jobId>`, one per
    /// job, so several jobs edit one repository at once, each on its own
    /// branch, and each job's fence opens only its own.
    ///
    /// Windows (not built yet; local agents are macOS-only): the root would
    /// be under `%LOCALAPPDATA%` rather than HOME (shorter paths: git there
    /// still trips on MAX_PATH), and tidying ([`Actor::tidy_candidates`])
    /// must expect `git worktree remove` to fail while any process (an
    /// editor, an indexer, antivirus) holds a file open in the worktree:
    /// such a worktree is kept and tried again the next day.
    fn worktrees(&self) -> PathBuf {
        self.home.join(".dial8").join("worktrees")
    }

    /// Background jobs' scratch folders (models-and-jobs phase 5):
    /// `<root>/background/<jobId>`, made empty for each launch and removed
    /// when it ends.
    fn background_root(&self) -> PathBuf {
        self.root.join("background")
    }

    /// The jobs' command logs ([`cmdlog`]).
    fn logs(&self) -> PathBuf {
        self.root.join("logs")
    }
}

/// Ids this module minted (uuid v4); anything else never becomes a path.
fn is_safe_id(id: &str) -> bool {
    !id.is_empty() && id.len() <= 64 && id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-')
}

/// A job id the server chose (its session uuid): a uuid in its canonical,
/// lowercase hyphenated form, so it is also a safe folder name.
fn check_job_id(id: &str) -> Result<String, String> {
    match uuid::Uuid::parse_str(id) {
        Ok(u) if u.to_string() == id => Ok(id.to_string()),
        _ => Err("jobId must be a lowercase uuid".into()),
    }
}

/// An opaque model relay token: [`MIN_TOKEN_BYTES`] to [`MAX_TOKEN_BYTES`]
/// printable ASCII characters, no spaces (the launcher's rule; one env value
/// and one JSON string).
fn check_token(token: &str) -> Result<String, String> {
    if token.len() < MIN_TOKEN_BYTES || token.len() > MAX_TOKEN_BYTES {
        return Err(format!(
            "modelToken must be {MIN_TOKEN_BYTES} to {MAX_TOKEN_BYTES} printable ASCII characters"
        ));
    }
    if !token.bytes().all(|b| b.is_ascii_graphic()) {
        return Err("modelToken must be printable ASCII".into());
    }
    Ok(token.to_string())
}

/// `local_agent_resume`'s `message`: what the resume is for (the relay
/// revives a parked job to deliver one). Rust sends it itself, once the
/// launcher reports its session, so a worker's confirm shows exactly the
/// message that runs ([`starts`]).
#[derive(Debug, Clone, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ResumeMessage {
    pub text: String,
    pub policy: String,
}

/// `local_agent_start`'s `resume`: the server's record of the job's eve
/// session, used only when Rust has no record of its own.
#[derive(Debug, Clone, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ResumeArgs {
    pub eve_session_id: String,
    pub stream_index: u64,
}

/// `local_agent_start`'s arguments as the page sent them.
#[derive(Debug, Clone, Default)]
pub struct StartArgs {
    pub grant_id: String,
    pub request: String,
    pub job_id: Option<String>,
    pub mode: Option<String>,
    pub model_token: Option<String>,
    pub resume: Option<ResumeArgs>,
    /// A coding agent's id in the bundle's registry (`claude-code`;
    /// [`workers`]); absent: eve.
    pub worker: Option<String>,
    /// The model mode the server recorded for the session (`localModel`):
    /// a job keeps it ([`workers`]); absent: whatever this Mac uses now.
    pub local_model: Option<bool>,
    /// The local branch a new edit job's worktree starts from
    /// (`baseBranch`); absent: HEAD. Checked and resolved only when a
    /// worktree is made for it ([`git::Git::resolve_base`]): a read job, or
    /// a job with a worktree already, drops it.
    pub base_branch: Option<String>,
    /// The model and effort to start `worker` on (721): ids its registry
    /// entry lists ([`workers::check_model_choice`]); refused without a
    /// worker. Absent: the CLI's own defaults. A job keeps the ones it was
    /// started with: a later start may name only those.
    pub model: Option<String>,
    pub effort: Option<String>,
    /// A background job (models-and-jobs phase 5): `grantId` is the literal
    /// `"background"`, `worker` is required and must have the person's
    /// background yes on this computer (else [`workers::BACKGROUND_NOT_ALLOWED`];
    /// never asked at run time), the mode is read, `baseBranch` is refused,
    /// and the folder is an empty scratch folder Rust makes for the job. The
    /// worker runs restricted (`LOCAL_AGENT_RESTRICTED=1`).
    pub background: bool,
}

/// [`StartArgs`], checked.
#[derive(Debug, Clone)]
struct Checked {
    grant_id: String,
    request: String,
    job_id: Option<String>,
    mode: Option<GrantMode>,
    token: Option<String>,
    resume: Option<ResumeArgs>,
    /// A worker id of the right shape; whether the bundle's registry lists
    /// it is [`LocalAgentService::check_start`]'s.
    worker: Option<String>,
    local_model: Option<bool>,
    /// As sent: checked only if a worktree is made for it ([`Actor::plan_start`]).
    base_branch: Option<String>,
    /// The model and effort (721), their shape checked; the registry's lists are [`workers::check_start`]'s.
    model: Option<String>,
    effort: Option<String>,
    /// A background job ([`StartArgs::background`]): no grant, mode read.
    background: bool,
}

impl StartArgs {
    fn check(self) -> Result<Checked, String> {
        let job_id = self.job_id.as_deref().map(check_job_id).transpose()?;
        let mut mode = match self.mode.as_deref() {
            None => None,
            Some(m) => Some(GrantMode::parse(m).ok_or("mode must be \"read\" or \"edit\"")?),
        };
        if self.background {
            if self.grant_id != workers::BACKGROUND_GRANT {
                return Err("a background job runs in no folder of yours: its grantId is \"background\"".into());
            }
            if self.worker.is_none() {
                return Err(format!(
                    "{} a background job runs on your own coding agent; none was named",
                    workers::BACKGROUND_NOT_ALLOWED
                ));
            }
            if mode == Some(GrantMode::Edit) {
                return Err("a background job only reads: its mode is read".into());
            }
            if self.base_branch.is_some() {
                return Err("a background job has no branch: baseBranch is refused".into());
            }
            mode = Some(GrantMode::Read);
        }
        let token = self.model_token.as_deref().map(check_token).transpose()?;
        workers::check_model_choice_shape(self.model.as_deref(), self.effort.as_deref())?;
        if self.worker.is_none() && (self.model.is_some() || self.effort.is_some()) {
            return Err(workers::CHOICE_WITHOUT_WORKER.into());
        }
        if let Some(r) = &self.resume {
            let id = &r.eve_session_id;
            if id.is_empty() || id.len() > MAX_SESSION_ID || id.chars().any(|c| c.is_control()) {
                return Err("resume.eveSessionId is not a session id".into());
            }
        }
        Ok(Checked {
            grant_id: self.grant_id,
            request: check_text(self.request, "request")?,
            job_id,
            mode,
            token,
            resume: self.resume,
            worker: match self.worker {
                Some(w) => {
                    workers::check_worker_id(&w)?;
                    Some(w)
                }
                None => None,
            },
            local_model: self.local_model,
            base_branch: self.base_branch,
            model: self.model,
            effort: self.effort,
            background: self.background,
        })
    }
}

/// One `local_agent_status` job.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct JobSummary {
    pub id: String,
    pub grant_id: String,
    pub request: String,
    pub mode: GrantMode,
    pub status: JobStatus,
    pub created_at: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub ended_at: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub session_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub stream_index: Option<u64>,
    /// A launcher process is running for it right now, or one is being got
    /// ready (its worktree, or its worker's confirm): the relay keeps the
    /// server's lease on it meanwhile.
    pub live: bool,
    /// It waits in line for a free slot on this Mac (every one taken by a
    /// running job): it starts by itself when one frees. `status` is
    /// `starting` and `live` is true meanwhile.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub queued: bool,
    /// The worker it runs on (a registry id, `claude-code`): its launches wait on
    /// the person's confirm, so the relay runs them off its drain.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub worker: Option<String>,
    /// Its worker's confirm is up on this Mac: another worker's launch would
    /// be refused for now ([`starts::ONE_CONFIRM`]), so the relay waits.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub asking: bool,
    /// `waiting` with no process: parked while idle; resume brings it back.
    pub parked: bool,
    /// The last event `seq` in its ring (0: none this app run).
    pub last_seq: u64,
    /// The launcher process running it now, or the last one.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub run_id: Option<String>,
    /// Edit jobs: the branch, and the last commit Rust made on it.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub branch: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub commit: Option<String>,
    /// The pull request an allowed push opened for its branch.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub pull_request: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StatusReport {
    pub available: bool,
    /// The person turned agents off on this Mac ([`OFF`] is the `reason`):
    /// Settings › Environments says so there, and how to turn them on.
    pub off: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub reason: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub node: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub agent_dir: Option<String>,
    /// `<agentDir>/.output/server/index.mjs` exists.
    pub built: bool,
    pub grants: Vec<Grant>,
    pub jobs: Vec<JobSummary>,
    /// Packaged mode: the pinned Node, downloaded on first use.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub runtime: Option<RuntimeStatus>,
    /// L4: this Mac's model choice is local and the bundle runs it
    /// ([`workers`]). Never which model. The server narrows its tools for it.
    pub local_model: bool,
    /// E3: `local_agent_start` takes `baseBranch`. Always true here; an
    /// older app sends no field, so the web shows its base-branch field only
    /// for a Mac that has it (and an older one keeps branching from HEAD).
    pub base_branch: bool,
    /// Models-and-jobs phase 2: `local_models_list` and
    /// `local_models_request_change` exist. True on macOS only
    /// ([`LOCAL_AGENT_RUNS_HERE`]); the relay sends
    /// the `localModels` capability with it, so Settings offers the change
    /// only to a computer whose app has them.
    pub local_models: bool,
    /// Models-and-jobs phase 4: `local_models_call` exists (this app answers
    /// a server job's model calls with the model picked here). True on
    /// macOS only; the relay sends the `localModelCalls` capability with it, so the
    /// Jobs tab offers this computer only when its app has it.
    pub local_model_calls: bool,
    /// "Local models found for you, one per job": a model call may name its
    /// own model (any model a server allowed for jobs lists on this
    /// computer), `local_models_request_change` takes a server's yes for
    /// jobs (no model) and `off:<id>`, and `local_models_list` reports
    /// installed servers, their models on disk and windows. The relay sends
    /// the `localModelPerJob` capability with it; without it the server never
    /// names a model and this app answers with the model picked here, as before.
    pub local_model_per_job: bool,
    /// How many server jobs' model calls this app answers at once
    /// ([`model_calls::CALLS_AT_ONCE`]); 0 where it answers none. An app
    /// before this field answered one at a time and says nothing, which the
    /// page reads as one.
    pub local_model_calls_at_once: u32,
    /// L4: the coding agents a start may name in `worker` right now, as
    /// Rust last looked ([`workers::WorkerOffer`]: `id`, `label`): in the
    /// bundle's registry and the CLI on the login shell's PATH (nothing to
    /// tick since 2026-12-09), and the relay chosen. Empty: none (a start naming one is
    /// refused with a sentence for the person). A start checks it all again.
    pub workers: Vec<workers::WorkerOffer>,
    /// Models-and-jobs phase 5: `local_agent_start` takes `background` and
    /// `local_agent_background_request` exists. True on macOS only.
    pub background_jobs: bool,
    /// Phase 5: the coding agents (registry ids) a background start may name
    /// right now: the person said yes to them for background jobs on this
    /// computer, their registry entry marks `backgroundJobs`, and they are in
    /// `workers`. A start checks it all again.
    pub background_agents: Vec<String>,
}

/// What `local_agent_start` and `local_agent_resume` answer.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StartResult {
    pub job_id: String,
    /// The launcher process now running the job (l1-contract C6).
    pub run_id: String,
}

struct Snapshot {
    grants: Vec<Grant>,
    jobs: Vec<JobSummary>,
    off: bool,
}

type Reply<T> = oneshot::Sender<Result<T, String>>;

/// The actor's answer to a start, before anything is launched.
enum Plan {
    /// Already running: the start is a no-op (a retried claim, a reload).
    Live(StartResult),
    Launch(LaunchPlan),
    /// Every slot is taken by a running job: it waits in line on this Mac
    /// ([`Actor::wake_queue`]), and the handler plans it again when woken.
    Queued { job_id: String, wake: oneshot::Receiver<()> },
}

/// A start waiting for a free slot ([`Plan::Queued`]): what the status
/// reports of it meanwhile (`queued: true`, `live: true`, `starting`).
struct Queued {
    grant_id: String,
    request: String,
    mode: GrantMode,
    worker: Option<String>,
    created_at: String,
    /// Its place in line: first come, first served.
    seq: u64,
    /// `None` once woken: its handler is planning it again.
    wake: Option<oneshot::Sender<()>>,
    /// When it was woken: a retry that never came is dropped after
    /// [`QUEUE_RETRY_WITHIN`].
    woken_at: Option<Instant>,
}

/// A start whose session token ran out while it waited in line, and the
/// page sent no newer one.
const TOKEN_RAN_OUT: &str =
    "its session ran out while it waited for a free slot on this Mac; start it again";

/// Whether a model relay token (`la1.<base64url JSON {exp, …}>.<sig>`, the
/// server's) has expired by `now` (unix seconds), with a minute to spare.
/// Read here only to refuse a launch that would fail; the server checks it.
/// A token of another shape is never called expired.
pub fn token_expired(token: &str, now: u64) -> bool {
    token_exp(token).is_some_and(|exp| exp <= now + 60)
}

/// A model relay token's `exp` (unix seconds), if it is of the server's shape.
pub fn token_exp(token: &str) -> Option<u64> {
    use base64::Engine;
    let mut parts = token.split('.');
    let (Some("la1"), Some(body)) = (parts.next(), parts.next()) else { return None };
    let bytes = base64::engine::general_purpose::URL_SAFE_NO_PAD
        .decode(body.trim_end_matches('='))
        .ok()?;
    serde_json::from_slice::<Value>(&bytes).ok()?.get("exp")?.as_u64()
}

/// A start or resume of a job whose worktree is being tidied right now.
const TIDYING: &str = "this job's worktree is being tidied up on this Mac; try again in a moment";
/// How long a job that isn't finished must have been idle before its
/// worktree may be tidied (still only if that loses nothing: [`git::tidy_decision`]).
pub const TIDY_IDLE_FOR: Duration = Duration::from_secs(14 * 24 * 60 * 60);
/// How often worktrees are tidied: at app start, then at most this often.
pub const TIDY_EVERY: Duration = Duration::from_secs(24 * 60 * 60);

/// Why a job's worktree may be looked at for tidying, or `None`. `last`:
/// when the job or anything in its worktree folder last changed (ms).
/// - its job ended for good (`failed`, `cancelled`);
/// - any other job (`completed` only ends a turn: it still takes
///   follow-ups), and a job that is gone, only after [`TIDY_IDLE_FOR`]
///   without a change;
/// - never a job that runs, starts, waits in line, commits or pushes (`busy`).
pub fn tidy_eligible(job: Option<&Job>, busy: bool, last: u64, now: u64) -> Option<&'static str> {
    if busy {
        return None;
    }
    let idle = now.saturating_sub(last) >= TIDY_IDLE_FOR.as_millis() as u64;
    let Some(job) = job else {
        return idle.then_some("its job is gone, and nothing in it changed for 14 days");
    };
    if job.push_running.is_some() {
        return None;
    }
    if matches!(job.status, JobStatus::Failed | JobStatus::Cancelled) {
        return Some("its job ended");
    }
    idle.then_some("its job has been idle for 14 days")
}

/// When anything in `dir` last changed (ms), its links not followed: the
/// newest modification of it and what it holds, at most `limit` entries
/// looked at. `None` past that limit, or when it can't be read: then it
/// counts as changed now.
pub fn newest_change(dir: &Path, limit: usize) -> Option<u64> {
    let ms = |m: &std::fs::Metadata| {
        m.modified()
            .ok()
            .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
            .map_or(0, |d| d.as_millis() as u64)
    };
    let mut newest = ms(&std::fs::symlink_metadata(dir).ok()?);
    let mut todo = vec![dir.to_path_buf()];
    let mut seen = 0usize;
    while let Some(d) = todo.pop() {
        for entry in std::fs::read_dir(&d).ok()? {
            let entry = entry.ok()?;
            seen += 1;
            if seen > limit {
                return None;
            }
            let meta = std::fs::symlink_metadata(entry.path()).ok()?;
            newest = newest.max(ms(&meta));
            if meta.is_dir() {
                todo.push(entry.path());
            }
        }
    }
    Some(newest)
}

/// Entries [`newest_change`] looks at in one worktree, at most.
const TIDY_WALK_LIMIT: usize = 200_000;

/// A worktree the actor found worth a look ([`Actor::tidy_candidates`]).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TidyCandidate {
    pub job_id: String,
    pub dir: PathBuf,
    /// `Some(job's last stamp)`: due only after [`TIDY_IDLE_FOR`] with
    /// nothing in the folder changed either ([`tidy_due`]); `None`: its job
    /// ended, no wait.
    pub since: Option<u64>,
}

/// The candidates that are due: blocking (a walk of each folder that must
/// have sat still), so the tidy task runs it, never the actor.
pub fn tidy_due(list: Vec<TidyCandidate>, now: u64) -> Vec<(String, PathBuf)> {
    list.into_iter()
        .filter(|c| match c.since {
            None => true,
            Some(since) => {
                let last = since.max(newest_change(&c.dir, TIDY_WALK_LIMIT).unwrap_or(now));
                now.saturating_sub(last) >= TIDY_IDLE_FOR.as_millis() as u64
            }
        })
        .map(|c| (c.job_id, c.dir))
        .collect()
}

/// How long a woken start has to come back before its place is given up.
const QUEUE_RETRY_WITHIN: Duration = Duration::from_secs(30);
/// What a start that waited in line answers when it was stopped, or local
/// agents were turned off or quit, before a slot freed.
const QUEUE_DROPPED: &str = "stopped while it waited for a free slot on this Mac";

struct LaunchPlan {
    job_id: String,
    mode: GrantMode,
    /// Edit jobs: what the handler needs to make (or find) the worktree.
    edit: Option<EditPlan>,
    /// A worker's confirm, up ([`starts`]): the handler waits for it before
    /// making anything for the job.
    confirm: Option<Confirm>,
    /// What the person answered it, filled in by the handler.
    answer: Option<Answer>,
}

/// A worker launch's native confirm, up: the person's answer to come.
struct Confirm {
    worker: workers::Worker,
    answer: oneshot::Receiver<bool>,
    wait: Duration,
}

/// A confirm's outcome: yes, or why not and who decided (the command log
/// says "you" for a no, "dial8" when nobody answered).
type Answer = Result<String, (Who, String)>;

impl Confirm {
    /// The person's yes, or why not: a no, the alert gone without one, or
    /// no answer within its wait.
    async fn answered(self) -> Answer {
        match tokio::time::timeout(self.wait, self.answer).await {
            Ok(Ok(true)) => Ok(self.worker.id),
            Ok(_) => Err((Who::You, starts::denied(&self.worker.label))),
            Err(_) => Err((Who::App, starts::unanswered(&self.worker.label, self.wait))),
        }
    }
}

/// How a launch was let in ([`starts`]): only the answer to a native
/// confirm, which no page can give, is the person's.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Admit {
    /// Nobody on this Mac was asked: the person is told it started.
    Told { resumed: bool },
    /// Told (or confirmed) before, in this run of the app or an earlier one:
    /// a revival, told nothing new.
    Announced,
    /// The person said yes to its confirm (a worker's), just now: the yes
    /// is remembered for that worker in that folder ([`starts`]).
    Confirmed,
}

struct EditPlan {
    /// The grant's folder (a git repo root).
    repo: PathBuf,
    /// `~/.dial8/worktrees`.
    root: PathBuf,
    branch: String,
    /// Where a new branch starts, if one has to be made: a new job's base
    /// branch (checked by [`git::check_base_branch`]) or HEAD, or the
    /// commit a job with a record started from.
    base: git::Base,
    /// A job Rust has no record of: its branch must be new.
    fresh: bool,
}

/// An edit job's worktree, ready.
struct Prepared {
    worktree: Worktree,
    git_dir: PathBuf,
}

/// A start between its plan and its launch.
struct Preparing {
    grant_id: String,
    /// `local_agent_stop` came meanwhile: don't launch.
    stopped: bool,
    /// Its worker's confirm is up ([`starts`]); one at a time.
    confirming: bool,
    /// For `local_agent_status`, which reports it live meanwhile (a new job
    /// has no record yet).
    request: String,
    mode: GrantMode,
    worker: Option<workers::Worker>,
    created_at: String,
    /// An edit job's branch: a new job never gets one another job has.
    branch: Option<String>,
    /// The yeses taken back so far when it was planned
    /// ([`Actor::yeses_taken_back`]): a yes clicked in its confirm is
    /// remembered for the folder only if none was taken back since.
    yeses_at: u64,
}

/// What a running edit job needs for its commits and its push.
#[derive(Clone)]
struct EditCtx {
    git: Git,
    worktree: PathBuf,
    git_dir: PathBuf,
    base: Option<String>,
    gh: Option<PathBuf>,
    api_origin: String,
}

impl EditCtx {
    fn new(launch: &LaunchConfig, worktree: PathBuf, git_dir: PathBuf, base: Option<String>) -> Self {
        EditCtx {
            git: Git::from_launch(launch),
            worktree,
            git_dir,
            base,
            gh: launch.gh.clone(),
            api_origin: launch.api_origin.clone(),
        }
    }
}

enum Cmd {
    Snapshot {
        reply: oneshot::Sender<Snapshot>,
    },
    DeviceId {
        reply: Reply<String>,
    },
    /// The picked folder's realpath, if it may be granted, and whether it
    /// is a git repo root (then the picker asks about edits).
    CheckPick {
        picked: PathBuf,
        reply: Reply<(PathBuf, bool)>,
    },
    AddGrant {
        picked: PathBuf,
        mode: GrantMode,
        reply: Reply<Grant>,
    },
    RemoveGrant {
        grant_id: String,
        reply: Reply<()>,
    },
    PlanStart {
        args: Checked,
        /// The job's worker as the handler found it in the registry.
        worker: Option<workers::Worker>,
        reply: Reply<Plan>,
    },
    Launch {
        args: Checked,
        plan: LaunchPlan,
        prepared: Result<Option<Prepared>, String>,
        launch: LaunchConfig,
        /// A coding agent's workspace tools list ([`workspace_tools`]).
        tools: Option<Vec<u8>>,
        reply: Reply<StartResult>,
    },
    SetToken {
        job_id: String,
        token: String,
        reply: Reply<()>,
    },
    Send {
        job_id: String,
        text: String,
        policy: Policy,
        reply: Reply<()>,
    },
    Stop {
        job_id: String,
        reply: Reply<()>,
    },
    /// Before a resume: the hour's cap, and a worker's confirm put up (with
    /// the message it would run).
    PlanResume {
        job_id: String,
        message: Option<String>,
        /// The job's worker as the handler found it in the registry.
        worker: Option<workers::Worker>,
        reply: Reply<Option<Confirm>>,
    },
    Resume {
        job_id: String,
        launch: LaunchConfig,
        token: Option<String>,
        /// The answer to its confirm, when it had one.
        answer: Option<Answer>,
        /// Sent once the launcher reports its session ([`ResumeMessage`]).
        message: Option<(String, Policy)>,
        /// A coding agent's workspace tools list ([`workspace_tools`]).
        tools: Option<Vec<u8>>,
        reply: Reply<StartResult>,
    },
    Events {
        job_id: String,
        since: u64,
        reply: Reply<Vec<Entry>>,
    },
    /// Turn agents off or on (the app menu's switch, the tray's).
    SetOff {
        off: bool,
        reply: Reply<()>,
    },
    /// The model choice and what was found on this Mac ([`workers`]).
    Workers(workers::Cmd),
    /// The worktrees to look at now, if it is due ([`Actor::tidy_candidates`]).
    TidyCandidates {
        reply: oneshot::Sender<Vec<TidyCandidate>>,
    },
    /// Hold the due ones for tidying ([`Actor::claim_tidy`]).
    TidyClaim {
        due: Vec<(String, PathBuf)>,
        reply: oneshot::Sender<Vec<(String, PathBuf)>>,
    },
    /// An edit job's worktree, git folder and starting commit, for its diff.
    DiffTarget {
        job_id: String,
        reply: Reply<(PathBuf, PathBuf, String)>,
    },
    /// The newest token stored for a job ([`Actor::set_token`]).
    StoredToken {
        job_id: String,
        reply: oneshot::Sender<Option<String>>,
    },
    /// Tests: as if a day had passed since the last tidying.
    #[cfg(test)]
    ForgetTidied {
        reply: oneshot::Sender<()>,
    },
    /// What tidying them did.
    Tidied {
        results: Vec<(String, Result<git::Tidy, String>)>,
    },
    /// Whether app start left logins to return ([`Actor::sweep_fences_at_start`]).
    LeftoverLogins {
        reply: oneshot::Sender<bool>,
    },
    /// Return them, with a launch config ([`Actor::return_leftover_logins`]).
    ReturnLeftoverLogins {
        launch: LaunchConfig,
    },
    Shutdown {
        reply: oneshot::Sender<()>,
    },
}

pub struct LocalAgentService {
    cmds: mpsc::UnboundedSender<Cmd>,
    resolver: Arc<Resolver>,
    /// Starts and resumes must carry the server's model relay token: every
    /// build but a debug one, where the dev page starts jobs on the dev env
    /// file's gateway key instead.
    pub(crate) require_model_token: bool,
    /// A folder dialog is open (one at a time).
    picking: AtomicBool,
    /// [`LocalAgentService::shutdown`] ran: a second exit event returns at once.
    shut_down: AtomicBool,
    /// The Mac's name, asked once per app run.
    name: OnceCell<String>,
    /// `local_models_list`'s last look at the model servers ([`workers::LOOK_AGAIN_AFTER`]).
    servers_looked: std::sync::Mutex<Option<workers::ServersLooked>>,
}

/// Clears [`LocalAgentService::picking`] when the picker call ends.
pub(crate) struct PickGuard<'a>(&'a AtomicBool);

impl Drop for PickGuard<'_> {
    fn drop(&mut self) {
        self.0.store(false, Ordering::SeqCst);
    }
}

/// The local agent (its jobs, its model servers, its background jobs) runs
/// on macOS only so far: elsewhere the actor is built with `enabled: false`
/// and the status says none of its capabilities.
pub(crate) const LOCAL_AGENT_RUNS_HERE: bool = cfg!(target_os = "macos");

impl LocalAgentService {
    /// Create the service and start its actor on Tauri's runtime. On macOS
    /// it touches state.json (and a debug build reads dev.json); elsewhere
    /// every command reports `available: false`.
    pub fn spawn(app: AppHandle) -> Self {
        let enabled = LOCAL_AGENT_RUNS_HERE;
        let data_dir = app
            .path()
            .app_data_dir()
            .unwrap_or_else(|_| std::env::temp_dir().join("dial8"));
        let identifier = app.config().identifier.clone();
        let paths = Paths::for_app(&data_dir, &identifier);
        // Contents/Resources/local-agent in the bundle (dev.sh stages it next
        // to the dev binary). Canonical: the agent's Seatbelt profile matches
        // realpaths.
        let bundle_dir = app
            .path()
            .resource_dir()
            .ok()
            .map(|d| canonical_or(d.join("local-agent")));
        let runtime = Arc::new(Runtime::new(
            RuntimeSpec::pinned(),
            paths.runtime_root(),
            runtime::http_client(),
        ));
        let resolver = Arc::new(Resolver::new(
            enabled,
            paths.root.join("dev.json"),
            paths.home.clone(),
            bundle_dir,
            runtime,
        ));
        let (service, actor) = Self::with_host(
            Arc::new(AppHost::new(app)),
            paths,
            Timing::default(),
            resolver.clone(),
            enabled,
        );
        tauri::async_runtime::spawn(actor.run());
        // What Settings and the starts offer follows this Mac ([`workers`]).
        if enabled {
            tauri::async_runtime::spawn(workers::watch(service.cmds.clone(), resolver.clone()));
            tauri::async_runtime::spawn(return_leftover_logins(service.cmds.clone(), resolver.clone()));
            tauri::async_runtime::spawn(tidy_worktrees(service.cmds.clone(), resolver.clone()));
        }
        // The login shell probe takes seconds: run it now, not on first start.
        if resolver.has_dev_config() {
            tauri::async_runtime::spawn(async move { resolver.warm().await });
        } else if resolver.packaged_ready() {
            // Someone who already shared a folder gets the runtime (and the
            // probe) ready now; nobody else downloads anything.
            let cmds = service.cmds.clone();
            tauri::async_runtime::spawn(async move {
                let (tx, rx) = oneshot::channel();
                if cmds.send(Cmd::Snapshot { reply: tx }).is_err() {
                    return;
                }
                if rx.await.is_ok_and(|snap| !snap.grants.is_empty()) {
                    prewarm(&resolver);
                }
            });
        }
        service
    }

    pub(crate) fn with_host(
        host: Arc<dyn Host>,
        paths: Paths,
        timing: Timing,
        resolver: Arc<Resolver>,
        enabled: bool,
    ) -> (Self, Actor) {
        let (tx, rx) = mpsc::unbounded_channel();
        let (job_tx, job_rx) = mpsc::channel(JOB_MSG_CAPACITY);
        let log = CommandLog::new(paths.logs());
        let actor = Actor {
            host,
            paths,
            timing,
            enabled,
            state: StateFile::default(),
            live: HashMap::new(),
            preparing: HashMap::new(),
            committing: HashSet::new(),
            pushes: HashMap::new(),
            log,
            tokens: HashMap::new(),
            tools_lists: HashMap::new(),
            rings: HashMap::new(),
            cmds: rx,
            job_rx,
            job_tx,
            next_gen: 0,
            evicted_seq: HashMap::new(),
            max_rings: MAX_RINGS,
            writable: true,
            closing: false,
            shutdown: None,
            last_tray: None,
            l4: workers::L4::default(),
            fence: fence::Ops::default(),
            leftover_logins: Vec::new(),
            leftover_setups: Vec::new(),
            queued: HashMap::new(),
            queue_seq: 0,
            tidying: HashSet::new(),
            starts: StartWindow::new(starts::MAX_REMOTE_STARTS_PER_HOUR, starts::START_WINDOW),
            refused_workers: HashMap::new(),
        };
        (
            Self {
                cmds: tx,
                resolver,
                require_model_token: !cfg!(debug_assertions),
                picking: AtomicBool::new(false),
                shut_down: AtomicBool::new(false),
                name: OnceCell::new(),
                servers_looked: std::sync::Mutex::new(None),
            },
            actor,
        )
    }

    async fn ask<T>(&self, make: impl FnOnce(oneshot::Sender<T>) -> Cmd) -> Result<T, String> {
        let (tx, rx) = oneshot::channel();
        self.cmds
            .send(make(tx))
            .map_err(|_| "local agents have stopped".to_string())?;
        rx.await.map_err(|_| "local agents have stopped".to_string())
    }

    /// The pinned Node, shared with the Studio's computer export
    /// ([`crate::studio_local`]): one download, one folder, one setup at a
    /// time for both.
    pub(crate) fn runtime(&self) -> Arc<Runtime> {
        self.resolver.runtime().clone()
    }

    pub async fn status(&self) -> Result<StatusReport, String> {
        let r = self.resolver.resolve(false).await;
        let snap = self.ask(|reply| Cmd::Snapshot { reply }).await?;
        let local_model = self.uses_local_model(r.agent_dir.as_deref()).await;
        let workers = self.offered_workers().await;
        let background_agents = self.background_agents().await;
        Ok(StatusReport {
            available: r.available() && !snap.off,
            off: snap.off,
            reason: if snap.off { Some(OFF.into()) } else { r.reason },
            node: r.node.map(|p| p.display().to_string()),
            agent_dir: r.agent_dir.map(|p| p.display().to_string()),
            built: r.built,
            grants: snap.grants,
            jobs: snap.jobs,
            // After the resolve, which checked the binary: `ready` is current.
            runtime: r.packaged.then(|| self.resolver.runtime().status()),
            local_model,
            base_branch: true,
            // Only where the local agent runs (C11): elsewhere (Windows) its
            // actor is off, so no model could be picked or changed, no model
            // call answered and no background job asked for. Saying so here
            // keeps the page from offering any of it on such a computer.
            local_models: LOCAL_AGENT_RUNS_HERE,
            local_model_calls: LOCAL_AGENT_RUNS_HERE,
            local_model_per_job: LOCAL_AGENT_RUNS_HERE,
            local_model_calls_at_once: if LOCAL_AGENT_RUNS_HERE { model_calls::CALLS_AT_ONCE as u32 } else { 0 },
            workers,
            background_jobs: LOCAL_AGENT_RUNS_HERE,
            background_agents,
        })
    }

    /// A folder was just shared: in packaged mode, get the runtime and the
    /// login shell probe ready in the background for its first start.
    pub(crate) fn prewarm(&self) {
        if self.resolver.packaged_ready() {
            prewarm(&self.resolver);
        }
    }

    /// `Err("unavailable: …")` unless the setup checks out.
    pub async fn ensure_available(&self) -> Result<(), String> {
        match self.resolver.resolve(false).await.reason {
            None => Ok(()),
            Some(why) => Err(format!("unavailable: {why}")),
        }
    }

    /// This Mac for the server's device registry.
    pub async fn device(&self, app_version: String) -> Result<DeviceInfo, String> {
        let device_id = self.ask(|reply| Cmd::DeviceId { reply }).await??;
        let name = self.name.get_or_init(device::computer_name).await.clone();
        Ok(DeviceInfo {
            device_id,
            name,
            platform: std::env::consts::OS.to_string(),
            app_version,
        })
    }

    async fn launch_config(&self) -> Result<LaunchConfig, String> {
        let r = self.resolver.resolve(true).await;
        if let Some(why) = r.reason {
            return Err(format!("unavailable: {why}"));
        }
        if !r.built {
            return Err("the local agent isn't built yet (run the web repo's local-agent build)".into());
        }
        r.launch.ok_or_else(|| "unavailable".to_string())
    }

    /// Claim the folder picker; `None` while another is open.
    pub(crate) fn begin_pick(&self) -> Option<PickGuard<'_>> {
        self.picking
            .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
            .ok()
            .map(|_| PickGuard(&self.picking))
    }

    /// Whether the folder the person picked may be granted: its realpath,
    /// and whether it is a git repo root.
    pub(crate) async fn check_pick(&self, picked: PathBuf) -> Result<(PathBuf, bool), String> {
        self.ask(|reply| Cmd::CheckPick { picked, reply }).await?
    }

    /// Turn the folder the person picked into a grant (or update the
    /// existing one's mode). `mode` is what they answered in the native
    /// confirm; a folder that isn't a git repo root is always read-only.
    pub(crate) async fn add_grant(&self, picked: PathBuf, mode: GrantMode) -> Result<Grant, String> {
        self.ask(|reply| Cmd::AddGrant { picked, mode, reply }).await?
    }

    pub async fn remove_grant(&self, grant_id: String) -> Result<(), String> {
        self.ask(|reply| Cmd::RemoveGrant { grant_id, reply }).await?
    }

    /// Refused before anything is resolved (or downloaded) for it.
    fn check_has_token(&self, token: Option<&String>) -> Result<(), String> {
        if self.require_model_token && token.is_none() {
            return Err(NEEDS_TOKEN.into());
        }
        Ok(())
    }

    pub async fn start(&self, args: StartArgs) -> Result<StartResult, String> {
        self.check_has_token(args.model_token.as_ref())?;
        let launch = self.launch_config().await?;
        self.start_with(args, launch).await
    }

    /// Plan in the actor, make an edit job's worktree here (git can take
    /// seconds on a big repo), then launch in the actor.
    pub(crate) async fn start_with(&self, args: StartArgs, launch: LaunchConfig) -> Result<StartResult, String> {
        let args = args.check()?;
        // L4: the model and worker it runs on, refused here when they can't be.
        let run = self.check_start(&args, &launch).await?;
        let worker = run.as_ref().and_then(|r| r.worker.as_ref()).map(|w| w.worker.clone());
        let mut args = args;
        let mut plan = loop {
            match self
                .ask(|reply| Cmd::PlanStart {
                    args: args.clone(),
                    worker: worker.clone(),
                    reply,
                })
                .await??
            {
                Plan::Live(running) => return Ok(running),
                Plan::Launch(plan) => break plan,
                // In line for a slot: planned again, under the same id, once woken.
                Plan::Queued { job_id, wake } => {
                    args.job_id = Some(job_id.clone());
                    wake.await.map_err(|_| QUEUE_DROPPED.to_string())?;
                    // Its turn: the newest token the page sent meanwhile
                    // (`local_agent_set_model_token`), and only a live one.
                    if let Some(stored) = self.ask(|reply| Cmd::StoredToken { job_id, reply }).await? {
                        let later = |t: &str| token_exp(t).unwrap_or(u64::MAX);
                        if args.token.as_deref().is_none_or(|t| later(&stored) >= later(t)) {
                            args.token = Some(stored);
                        }
                    }
                    if args.token.as_deref().is_some_and(|t| token_expired(t, starts::now_ms() / 1000)) {
                        return Err(TOKEN_RAN_OUT.into());
                    }
                }
            }
        };
        self.stash_run(&plan.job_id, run);
        // A worker runs only after the person's yes on this Mac, and nothing
        // is made for it before ([`starts`]).
        if let Some(confirm) = plan.confirm.take() {
            plan.answer = Some(confirm.answered().await);
        }
        let prepared = match (&plan.edit, &plan.answer) {
            (Some(edit), None | Some(Ok(_))) => prepare_edit(&Git::from_launch(&launch), edit, &plan.job_id)
                .await
                .map(Some),
            _ => Ok(None),
        };
        // A coding agent's workspace tools, once the person said yes.
        let tools = match (&worker, &plan.answer) {
            (Some(_), None | Some(Ok(_))) => tools_list(&plan.job_id, &launch, args.token.as_deref()).await,
            _ => None,
        };
        self.ask(|reply| Cmd::Launch {
            args,
            plan,
            prepared,
            launch,
            tools,
            reply,
        })
        .await?
    }

    /// A fresh model relay token for a job: written to its launcher's stdin
    /// if it runs, and kept (in memory only) for its next launch.
    pub async fn set_model_token(&self, job_id: String, model_token: String) -> Result<(), String> {
        let token = check_token(&model_token)?;
        self.ask(|reply| Cmd::SetToken { job_id, token, reply }).await?
    }

    pub async fn send(&self, job_id: String, text: String, policy: String) -> Result<(), String> {
        let policy = Policy::parse(&policy).ok_or_else(|| "policy must be \"steer\" or \"queue\"".to_string())?;
        self.ask(|reply| Cmd::Send {
            job_id,
            text,
            policy,
            reply,
        })
        .await?
    }

    pub async fn stop(&self, job_id: String) -> Result<(), String> {
        self.ask(|reply| Cmd::Stop { job_id, reply }).await?
    }

    /// `local_model`: the model mode the server recorded for the session
    /// ([`StartArgs::local_model`]); `message`, the one the resume is for
    /// ([`ResumeMessage`]).
    pub async fn resume(
        &self,
        job_id: String,
        model_token: Option<String>,
        local_model: Option<bool>,
        message: Option<ResumeMessage>,
    ) -> Result<StartResult, String> {
        self.check_has_token(model_token.as_ref())?;
        let launch = self.launch_config().await?;
        self.resume_as(job_id, model_token, local_model, message, launch).await
    }

    /// A resume without the server's recorded mode (the tests' rigs).
    #[cfg(test)]
    pub(crate) async fn resume_with(
        &self,
        job_id: String,
        model_token: Option<String>,
        launch: LaunchConfig,
    ) -> Result<StartResult, String> {
        self.resume_as(job_id, model_token, None, None, launch).await
    }

    pub(crate) async fn resume_as(
        &self,
        job_id: String,
        model_token: Option<String>,
        local_model: Option<bool>,
        message: Option<ResumeMessage>,
        launch: LaunchConfig,
    ) -> Result<StartResult, String> {
        let token = model_token.as_deref().map(check_token).transpose()?;
        let message = match message {
            None => None,
            Some(m) => Some((
                check_text(m.text, "message")?,
                Policy::parse(&m.policy).ok_or_else(|| "policy must be \"steer\" or \"queue\"".to_string())?,
            )),
        };
        // L4: as for a start ([`workers`]).
        let worker = self.check_resume(&job_id, local_model, &launch).await?;
        let has_worker = worker.is_some();
        // The hour's cap, and a worker's yes, as for a start ([`starts`]).
        let confirm = self
            .ask(|reply| Cmd::PlanResume {
                job_id: job_id.clone(),
                message: message.as_ref().map(|(text, _)| text.clone()),
                worker,
                reply,
            })
            .await??;
        let answer = match confirm {
            Some(confirm) => Some(confirm.answered().await),
            None => None,
        };
        // A coding agent's workspace tools, with the freshest token the job
        // holds (this resume's, or the one kept for it).
        let tools = match (has_worker, &answer) {
            (true, None | Some(Ok(_))) => {
                let token = match &token {
                    Some(t) => Some(t.clone()),
                    None => self
                        .ask(|reply| Cmd::StoredToken {
                            job_id: job_id.clone(),
                            reply,
                        })
                        .await
                        .ok()
                        .flatten(),
                };
                tools_list(&job_id, &launch, token.as_deref()).await
            }
            _ => None,
        };
        self.ask(|reply| Cmd::Resume {
            job_id,
            launch,
            token,
            answer,
            message,
            tools,
            reply,
        })
        .await?
    }

    /// `local_agent_diff`: what changed in an edit job's worktree since the
    /// commit it started from ([`git::JobDiff`]), read-only, while it runs
    /// or after. Only a job of this Mac's own state, in its own worktree.
    pub async fn diff(&self, job_id: String) -> Result<JobDiff, String> {
        let (worktree, git_dir, base) = self.ask(|reply| Cmd::DiffTarget { job_id, reply }).await??;
        git::check_worktree(&worktree, &git_dir)?;
        let git = Git::plain(&self.resolver.home_str(), &self.resolver.shell_path().await);
        git.job_diff(&worktree, &base).await
    }

    pub async fn events(&self, job_id: String, since: u64) -> Result<Vec<Entry>, String> {
        self.ask(|reply| Cmd::Events { job_id, since, reply }).await?
    }

    /// The switch in the app's menu and the tray: off stops every job and refuses new ones; on
    /// gets the runtime ready again for someone with a folder shared.
    pub(crate) async fn set_off(&self, off: bool) -> Result<(), String> {
        self.ask(|reply| Cmd::SetOff { off, reply }).await??;
        if !off {
            self.prewarm();
        }
        Ok(())
    }

    /// App exit: stop every job, kill what's left, mark them `interrupted`
    /// and save; bounded to [`EXIT_TIMEOUT`]. Once: both exit events call it
    /// (a tray Quit raises `ExitRequested` and then `Exit`; Cmd+Q only
    /// `Exit`), and the second returns at once.
    pub async fn shutdown(&self) {
        if self.shut_down.swap(true, Ordering::SeqCst) {
            return;
        }
        let (tx, rx) = oneshot::channel();
        if self.cmds.send(Cmd::Shutdown { reply: tx }).is_err() {
            return;
        }
        if tokio::time::timeout(EXIT_TIMEOUT, rx).await.is_err() {
            crate::log_to_file("[local-agent] shutdown timed out");
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum StopKind {
    /// `local_agent_stop`.
    User,
    /// `ExitRequested`.
    AppExit,
    /// Idle, and its slot or memory is wanted: the job stays `waiting`.
    Park,
}

/// Download the runtime and run the login shell probe, in the background.
fn prewarm(resolver: &Arc<Resolver>) {
    resolver.runtime().prewarm();
    let resolver = resolver.clone();
    tauri::async_runtime::spawn(async move { resolver.warm().await });
}

/// The reason on a parked job's exit event.
pub const PARKED: &str = "parked";
/// A message sent to a waiting job counts as an open turn for this long,
/// until the launcher reports the turn's status.
const AWAIT_TURN_GRACE: Duration = Duration::from_secs(120);

/// The least recently active of the idle launchers (id, idle since).
pub(crate) fn oldest_idle<'a>(idle: impl IntoIterator<Item = (&'a str, Instant)>) -> Option<String> {
    idle.into_iter()
        .min_by_key(|(_, since)| *since)
        .map(|(id, _)| id.to_string())
}

/// The idle launchers idle for `after` or longer at `now`.
pub(crate) fn idle_too_long<'a>(
    idle: impl IntoIterator<Item = (&'a str, Instant)>,
    now: Instant,
    after: Duration,
) -> Vec<String> {
    idle.into_iter()
        .filter(|(_, since)| now.saturating_duration_since(*since) >= after)
        .map(|(id, _)| id.to_string())
        .collect()
}

/// A job's final status and the reason when its process exits.
/// `has_session`: the launcher reported a session (so it can be resumed).
pub(crate) fn exit_outcome(
    current: JobStatus,
    stop: Option<StopKind>,
    info: &ExitInfo,
    fatal: Option<&str>,
    has_session: bool,
) -> (JobStatus, String) {
    match stop {
        Some(StopKind::AppExit) => (JobStatus::Interrupted, "the app quit".into()),
        Some(StopKind::Park) if has_session => (JobStatus::Waiting, PARKED.into()),
        Some(StopKind::Park) => (JobStatus::Failed, "parked before it started a session".into()),
        Some(StopKind::User) if info.clean() => (JobStatus::Cancelled, "stopped".into()),
        Some(StopKind::User) => (
            JobStatus::Cancelled,
            format!("stopped (the launcher {})", info.describe()),
        ),
        None => match fatal {
            Some(msg) => (JobStatus::Failed, msg.to_string()),
            // Nothing to resume: it never got as far as a session.
            None if current.is_active() && !has_session => (
                JobStatus::Failed,
                format!("the launcher {} before it started a session", info.describe()),
            ),
            None if current.is_active() => (JobStatus::Interrupted, format!("the launcher {}", info.describe())),
            None => (current, format!("the launcher {}", info.describe())),
        },
    }
}

/// Make (or find) an edit job's worktree. Runs in the command handler.
/// A coding agent's workspace tools list for this launch (board step 4,
/// [`workspace_tools::fetch_list`]), from the launch config's origin; none,
/// with one log line (never the token), when it can't be had.
async fn tools_list(job_id: &str, launch: &LaunchConfig, token: Option<&str>) -> Option<Vec<u8>> {
    match workspace_tools::fetch_list(&launch.api_origin, token).await {
        Ok(list) => Some(list),
        Err(why) => {
            crate::log_to_file(&format!("[local-agent:{job_id}] no workspace tools for this run: {why}"));
            None
        }
    }
}

async fn prepare_edit(git: &Git, edit: &EditPlan, job_id: &str) -> Result<Prepared, String> {
    let git_dir = git.repo_git_dir(&edit.repo).await?;
    let worktree = git
        .ensure_worktree(
            &edit.repo,
            &git_dir,
            &edit.root,
            job_id,
            &edit.branch,
            &edit.base,
            edit.fresh,
        )
        .await?;
    Ok(Prepared { worktree, git_dir })
}

fn check_text(text: String, what: &str) -> Result<String, String> {
    if text.trim().is_empty() {
        return Err(format!("the {what} is empty"));
    }
    if text.len() > MAX_TEXT_BYTES {
        return Err(format!("the {what} is too long (over {} KB)", MAX_TEXT_BYTES / 1024));
    }
    if text.contains('\0') {
        return Err(format!("the {what} contains a NUL character"));
    }
    Ok(text)
}

struct Live {
    gen: u64,
    /// This process's uuid (l1-contract C6).
    run_id: String,
    handle: Handle,
    stop: Option<StopKind>,
    fatal: Option<String>,
    /// A resume not yet confirmed by the launcher's `session` line.
    resume: Option<PendingResume>,
    /// Edit jobs: where commits go.
    edit: Option<EditCtx>,
    /// The agent called `finish` (its summary): commit when its turn ends.
    pending_commit: Option<String>,
    /// The launcher last said anything, or was sent a message.
    last_active: Instant,
    /// A message went to it and no status has come back yet.
    awaiting_turn_since: Option<Instant>,
    /// The loopback port its `ready` line named (our own agent's eve
    /// server; a worker's adapter names none): closed to workers launched
    /// later ([`Actor::closed_ports`]).
    port: Option<u16>,
    /// The launcher's open `prompt`: one at a time.
    prompt: Option<OpenPrompt>,
    /// Paths the person opened to this run with a fence prompt. Memory only,
    /// never a grant: a resume starts without them.
    fence_allowed: Vec<(PathBuf, Access)>,
    /// Prompt ids this run already answered: a repeat is dropped.
    answered: HashSet<String>,
    /// Where Rust runs programs from outside the sandbox, for this run: no
    /// fence ever opens them for writing ([`never_write`]).
    never_write: Arc<Vec<PathBuf>>,
    /// The agent's tool calls of this turn that haven't returned (by
    /// callId): a push commits early only once the asking one is the last.
    tools_running: HashSet<String>,
    /// Git as Rust runs it for this run (it lists the person's git config
    /// for a fence write).
    git: Git,
    /// L4: the worker this run is ([`workers`]): never sent the session
    /// token, and its fence is never widened.
    worker: Option<workers::Worker>,
    /// A worker's `--return-logins`, run once its fence is swept empty
    /// ([`fence::end_of_run`]).
    logins: Option<fence::LoginReturn>,
    /// An event of a kind only Rust writes ([`RUST_OWN_KINDS`]) came from
    /// the agent's side and was dropped: logged the first time only.
    own_kind_logged: bool,
    /// The app's origin, for a coding agent's workspace tool calls (the
    /// launch config's, never the job's or the agent's).
    api_origin: String,
    /// A coding agent's workspace tool calls with the server, by id
    /// ([`workspace_tools`]): aborted on a stop or the run's end.
    tool_calls: HashMap<String, tokio::task::AbortHandle>,
    /// A malformed `tool_call` was dropped: logged the first time only.
    bad_tool_call_logged: bool,
}

impl Live {
    /// A stop or the run's end: every workspace tool call is aborted, and
    /// nothing more is written for them.
    fn abort_tool_calls(&mut self) {
        for (_, call) in self.tool_calls.drain() {
            call.abort();
        }
    }
}

/// A `prompt` the launcher waits on.
struct OpenPrompt {
    id: String,
    /// `push`, `fence`.
    kind: &'static str,
    stage: PromptStage,
    /// Answered no at this point if still open (a little before `timeout`).
    deadline: Instant,
    /// How long the launcher waits, from its `timeoutMs`.
    timeout: Duration,
}

enum PromptStage {
    /// A push asked for before `finish`'s commit landed: asked after it.
    AwaitingCommit(PushAsk),
    /// Rust is reading the repo (its remote) before it asks.
    Preparing,
    /// The native prompt is up.
    Asking(Action),
}

/// What a yes does.
#[derive(Debug)]
pub(crate) enum Action {
    Push(Box<PushPlan>),
    Fence { path: PathBuf, access: Access },
}

/// Prompt ids remembered per run, at most (then forgotten all at once).
const MAX_ANSWERED: usize = 1_024;
/// A fence path's realpath check, at most (a hung network volume).
const FENCE_CHECK_TIMEOUT: Duration = Duration::from_secs(5);
/// A push the app quit in the middle of.
const QUIT_DURING_PUSH: &str = "Native Intelligence quit during the push; it may not have reached the remote, and no pull request \
                                was opened from here. Ask again to push";

/// "5 min", "30 s", "300 ms".
fn human(d: Duration) -> String {
    if d >= Duration::from_secs(60) && d.as_secs().is_multiple_of(60) {
        format!("{} min", d.as_secs() / 60)
    } else if d >= Duration::from_secs(1) {
        format!("{} s", d.as_secs())
    } else {
        format!("{} ms", d.as_millis())
    }
}

/// Where Rust runs programs from outside the sandbox for a launch: the tool
/// PATH's folders, git, gh, ssh, the login shell, node and its install, the
/// launcher, the agent's folder, and the app itself.
fn never_write(launch: &LaunchConfig) -> Vec<PathBuf> {
    let mut out: Vec<PathBuf> = launch
        .tool_path
        .split(':')
        .filter(|d| d.starts_with('/'))
        .map(PathBuf::from)
        .collect();
    out.push(launch.git.clone());
    out.extend(launch.gh.clone());
    out.extend(config::find_tool(&launch.tool_path, "ssh"));
    out.push(PathBuf::from("/usr/bin/ssh"));
    out.extend(std::env::var_os("SHELL").map(PathBuf::from));
    out.push(launch.node.clone());
    // The whole Node install (`…/node/bin/node` → `…/node`), not only the
    // binary; never HOME or above (a `~/bin/node` would close all of HOME).
    let install = launch.node.parent().and_then(Path::parent);
    out.extend(
        install
            .filter(|root| !Path::new(&launch.home).starts_with(root))
            .map(Path::to_path_buf),
    );
    out.push(launch.launcher.clone());
    out.push(PathBuf::from(&launch.agent_dir));
    if let Ok(exe) = std::env::current_exe() {
        let app = exe
            .ancestors()
            .find(|a| a.extension().is_some_and(|e| e == "app"))
            .map(Path::to_path_buf);
        out.push(app.unwrap_or_else(|| exe.parent().map_or(exe.clone(), Path::to_path_buf)));
    }
    out
}

/// The `prompt` event the page and the server see.
fn prompt_event(id: &str, kind: &str, state: &str, why: Option<&str>) -> Value {
    let mut ev = json!({ "kind": "prompt", "id": id, "prompt": kind, "state": state });
    if let Some(why) = why {
        ev["why"] = Value::String(why.to_string());
    }
    ev
}

struct PendingResume {
    /// `local_agent_resume`'s answer, until it is given.
    reply: Option<Reply<StartResult>>,
    /// The job's status before the resume, put back if another launcher
    /// still holds the job.
    prior: JobStatus,
    /// The message the resume is for ([`ResumeMessage`]): sent when the
    /// resume is answered `Ok`, where the relay would have sent it.
    message: Option<(String, Policy)>,
}

/// The launcher's `fatal` when another launcher holds `<jobdir>/.launcher.lock`.
const LOCK_FATAL: &str = "job already running";
const LOCK_ERROR: &str = "this job is still running in another launcher (left over from an earlier run of the app); \
                          wait for it to finish, or end that process, then resume again";

struct Shutdown {
    replies: Vec<oneshot::Sender<()>>,
    kill_at: Instant,
    give_up_at: Instant,
    killed: bool,
}

/// Owns everything: the persisted state, the running launchers, the rings.
/// Tidy edit jobs' worktrees ([`Actor::tidy_candidates`]): looked at at app
/// start and every hour after, done when a day has passed since the last
/// time (relaunches included). Git runs as for a commit, from the person's
/// login shell PATH; nothing that holds work is removed ([`git::tidy_decision`]).
async fn tidy_worktrees(cmds: mpsc::UnboundedSender<Cmd>, resolver: Arc<Resolver>) {
    loop {
        let (tx, rx) = oneshot::channel();
        if cmds.send(Cmd::TidyCandidates { reply: tx }).is_err() {
            return;
        }
        let Ok(list) = rx.await else { return };
        let home = resolver.home_str();
        // The person's Trash, through the system's own call.
        let trash = git::Trash::System;
        // A tidy cut short by a quit: its folder put back, or sent on.
        let root = Path::new(&home).join(".dial8").join("worktrees");
        let t = trash.clone();
        let _ = tokio::task::spawn_blocking(move || git::recover_stranded(&root, &t)).await;
        if !list.is_empty() {
            let due = tokio::task::spawn_blocking(move || tidy_due(list, starts::now_ms()))
                .await
                .unwrap_or_default();
            let (tx, rx) = oneshot::channel();
            if cmds.send(Cmd::TidyClaim { due, reply: tx }).is_err() {
                return;
            }
            let Ok(list) = rx.await else { return };
            let git = Git::plain(&home, &resolver.shell_path().await);
            let mut results = Vec::with_capacity(list.len());
            for (job_id, dir) in list {
                let result = match git::worktree_repo(&dir) {
                    Ok((_, repo)) => git.tidy_worktree(&repo, &dir, &trash).await,
                    Err(e) => Err(e),
                };
                results.push((job_id, result));
            }
            if cmds.send(Cmd::Tidied { results }).is_err() {
                return;
            }
        }
        tokio::time::sleep(Duration::from_secs(60 * 60)).await;
    }
}

/// After app start: if a worker job's fence was swept as a leftover, get a
/// launch config (only then: in packaged mode it may wait on the runtime)
/// and have the actor return its logins ([`Actor::return_leftover_logins`]).
async fn return_leftover_logins(cmds: mpsc::UnboundedSender<Cmd>, resolver: Arc<Resolver>) {
    let (tx, rx) = oneshot::channel();
    if cmds.send(Cmd::LeftoverLogins { reply: tx }).is_err() || !rx.await.unwrap_or(false) {
        return;
    }
    match resolver.resolve(true).await.launch {
        Some(launch) => {
            let _ = cmds.send(Cmd::ReturnLeftoverLogins { launch });
        }
        None => crate::log_to_file(
            "[local-agent] coding agents' logins left from the last run can't be returned: local agents aren't set up",
        ),
    }
}

pub(crate) struct Actor {
    host: Arc<dyn Host>,
    paths: Paths,
    timing: Timing,
    enabled: bool,
    state: StateFile,
    live: HashMap<String, Live>,
    /// Starts between their plan and their launch (an edit job's worktree
    /// is being made). They count toward [`MAX_RUNNING`].
    preparing: HashMap<String, Preparing>,
    /// Jobs whose commit is running; exit waits for them.
    committing: HashSet<String>,
    /// Jobs whose allowed push (and pull request) is running, and how to
    /// stop it (the off switch).
    pushes: HashMap<String, push::Stop>,
    /// Every job's command log.
    log: CommandLog,
    /// Each job's latest model relay token, for its next launch. Memory only:
    /// never written to state.json.
    tokens: HashMap<String, String>,
    /// A coding agent's workspace tools list, fetched for its next launch
    /// (board step 4, [`workspace_tools`]): taken by [`Actor::launch`].
    tools_lists: HashMap<String, Vec<u8>>,
    rings: HashMap<String, Ring>,
    cmds: mpsc::UnboundedReceiver<Cmd>,
    job_rx: mpsc::Receiver<JobMsg>,
    job_tx: mpsc::Sender<JobMsg>,
    next_gen: u64,
    /// The last `seq` of each job whose ring was dropped, so a resumed job
    /// carries on counting and `seq` never repeats within an app run.
    evicted_seq: HashMap<String, u64>,
    max_rings: usize,
    /// False when state.json could be neither read nor moved aside: nothing
    /// is saved over it this run.
    writable: bool,
    /// The app is quitting: no new launches.
    closing: bool,
    shutdown: Option<Shutdown>,
    /// What the tray was last told.
    last_tray: Option<TrayView>,
    /// The model choice, the workers' yes and what Rust found ([`workers`]).
    l4: workers::L4,
    /// A worker's fence: its sweep and its login return ([`fence`]; tests swap them).
    fence: fence::Ops,
    /// Worktrees being tidied right now ([`Actor::tidy_candidates`]): their
    /// jobs can't start or resume until it is done.
    tidying: HashSet<String>,
    /// Starts waiting for a free slot, by job id ([`Plan::Queued`]).
    queued: HashMap<String, Queued>,
    queue_seq: u64,
    /// Jobs whose fence was swept clean at app start, waiting for a launch
    /// config to return their logins ([`Actor::return_leftover_logins`]).
    leftover_logins: Vec<String>,
    /// Setup checks the last run left ([`workers`]' `setup-<agent>-<uuid>`),
    /// swept clean, for the same.
    leftover_setups: Vec<String>,
    /// The cap over the jobs started in the last hour ([`starts`]; their
    /// stamps are in state.json).
    starts: StartWindow,
    /// Folders (by grant id) whose worker's confirm was answered no, or not
    /// at all, and when: not asked about again for [`Timing::worker_backoff`].
    refused_workers: HashMap<String, Instant>,
}

impl Actor {
    pub(crate) async fn run(mut self) {
        if self.enabled {
            self.load();
        }
        self.publish_tray();
        let mut cmds_open = true;
        let mut idle_tick = tokio::time::interval(self.timing.idle_check_every);
        idle_tick.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
        loop {
            let deadline = self
                .shutdown
                .as_ref()
                .map(|s| if s.killed { s.give_up_at } else { s.kill_at });
            tokio::select! {
                cmd = self.cmds.recv(), if cmds_open => match cmd {
                    Some(cmd) => self.on_cmd(cmd),
                    None => cmds_open = false,
                },
                Some(msg) = self.job_rx.recv() => self.on_job(msg),
                _ = tokio::time::sleep_until(deadline.unwrap_or_else(Instant::now)), if deadline.is_some() => {
                    self.on_shutdown_deadline();
                }
                _ = idle_tick.tick(), if !self.live.is_empty() && !self.closing => {
                    let now = Instant::now();
                    self.park_idle(now);
                }
            }
            self.finish_shutdown_if_done();
            self.wake_queue();
            self.publish_tray();
            if !cmds_open && self.live.is_empty() {
                break;
            }
        }
    }

    fn tray_view(&self) -> TrayView {
        let label = |grant_id: &str| {
            if grant_id == workers::BACKGROUND_GRANT {
                return "Background job".to_string();
            }
            self.state
                .grant(grant_id)
                .map(|g| g.label.clone())
                .unwrap_or_else(|| "a folder".into())
        };
        let mut jobs: Vec<TrayJob> = self
            .live
            .iter()
            // Parking keeps the job waiting, quietly.
            .filter(|(_, live)| live.stop != Some(StopKind::Park))
            .filter_map(|(id, live)| {
                let job = self.state.job(id)?;
                let asking = matches!(
                    live.prompt,
                    Some(OpenPrompt {
                        stage: PromptStage::Asking(_),
                        ..
                    })
                );
                let state = if live.stop.is_some() {
                    TrayJobState::Stopping
                } else if asking {
                    TrayJobState::Asking
                } else if job.status == JobStatus::Waiting {
                    TrayJobState::Waiting
                } else {
                    TrayJobState::Working
                };
                Some(TrayJob {
                    id: id.clone(),
                    label: label(&job.grant_id),
                    agent: live.worker.as_ref().map(|w| w.label.clone()),
                    background: job.grant_id == workers::BACKGROUND_GRANT,
                    state,
                })
            })
            .collect();
        jobs.extend(self.preparing.iter().filter(|(_, p)| !p.stopped).map(|(id, p)| TrayJob {
            id: id.clone(),
            label: label(&p.grant_id),
            agent: p.worker.as_ref().map(|w| w.label.clone()),
            background: p.grant_id == workers::BACKGROUND_GRANT,
            // A worker's confirm is up: it waits for the person.
            state: if p.confirming {
                TrayJobState::Asking
            } else {
                TrayJobState::Working
            },
        }));
        jobs.sort_by(|a, b| a.label.cmp(&b.label).then_with(|| a.id.cmp(&b.id)));
        TrayView {
            shown: self.enabled
                && (self.state.off
                    || !self.state.grants.is_empty()
                    || self.has_background_yes()
                    || !self.live.is_empty()),
            off: self.state.off,
            jobs,
            full: self.starts.full(&self.state.starts, starts::now_ms()),
        }
    }

    /// Tell the tray, when what it shows changed. Never while quitting.
    fn publish_tray(&mut self) {
        if self.closing {
            return;
        }
        let view = self.tray_view();
        if self.last_tray.as_ref() != Some(&view) {
            self.host.tray(&view);
            self.last_tray = Some(view);
        }
    }

    /// The person's switch (the app menu's Turn Off, the menu bar's Turn On). Off: every job is stopped as if by the person
    /// (`cancelled`, its session kept) and nothing new starts.
    fn set_off(&mut self, off: bool) -> Result<(), String> {
        if !self.enabled {
            return Err("unavailable in this build".into());
        }
        if self.state.off == off {
            return Ok(());
        }
        self.state.off = off;
        self.save();
        if off {
            self.drop_queue();
        }
        if !off {
            crate::log_to_file("[local-agent] turned on on this Mac");
            return Ok(());
        }
        crate::log_to_file(&format!(
            "[local-agent] turned off on this Mac; stopping {} job(s)",
            self.live.len() + self.preparing.len()
        ));
        for p in self.preparing.values_mut() {
            p.stopped = true;
        }
        // Every coding agent's yes is taken back with it (2026-12-09: there
        // is no per-agent switch in the menu bar any more): its folders' and
        // its background yes. Switching on again asks afresh.
        self.forget_yeses(None);
        // A setup check running now ends at once (its setup keeps nothing).
        self.stop_checks(None, workers::LOCAL_AGENTS_OFF);
        // A push the person allowed stops too: whichever step runs ends, and
        // no pull request is opened.
        for (id, stop) in &self.pushes {
            crate::log_to_file(&format!("[local-agent:{id}] stopping its push"));
            stop.stop();
        }
        let ids: Vec<String> = self.live.keys().cloned().collect();
        for id in ids {
            let _ = self.stop(&id);
        }
        Ok(())
    }

    /// Read state.json and mark what the last run left live as interrupted.
    fn load(&mut self) {
        self.state = match StateFile::load(&self.paths.state_file()) {
            Ok(state) => state,
            Err(e) => {
                crate::log_to_file(&format!("[local-agent] {e}; not saving over it this run"));
                self.writable = false;
                StateFile::default()
            }
        };
        let n = self.state.mark_interrupted(&now_stamp());
        // The hour's starts survive the relaunch; older ones go.
        let counted = self.state.starts.len();
        self.starts.prune(&mut self.state.starts, starts::now_ms());
        if n > 0 {
            crate::log_to_file(&format!(
                "[local-agent] {n} job(s) left running by the last run marked interrupted"
            ));
        }
        if n > 0 || self.state.starts.len() != counted {
            self.save();
        }
        self.report_interrupted_pushes();
        self.sweep_fences_at_start();
        // No background job runs yet: their scratch folders all go (phase 5).
        match std::fs::remove_dir_all(self.paths.background_root()) {
            Err(e) if e.kind() != std::io::ErrorKind::NotFound => {
                crate::log_to_file(&format!("[local-agent] background scratch folders: {e}"));
            }
            _ => {}
        }
        self.load_l4();
    }

    /// A background job's scratch folder (phase 5): `<root>/background/<job
    /// id>`, made fresh and empty for each run, private to this user (0700),
    /// its path canonical. What an earlier run left there goes first.
    fn make_scratch(&self, job_id: &str) -> Result<String, String> {
        if !is_safe_id(job_id) {
            return Err("invalid job id".into());
        }
        let root = self.paths.background_root();
        create_private_dir(&root).map_err(|e| format!("the background folder: {e}"))?;
        let root = std::fs::canonicalize(&root).map_err(|e| format!("the background folder: {e}"))?;
        let dir = root.join(job_id);
        match std::fs::remove_dir_all(&dir) {
            Err(e) if e.kind() != std::io::ErrorKind::NotFound => {
                return Err(format!("its scratch folder: {e}"));
            }
            _ => {}
        }
        // Background jobs run on macOS only (LOCAL_AGENT_RUNS_HERE); elsewhere
        // this compiles and makes the folder, with the user profile's own protection.
        #[cfg(not(unix))]
        std::fs::DirBuilder::new().create(&dir).map_err(|e| format!("its scratch folder: {e}"))?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::{DirBuilderExt, PermissionsExt};
            std::fs::DirBuilder::new()
                .mode(0o700)
                .create(&dir)
                .map_err(|e| format!("its scratch folder: {e}"))?;
            std::fs::set_permissions(&dir, std::fs::Permissions::from_mode(0o700))
                .map_err(|e| format!("its scratch folder: {e}"))?;
        }
        let dir = std::fs::canonicalize(&dir).map_err(|e| format!("its scratch folder: {e}"))?;
        if dir.parent() != Some(root.as_path()) {
            return Err("its scratch folder isn't where it should be".into());
        }
        dir.to_str()
            .map(str::to_string)
            .ok_or_else(|| "its scratch folder's path is not valid UTF-8".into())
    }

    /// A background job's scratch folder goes with its run (phase 5).
    fn remove_scratch(&self, job_id: &str) {
        if !is_safe_id(job_id) {
            return;
        }
        match std::fs::remove_dir_all(self.paths.background_root().join(job_id)) {
            Err(e) if e.kind() != std::io::ErrorKind::NotFound => {
                crate::log_to_file(&format!("[local-agent:{job_id}] its scratch folder: {e}"));
            }
            _ => {}
        }
    }

    /// The worktrees to tidy now: none unless a day has passed since the
    /// last time (state.json `tidiedAt`). Each named one is a folder of
    /// `~/.dial8/worktrees` (not a link) whose job is eligible
    /// ([`tidy_eligible`]); its job can't start or resume until
    /// [`Actor::tidied`].
    fn tidy_candidates(&mut self, now: u64) -> Vec<TidyCandidate> {
        // state.json couldn't be read: every job would look gone. Nothing.
        if !self.enabled || !self.writable || self.closing || !self.tidying.is_empty() {
            return Vec::new();
        }
        if self.state.tidied_at.is_some_and(|t| now.saturating_sub(t) < TIDY_EVERY.as_millis() as u64 && t <= now) {
            return Vec::new();
        }
        self.state.tidied_at = Some(now);
        self.save();
        let Ok(entries) = std::fs::read_dir(self.paths.worktrees()) else {
            return Vec::new();
        };
        let mut out = Vec::new();
        for entry in entries.flatten() {
            let Ok(id) = entry.file_name().into_string() else { continue };
            if !is_safe_id(&id) || !entry.file_type().is_ok_and(|t| t.is_dir()) {
                continue;
            }
            // Cheap checks first, here; the walk of its folder is the tidy
            // task's ([`tidy_due`]), off this actor.
            let job = self.state.job(&id);
            let since = self.job_stamp(job);
            if tidy_eligible(job, self.tidy_busy(&id), since, now).is_none() {
                continue;
            }
            let ended = job.is_some_and(|j| matches!(j.status, JobStatus::Failed | JobStatus::Cancelled));
            out.push(TidyCandidate {
                job_id: id,
                dir: entry.path(),
                since: (!ended).then_some(since),
            });
        }
        out
    }

    /// What [`LocalAgentService::diff`] reads: a job this Mac has a record
    /// of, an edit job with its worktree and the commit it started from.
    fn diff_target(&self, job_id: &str) -> Result<(PathBuf, PathBuf, String), String> {
        if !is_safe_id(job_id) {
            return Err("bad job id".into());
        }
        let job = self.state.job(job_id).ok_or("unknown job")?;
        if job.mode != GrantMode::Edit {
            return Err("only an edit job has changes to show".into());
        }
        let worktree = job.worktree.as_deref().ok_or("this job has no worktree")?;
        let git_dir = job.git_dir.as_deref().ok_or("this job has no worktree")?;
        let base = job.base_commit.clone().ok_or("this job's starting commit isn't known")?;
        let worktree = PathBuf::from(worktree);
        if !worktree.starts_with(self.paths.worktrees()) {
            return Err("this job's worktree isn't one of Native Intelligence's".into());
        }
        Ok((worktree, PathBuf::from(git_dir), base))
    }

    /// When a job last did anything, by its own stamps (ms; 0 for none).
    fn job_stamp(&self, job: Option<&Job>) -> u64 {
        let stamp = |s: Option<&str>| {
            s.and_then(|t| chrono::DateTime::parse_from_rfc3339(t).ok())
                .map_or(0, |t| t.timestamp_millis().max(0) as u64)
        };
        job.map_or(0, |j| stamp(j.ended_at.as_deref()).max(stamp(Some(&j.created_at))))
    }

    /// The job runs, starts, waits in line or commits.
    fn tidy_busy(&self, id: &str) -> bool {
        self.live.contains_key(id) || self.preparing.contains_key(id) || self.queued.contains_key(id) || self.committing.contains(id)
    }

    /// The tidy task's due worktrees ([`tidy_due`]), checked again now: a
    /// job that became busy, or did something, meanwhile is left alone. The
    /// rest are held ([`TIDYING`]) until [`Actor::tidied`].
    fn claim_tidy(&mut self, due: Vec<(String, PathBuf)>, now: u64) -> Vec<(String, PathBuf)> {
        let mut out = Vec::new();
        for (id, dir) in due {
            let job = self.state.job(&id);
            match tidy_eligible(job, self.tidy_busy(&id), self.job_stamp(job), now) {
                Some(why) => {
                    crate::log_to_file(&format!("[local-agent:{id}] tidying its worktree ({why})"));
                    self.tidying.insert(id.clone());
                    out.push((id, dir));
                }
                None => {}
            }
        }
        out
    }

    /// What tidying did: logged per job, and one banner when anything went
    /// to the Trash. A moved worktree is no longer the job's (a resume says
    /// so; a start under its id makes it again from its branch, kept unless
    /// merged).
    fn tidied(&mut self, results: Vec<(String, Result<git::Tidy, String>)>) {
        let mut moved = 0;
        for (id, result) in results {
            self.tidying.remove(&id);
            let from = self.paths.worktrees().join(&id);
            let what = match &result {
                Ok(git::Tidy::Trashed { to, branch_deleted }) => {
                    moved += 1;
                    format!(
                        "moved its worktree {} to the Trash as {}{}",
                        from.display(),
                        to.display(),
                        if *branch_deleted { "; its branch was merged and is deleted" } else { "; its branch is kept" }
                    )
                }
                Ok(git::Tidy::Kept(why)) => format!("kept its worktree: {why}"),
                Err(e) => format!("kept its worktree: it couldn't be checked ({e})"),
            };
            crate::log_to_file(&format!("[local-agent:{id}] {what}"));
            if self.state.job(&id).is_some() {
                self.log.append(&id, Who::App, &what);
            }
            if let (Ok(git::Tidy::Trashed { .. }), Some(job)) = (&result, self.state.job_mut(&id)) {
                job.worktree = None;
            }
        }
        self.save();
        if moved > 0 {
            self.host.notify(
                &format!("Moved {moved} old agent worktree{} to the Trash", if moved == 1 { "" } else { "s" }),
                "Their jobs had ended or sat idle, and nothing in them was uncommitted or only there. Their files \
                 are in the Trash; each job's branch is still in its repository, so the work can be checked out \
                 again from it.",
            );
        }
    }

    /// Nothing runs yet: whatever is still in a job's fence from the last
    /// run of the app goes, and the markers of jobs that no longer exist
    /// with it (after the sweep; never when state.json couldn't be read).
    /// A worker job swept clean here gets its logins back once a launch
    /// config can be had ([`Actor::return_leftover_logins`]).
    fn sweep_fences_at_start(&mut self) {
        // No run is live yet: no coding agent's tools list is wanted.
        if self.writable {
            workspace_tools::clear_lists(&self.paths.root);
        }
        let dir = self.paths.fence_dir();
        for id in fence::marked_jobs(&dir) {
            let swept = (self.fence.sweep)(&dir, &id, fence::Scope::All);
            match self.state.job(&id) {
                Some(job) if job.worker.is_some() && swept.clean => self.leftover_logins.push(id),
                Some(_) => {}
                // A setup check the app quit or crashed during: its logins
                // go back and its folders go once a launch config can be
                // had; one not swept clean stays for the next start.
                None if workers::setup_run_worker(&id).is_some() => {
                    if swept.clean {
                        self.leftover_setups.push(id);
                    } else {
                        crate::log_to_file(&format!(
                            "[local-agent:{id}] a setup check's processes are still running: left for the next start"
                        ));
                    }
                }
                None if self.writable => {
                    if swept.clean {
                        crate::log_to_file(&format!(
                            "[local-agent:{id}] no record of this job: its coding agent's login can't be returned"
                        ));
                    }
                    fence::remove_markers(&dir, &id);
                }
                None => {}
            }
        }
    }

    /// The app-start leftovers' logins ([`Actor::sweep_fences_at_start`]),
    /// with this moment's launch config: each job not running again is swept
    /// once more and, if empty, gets `--return-logins` with the environment
    /// its launch would have.
    fn return_leftover_logins(&mut self, launch: &LaunchConfig) {
        for id in std::mem::take(&mut self.leftover_setups) {
            self.return_setup_logins(&id, launch);
        }
        for id in std::mem::take(&mut self.leftover_logins) {
            if self.live.contains_key(&id) || self.preparing.contains_key(&id) {
                continue;
            }
            match self.leftover_login_return(&id, launch) {
                Ok(run) => {
                    fence::end_of_run(&self.fence, &self.paths.fence_dir(), &id, Some(&run));
                }
                Err(e) => crate::log_to_file(&format!(
                    "[local-agent:{id}] the coding agent's login can't be returned: {e}"
                )),
            }
        }
    }

    /// Our own loopback listeners' ports known right now, for a worker's
    /// `LOCAL_AGENT_CLOSED_PORTS`: every running job's eve server (from its
    /// `ready` line) and, in a build that has it, the automation bridge. A
    /// second line only: each listener has its own secret, and a port opened
    /// after the worker launched isn't in it.
    pub(super) fn closed_ports(&self) -> Vec<u16> {
        let mut ports: Vec<u16> = self.live.values().filter_map(|l| l.port).collect();
        #[cfg(any(debug_assertions, feature = "automation-bridge"))]
        ports.extend(crate::automation::bound_port());
        ports.sort_unstable();
        ports.dedup();
        ports
    }

    /// `--return-logins` for a job that isn't running, from its record.
    fn leftover_login_return(&self, job_id: &str, launch: &LaunchConfig) -> Result<fence::LoginReturn, String> {
        let job = self.state.job(job_id).ok_or("no record of the job")?;
        let worker = job.worker.as_deref().ok_or("not a coding agent's job")?;
        let (folder, extra_read) = match job.mode {
            GrantMode::Edit => (
                self.recheck_worktree(Path::new(job.worktree.as_deref().ok_or("its worktree is unknown")?))?,
                Some(job.git_dir.clone().ok_or("its repository is unknown")?),
            ),
            // A background job's scratch folder is gone with its run: an
            // empty one again (phase 5).
            GrantMode::Read if job.background => (self.make_scratch(job_id)?, None),
            GrantMode::Read => {
                let grant = self.state.grant(&job.grant_id).ok_or("its folder is no longer shared")?;
                (self.recheck_grant(grant)?, None)
            }
        };
        let mut run = workers::login_run_for(launch, worker)?;
        run.closed_ports = self.closed_ports();
        let fences = self.paths.fence_dir();
        run.fence_dir = fences.to_str().ok_or("the fence folder's path is not valid UTF-8")?.to_string();
        let tmp = self.paths.job_tmp(job_id);
        create_private_dir(&tmp).map_err(|e| format!("its temp folder: {e}"))?;
        let tmp = canonical_or(tmp);
        let spec = workers::RunSpec {
            local: None,
            model: workers::ModelChoice::Relay,
            worker: Some(run),
        };
        let env = config::launcher_env(
            launch,
            LaunchEnv {
                job_id,
                folder: &folder,
                mode: job.mode.as_str(),
                tmpdir: tmp.to_str().ok_or("its temp folder's path is not valid UTF-8")?,
                model_token: None,
                extra_read: extra_read.as_deref(),
                run: Some(&spec),
            },
        );
        Ok(fence::LoginReturn {
            program: launch.node.clone(),
            args: vec![spec.entry(launch).into_os_string(), "--return-logins".into()],
            cwd: self.paths.job_dir(job_id),
            env,
        })
    }

    fn save(&self) {
        if !self.enabled || !self.writable {
            return;
        }
        if let Err(e) = self.state.save(&self.paths.state_file()) {
            crate::log_to_file(&format!("[local-agent] saving state failed: {e}"));
        }
    }

    fn on_cmd(&mut self, cmd: Cmd) {
        match cmd {
            Cmd::Snapshot { reply } => {
                let _ = reply.send(self.snapshot());
            }
            Cmd::DeviceId { reply } => {
                let _ = reply.send(self.device_id());
            }
            Cmd::CheckPick { picked, reply } => {
                let _ = reply.send(self.check_pick(&picked));
            }
            Cmd::AddGrant { picked, mode, reply } => {
                let _ = reply.send(self.add_grant(&picked, mode));
            }
            Cmd::RemoveGrant { grant_id, reply } => {
                let _ = reply.send(self.remove_grant(&grant_id));
            }
            Cmd::PlanStart { args, worker, reply } => {
                let _ = reply.send(self.plan_start(&args, worker));
            }
            Cmd::Launch {
                args,
                plan,
                prepared,
                launch,
                tools,
                reply,
            } => {
                self.keep_tools_list(&plan.job_id, tools);
                let _ = reply.send(self.launch_start(&args, plan, prepared, &launch));
            }
            Cmd::SetToken { job_id, token, reply } => {
                let _ = reply.send(self.set_token(&job_id, token));
            }
            Cmd::Send {
                job_id,
                text,
                policy,
                reply,
            } => {
                let _ = reply.send(self.send(&job_id, text, policy));
            }
            Cmd::Stop { job_id, reply } => {
                let _ = reply.send(self.stop(&job_id));
            }
            Cmd::PlanResume {
                job_id,
                message,
                worker,
                reply,
            } => {
                let _ = reply.send(self.plan_resume(&job_id, message.as_deref(), worker));
            }
            Cmd::Resume {
                job_id,
                launch,
                token,
                answer,
                message,
                tools,
                reply,
            } => match {
                self.keep_tools_list(&job_id, tools);
                self.resume(&job_id, &launch, token, answer)
            } {
                Ok((prior, run_id)) => self.await_resume(&job_id, prior, run_id, message, reply),
                Err(e) => {
                    let _ = reply.send(Err(e));
                }
            },
            Cmd::Events { job_id, since, reply } => {
                let _ = reply.send(self.events(&job_id, since));
            }
            Cmd::SetOff { off, reply } => {
                let _ = reply.send(self.set_off(off));
            }
            Cmd::Workers(cmd) => self.on_workers(cmd),
            Cmd::TidyCandidates { reply } => {
                let _ = reply.send(self.tidy_candidates(starts::now_ms()));
            }
            Cmd::Tidied { results } => self.tidied(results),
            Cmd::TidyClaim { due, reply } => {
                let _ = reply.send(self.claim_tidy(due, starts::now_ms()));
            }
            Cmd::DiffTarget { job_id, reply } => {
                let _ = reply.send(self.diff_target(&job_id));
            }
            Cmd::StoredToken { job_id, reply } => {
                let _ = reply.send(self.tokens.get(&job_id).cloned());
            }
            #[cfg(test)]
            Cmd::ForgetTidied { reply } => {
                self.state.tidied_at = None;
                let _ = reply.send(());
            }
            Cmd::LeftoverLogins { reply } => {
                let _ = reply.send(!self.leftover_logins.is_empty() || !self.leftover_setups.is_empty());
            }
            Cmd::ReturnLeftoverLogins { launch } => self.return_leftover_logins(&launch),
            Cmd::Shutdown { reply } => self.begin_shutdown(reply),
        }
    }

    fn device_id(&mut self) -> Result<String, String> {
        if !self.enabled {
            return Err("unavailable in this build".into());
        }
        if let Some(id) = &self.state.device_id {
            return Ok(id.clone());
        }
        let id = uuid::Uuid::new_v4().to_string();
        crate::log_to_file(&format!("[local-agent] this Mac's device id is {id}"));
        self.state.device_id = Some(id.clone());
        self.save();
        Ok(id)
    }

    fn snapshot(&self) -> Snapshot {
        // Being got ready (a worktree, a worker's confirm) counts as live: the
        // relay keeps the server's lease on it meanwhile.
        let readying = |id: &str| self.preparing.get(id).is_some_and(|p| !p.stopped);
        let asking = |id: &str| self.preparing.get(id).is_some_and(|p| p.confirming && !p.stopped);
        let mut jobs: Vec<JobSummary> = self
            .state
            .jobs
            .iter()
            .map(|j| JobSummary {
                id: j.id.clone(),
                grant_id: j.grant_id.clone(),
                request: j.request.clone(),
                mode: j.mode,
                status: j.status,
                created_at: j.created_at.clone(),
                ended_at: j.ended_at.clone(),
                session_id: j.session_id.clone(),
                stream_index: j.stream_index,
                live: self.live.contains_key(&j.id) || readying(&j.id) || self.queued.contains_key(&j.id),
                queued: self.queued.contains_key(&j.id),
                worker: j.worker.clone(),
                asking: asking(&j.id),
                parked: j.parked && !self.live.contains_key(&j.id),
                last_seq: self
                    .rings
                    .get(&j.id)
                    .map(Ring::last_seq)
                    .or_else(|| self.evicted_seq.get(&j.id).copied())
                    .unwrap_or(0),
                run_id: self
                    .live
                    .get(&j.id)
                    .map(|l| l.run_id.clone())
                    .or_else(|| j.run_id.clone()),
                branch: j.branch.clone(),
                commit: j.commit.clone(),
                pull_request: j.pull_request.clone(),
            })
            .collect();
        // A new job has no record until it launches.
        let mut new: Vec<JobSummary> = self
            .preparing
            .iter()
            .filter(|(id, p)| !p.stopped && self.state.job(id).is_none())
            .map(|(id, p)| JobSummary {
                id: id.clone(),
                grant_id: p.grant_id.clone(),
                request: p.request.clone(),
                mode: p.mode,
                status: JobStatus::Starting,
                created_at: p.created_at.clone(),
                ended_at: None,
                session_id: None,
                stream_index: None,
                live: true,
                queued: false,
                worker: p.worker.as_ref().map(|w| w.id.clone()),
                asking: p.confirming,
                parked: false,
                last_seq: self.evicted_seq.get(id).copied().unwrap_or(0),
                run_id: None,
                branch: None,
                commit: None,
                pull_request: None,
            })
            .collect();
        // Starts waiting in line for a slot, in their order.
        let mut waiting: Vec<(&String, &Queued)> = self
            .queued
            .iter()
            .filter(|(id, _)| self.state.job(id).is_none() && !self.preparing.contains_key(*id))
            .collect();
        waiting.sort_by_key(|(_, q)| q.seq);
        new.sort_by(|a, b| a.id.cmp(&b.id));
        jobs.extend(new);
        jobs.extend(waiting.into_iter().map(|(id, q)| JobSummary {
            id: id.clone(),
            grant_id: q.grant_id.clone(),
            request: q.request.clone(),
            mode: q.mode,
            status: JobStatus::Starting,
            created_at: q.created_at.clone(),
            ended_at: None,
            session_id: None,
            stream_index: None,
            live: true,
            queued: true,
            worker: q.worker.clone(),
            asking: false,
            parked: false,
            last_seq: self.evicted_seq.get(id).copied().unwrap_or(0),
            run_id: None,
            branch: None,
            commit: None,
            pull_request: None,
        }));
        // isGit as the folder is now (a stat per grant).
        let grants = self
            .state
            .grants
            .iter()
            .map(|g| Grant {
                is_git: folder::is_git_root(Path::new(&g.path)),
                ..g.clone()
            })
            .collect();
        Snapshot {
            grants,
            jobs,
            off: self.state.off,
        }
    }

    fn check_pick(&self, picked: &Path) -> Result<(PathBuf, bool), String> {
        if !self.enabled {
            return Err("unavailable in this build".into());
        }
        if self.state.off {
            return Err(OFF.into());
        }
        let real = folder::canonical_dir(picked)?;
        folder::check_folder(&real, &self.paths.home, &self.paths.protected)?;
        let is_git = folder::is_git_root(&real);
        Ok((real, is_git))
    }

    fn add_grant(&mut self, picked: &Path, mode: GrantMode) -> Result<Grant, String> {
        let (real, is_git) = self.check_pick(picked)?;
        let path = real
            .to_str()
            .ok_or("that folder's path is not valid UTF-8")?
            .to_string();
        // Only a git repo root can take edits (they go on a worktree of it).
        let mode = if is_git { mode } else { GrantMode::Read };
        if let Some(existing) = self.state.grants.iter_mut().find(|g| g.path == path) {
            existing.is_git = is_git;
            if existing.mode != mode {
                crate::log_to_file(&format!(
                    "[local-agent] {} is now {} ({})",
                    existing.path,
                    mode.as_str(),
                    existing.id
                ));
                existing.mode = mode;
                let grant = existing.clone();
                self.save();
                return Ok(grant);
            }
            return Ok(existing.clone());
        }
        let grant = Grant {
            id: uuid::Uuid::new_v4().to_string(),
            label: folder::label_of(&real),
            path,
            mode,
            added_at: now_stamp(),
            is_git,
        };
        crate::log_to_file(&format!(
            "[local-agent] granted {} ({}) as {}",
            grant.path,
            grant.mode.as_str(),
            grant.id
        ));
        self.state.grants.push(grant.clone());
        self.save();
        Ok(grant)
    }

    fn remove_grant(&mut self, grant_id: &str) -> Result<(), String> {
        if self.state.grant(grant_id).is_none() {
            return Err("unknown folder".into());
        }
        let in_use = self
            .live
            .keys()
            .any(|id| self.state.job(id).is_some_and(|j| j.grant_id == grant_id))
            || self.preparing.values().any(|p| p.grant_id == grant_id);
        if in_use {
            return Err("a local agent is running in this folder; stop it first".into());
        }
        self.state.grants.retain(|g| g.id != grant_id);
        crate::log_to_file(&format!("[local-agent] removed grant {grant_id}"));
        self.save();
        Ok(())
    }

    /// The grant's folder as it is now: same realpath, still allowed.
    fn recheck_grant(&self, grant: &Grant) -> Result<String, String> {
        let real = folder::canonical_dir(Path::new(&grant.path)).map_err(|e| format!("{}: {e}", grant.path))?;
        if real.to_str() != Some(grant.path.as_str()) {
            return Err(format!(
                "{} now resolves to {}; remove it and add the folder again",
                grant.path,
                real.display()
            ));
        }
        folder::check_folder(&real, &self.paths.home, &self.paths.protected)?;
        Ok(grant.path.clone())
    }

    fn can_launch(&self) -> Result<(), String> {
        if !self.enabled {
            return Err("unavailable in this build".into());
        }
        if self.state.off {
            return Err(OFF.into());
        }
        if self.closing {
            return Err("Native Intelligence is quitting".into());
        }
        Ok(())
    }

    /// Launchers holding a slot: running ones (a parked one shutting down
    /// doesn't) and starts being prepared.
    fn slots_taken(&self) -> usize {
        self.live.values().filter(|l| l.stop != Some(StopKind::Park)).count() + self.preparing.len()
    }

    /// When the job is idle (`waiting`, no turn open, no commit pending, not
    /// stopping or resuming), since when.
    fn idle_since(&self, id: &str, live: &Live, now: Instant) -> Option<Instant> {
        let job = self.state.job(id)?;
        let awaiting = live
            .awaiting_turn_since
            .is_some_and(|t| now.saturating_duration_since(t) < AWAIT_TURN_GRACE);
        let idle = job.status == JobStatus::Waiting
            && job.session_id.is_some()
            && live.stop.is_none()
            && live.resume.is_none()
            && live.pending_commit.is_none()
            && !self.committing.contains(id)
            && live.prompt.is_none()
            && !self.pushes.contains_key(id)
            && !awaiting;
        idle.then_some(live.last_active)
    }

    fn idle_jobs(&self, now: Instant, except: &str) -> Vec<(&str, Instant)> {
        self.live
            .iter()
            .filter(|(id, _)| id.as_str() != except)
            .filter_map(|(id, live)| self.idle_since(id, live, now).map(|t| (id.as_str(), t)))
            .collect()
    }

    /// A slot for `job_id`: free already, or freed by parking the least
    /// recently active idle job. Never a running one.
    fn make_room(&mut self, job_id: &str) -> Result<(), String> {
        if self.slots_taken() < MAX_RUNNING {
            return Ok(());
        }
        let victim = oldest_idle(self.idle_jobs(Instant::now(), job_id));
        match victim {
            Some(victim) => {
                self.park(&victim, "another local agent needs its slot");
                Ok(())
            }
            None => Err(format!(
                "{MAX_RUNNING} local agents are already running; stop one first"
            )),
        }
    }

    /// Wake the first start in line when a slot is free, or an idle job can
    /// be parked for it: one at a time, so it takes the slot before the next.
    fn wake_queue(&mut self) {
        let now = Instant::now();
        self.queued
            .retain(|_, q| q.woken_at.is_none_or(|t| now.duration_since(t) < QUEUE_RETRY_WITHIN));
        if self.queued.is_empty() || self.queued.values().any(|q| q.wake.is_none()) {
            return;
        }
        if self.closing || self.state.off {
            self.drop_queue();
            return;
        }
        if self.slots_taken() >= MAX_RUNNING && self.idle_jobs(now, "").is_empty() {
            return;
        }
        let Some(first) = self.queued.iter().min_by_key(|(_, q)| q.seq).map(|(id, _)| id.clone()) else {
            return;
        };
        let q = self.queued.get_mut(&first).expect("listed");
        if q.wake.take().is_some_and(|tx| tx.send(()).is_ok()) {
            q.woken_at = Some(now);
        } else {
            self.queued.remove(&first);
        }
    }

    /// Every start in line is refused ([`QUEUE_DROPPED`]): off, or quitting.
    fn drop_queue(&mut self) {
        for (id, _) in self.queued.drain() {
            crate::log_to_file(&format!("[local-agent:{id}] dropped from the line for a slot"));
        }
    }

    /// Park every job idle for [`Timing::idle_park_after`].
    fn park_idle(&mut self, now: Instant) {
        let idle = idle_too_long(self.idle_jobs(now, ""), now, self.timing.idle_park_after);
        for id in idle {
            self.park(&id, "idle");
        }
    }

    /// Stop an idle launcher, keeping its job `waiting` and resumable.
    fn park(&mut self, job_id: &str, why: &str) {
        let Some(live) = self.live.get_mut(job_id) else { return };
        if live.stop.is_some() {
            return;
        }
        crate::log_to_file(&format!("[local-agent:{job_id}] parking ({why})"));
        self.log.append(job_id, Who::Job, &format!("parked ({why})"));
        live.stop = Some(StopKind::Park);
        live.abort_tool_calls();
        live.handle.stop();
        live.handle
            .escalate(self.timing.stop_term_after, self.timing.stop_kill_after);
    }

    /// Check a start against the grant and the job's own record, and reserve
    /// its slot; an edit job's worktree is made next, outside the actor.
    /// `worker`: the job's, as the handler found it in the bundle's registry.
    fn plan_start(&mut self, args: &Checked, worker: Option<workers::Worker>) -> Result<Plan, String> {
        let job_id = args.job_id.clone().unwrap_or_else(|| uuid::Uuid::new_v4().to_string());
        // Waiting in line: a second start for it (a retried claim) is
        // refused; its own handler, woken, plans it again in its place.
        let place = match self.queued.get(&job_id) {
            Some(q) if q.wake.is_some() => return Err("this job is already waiting for a free slot on this Mac".into()),
            Some(q) => Some(q.seq),
            None => None,
        };
        self.queued.remove(&job_id);
        if self.tidying.contains(&job_id) {
            return Err(TIDYING.into());
        }
        let existing = self.state.job(&job_id).cloned();
        if let Some(job) = &existing {
            if job.background != args.background {
                return Err(if job.background {
                    "this job is a background job; it starts only as one".into()
                } else {
                    "this job isn't a background job".into()
                });
            }
            if job.grant_id != args.grant_id {
                return Err("this job runs in another folder".into());
            }
            if args.mode.is_some_and(|m| m != job.mode) {
                return Err(format!("this job runs in {} mode", job.mode.as_str()));
            }
            workers::check_same_worker(job.worker.as_deref(), args.worker.as_deref(), |r| {
                worker.as_ref().filter(|w| w.id == r).map(|w| w.label.clone())
            })?;
        }
        if let Some(live) = self.live.get(&job_id) {
            if live.stop.is_some() {
                return Err("this job is stopping; try again once it has stopped".into());
            }
            // A retried claim minted a new token: the running launcher gets it
            // (a worker never does: it uses its vendor's model).
            if let Some(token) = args.token.as_ref().filter(|_| live.worker.is_none()) {
                let _ = live.handle.send_line(token_line(token));
            }
            let running = StartResult {
                job_id: job_id.clone(),
                run_id: live.run_id.clone(),
            };
            if let Some(token) = &args.token {
                self.tokens.insert(job_id, token.clone());
            }
            return Ok(Plan::Live(running));
        }
        if self.preparing.contains_key(&job_id) {
            return Err("this job is already starting".into());
        }
        self.can_launch()?;
        // A background job (phase 5) has no grant: its folder is a scratch
        // folder made at its launch, and it only reads.
        let background = args.background;
        let grant = match background {
            true => None,
            false => Some(self.state.grant(&args.grant_id).cloned().ok_or("unknown folder")?),
        };
        let folder = grant.as_ref().map(|g| self.recheck_grant(g)).transpose()?;
        let mode = match background {
            true => GrantMode::Read,
            false => existing.as_ref().map(|j| j.mode).or(args.mode).unwrap_or_default(),
        };
        if grant.as_ref().is_some_and(|g| !g.mode.allows(mode)) {
            return Err("this folder was shared read-only; pick it again and allow changes to edit it".into());
        }
        let grant_id = grant.as_ref().map_or_else(|| workers::BACKGROUND_GRANT.to_string(), |g| g.id.clone());
        let edit = match (mode, &grant, &folder) {
            (GrantMode::Read, _, _) => None,
            (GrantMode::Edit, None, _) | (GrantMode::Edit, _, None) => {
                return Err("a background job only reads".into());
            }
            (GrantMode::Edit, Some(grant), Some(folder)) => {
                if !folder::is_git_root(Path::new(folder)) {
                    return Err("edits need the folder to be a git repository's root".into());
                }
                // A new job's branch: never one another job (recorded, or
                // being made right now) has, however alike their ids start.
                let taken = |b: &str| {
                    self.state.jobs.iter().any(|j| j.branch.as_deref() == Some(b))
                        || self.preparing.values().any(|p| p.branch.as_deref() == Some(b))
                };
                let branch = match existing.as_ref().and_then(|j| j.branch.clone()) {
                    Some(b) => b,
                    None => {
                        let short = git::branch_name(&grant.label, &job_id);
                        match git::fresh_branch(&short, &job_id) {
                            Some(longer) if taken(&short) => longer,
                            _ => short,
                        }
                    }
                };
                // Only a new job's worktree starts from the base it names. A
                // job Rust has a record of keeps the worktree it has, and if
                // that and its branch are both gone, starts again from its
                // own base commit, never a name resolved again.
                let base = match &existing {
                    Some(j) => match j.base_commit.as_deref().filter(|c| push::is_commit_id(c)) {
                        Some(c) => git::Base::Commit(c.to_string()),
                        None => git::Base::Head,
                    },
                    None => match &args.base_branch {
                        Some(name) => {
                            git::check_base_branch(name)?;
                            git::Base::Branch(name.clone())
                        }
                        None => git::Base::Head,
                    },
                };
                Some(EditPlan {
                    repo: PathBuf::from(folder),
                    root: self.paths.worktrees(),
                    branch,
                    base,
                    fresh: existing.is_none(),
                })
            }
        };
        // The job's worker, the one it keeps or the one this start names:
        // the handler's lookup of it, unless that changed since.
        let worker = workers::same_worker(
            existing.as_ref().and_then(|j| j.worker.as_deref()).or(args.worker.as_deref()),
            worker,
        )?;
        // A worker the person said yes to in this folder before runs like
        // our own agent: told and bounded, not asked ([`starts`]).
        let ask = match (&worker, &grant) {
            (Some(w), Some(g)) => !self.worker_remembered(&w.id, &g.path),
            _ => false,
        };
        // A background job runs only on the person's background yes, never
        // asked now (phase 5).
        if background {
            let w = worker.as_ref().ok_or_else(|| {
                format!("{} a background job runs on your own coding agent", workers::BACKGROUND_NOT_ALLOWED)
            })?;
            if !self.background_allowed(&w.id) {
                return Err(format!(
                    "{} {} hasn't been allowed to run background jobs on this computer",
                    workers::BACKGROUND_NOT_ALLOWED,
                    w.label
                ));
            }
        }
        if ask {
            self.check_can_ask(&grant_id)?;
        }
        // A job the person was told of lately isn't counted again.
        let now = starts::now_ms();
        let announced = starts::still_announced(existing.as_ref().and_then(|j| j.announced_at), now);
        if !announced {
            self.check_starts(&job_id, now)?;
        }
        if self.make_room(&job_id).is_err() {
            // Every slot runs a job: wait in line, keeping its place.
            let (tx, wake) = oneshot::channel();
            let seq = place.unwrap_or_else(|| {
                self.queue_seq += 1;
                self.queue_seq
            });
            if place.is_none() {
                crate::log_to_file(&format!("[local-agent:{job_id}] waiting for a free slot ({MAX_RUNNING} running)"));
            }
            self.queued.insert(
                job_id.clone(),
                Queued {
                    grant_id: grant_id.clone(),
                    request: existing.as_ref().map_or(args.request.clone(), |j| j.request.clone()),
                    mode,
                    worker: worker.as_ref().map(|w| w.id.clone()),
                    created_at: existing.as_ref().map_or_else(now_stamp, |j| j.created_at.clone()),
                    seq,
                    wake: Some(tx),
                    woken_at: None,
                },
            );
            return Ok(Plan::Queued { job_id, wake });
        }
        if !announced {
            self.count_start(&job_id, now);
        }
        let request = existing.as_ref().map_or(args.request.as_str(), |j| j.request.as_str());
        let confirm = match (worker.clone().filter(|_| ask), &grant) {
            (Some(w), Some(grant)) => {
                let launch = match existing.as_ref().is_some_and(|j| j.session_id.is_some()) || args.resume.is_some() {
                    true => prompts::WorkerLaunch::Resume { message: None },
                    false => prompts::WorkerLaunch::Start,
                };
                Some(self.confirm_worker(&job_id, w, grant, request, launch))
            }
            _ => None,
        };
        self.preparing.insert(
            job_id.clone(),
            Preparing {
                grant_id,
                stopped: false,
                confirming: confirm.is_some(),
                request: request.to_string(),
                mode,
                worker,
                created_at: existing.as_ref().map_or_else(now_stamp, |j| j.created_at.clone()),
                branch: edit.as_ref().map(|e| e.branch.clone()),
                yeses_at: self.yeses_taken_back(),
            },
        );
        Ok(Plan::Launch(LaunchPlan {
            job_id,
            mode,
            edit,
            confirm,
            answer: None,
        }))
    }

    /// A worker's confirm may go up for a launch in `grant_id` now
    /// ([`starts`]): none is up already, and the person didn't just say no
    /// (or not answer) to one there.
    fn check_can_ask(&mut self, grant_id: &str) -> Result<(), String> {
        if self.preparing.values().any(|p| p.confirming) {
            return Err(starts::ONE_CONFIRM.into());
        }
        let backoff = self.timing.worker_backoff;
        self.refused_workers.retain(|_, at| at.elapsed() < backoff);
        match self.refused_workers.get(grant_id) {
            Some(at) => Err(starts::backed_off(backoff.saturating_sub(at.elapsed()))),
            None => Ok(()),
        }
    }

    /// Count `job_id` against the hour's cap ([`starts`]), in state.json at
    /// once, so a launch that fails later still counted.
    fn count_start(&mut self, job_id: &str, now: u64) {
        StartWindow::record(&mut self.state.starts, job_id, now);
        self.save();
    }

    /// Room in the hour's cap at `now` for `job_id` ([`starts`]); the first
    /// refusal since it filled tells the person.
    fn check_starts(&mut self, job_id: &str, now: u64) -> Result<(), String> {
        let Err(wait) = self.starts.check(&mut self.state.starts, job_id, now) else {
            return Ok(());
        };
        let max = self.starts.max();
        if self.starts.tell() {
            crate::log_to_file(&format!(
                "[local-agent] {max} launches in the last hour: refusing more until the hour is up"
            ));
            let (title, body) = starts::cap_notice(max);
            self.host.notify(&title, &body);
        }
        Err(starts::cap_refusal(max, wait))
    }

    /// Put up a worker's native confirm for a launch of `job_id` in `grant`
    /// ([`starts`]); the person's answer comes on the [`Confirm`].
    fn confirm_worker(
        &self,
        job_id: &str,
        worker: workers::Worker,
        grant: &Grant,
        request: &str,
        launch: prompts::WorkerLaunch<'_>,
    ) -> Confirm {
        let wait = self.timing.worker_confirm;
        let prompt = prompts::worker_prompt(
            &worker.label,
            &grant.label,
            &grant.path,
            request,
            launch,
            wait,
        );
        crate::log_to_file(&format!("[local-agent:{job_id}] asking: {}", prompt.title));
        self.log
            .append(job_id, Who::Ask, &format!("{}: {}", worker.id, prompt.title));
        let (tx, answer) = oneshot::channel();
        self.host.ask(Some(job_id), &prompt, wait, tx);
        Confirm { worker, answer, wait }
    }

    /// What a launch's confirm said, in the command log; a no (or no
    /// answer) holds off `grant_id`'s next confirm. `None`: it had none, and
    /// the person is told it started, unless they were told before.
    /// `keep`: a yes may be remembered for the folder; false when a yes was
    /// taken back while its confirm was up (the agent removed, or Local
    /// Agents switched off): a yes clicked then is never kept.
    fn admit(&mut self, job_id: &str, grant_id: &str, answer: Option<Answer>, resumed: bool, keep: bool) -> Result<Admit, String> {
        let announced = starts::still_announced(self.state.job(job_id).and_then(|j| j.announced_at), starts::now_ms());
        match answer {
            None if announced => Ok(Admit::Announced),
            None => Ok(Admit::Told { resumed }),
            Some(Ok(worker)) => {
                self.log.append(job_id, Who::You, "allowed the coding agent to work in this folder");
                // Remembered for this worker in this folder ([`starts`]).
                if let Some(grant) = self.state.grant(grant_id).cloned().filter(|_| keep) {
                    self.remember_worker_folder(&worker, &grant.path);
                }
                Ok(Admit::Confirmed)
            }
            Some(Err((who, why))) => {
                crate::log_to_file(&format!("[local-agent:{job_id}] {why}"));
                self.log.append(job_id, who, &why);
                self.refused_workers.insert(grant_id.to_string(), Instant::now());
                Err(why)
            }
        }
    }

    /// The banner for a launch nobody on this Mac confirmed just now
    /// ([`starts`]); `agent`, a worker's label.
    fn tell_started(&self, job_id: &str, mode: GrantMode, resumed: bool, agent: Option<&str>) {
        if self.state.job(job_id).is_some_and(|j| j.background) {
            let (title, body) = starts::background_notice(agent.unwrap_or("Your coding agent"), resumed);
            self.host.notify(&title, &body);
            return;
        }
        let label = self
            .state
            .job(job_id)
            .and_then(|j| self.state.grant(&j.grant_id))
            .map_or("a folder", |g| g.label.as_str());
        let (title, body) = starts::started_notice(label, mode, resumed, agent);
        self.host.notify(&title, &body);
    }

    /// Launch a planned start: a new job, or one Rust already has a record
    /// of (resumed from its own session), or one only the server remembers
    /// (resumed from `resume`).
    /// The list a launch of `job_id` gets ([`Actor::launch`]): this one, or
    /// none (never an earlier launch's).
    fn keep_tools_list(&mut self, job_id: &str, tools: Option<Vec<u8>>) {
        match tools {
            Some(list) => self.tools_lists.insert(job_id.to_string(), list),
            None => self.tools_lists.remove(job_id),
        };
    }

    /// A coding agent's `tool_call` (board step 4, [`workspace_tools`]):
    /// posted with the job's freshest token, answered on its stdin. Only a
    /// live worker run that isn't stopping; at most
    /// [`workspace_tools::MAX_IN_FLIGHT`] at once.
    fn on_tool_call(&mut self, job_id: &str, gen: u64, call: workspace_tools::ToolCall) {
        let token = self.tokens.get(job_id).cloned();
        let tx = self.job_tx.clone();
        let Some(live) = self.live.get_mut(job_id) else { return };
        if live.worker.is_none() || live.stop.is_some() {
            return;
        }
        let answer_now = |live: &Live, line: String| {
            if live.handle.send_line(line).is_err() {
                crate::log_to_file(&format!("[local-agent:{job_id}] a workspace tool's answer couldn't be written"));
            }
        };
        if live.tool_calls.contains_key(&call.id) {
            crate::log_to_file(&format!("[local-agent:{job_id}] workspace tool call {} is with the server already", call.id));
            return;
        }
        if live.tool_calls.len() >= workspace_tools::MAX_IN_FLIGHT {
            let line = workspace_tools::err_line(
                &call.id,
                &format!(
                    "{} workspace tool calls are running already; wait for one to finish.",
                    workspace_tools::MAX_IN_FLIGHT
                ),
                Some("BUSY"),
            );
            return answer_now(live, line);
        }
        let Some(token) = token else {
            let line = workspace_tools::err_line(
                &call.id,
                "This job has no Native Intelligence session to run the tool with.",
                Some("UNAVAILABLE"),
            );
            return answer_now(live, line);
        };
        let origin = live.api_origin.clone();
        let body = workspace_tools::call_body(
            &call,
            workspace_tools::session_id_for(job_id),
            workspace_tools::time_zone(),
        );
        let (id, job) = (call.id.clone(), job_id.to_string());
        let task = tokio::spawn(async move {
            let line = workspace_tools::call(&origin, &token, &call, body).await;
            let _ = tx
                .send(JobMsg {
                    job_id: job,
                    gen,
                    event: JobEvent::ToolAnswered { id: call.id, line },
                })
                .await;
        });
        live.tool_calls.insert(id, task.abort_handle());
    }

    /// A workspace tool call's answer: written only if the call still waits
    /// in this run (not stopped, not aborted).
    fn on_tool_answered(&mut self, job_id: &str, id: &str, line: String) {
        let Some(live) = self.live.get_mut(job_id) else { return };
        if live.tool_calls.remove(id).is_none() || live.stop.is_some() {
            return;
        }
        if live.handle.send_line(line).is_err() {
            crate::log_to_file(&format!("[local-agent:{job_id}] a workspace tool's answer couldn't be written"));
        }
    }

    fn launch_start(
        &mut self,
        args: &Checked,
        mut plan: LaunchPlan,
        prepared: Result<Option<Prepared>, String>,
        launch: &LaunchConfig,
    ) -> Result<StartResult, String> {
        let job_id = plan.job_id.clone();
        let prepared_as = self.preparing.remove(&job_id);
        let stopped = prepared_as.as_ref().is_some_and(|p| p.stopped);
        let keep = prepared_as.is_some_and(|p| p.yeses_at == self.yeses_taken_back()) && !self.state.off;
        let resumed = self.state.job(&job_id).is_some_and(|j| j.session_id.is_some()) || args.resume.is_some();
        let admit = self.admit(&job_id, &args.grant_id, plan.answer.take(), resumed, keep)?;
        let prepared = prepared?;
        if stopped {
            return Err("stopped before it started".into());
        }
        if self.closing {
            return Err("Native Intelligence is quitting".into());
        }
        let background = self.state.job(&job_id).map_or(args.background, |j| j.background);
        let (folder, edit) = if background {
            // Phase 5: no grant; a fresh empty scratch folder, read only.
            if plan.mode != GrantMode::Read || prepared.is_some() {
                return Err("a background job only reads".into());
            }
            (self.make_scratch(&job_id)?, None)
        } else {
            let grant = self.state.grant(&args.grant_id).cloned().ok_or("unknown folder")?;
            let grant_folder = self.recheck_grant(&grant)?;
            if !grant.mode.allows(plan.mode) {
                return Err("this folder was shared read-only; pick it again and allow changes to edit it".into());
            }
            match (plan.mode, &prepared) {
                (GrantMode::Read, _) => (grant_folder, None),
                (GrantMode::Edit, Some(p)) => (self.recheck_worktree(&p.worktree.dir)?, Some(p)),
                (GrantMode::Edit, None) => return Err("an edit job needs its worktree".into()),
            }
        };
        let existing = self.state.job(&job_id).cloned();
        let first = match &existing {
            Some(Job {
                session_id: Some(session),
                stream_index,
                ..
            }) => resume_line(session, stream_index.unwrap_or(0)),
            _ => match &args.resume {
                Some(r) => resume_line(&r.eve_session_id, r.stream_index),
                // A job Rust has a record of runs its own request, never one
                // the page sends again.
                None => start_line(existing.as_ref().map_or(&args.request, |j| &j.request)),
            },
        };
        let is_new = existing.is_none();
        if is_new {
            let mut job = Job::new(&job_id, &args.grant_id, &args.request, JobStatus::Starting, &now_stamp());
            job.mode = plan.mode;
            job.background = background;
            job.worker = args.worker.clone();
            // 721: checked against the registry with the run (workers::check_start).
            job.worker_model = args.model.clone();
            job.worker_effort = args.effort.clone();
            if let Some(r) = &args.resume {
                job.session_id = Some(r.eve_session_id.clone());
                job.stream_index = Some(r.stream_index);
            }
            self.state.jobs.push(job);
        }
        if let (Some(job), Some(p)) = (self.state.job_mut(&job_id), edit) {
            job.worktree = Some(folder.clone());
            job.branch = Some(p.worktree.branch.clone());
            job.git_dir = Some(p.git_dir.display().to_string());
            if job.base_commit.is_none() {
                job.base_commit = p.worktree.base.clone();
                job.base_branch = p.worktree.base_branch.clone();
            }
        }
        if let Some(token) = &args.token {
            self.tokens.insert(job_id.clone(), token.clone());
        }
        if let Some(p) = edit.filter(|p| p.worktree.base.is_some()) {
            let sha = p.worktree.base.as_deref().unwrap_or("HEAD");
            // The base branch the job keeps with that commit (a rebuilt
            // worktree's too).
            let name = self
                .state
                .job(&job_id)
                .filter(|j| j.base_commit.as_deref() == Some(sha))
                .and_then(|j| j.base_branch.clone());
            let from = match name {
                Some(name) => format!("{name} at {sha}"),
                None => sha.to_string(),
            };
            self.log.append(
                &job_id,
                Who::App,
                &format!(
                    "git worktree add {} -b {} (from {from})",
                    p.worktree.dir.display(),
                    p.worktree.branch,
                ),
            );
        }
        let edit_ctx = edit.map(|p| {
            let base = self.state.job(&job_id).and_then(|j| j.base_commit.clone());
            EditCtx::new(launch, p.worktree.dir.clone(), p.git_dir.clone(), base)
        });
        match self.launch(&job_id, &folder, plan.mode, launch, first, edit_ctx, admit) {
            Ok(run_id) => {
                if let Some(j) = self.state.job_mut(&job_id) {
                    j.status = JobStatus::Starting;
                    j.ended_at = None;
                }
                self.save();
                Ok(StartResult { job_id, run_id })
            }
            Err(e) => {
                if is_new {
                    self.state.jobs.retain(|j| j.id != job_id);
                    // Its markers go with it: `launch` has swept its fence
                    // and returned its logins already ([`fence::end_of_run`]).
                    fence::remove_markers(&self.paths.fence_dir(), &job_id);
                    // The job's folder may hold a worker's private home, with
                    // links to the person's keychain folder and login (and any
                    // the agent made): `remove_dir_all` removes a link, never
                    // what it points at.
                    let _ = std::fs::remove_dir_all(self.paths.job_dir(&job_id));
                    let _ = std::fs::remove_dir_all(self.paths.job_tmp(&job_id));
                }
                if background {
                    self.remove_scratch(&job_id);
                }
                self.save();
                Err(e)
            }
        }
    }

    /// An edit job's worktree as it is now: a realpath that may be shared
    /// (inside HOME, not Native Intelligence's data).
    fn recheck_worktree(&self, dir: &Path) -> Result<String, String> {
        let real = folder::canonical_dir(dir).map_err(|e| format!("the job's worktree: {e}"))?;
        if !real.starts_with(self.paths.worktrees()) {
            return Err(format!("{} is not one of Native Intelligence's worktrees", real.display()));
        }
        folder::check_folder(&real, &self.paths.home, &self.paths.protected)?;
        real.to_str()
            .map(str::to_string)
            .ok_or_else(|| "the worktree's path is not valid UTF-8".to_string())
    }

    fn set_token(&mut self, job_id: &str, token: String) -> Result<(), String> {
        // A start waiting in line keeps its newest token for when its turn comes.
        if self.state.job(job_id).is_none() && !self.preparing.contains_key(job_id) && !self.queued.contains_key(job_id) {
            return Err("unknown job".into());
        }
        if let Some(live) = self.live.get(job_id) {
            // A worker never gets the session token ([`workers`]).
            if live.stop.is_none() && live.worker.is_none() {
                live.handle.send_line(token_line(&token)).map_err(|e| match e {
                    TrySendError::Full(_) => "the agent isn't taking messages right now; try again".to_string(),
                    TrySendError::Closed(_) => "this job isn't running".to_string(),
                })?;
            }
        }
        self.tokens.insert(job_id.to_string(), token);
        Ok(())
    }

    /// A job a resume may launch, and its grant: not running or starting,
    /// with a session, in a folder still shared.
    /// `None` for the grant: a background job's (it has none).
    fn resumable(&self, job_id: &str) -> Result<(Job, Option<Grant>), String> {
        let job = self.state.job(job_id).cloned().ok_or("unknown job")?;
        if self.tidying.contains(job_id) {
            return Err(TIDYING.into());
        }
        if self.live.contains_key(job_id) {
            return Err("this job is already running".into());
        }
        if self.preparing.contains_key(job_id) {
            return Err("this job is already starting".into());
        }
        self.can_launch()?;
        if job.session_id.is_none() {
            return Err("this job never started a session; start a new one".into());
        }
        // A background job has no grant (phase 5).
        if job.background {
            return Ok((job, None));
        }
        let grant = self
            .state
            .grant(&job.grant_id)
            .cloned()
            .ok_or("its folder is no longer shared; add it again and start a new job")?;
        Ok((job, Some(grant)))
    }

    /// Before a resume launches ([`starts`]): it counts against the hour's
    /// cap, and a worker's puts its confirm up, holding a slot meanwhile.
    /// `worker`: the job's, as the handler found it in the bundle's registry.
    fn plan_resume(
        &mut self,
        job_id: &str,
        message: Option<&str>,
        worker: Option<workers::Worker>,
    ) -> Result<Option<Confirm>, String> {
        let (job, grant) = self.resumable(job_id)?;
        let worker = workers::same_worker(job.worker.as_deref(), worker)?;
        // Asked only where the person hasn't said yes to it before ([`starts`]).
        // A background job is never asked: its background yes holds, or it
        // is refused (phase 5).
        let worker = match &grant {
            Some(grant) => worker.filter(|w| !self.worker_remembered(&w.id, &grant.path)),
            None => {
                let allowed = worker.as_ref().is_some_and(|w| self.background_allowed(&w.id));
                if !allowed {
                    return Err(format!(
                        "{} background jobs on its coding agent were switched off on this computer",
                        workers::BACKGROUND_NOT_ALLOWED
                    ));
                }
                None
            }
        };
        if let (Some(_), Some(grant)) = (&worker, &grant) {
            self.check_can_ask(&grant.id)?;
        }
        // A revival of a job the person was told of lately is neither counted nor told.
        let now = starts::now_ms();
        let announced = starts::still_announced(job.announced_at, now);
        if !announced {
            self.check_starts(job_id, now)?;
        }
        if worker.is_some() {
            self.make_room(job_id)?;
        }
        if !announced {
            self.count_start(job_id, now);
        }
        let (Some(worker), Some(grant)) = (worker, grant) else {
            return Ok(None);
        };
        let confirm = self.confirm_worker(
            job_id,
            worker.clone(),
            &grant,
            &job.request,
            prompts::WorkerLaunch::Resume { message },
        );
        self.preparing.insert(
            job_id.to_string(),
            Preparing {
                grant_id: grant.id,
                stopped: false,
                confirming: true,
                request: job.request.clone(),
                mode: job.mode,
                worker: Some(worker),
                created_at: job.created_at.clone(),
                branch: job.branch.clone(),
                yeses_at: self.yeses_taken_back(),
            },
        );
        Ok(Some(confirm))
    }

    /// Respawn with `resume`; returns the job's status before it and the new
    /// run's id. `answer`: what the person said to its confirm, when it had
    /// one ([`Actor::plan_resume`]).
    fn resume(
        &mut self,
        job_id: &str,
        launch: &LaunchConfig,
        token: Option<String>,
        answer: Option<Answer>,
    ) -> Result<(JobStatus, String), String> {
        // The slot its confirm held; a stop or the off switch meanwhile wins.
        let held = answer.is_some().then(|| self.preparing.remove(job_id)).flatten();
        let grant_id = self.state.job(job_id).map(|j| j.grant_id.clone()).unwrap_or_default();
        let keep = held.as_ref().is_some_and(|p| p.yeses_at == self.yeses_taken_back()) && !self.state.off;
        let admit = self.admit(job_id, &grant_id, answer, true, keep)?;
        if admit == Admit::Confirmed && !held.is_some_and(|p| !p.stopped) {
            return Err("stopped before it started".into());
        }
        let (job, grant) = self.resumable(job_id)?;
        let session_id = job.session_id.clone().ok_or("this job never started a session")?;
        let (folder, edit) = match (&grant, job.mode) {
            // A background job (phase 5): a fresh empty scratch folder again.
            (None, GrantMode::Read) => (self.make_scratch(job_id)?, None),
            (None, GrantMode::Edit) => return Err("a background job only reads".into()),
            (Some(grant), GrantMode::Read) => {
                if !grant.mode.allows(job.mode) {
                    return Err("its folder is now shared read-only; start a new job to read it".into());
                }
                (self.recheck_grant(grant)?, None)
            }
            (Some(grant), GrantMode::Edit) => {
                self.recheck_grant(grant)?;
                if !grant.mode.allows(job.mode) {
                    return Err("its folder is now shared read-only; start a new job to read it".into());
                }
                let (Some(worktree), Some(git_dir)) = (&job.worktree, &job.git_dir) else {
                    return Err("this edit job has no worktree; start a new one".into());
                };
                git::check_worktree(Path::new(worktree), Path::new(git_dir))?;
                let folder = self.recheck_worktree(Path::new(worktree))?;
                let ctx = EditCtx::new(
                    launch,
                    PathBuf::from(&folder),
                    PathBuf::from(git_dir),
                    job.base_commit.clone(),
                );
                (folder, Some(ctx))
            }
        };
        if !self.paths.job_dir(job_id).is_dir() {
            return Err("this job's data is gone".into());
        }
        self.make_room(job_id)?;
        if let Some(token) = token {
            self.tokens.insert(job_id.to_string(), token);
        }
        let run_id = self.launch(
            job_id,
            &folder,
            job.mode,
            launch,
            resume_line(&session_id, job.stream_index.unwrap_or(0)),
            edit,
            admit,
        )?;
        if let Some(j) = self.state.job_mut(job_id) {
            j.status = JobStatus::Starting;
            j.ended_at = None;
        }
        self.save();
        Ok((job.status, run_id))
    }

    /// Hold `local_agent_resume`'s answer until the launcher reports its
    /// session (`Ok`), fails (`Err`, e.g. [`LOCK_ERROR`]), or
    /// [`Timing::resume_confirm_after`] passes (`Ok`: still starting).
    fn await_resume(
        &mut self,
        job_id: &str,
        prior: JobStatus,
        run_id: String,
        message: Option<(String, Policy)>,
        reply: Reply<StartResult>,
    ) {
        let Some(live) = self.live.get_mut(job_id) else {
            let _ = reply.send(Ok(StartResult {
                job_id: job_id.to_string(),
                run_id,
            }));
            return;
        };
        live.resume = Some(PendingResume {
            reply: Some(reply),
            prior,
            message,
        });
        let (tx, gen, id, after) = (
            self.job_tx.clone(),
            live.gen,
            job_id.to_string(),
            self.timing.resume_confirm_after,
        );
        tokio::spawn(async move {
            tokio::time::sleep(after).await;
            let _ = tx
                .send(JobMsg {
                    job_id: id,
                    gen,
                    event: JobEvent::ConfirmTimeout,
                })
                .await;
        });
    }

    /// The resumed launcher is past its start: send the message it was
    /// resumed for, and answer the resume `Ok`.
    fn confirm_resume(&mut self, job_id: &str) {
        let Some(live) = self.live.get_mut(job_id) else { return };
        if let Some(pending) = live.resume.take() {
            let mut answer = Ok(StartResult {
                job_id: job_id.to_string(),
                run_id: live.run_id.clone(),
            });
            if let Some((text, policy)) = pending.message {
                match live.handle.send_line(send_line(&text, policy)) {
                    Ok(()) => {
                        let now = Instant::now();
                        live.last_active = now;
                        live.awaiting_turn_since = Some(now);
                    }
                    Err(_) => answer = Err("resumed, but its message couldn't be sent; send it again".to_string()),
                }
            }
            if let Some(reply) = pending.reply {
                let _ = reply.send(answer);
            }
        }
    }

    /// Spawn the launcher for `job_id` in its job folder and queue `first`;
    /// returns the new run's id. `folder` is what the agent works in: the
    /// grant's folder, or an edit job's worktree. `admit`: how it was let
    /// in ([`starts`]); a worker never runs without the person's yes, and a
    /// launch nobody confirmed puts up its banner.
    #[allow(clippy::too_many_arguments)]
    fn launch(
        &mut self,
        job_id: &str,
        folder: &str,
        mode: GrantMode,
        launch: &LaunchConfig,
        first: String,
        edit: Option<EditCtx>,
        admit: Admit,
    ) -> Result<String, String> {
        if !is_safe_id(job_id) {
            return Err("bad job id".into());
        }
        // L4: the model and worker the handler checked, re-checked now.
        let mut run = self.run_spec(job_id)?;
        // A worker runs on the person's yes: just given, or remembered for it
        // in this folder (checked again now: it may have been switched off).
        if let Some(w) = &run.worker {
            if self.state.job(job_id).is_some_and(|j| j.background) {
                // A background job: only on the background yes (phase 5).
                if !self.background_allowed(&w.worker.id) {
                    return Err(format!(
                        "{} background jobs on {} were switched off on this computer",
                        workers::BACKGROUND_NOT_ALLOWED,
                        w.worker.label
                    ));
                }
            } else {
                let remembered = self
                    .state
                    .job(job_id)
                    .and_then(|j| self.state.grant(&j.grant_id))
                    .is_some_and(|g| self.worker_remembered(&w.worker.id, &g.path));
                if admit != Admit::Confirmed && !remembered {
                    return Err(starts::NOT_CONFIRMED.into());
                }
            }
        }
        // A worker's fence markers, made before it is spawned ([`fence`]),
        // and the loopback ports its fence is to keep away from.
        let list = self.tools_lists.remove(job_id);
        workspace_tools::remove_list(&self.paths.root, job_id);
        if let Some(w) = run.worker.as_mut() {
            let dir = self.paths.fence_dir();
            fence::make_markers(&dir, job_id).map_err(|e| format!("can't make the job's fence markers: {e}"))?;
            w.fence_dir = dir.to_str().ok_or("the fence folder's path is not valid UTF-8")?.to_string();
            w.closed_ports = self.closed_ports();
        }
        let extra_read = match &edit {
            Some(e) => Some(
                e.git_dir
                    .to_str()
                    .ok_or("the repo's git folder is not valid UTF-8")?
                    .to_string(),
            ),
            None => None,
        };
        let dir = self.paths.job_dir(job_id);
        create_private_dir(&dir).map_err(|e| format!("can't create the job folder: {e}"))?;
        let tmp = self.paths.job_tmp(job_id);
        create_private_dir(&tmp).map_err(|e| format!("can't create the job's temp folder: {e}"))?;
        let tmp = canonical_or(tmp);
        let tmp = tmp.to_str().ok_or("the temp folder's path is not valid UTF-8")?;
        // A coding agent's workspace tools, as the server listed them for
        // this launch ([`workspace_tools`]); our own agent never gets any.
        if let (Some(w), Some(list)) = (run.worker.as_mut(), list) {
            w.tools_file = match workspace_tools::write_list(&self.paths.root, job_id, &list) {
                Ok(path) => path.to_str().map(str::to_string),
                Err(e) => {
                    crate::log_to_file(&format!(
                        "[local-agent:{job_id}] no workspace tools for this run: the list couldn't be written ({e})"
                    ));
                    None
                }
            };
        }
        self.next_gen += 1;
        let gen = self.next_gen;
        let run_id = uuid::Uuid::new_v4().to_string();
        let env = config::launcher_env(
            launch,
            LaunchEnv {
                job_id,
                folder,
                mode: mode.as_str(),
                tmpdir: tmp,
                model_token: self.tokens.get(job_id).map(String::as_str),
                extra_read: extra_read.as_deref(),
                run: Some(&run),
            },
        );
        // A worker's logins go back with its own adapter and environment.
        let logins = run.worker.is_some().then(|| fence::LoginReturn {
            program: launch.node.clone(),
            args: vec![run.entry(launch).into_os_string(), "--return-logins".into()],
            cwd: dir.clone(),
            env: env.clone(),
        });
        let spec = SpawnSpec {
            job_id: job_id.to_string(),
            gen,
            program: launch.node.clone(),
            args: vec![run.entry(launch)],
            cwd: dir,
            env,
        };
        // A worker that never got going ends like one that exited: sweep,
        // then its logins, before its caller may remove the folder.
        let failed = |actor: &Self, why: String| {
            workspace_tools::remove_list(&actor.paths.root, job_id);
            if logins.is_some() {
                fence::end_of_run(&actor.fence, &actor.paths.fence_dir(), job_id, logins.as_ref());
            }
            why
        };
        let handle = supervisor::spawn(spec, self.job_tx.clone())
            .map_err(|e| failed(self, format!("could not start the launcher: {e}")))?;
        if handle.send_line(first).is_err() {
            handle.kill_now();
            return Err(failed(self, "the launcher closed its input at once".into()));
        }
        crate::log_to_file(&format!(
            "[local-agent:{job_id}] run {run_id} ({}, {})",
            mode.as_str(),
            run.describe(self.tokens.contains_key(job_id))
        ));
        self.live.insert(
            job_id.to_string(),
            Live {
                gen,
                run_id: run_id.clone(),
                handle,
                stop: None,
                fatal: None,
                resume: None,
                edit,
                pending_commit: None,
                last_active: Instant::now(),
                awaiting_turn_since: None,
                prompt: None,
                fence_allowed: Vec::new(),
                answered: HashSet::new(),
                tools_running: HashSet::new(),
                never_write: Arc::new(never_write(launch)),
                git: Git::from_launch(launch),
                worker: run.worker.as_ref().map(|w| w.worker.clone()),
                logins,
                port: None,
                own_kind_logged: false,
                api_origin: launch.api_origin.clone(),
                tool_calls: HashMap::new(),
                bad_tool_call_logged: false,
            },
        );
        if let Some(job) = self.state.job_mut(job_id) {
            job.run_id = Some(run_id.clone());
            job.parked = false;
            // Told or confirmed now: its revivals for a day are told nothing. A
            // revival leaves the stamp as it was.
            if admit != Admit::Announced {
                job.announced_at = Some(starts::now_ms());
            }
        }
        self.log.append(
            job_id,
            Who::Job,
            &format!(
                "run {run_id} started ({}, {}) in {folder}",
                mode.as_str(),
                run.describe(self.tokens.contains_key(job_id))
            ),
        );
        self.ensure_ring(job_id);
        if let Admit::Told { resumed } = admit {
            self.tell_started(job_id, mode, resumed, run.worker.as_ref().map(|w| w.worker.label.as_str()));
        }
        Ok(run_id)
    }

    fn send(&mut self, job_id: &str, text: String, policy: Policy) -> Result<(), String> {
        let Some(live) = self.live.get_mut(job_id) else {
            return Err(if self.state.job(job_id).is_some() {
                "this job isn't running; resume it first".into()
            } else {
                "unknown job".into()
            });
        };
        if live.stop.is_some() {
            return Err("this job is stopping".into());
        }
        let text = check_text(text, "message")?;
        live.handle.send_line(send_line(&text, policy)).map_err(|e| match e {
            TrySendError::Full(_) => "the agent isn't taking messages right now; try again".to_string(),
            TrySendError::Closed(_) => "this job isn't running".to_string(),
        })?;
        // A turn is coming: not idle, so never parked under the message.
        let now = Instant::now();
        live.last_active = now;
        live.awaiting_turn_since = Some(now);
        Ok(())
    }

    fn stop(&mut self, job_id: &str) -> Result<(), String> {
        if self.queued.remove(job_id).is_some() {
            crate::log_to_file(&format!("[local-agent:{job_id}] stopped while it waited for a free slot"));
            return Ok(());
        }
        if let Some(p) = self.preparing.get_mut(job_id) {
            p.stopped = true;
            return Ok(());
        }
        if self.state.job(job_id).is_none() {
            return Err("unknown job".into());
        }
        if let Some(live) = self.live.get_mut(job_id) {
            if live.stop.is_none() {
                crate::log_to_file(&format!("[local-agent:{job_id}] stop requested"));
                self.log.append(job_id, Who::Job, "stop requested");
                live.stop = Some(StopKind::User);
                live.abort_tool_calls();
                live.handle.stop();
                live.handle
                    .escalate(self.timing.stop_term_after, self.timing.stop_kill_after);
            }
        }
        Ok(())
    }

    fn events(&self, job_id: &str, since: u64) -> Result<Vec<Entry>, String> {
        if self.state.job(job_id).is_none() {
            return Err("unknown job".into());
        }
        Ok(self.rings.get(job_id).map(|r| r.since(since)).unwrap_or_default())
    }

    fn on_job(&mut self, msg: JobMsg) {
        let JobMsg { job_id, gen, event } = msg;
        // These may arrive after their run exited: not gated on the live run.
        let event = match event {
            JobEvent::Committed { run_id, result } => return self.on_committed(&job_id, run_id, result),
            JobEvent::PromptReady { run_id, id, result } => return self.on_prompt_ready(&job_id, &run_id, &id, result),
            JobEvent::PromptExpired { run_id, id } => return self.on_prompt_expired(&job_id, &run_id, &id),
            JobEvent::PromptAnswered { run_id, id, allow } => {
                return self.on_prompt_answered(&job_id, &run_id, &id, allow)
            }
            JobEvent::Pushed { run_id, outcome } => return self.on_pushed(&job_id, run_id, *outcome),
            other => other,
        };
        match self.live.get_mut(&job_id) {
            Some(live) if live.gen == gen => {
                if matches!(event, JobEvent::Line(_)) {
                    live.last_active = Instant::now();
                }
            }
            _ => return, // a run that already ended (or another app run's)
        }
        match event {
            JobEvent::Line(Inbound::Ready {
                port,
                eve_version,
                worker,
            }) => {
                // A worker's adapter names itself and its CLI's version.
                let what = match worker {
                    Some((name, version)) => format!("{name} {}", version.as_deref().unwrap_or("?")),
                    None => format!("eve {}", eve_version.as_deref().unwrap_or("?")),
                };
                crate::log_to_file(&format!("[local-agent:{job_id}] ready on 127.0.0.1:{port} ({what})"));
                if let (Some(live), Ok(port)) = (self.live.get_mut(&job_id), u16::try_from(port)) {
                    live.port = (port != 0).then_some(port);
                }
            }
            JobEvent::Line(Inbound::Session {
                session_id,
                stream_index,
            }) => {
                // L4: a worker's session id must be one its CLI can take ([`workers`]).
                if !self.accepts_session(&job_id, &session_id) {
                    return;
                }
                if let Some(job) = self.state.job_mut(&job_id) {
                    job.session_id = Some(session_id);
                    job.stream_index = Some(stream_index);
                }
                self.save();
                self.confirm_resume(&job_id);
            }
            JobEvent::Line(Inbound::Cursor { stream_index }) => {
                let changed = match self.state.job_mut(&job_id) {
                    Some(job) if job.stream_index != Some(stream_index) => {
                        job.stream_index = Some(stream_index);
                        true
                    }
                    _ => false,
                };
                if changed {
                    self.save();
                }
            }
            JobEvent::Line(Inbound::Fatal { message }) => {
                crate::log_to_file(&format!("[local-agent:{job_id}] fatal: {message}"));
                if let Some(live) = self.live.get_mut(&job_id) {
                    let reply = live.resume.as_mut().and_then(|p| p.reply.take());
                    if let Some(reply) = reply {
                        let _ = reply.send(Err(if message.contains(LOCK_FATAL) {
                            LOCK_ERROR.to_string()
                        } else {
                            format!("the job didn't resume: {message}")
                        }));
                    }
                    live.fatal = Some(message);
                }
            }
            JobEvent::Line(Inbound::Event(event)) => self.on_event(&job_id, event),
            JobEvent::Line(Inbound::Prompt { id, kind, detail }) => self.on_prompt(&job_id, id, kind, &detail),
            JobEvent::Line(Inbound::ToolCall(call)) => self.on_tool_call(&job_id, gen, call),
            JobEvent::Line(Inbound::BadToolCall(field)) => {
                if let Some(live) = self.live.get_mut(&job_id).filter(|l| !l.bad_tool_call_logged) {
                    live.bad_tool_call_logged = true;
                    crate::log_to_file(&format!(
                        "[local-agent:{job_id}] dropped a tool_call with a bad {field} (later ones are dropped without a line)"
                    ));
                }
            }
            JobEvent::ToolAnswered { id, line } => self.on_tool_answered(&job_id, &id, line),
            JobEvent::ConfirmTimeout => self.confirm_resume(&job_id),
            JobEvent::Exited(info) => self.on_exit(&job_id, &info),
            JobEvent::Committed { .. }
            | JobEvent::PromptReady { .. }
            | JobEvent::PromptExpired { .. }
            | JobEvent::PromptAnswered { .. }
            | JobEvent::Pushed { .. } => unreachable!("handled above"),
        }
    }

    fn on_event(&mut self, job_id: &str, event: Value) {
        let kind = event["kind"].as_str().unwrap_or_default().to_string();
        // Rust's own record (a branch, a pull request, a prompt's answer):
        // never taken from the agent's side, ours or a coding agent's.
        if RUST_OWN_KINDS.contains(&kind.as_str()) {
            if let Some(live) = self.live.get_mut(job_id).filter(|l| !l.own_kind_logged) {
                live.own_kind_logged = true;
                crate::log_to_file(&format!(
                    "[local-agent:{job_id}] dropped a {kind:?} event from the agent: only Native Intelligence writes those \
                     (later ones are dropped without a line)"
                ));
            }
            return;
        }
        // Logged and tracked even when the event is too big to keep.
        if kind == "tool" || kind == "tool_result" {
            self.log_tool(job_id, &kind, &event);
            self.track_tool(job_id, &kind, &event);
        }
        let size = event.to_string().len();
        if size > MAX_EVENT_BYTES {
            crate::log_to_file(&format!(
                "[local-agent:{job_id}] dropped a {size}-byte {:?} event",
                event["kind"]
            ));
            return;
        }
        if kind == "status" {
            if let Some(live) = self.live.get_mut(job_id) {
                live.awaiting_turn_since = None;
                if live.stop == Some(StopKind::Park) {
                    // Its `cancelled` on the way out is not the job's: it stays waiting.
                    return;
                }
            }
        }
        // The turn is over (the agent is waiting, or the job ended): any
        // commit `finish` asked for can run now, with every edit of the turn
        // done, including tool calls that ran alongside `finish`.
        let mut turn_over = false;
        if kind == "status" {
            let status = event
                .get("status")
                .and_then(Value::as_str)
                .and_then(JobStatus::from_launcher);
            turn_over = status.is_some_and(|s| !matches!(s, JobStatus::Starting | JobStatus::Running));
            let changed = match (status, self.state.job_mut(job_id)) {
                (Some(status), Some(job)) if job.status != status => {
                    job.status = status;
                    job.ended_at = if status.is_active() { None } else { Some(now_stamp()) };
                    true
                }
                _ => false,
            };
            if changed {
                self.save();
            }
        }
        if kind == "finish" {
            if let Some(live) = self.live.get_mut(job_id).filter(|l| l.edit.is_some()) {
                let summary = event.get("summary").and_then(Value::as_str).unwrap_or_default();
                live.pending_commit = Some(summary.to_string());
            }
        }
        let run_id = self.live.get(job_id).map(|l| l.run_id.clone());
        self.push_event(job_id, event, run_id);
        if turn_over {
            if let Some(live) = self.live.get_mut(job_id) {
                live.tools_running.clear();
            }
            self.kick_commit(job_id);
        }
    }

    /// Start the commit `finish` asked for, if any (its run is live).
    fn kick_commit(&mut self, job_id: &str) {
        let Some(live) = self.live.get_mut(job_id) else { return };
        let (Some(summary), Some(edit)) = (live.pending_commit.take(), live.edit.clone()) else {
            return;
        };
        let (gen, run_id) = (live.gen, live.run_id.clone());
        self.spawn_commit(job_id, gen, run_id, edit, summary);
    }

    /// Commit in the worktree on a task of its own; the result comes back as
    /// [`JobEvent::Committed`].
    fn spawn_commit(&mut self, job_id: &str, gen: u64, run_id: String, edit: EditCtx, summary: String) {
        crate::log_to_file(&format!(
            "[local-agent:{job_id}] committing in {}",
            edit.worktree.display()
        ));
        self.committing.insert(job_id.to_string());
        // A coding agent's commit is checked again for what the fence keeps
        // out ([`git::worker_commit_refuses`]); our own agent's isn't.
        let worker = self.state.job(job_id).is_some_and(|j| j.worker.is_some())
            || self.live.get(job_id).is_some_and(|l| l.worker.is_some());
        // And first, nothing of its fence outside the adapter's tree may race
        // the commit ([`fence`]); the agent itself keeps its session.
        //
        // Known limit: what the agent left running inside its own tree (a
        // command it put in the background) is spared, so it may still be
        // writing while the commit runs. That can't slip anything unchecked
        // in: the commit takes the index as staged, and the staged index is
        // what [`git::worker_commit_refuses`] checked; a later write stays
        // in the worktree, for the next commit (and its check).
        let sweep = worker.then(|| match self.live.get(job_id) {
            Some(live) => fence::Scope::OutsideTree(live.handle.pid),
            None => fence::Scope::All,
        });
        let (tx, id, fences, sweeper) =
            (self.job_tx.clone(), job_id.to_string(), self.paths.fence_dir(), self.fence.sweep.clone());
        tokio::spawn(async move {
            if let Some(scope) = sweep {
                let job = id.clone();
                let _ = tokio::task::spawn_blocking(move || sweeper(&fences, &job, scope)).await;
            }
            let result = edit
                .git
                .commit(&edit.worktree, &edit.git_dir, edit.base.as_deref(), &summary, worker)
                .await;
            let _ = tx
                .send(JobMsg {
                    job_id: id,
                    gen,
                    event: JobEvent::Committed { run_id, result },
                })
                .await;
        });
    }

    /// A commit finished: record it and tell the page (Rust's own `branch`
    /// event, with the next `seq`).
    fn on_committed(&mut self, job_id: &str, run_id: String, result: Result<CommitInfo, String>) {
        self.committing.remove(job_id);
        let event = match result {
            Ok(info) => {
                crate::log_to_file(&format!(
                    "[local-agent:{job_id}] committed {} on {} ({} files)",
                    info.commit, info.branch, info.files_changed
                ));
                if let Some(job) = self.state.job_mut(job_id) {
                    job.commit = Some(info.commit.clone());
                    job.branch = Some(info.branch.clone());
                }
                self.save();
                self.log.append(
                    job_id,
                    Who::App,
                    &format!(
                        "git commit on {}: {} ({} files changed)",
                        info.branch, info.commit, info.files_changed
                    ),
                );
                json!({
                    "kind": "branch",
                    "branch": info.branch,
                    "commit": info.commit,
                    "filesChanged": info.files_changed,
                    "insertions": info.insertions,
                    "deletions": info.deletions,
                })
            }
            Err(e) => {
                crate::log_to_file(&format!("[local-agent:{job_id}] commit failed: {e}"));
                self.log.append(job_id, Who::App, &format!("git commit: {e}"));
                json!({ "kind": "error", "message": format!("the changes couldn't be committed: {e}") })
            }
        };
        let committed = event["kind"] == "branch";
        self.push_event(job_id, event, Some(run_id));
        self.after_commit(job_id, committed);
    }

    fn on_exit(&mut self, job_id: &str, info: &ExitInfo) {
        let Some(mut live) = self.live.remove(job_id) else {
            return;
        };
        // Its workspace tool calls end with it, and its tools list goes.
        live.abort_tool_calls();
        workspace_tools::remove_list(&self.paths.root, job_id);
        // A worker's adapter is gone, for whatever reason (a stop or a park
        // ends here too): whatever is left in its fence goes with it, before
        // anything else (a relaunch, the commit) can happen ([`fence`]).
        // Then, once the fence is seen empty, its logins go back.
        if live.worker.is_some() {
            fence::end_of_run(&self.fence, &self.paths.fence_dir(), job_id, live.logins.as_ref());
        }
        // A background job's scratch folder goes with its run (phase 5).
        if self.state.job(job_id).is_some_and(|j| j.background) {
            self.remove_scratch(job_id);
        }
        let (current, has_session) = self
            .state
            .job(job_id)
            .map_or((JobStatus::Failed, false), |j| (j.status, j.session_id.is_some()));
        let (mut status, mut reason) = exit_outcome(current, live.stop, info, live.fatal.as_deref(), has_session);
        // A resume that never got as far as its session.
        if let Some(pending) = live.resume.take() {
            if live.fatal.as_deref().is_some_and(|f| f.contains(LOCK_FATAL)) {
                // Another launcher still runs this job: it is not failed.
                status = pending.prior;
                reason = LOCK_ERROR.to_string();
            }
            if let Some(reply) = pending.reply {
                let _ = reply.send(Err(format!("the job didn't resume: {reason}")));
            }
        }
        let parked = live.stop == Some(StopKind::Park) && status == JobStatus::Waiting;
        self.log.append(
            job_id,
            Who::Job,
            &format!("run {} ended: {} ({reason})", live.run_id, status.as_str()),
        );
        if let Some(open) = live.prompt.take() {
            crate::log_to_file(&format!(
                "[local-agent:{job_id}] its {} prompt {} was never answered: the launcher exited",
                open.kind, open.id
            ));
            self.log.append(
                job_id,
                Who::Ask,
                &format!(
                    "{} {}: the launcher ended before an answer; nothing done",
                    open.kind, open.id
                ),
            );
        }
        if let Some(job) = self.state.job_mut(job_id) {
            job.status = status;
            job.parked = parked;
            job.ended_at = if parked { None } else { Some(now_stamp()) };
        }
        self.save();
        self.push_event(
            job_id,
            json!({ "kind": "status", "status": status.as_str(), "reason": reason }),
            Some(live.run_id.clone()),
        );
        // `finish` was called, but the turn never reported its end.
        if let (Some(summary), Some(edit)) = (live.pending_commit.take(), live.edit.take()) {
            self.spawn_commit(job_id, live.gen, live.run_id.clone(), edit, summary);
        }
    }

    /// An agent's tool call or its result, in the command log.
    fn log_tool(&self, job_id: &str, kind: &str, event: &Value) {
        let name = event["name"].as_str().unwrap_or("?");
        let what = if kind == "tool" {
            let input = match &event["input"] {
                Value::String(s) => s.clone(),
                other => other.to_string(),
            };
            format!("{name} {input}")
        } else {
            format!("{name} {}", if event["ok"] == true { "ok" } else { "failed" })
        };
        self.log.append(job_id, Who::Agent, &what);
    }

    // ─── prompts (C3) and the push (C5) ──────────────────────────────────

    /// A launcher's `prompt`: checked, then asked natively or refused. Each
    /// id is answered once: a repeat of one still open or already answered
    /// is dropped, not answered again.
    fn on_prompt(&mut self, job_id: &str, id: String, kind: PromptKind, detail: &Value) {
        let Some(live) = self.live.get(job_id) else { return };
        let label = match &kind {
            PromptKind::Push => "push",
            PromptKind::Fence => "fence",
            PromptKind::Other(_) => "other",
        };
        if live.answered.contains(&id) || live.prompt.as_ref().is_some_and(|p| p.id == id) {
            crate::log_to_file(&format!("[local-agent:{job_id}] ignoring a repeat of prompt {id}"));
            self.log.append(
                job_id,
                Who::App,
                &format!("{label} {id} asked again; ignored (each prompt is answered once)"),
            );
            return;
        }
        let refused = if self.state.off {
            Some(OFF.to_string())
        } else if self.closing || live.stop.is_some() {
            Some("the job is stopping".to_string())
        } else if live.prompt.is_some() {
            Some("another question from this job is still open on the Mac".to_string())
        } else if matches!(kind, PromptKind::Fence) && live.worker.is_some() {
            // L4: nothing on the Mac could hold a coding agent to a wider fence.
            Some(workers::NO_WIDER_FENCE.to_string())
        } else {
            None
        };
        if let Some(why) = refused {
            return self.settle_prompt(job_id, &id, label, false, "refused", Some(&why), Who::App);
        }
        let timeout = prompts::prompt_timeout(detail, self.timing.prompt_timeout);
        let result = match kind {
            PromptKind::Push => self.on_push_prompt(job_id, &id, detail, timeout),
            PromptKind::Fence => self.on_fence_prompt(job_id, &id, detail, timeout),
            PromptKind::Other(k) => Err(format!("this version of Native Intelligence can't ask about {k:?}")),
        };
        if let Err(why) = result {
            self.drop_prompt(job_id, &id);
            self.settle_prompt(job_id, &id, label, false, "refused", Some(&why), Who::App);
        }
    }

    /// Answer a prompt: the `prompt_answer` line (if its run still runs),
    /// the `prompt` event, and both logs, under `who` decided.
    #[allow(clippy::too_many_arguments)]
    fn settle_prompt(
        &mut self,
        job_id: &str,
        id: &str,
        kind: &str,
        allow: bool,
        state: &str,
        why: Option<&str>,
        who: Who,
    ) {
        let run_id = self.live.get_mut(job_id).map(|live| {
            if let Err(e) = live.handle.send_line(prompt_answer_line(id, allow)) {
                crate::log_to_file(&format!(
                    "[local-agent:{job_id}] the answer to {id} wasn't delivered: {e}"
                ));
            }
            if live.answered.len() >= MAX_ANSWERED {
                live.answered.clear();
            }
            live.answered.insert(id.to_string());
            live.run_id.clone()
        });
        let why = why.map(|r| format!(": {r}")).unwrap_or_default();
        crate::log_to_file(&format!("[local-agent:{job_id}] {kind} prompt {id} {state}{why}"));
        self.log.append(job_id, who, &format!("{kind} {id} {state}{why}"));
        let why = (!why.is_empty()).then(|| why[2..].to_string());
        self.push_event(job_id, prompt_event(id, kind, state, why.as_deref()), run_id);
    }

    /// Hold the job's one prompt slot for `id`, and answer it no just before
    /// the launcher's `wait` runs out ([`JobEvent::PromptExpired`]) if it is
    /// still open then, whatever stage it is in.
    fn open_prompt(&mut self, job_id: &str, id: &str, kind: &'static str, stage: PromptStage, wait: Duration) {
        let Some(live) = self.live.get_mut(job_id) else { return };
        // A little before the launcher's own deadline, which counts from
        // when it wrote the line ([`prompts::answer_within`]).
        let timeout = prompts::answer_within(wait);
        live.prompt = Some(OpenPrompt {
            id: id.to_string(),
            kind,
            stage,
            deadline: Instant::now() + timeout,
            timeout: wait,
        });
        let (tx, gen, run_id, job_id, id) = (
            self.job_tx.clone(),
            live.gen,
            live.run_id.clone(),
            job_id.to_string(),
            id.to_string(),
        );
        tokio::spawn(async move {
            tokio::time::sleep(timeout).await;
            let _ = tx
                .send(JobMsg {
                    job_id,
                    gen,
                    event: JobEvent::PromptExpired { run_id, id },
                })
                .await;
        });
    }

    /// Forget the job's open prompt `id`, if it is the open one.
    fn drop_prompt(&mut self, job_id: &str, id: &str) -> Option<OpenPrompt> {
        let live = self.live.get_mut(job_id)?;
        if live.prompt.as_ref().is_some_and(|p| p.id == id) {
            live.prompt.take()
        } else {
            None
        }
    }

    /// The job's open prompt is `id`, from run `run_id`.
    fn is_open(&self, job_id: &str, run_id: &str, id: &str) -> bool {
        self.live
            .get(job_id)
            .is_some_and(|l| l.run_id == run_id && l.prompt.as_ref().is_some_and(|p| p.id == id))
    }

    /// Why a question can't go to the person now, if it can't.
    fn cant_ask(&self, job_id: &str) -> Option<String> {
        if self.state.off {
            return Some(OFF.to_string());
        }
        match self.live.get(job_id) {
            Some(live) if live.stop.is_none() && !self.closing => None,
            _ => Some("the job is stopping".to_string()),
        }
    }

    fn on_push_prompt(&mut self, job_id: &str, id: &str, detail: &Value, timeout: Duration) -> Result<(), String> {
        let ask = PushAsk::parse(detail)?;
        let job = self.state.job(job_id).ok_or("unknown job")?;
        let not_edit = "only an edit job's branch can be pushed";
        if job.mode != GrantMode::Edit {
            return Err(not_edit.into());
        }
        let branch = job.branch.clone().ok_or("this job has no branch to push")?;
        if !push::is_job_branch(&branch) {
            return Err(format!("{branch} isn't a branch Native Intelligence made"));
        }
        if self.pushes.contains_key(job_id) {
            return Err("this job's branch is being pushed already".into());
        }
        let has_commit = job.commit.is_some();
        let commit_running = self.committing.contains(job_id);
        let live = self.live.get_mut(job_id).ok_or("this job isn't running")?;
        if live.edit.is_none() {
            return Err(not_edit.into());
        }
        if live.worker.is_some() {
            // A coding agent's push isn't one of its tool calls: the adapter
            // asks once its turn is over, so calls it never closed are stale
            // and must not hold the commit back until the prompt expires.
            live.tools_running.clear();
        }
        let commit_pending = live.pending_commit.is_some();
        if commit_running || commit_pending {
            crate::log_to_file(&format!("[local-agent:{job_id}] push prompt {id} waits for the commit"));
            self.open_prompt(job_id, id, "push", PromptStage::AwaitingCommit(ask), timeout);
            self.commit_for_push(job_id);
            return Ok(());
        }
        if !has_commit {
            return Err("nothing has been committed on this job's branch yet".into());
        }
        self.open_prompt(job_id, id, "push", PromptStage::Preparing, timeout);
        self.prepare_push(job_id, ask)
    }

    /// A push waits on `finish`'s commit, and the push tool waits on the
    /// answer, so the turn can't end: commit now instead, once every other
    /// tool call of the turn has returned (the asking one is the last in
    /// flight). With more still running, it waits for them, or for the
    /// turn's end, as before.
    fn commit_for_push(&mut self, job_id: &str) {
        if self.committing.contains(job_id) {
            return;
        }
        let Some(live) = self.live.get(job_id) else { return };
        let waiting = matches!(
            live.prompt,
            Some(OpenPrompt {
                stage: PromptStage::AwaitingCommit(_),
                ..
            })
        );
        if !waiting || live.pending_commit.is_none() {
            return;
        }
        if live.tools_running.len() > 1 {
            crate::log_to_file(&format!(
                "[local-agent:{job_id}] the push's commit waits for {} tool call(s)",
                live.tools_running.len() - 1
            ));
            return;
        }
        self.kick_commit(job_id);
    }

    /// The agent's tool calls in flight: a call starts with its `tool`
    /// event and ends with its `tool_result`.
    fn track_tool(&mut self, job_id: &str, kind: &str, event: &Value) {
        let Some(live) = self.live.get_mut(job_id) else { return };
        let call = event["callId"].as_str().map(str::to_string);
        if kind == "tool" {
            // No id to match its result: it counts until the turn ends.
            live.tools_running
                .insert(call.unwrap_or_else(|| uuid::Uuid::new_v4().to_string()));
            return;
        }
        if let Some(call) = call {
            if live.tools_running.remove(&call) {
                self.commit_for_push(job_id);
            }
        }
    }

    /// A commit landed (or failed): a push waiting for it is asked now.
    fn after_commit(&mut self, job_id: &str, committed: bool) {
        let more_coming = self.committing.contains(job_id);
        let Some(live) = self.live.get_mut(job_id) else { return };
        let more_coming = more_coming || live.pending_commit.is_some();
        let Some(open) = live.prompt.as_mut() else { return };
        if !matches!(open.stage, PromptStage::AwaitingCommit(_)) || more_coming {
            return;
        }
        let PromptStage::AwaitingCommit(ask) = std::mem::replace(&mut open.stage, PromptStage::Preparing) else {
            return;
        };
        let id = open.id.clone();
        let refused = if !committed {
            Some("the changes couldn't be committed".to_string())
        } else {
            self.cant_ask(job_id)
        };
        let refused = match refused {
            Some(why) => Some(why),
            None => self.prepare_push(job_id, ask).err(),
        };
        if let Some(why) = refused {
            self.drop_prompt(job_id, &id);
            self.settle_prompt(job_id, &id, "push", false, "refused", Some(&why), Who::App);
        }
    }

    /// Find the remote (git, off the actor), then ask about exactly the
    /// commit on the branch now.
    fn prepare_push(&mut self, job_id: &str, ask: PushAsk) -> Result<(), String> {
        let job = self.state.job(job_id).cloned().ok_or("unknown job")?;
        if job.background {
            return Err("a background job can't push".into());
        }
        let grant = self
            .state
            .grant(&job.grant_id)
            .cloned()
            .ok_or("its folder is no longer shared")?;
        let repo = PathBuf::from(self.recheck_grant(&grant)?);
        let branch = job.branch.clone().ok_or("this job has no branch to push")?;
        let commit = job
            .commit
            .clone()
            .filter(|c| push::is_commit_id(c))
            .ok_or("nothing has been committed on this job's branch yet")?;
        let base = job.base_branch.clone();
        let base_commit = job.base_commit.clone().filter(|c| push::is_commit_id(c));
        let live = self.live.get(job_id).ok_or("this job isn't running")?;
        let edit = live.edit.clone().ok_or("only an edit job's branch can be pushed")?;
        let id = live.prompt.as_ref().map(|p| p.id.clone()).ok_or("no open prompt")?;
        let (tx, gen, run_id, job_id) = (self.job_tx.clone(), live.gen, live.run_id.clone(), job_id.to_string());
        tokio::spawn(async move {
            // Where it goes, and everything it would send: a job from a base
            // branch the remote doesn't have is refused before anyone is asked.
            let checked = async {
                let target = push::target(&edit.git, &repo, &branch).await?;
                if let Some(b) = &base {
                    push::check_base_on_remote(&edit.git, &repo, &target.remote, b).await?;
                }
                let sends =
                    push::what_it_sends(&edit.git, &repo, &target.remote, &commit, base_commit.as_deref()).await?;
                // The files it changes, as git has them: the prompt lists them.
                let files = push::changed_files(&edit.git, &repo, &commit, base_commit.as_deref()).await?;
                Ok::<_, String>((target, sends, files))
            };
            let result = checked.await.map(|(target, sends, files)| {
                // What is asked about is exactly what is published: made
                // inert here, for every push (our own agent's too).
                let ask = ask.made_inert(target.repo.as_deref());
                let prompt = prompts::push_prompt(
                    &prompts::PushWhere {
                        branch: &branch,
                        commit: &commit,
                        remote: &target.remote,
                        repo: target.repo.as_deref(),
                        label: &grant.label,
                        base: base.as_deref(),
                        sends,
                        files: &files,
                    },
                    &ask,
                );
                let plan = PushPlan {
                    ctx: PushCtx {
                        git: edit.git,
                        gh: edit.gh,
                        api_origin: edit.api_origin,
                    },
                    repo,
                    branch,
                    commit,
                    target,
                    title: ask.title,
                    body: ask.body,
                    job_base: base,
                    session_id: job_id.clone(),
                    token: None,
                    stop: push::Stop::default(),
                };
                (prompt, Action::Push(Box::new(plan)))
            });
            let _ = tx
                .send(JobMsg {
                    job_id,
                    gen,
                    event: JobEvent::PromptReady { run_id, id, result },
                })
                .await;
        });
        Ok(())
    }

    /// A fence request: its realpath is checked off the actor (a slow or
    /// hung volume never holds it up), then asked.
    fn on_fence_prompt(&mut self, job_id: &str, id: &str, detail: &Value, timeout: Duration) -> Result<(), String> {
        let ask = FenceAsk::parse(detail)?;
        // C3: fence grants are read-only. Refused before anything is checked
        // or shown; an edit job writes only in its own worktree.
        if ask.access == Access::Write {
            return Err(prompts::FENCE_READ_ONLY.into());
        }
        let job = self.state.job(job_id).ok_or("unknown job")?;
        let grant = self
            .state
            .grant(&job.grant_id)
            .cloned()
            .ok_or("its folder is no longer shared")?;
        let live = self.live.get(job_id).ok_or("this job isn't running")?;
        let (never_write, git) = (live.never_write.clone(), live.git.clone());
        let (home, protected) = (self.paths.home.clone(), self.paths.protected.clone());
        self.open_prompt(job_id, id, "fence", PromptStage::Preparing, timeout);
        let live = self.live.get(job_id).ok_or("this job isn't running")?;
        let (tx, gen, run_id, job_id, id) = (
            self.job_tx.clone(),
            live.gen,
            live.run_id.clone(),
            job_id.to_string(),
            id.to_string(),
        );
        tokio::spawn(async move {
            let own = PathBuf::from(&grant.path);
            // A write must not reach anything git reads or runs as the person
            // (their config files, its includes, the programs it names).
            // Writes are refused above; this keeps the write rules whole as
            // defense in depth.
            let mut never_write = never_write.as_ref().clone();
            if ask.access == Access::Write {
                let listed = git
                    .run_with(
                        &own,
                        &["config", "--list", "--show-origin", "--show-scope", "-z"],
                        &[],
                        FENCE_CHECK_TIMEOUT,
                    )
                    .await;
                match listed {
                    Ok(out) => never_write.extend(prompts::git_config_paths(&out, &own, &home)),
                    Err(e) => {
                        let result = Err(format!("git's config couldn't be read to check the path: {e}"));
                        let _ = tx
                            .send(JobMsg {
                                job_id,
                                gen,
                                event: JobEvent::PromptReady { run_id, id, result },
                            })
                            .await;
                        return;
                    }
                }
            }
            let check = tokio::task::spawn_blocking(move || {
                let rules = FenceRules {
                    home: &home,
                    protected: &protected,
                    own: &own,
                    never_write: &never_write,
                };
                let real = prompts::check_fence(&ask, &rules)?;
                let prompt = prompts::fence_prompt(&real, &grant.label, ask.reason.as_deref());
                Ok((
                    prompt,
                    Action::Fence {
                        path: real,
                        access: ask.access,
                    },
                ))
            });
            let result = match tokio::time::timeout(FENCE_CHECK_TIMEOUT, check).await {
                Ok(Ok(result)) => result,
                Ok(Err(e)) => Err(format!("the path couldn't be checked: {e}")),
                Err(_) => Err(format!("the path took over {FENCE_CHECK_TIMEOUT:?} to check")),
            };
            let _ = tx
                .send(JobMsg {
                    job_id,
                    gen,
                    event: JobEvent::PromptReady { run_id, id, result },
                })
                .await;
        });
        Ok(())
    }

    /// A prompt was checked: ask the person, or refuse. A fence path this
    /// run already has (as wide) is allowed without asking again.
    fn on_prompt_ready(
        &mut self,
        job_id: &str,
        run_id: &str,
        id: &str,
        result: Result<(NativePrompt, Action), String>,
    ) {
        let preparing = self.is_open(job_id, run_id, id)
            && self.live.get(job_id).is_some_and(|l| {
                matches!(
                    l.prompt,
                    Some(OpenPrompt {
                        stage: PromptStage::Preparing,
                        ..
                    })
                )
            });
        if !preparing {
            crate::log_to_file(&format!(
                "[local-agent:{job_id}] prompt {id} closed while it was checked; dropped"
            ));
            return;
        }
        let kind = self
            .live
            .get(job_id)
            .and_then(|l| l.prompt.as_ref())
            .map_or("push", |p| p.kind);
        let result = match self.cant_ask(job_id) {
            Some(why) => Err(why),
            None => result,
        };
        match result {
            Err(why) => {
                self.drop_prompt(job_id, id);
                self.settle_prompt(job_id, id, kind, false, "refused", Some(&why), Who::App);
            }
            Ok((prompt, Action::Fence { path, access })) => {
                let already = self.live.get(job_id).is_some_and(|l| {
                    l.fence_allowed
                        .iter()
                        .any(|(p, a)| path.starts_with(p) && a.covers(access))
                });
                if already {
                    let why = format!(
                        "{} {} was already allowed for this run",
                        access.as_str(),
                        path.display()
                    );
                    self.drop_prompt(job_id, id);
                    self.settle_prompt(job_id, id, kind, true, "allowed", Some(&why), Who::App);
                } else {
                    self.ask_person(job_id, prompt, Action::Fence { path, access });
                }
            }
            Ok((prompt, action)) => self.ask_person(job_id, prompt, action),
        }
    }

    /// Show the native prompt for the job's open prompt, for what is left of
    /// its deadline; the answer comes back as [`JobEvent::PromptAnswered`].
    fn ask_person(&mut self, job_id: &str, prompt: NativePrompt, action: Action) {
        let Some(live) = self.live.get_mut(job_id) else { return };
        let Some(open) = live.prompt.as_mut() else { return };
        open.stage = PromptStage::Asking(action);
        let left = open.deadline.saturating_duration_since(Instant::now());
        let (id, kind, gen, run_id) = (open.id.clone(), open.kind, live.gen, live.run_id.clone());
        if left.is_zero() {
            // Its expiry is on the way.
            return;
        }
        crate::log_to_file(&format!("[local-agent:{job_id}] asking: {}", prompt.title));
        self.log
            .append(job_id, Who::Ask, &format!("{kind} {id}: {}", prompt.title));
        self.push_event(job_id, prompt_event(&id, kind, "asking", None), Some(run_id.clone()));
        let (answer, answered) = oneshot::channel();
        self.host.ask(Some(job_id), &prompt, left, answer);
        let (tx, job_id) = (self.job_tx.clone(), job_id.to_string());
        tokio::spawn(async move {
            let allow = answered.await.unwrap_or(false);
            let _ = tx
                .send(JobMsg {
                    job_id,
                    gen,
                    event: JobEvent::PromptAnswered { run_id, id, allow },
                })
                .await;
        });
    }

    /// The person answered. A yes counts only while the prompt is open, the
    /// job still runs and local agents are on; a late answer never acts.
    fn on_prompt_answered(&mut self, job_id: &str, run_id: &str, id: &str, allow: bool) {
        let asking = self.is_open(job_id, run_id, id)
            && self.live.get(job_id).is_some_and(|l| {
                matches!(
                    l.prompt,
                    Some(OpenPrompt {
                        stage: PromptStage::Asking(_),
                        ..
                    })
                )
            });
        if !asking {
            crate::log_to_file(&format!(
                "[local-agent:{job_id}] prompt {id} answered after it closed; nothing done"
            ));
            let yes = if allow { "yes" } else { "no" };
            self.log.append(
                job_id,
                Who::You,
                &format!("{id} answered {yes} after it closed; nothing done"),
            );
            return;
        }
        let blocked = self.cant_ask(job_id);
        let open = self.drop_prompt(job_id, id).expect("checked");
        let PromptStage::Asking(action) = open.stage else {
            return;
        };
        let allow = allow && blocked.is_none();
        if let (true, Action::Fence { path, access }) = (allow, &action) {
            if let Some(live) = self.live.get_mut(job_id) {
                live.fence_allowed.push((path.clone(), *access));
            }
        }
        let state = if allow { "allowed" } else { "denied" };
        self.settle_prompt(job_id, id, open.kind, allow, state, blocked.as_deref(), Who::You);
        if let (true, Action::Push(plan)) = (allow, action) {
            self.spawn_push(job_id, run_id, *plan);
        }
    }

    /// Nobody answered in time: no, once; the alert has closed itself.
    fn on_prompt_expired(&mut self, job_id: &str, run_id: &str, id: &str) {
        if !self.is_open(job_id, run_id, id) {
            return;
        }
        let Some(open) = self.drop_prompt(job_id, id) else {
            return;
        };
        let why = format!("nobody answered within {}", human(open.timeout));
        self.settle_prompt(job_id, id, open.kind, false, "expired", Some(&why), Who::App);
    }

    /// Push and open the pull request on a task of its own; the outcome
    /// comes back as [`JobEvent::Pushed`]. Marked on disk first, so a quit
    /// meanwhile is reported at the next launch.
    fn spawn_push(&mut self, job_id: &str, run_id: &str, mut plan: PushPlan) {
        // The session token as it is now (the relay refreshes it).
        plan.token = self.tokens.get(job_id).cloned();
        let stop = push::Stop::default();
        plan.stop = stop.clone();
        crate::log_to_file(&format!(
            "[local-agent:{job_id}] pushing {} ({}) to {}",
            plan.branch,
            &plan.commit[..7],
            plan.target.remote
        ));
        self.log.append(
            job_id,
            Who::App,
            &format!(
                "pushing {} ({}) to {} as you, from {}",
                plan.branch,
                &plan.commit[..7],
                plan.target.remote,
                plan.repo.display()
            ),
        );
        if let Some(job) = self.state.job_mut(job_id) {
            job.push_running = Some(PushMarker {
                branch: plan.branch.clone(),
                commit: plan.commit.clone(),
                remote: plan.target.remote.clone(),
            });
        }
        self.save();
        self.pushes.insert(job_id.to_string(), stop);
        let gen = self.live.get(job_id).map_or(0, |l| l.gen);
        let (tx, job_id, run_id) = (self.job_tx.clone(), job_id.to_string(), run_id.to_string());
        tokio::spawn(async move {
            let outcome = push::push_and_open(plan).await;
            let _ = tx
                .send(JobMsg {
                    job_id,
                    gen,
                    event: JobEvent::Pushed {
                        run_id,
                        outcome: Box::new(outcome),
                    },
                })
                .await;
        });
    }

    /// The push and its pull request are done: record and report them.
    fn on_pushed(&mut self, job_id: &str, run_id: String, outcome: PushOutcome) {
        self.pushes.remove(job_id);
        for line in &outcome.ran {
            self.log.append(job_id, Who::App, line);
        }
        if let Some(job) = self.state.job_mut(job_id) {
            job.push_running = None;
            if let Ok((url, _)) = &outcome.result {
                job.pull_request = Some(url.clone());
            }
        }
        self.save();
        match &outcome.result {
            Ok((url, _)) => crate::log_to_file(&format!("[local-agent:{job_id}] pull request {url}")),
            Err(e) => crate::log_to_file(&format!("[local-agent:{job_id}] push or pull request failed: {e}")),
        }
        self.push_event(job_id, outcome.event(), Some(run_id));
    }

    /// At launch: a push the last run was in the middle of when it quit.
    /// Reported as failed (it may or may not have reached the remote).
    fn report_interrupted_pushes(&mut self) {
        let mut cut: Vec<(String, Option<String>, PushMarker)> = Vec::new();
        for job in &mut self.state.jobs {
            if let Some(marker) = job.push_running.take() {
                cut.push((job.id.clone(), job.run_id.clone(), marker));
            }
        }
        if cut.is_empty() {
            return;
        }
        self.save();
        for (job_id, run_id, m) in cut {
            crate::log_to_file(&format!(
                "[local-agent:{job_id}] Native Intelligence quit while pushing {}; reported as failed",
                m.branch
            ));
            self.log.append(
                &job_id,
                Who::App,
                &format!(
                    "{QUIT_DURING_PUSH} ({} {} to {})",
                    m.branch,
                    &m.commit[..7.min(m.commit.len())],
                    m.remote
                ),
            );
            self.push_event(
                &job_id,
                json!({
                    "kind": "pull_request",
                    "ok": false,
                    "branch": m.branch,
                    "commit": m.commit,
                    "remote": m.remote,
                    "pushed": Value::Null,
                    "error": QUIT_DURING_PUSH,
                }),
                run_id,
            );
        }
    }

    fn push_event(&mut self, job_id: &str, event: Value, run_id: Option<String>) {
        let entry = self.ensure_ring(job_id).push(event, run_id);
        self.host.emit(&EventPayload {
            job_id: job_id.to_string(),
            seq: entry.seq,
            run_id: entry.run_id,
            event: entry.event,
        });
    }

    fn ensure_ring(&mut self, job_id: &str) -> &mut Ring {
        if !self.rings.contains_key(job_id) {
            // Make room: drop the rings of the oldest jobs without a process.
            while self.rings.len() >= self.max_rings {
                let victim = self
                    .rings
                    .keys()
                    .filter(|id| !self.live.contains_key(*id))
                    .min_by_key(|id| self.state.job(id).map(|j| j.created_at.clone()).unwrap_or_default())
                    .cloned();
                match victim {
                    Some(v) => {
                        if let Some(ring) = self.rings.remove(&v) {
                            self.evicted_seq.insert(v, ring.last_seq());
                        }
                    }
                    None => break,
                }
            }
            let first = self.evicted_seq.remove(job_id).map_or(1, |last| last + 1);
            self.rings
                .insert(job_id.to_string(), Ring::starting_at(RING_CAP, first));
        }
        self.rings.get_mut(job_id).expect("ring just ensured")
    }

    fn begin_shutdown(&mut self, reply: oneshot::Sender<()>) {
        self.closing = true;
        self.drop_queue();
        // A setup check's process group is killed now: nothing outlives the
        // app (its logins go back at the next start, sweep_fences_at_start).
        self.stop_checks(None, "the app is quitting");
        if let Some(sd) = &mut self.shutdown {
            sd.replies.push(reply);
            return;
        }
        if self.live.is_empty() && self.committing.is_empty() {
            let _ = reply.send(());
            return;
        }
        crate::log_to_file(&format!(
            "[local-agent] app quitting: stopping {} job(s), {} commit(s) and {} push(es) running",
            self.live.len(),
            self.committing.len(),
            self.pushes.len()
        ));
        for live in self.live.values_mut() {
            if live.stop.is_none() {
                live.stop = Some(StopKind::AppExit);
            }
            live.abort_tool_calls();
            live.handle.stop();
        }
        let now = Instant::now();
        self.shutdown = Some(Shutdown {
            replies: vec![reply],
            kill_at: now + self.timing.exit_kill_after,
            give_up_at: now + self.timing.exit_give_up_after,
            killed: false,
        });
    }

    fn on_shutdown_deadline(&mut self) {
        let Some(sd) = self.shutdown.as_mut() else { return };
        if !sd.killed {
            sd.killed = true;
            crate::log_to_file(&format!(
                "[local-agent] {} job(s) still running at quit: killing",
                self.live.len()
            ));
            for live in self.live.values() {
                live.handle.kill_now();
            }
            return;
        }
        // Their exits never arrived in time: record them as ended anyway.
        if !self.committing.is_empty() {
            crate::log_to_file(&format!(
                "[local-agent] {} commit(s) unfinished at quit; the changes stay in the worktree",
                self.committing.len()
            ));
            self.committing.clear();
        }
        let now = now_stamp();
        for (id, live) in self.live.drain() {
            if let Some(job) = self.state.job_mut(&id) {
                match live.stop {
                    Some(StopKind::User) => job.status = JobStatus::Cancelled,
                    Some(StopKind::Park) if job.session_id.is_some() => {
                        job.status = JobStatus::Waiting;
                        job.parked = true;
                        continue;
                    }
                    _ => job.status = JobStatus::Interrupted,
                }
                job.ended_at = Some(now.clone());
            }
        }
    }

    fn finish_shutdown_if_done(&mut self) {
        if self.shutdown.is_some() && self.live.is_empty() && self.committing.is_empty() {
            let sd = self.shutdown.take().expect("checked");
            self.save();
            crate::log_to_file("[local-agent] every job stopped");
            for reply in sd.replies {
                let _ = reply.send(());
            }
        }
    }
}
