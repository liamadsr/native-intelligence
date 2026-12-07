//! Model servers installed on this computer, running or not, and the models
//! they keep on disk (docs/plans/models-and-jobs.md, "Built: local models
//! found for you, one per job").
//!
//! The fixed ports ([`super::workers::detect_all`]) only see a server that
//! runs. A person who installed Ollama or LM Studio and downloaded a model
//! but closed the app would see "nothing found", so this looks in the places
//! those apps install to and keep their models:
//!
//! - **Ollama:** the app at `/Applications/Ollama.app` or
//!   `~/Applications/Ollama.app`, or the `ollama` command in Homebrew's and
//!   `/usr/local`'s `bin` (the app's installer and Homebrew's cask link it
//!   there, into the app). Its models: the manifests under
//!   `~/.ollama/models/manifests/<registry>/<namespace>/<model>/<tag>`, or
//!   under `$OLLAMA_MODELS` when the app's own environment sets it (an app
//!   started from the Dock doesn't see a shell's exports).
//! - **LM Studio:** the app at `/Applications/LM Studio.app` or
//!   `~/Applications/LM Studio.app`. Its models: `~/.lmstudio/models/<publisher>/<model>/`
//!   (LM Studio's documented layout), else the older `~/.cache/lm-studio/models`.
//!   A folder moved elsewhere in its My Models tab isn't read.
//!
//! **Names only.** A directory listing and nothing else: no manifest, no blob,
//! no weight file is opened. Ollama's cloud models (`-cloud`, `:cloud`) are
//! left out by name; a renamed one can't be told by its name, which is why
//! nothing here is ever used before its server runs and is checked as today
//! (its maker's signature on the port, then `/api/show`'s `remote_host`).
//!
//! **Starting a server.** Ollama only ([`can_start`]): the app its maker
//! signed ([`app_signed`]: the same Developer ID requirement as the port's
//! listener), at one of the places above, through the system's launcher
//! (`open -g -a`), and only for a server the person said yes to. A Homebrew
//! build of Ollama (the `ollama` command outside the app) is never started
//! and, as today, never used. LM Studio is never started and its models on
//! disk are never offered: not proven on a real install (its folder names
//! may not be the ids its server lists, and opening the app doesn't
//! necessarily start its server). It is still reported as installed, and
//! when its server runs its models are listed from the server.
//!
//! No other server is looked for: llama.cpp, Jan and the rest answer on a
//! loopback port with no maker's signature to check, so anything could take
//! that port first and receive a job's data. "Add a server" covers them, with
//! its own confirm on this computer.
//!
//! macOS only: elsewhere nothing is found (the local agent is off there).

use std::path::{Path, PathBuf};
use std::time::Duration;

use serde::Serialize;

use super::workers::{check_model_id, LocalServer};

/// Models kept per server, at most (as the running list).
const MAX_MODELS: usize = 100;
/// Directory entries read per folder, at most: a junk folder can't make a listing slow.
const MAX_ENTRIES: usize = 2_000;
/// How long a started app gets to bring its server up.
pub const START_WAIT: Duration = Duration::from_secs(45);
/// How often the port is looked at while it starts.
const START_POLL: Duration = Duration::from_millis(500);

/// One server found on disk.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Installed {
    pub server: LocalServer,
    /// The app bundle, when there is one at a standard place (the only thing
    /// ever started).
    #[serde(skip)]
    pub app: Option<PathBuf>,
    /// Only a command outside any app was found (a Homebrew build): it is
    /// never started, and never used when it runs ([`super::workers::check_listener_on`]).
    pub command_only: bool,
    /// The models it keeps on disk, by the id its server lists them under.
    pub models: Vec<String>,
}

/// Where to look: the home folder and `OLLAMA_MODELS` (the app's own environment).
#[derive(Debug, Clone)]
pub struct Places {
    pub home: PathBuf,
    pub ollama_models: Option<PathBuf>,
    /// The roots apps install to (`/Applications`, `~/Applications`).
    pub app_roots: Vec<PathBuf>,
    /// Where an `ollama` command is linked (Homebrew, `/usr/local`).
    pub command_dirs: Vec<PathBuf>,
}

impl Places {
    /// This computer's.
    pub fn here() -> Option<Places> {
        let home = dirs::home_dir()?;
        let ollama_models = std::env::var_os("OLLAMA_MODELS")
            .map(PathBuf::from)
            .filter(|p| p.is_absolute());
        Some(Places {
            app_roots: vec![PathBuf::from("/Applications"), home.join("Applications")],
            command_dirs: vec![PathBuf::from("/opt/homebrew/bin"), PathBuf::from("/usr/local/bin")],
            home,
            ollama_models,
        })
    }
}

fn app_name(server: LocalServer) -> &'static str {
    match server {
        LocalServer::Ollama => "Ollama.app",
        LocalServer::LmStudio => "LM Studio.app",
    }
}

/// The app's bundle at a standard place, if one is there (a real folder, not a link).
fn find_app(places: &Places, server: LocalServer) -> Option<PathBuf> {
    places
        .app_roots
        .iter()
        .map(|root| root.join(app_name(server)))
        .find(|p| std::fs::symlink_metadata(p).is_ok_and(|m| m.is_dir()))
}

/// The `ollama` commands linked at the usual places: whether any is outside
/// an `Ollama.app` (a Homebrew build), and the app any of them is inside.
fn ollama_commands(places: &Places) -> (bool, Option<PathBuf>) {
    let mut outside = false;
    let mut inside = None;
    for dir in &places.command_dirs {
        let Ok(real) = std::fs::canonicalize(dir.join("ollama")) else { continue };
        match real.ancestors().find(|a| a.extension().is_some_and(|e| e == "app")) {
            Some(app) if app.file_name().is_some_and(|n| n == "Ollama.app") => inside = Some(app.to_path_buf()),
            _ => outside = true,
        }
    }
    (outside, inside)
}

/// Subfolders of `dir` (not links: a listing never leaves the models folder), sorted, capped.
fn subdirs(dir: &Path) -> Vec<(String, PathBuf)> {
    let Ok(read) = std::fs::read_dir(dir) else { return Vec::new() };
    let mut out: Vec<(String, PathBuf)> = read
        .take(MAX_ENTRIES)
        .flatten()
        .filter(|e| e.file_type().is_ok_and(|t| t.is_dir()))
        .filter_map(|e| Some((e.file_name().into_string().ok()?, e.path())))
        .filter(|(n, _)| !n.starts_with('.'))
        .collect();
    out.sort();
    out
}

/// Files of `dir` (not links), by name, sorted, capped.
fn files(dir: &Path) -> Vec<String> {
    let Ok(read) = std::fs::read_dir(dir) else { return Vec::new() };
    let mut out: Vec<String> = read
        .take(MAX_ENTRIES)
        .flatten()
        .filter(|e| e.file_type().is_ok_and(|t| t.is_file()))
        .filter_map(|e| e.file_name().into_string().ok())
        .filter(|n| !n.starts_with('.'))
        .collect();
    out.sort();
    out
}

fn keep(out: &mut Vec<String>, id: String) {
    let cloud = id.ends_with("-cloud") || id.ends_with(":cloud");
    if !cloud && check_model_id(&id).is_ok() && !id.to_ascii_lowercase().contains("embed") && !out.contains(&id) && out.len() < MAX_MODELS {
        out.push(id);
    }
}

/// Ollama's model names from its manifests folder, as its server lists them:
/// `registry.ollama.ai/library/qwen3/1.7b` is `qwen3:1.7b`, another
/// namespace keeps it (`ns/model:tag`), another registry too
/// (`host/ns/model:tag`). Names of folders and files only.
pub fn ollama_models(models_dir: &Path) -> Vec<String> {
    let mut out = Vec::new();
    for (registry, rdir) in subdirs(&models_dir.join("manifests")) {
        for (namespace, ndir) in subdirs(&rdir) {
            for (model, mdir) in subdirs(&ndir) {
                for tag in files(&mdir) {
                    let id = match (registry.as_str(), namespace.as_str()) {
                        ("registry.ollama.ai", "library") => format!("{model}:{tag}"),
                        ("registry.ollama.ai", ns) => format!("{ns}/{model}:{tag}"),
                        (reg, ns) => format!("{reg}/{ns}/{model}:{tag}"),
                    };
                    keep(&mut out, id);
                }
            }
        }
    }
    out
}

/// LM Studio's downloaded models: `<publisher>/<model>` for each folder of
/// its documented layout that holds a file.
pub fn lmstudio_models(models_dir: &Path) -> Vec<String> {
    let mut out = Vec::new();
    for (publisher, pdir) in subdirs(models_dir) {
        for (model, mdir) in subdirs(&pdir) {
            let has_weights = !files(&mdir).is_empty() || !subdirs(&mdir).is_empty();
            if has_weights {
                keep(&mut out, format!("{publisher}/{model}"));
            }
        }
    }
    out
}

/// Both servers, as installed on this computer. Directory listings only.
pub fn scan(places: &Places) -> Vec<Installed> {
    let mut out = Vec::new();
    let (outside, linked_app) = ollama_commands(places);
    let app = find_app(places, LocalServer::Ollama).or(linked_app);
    if app.is_some() || outside {
        let dir = places.ollama_models.clone().unwrap_or_else(|| places.home.join(".ollama/models"));
        out.push(Installed {
            server: LocalServer::Ollama,
            command_only: app.is_none(),
            app,
            models: ollama_models(&dir),
        });
    }
    if let Some(app) = find_app(places, LocalServer::LmStudio) {
        let new = places.home.join(".lmstudio/models");
        let dir = if new.is_dir() { new } else { places.home.join(".cache/lm-studio/models") };
        out.push(Installed {
            server: LocalServer::LmStudio,
            command_only: false,
            app: Some(app),
            models: lmstudio_models(&dir),
        });
    }
    out
}

/// This computer's servers on disk (none outside macOS: the local agent is off there).
pub async fn scan_here() -> Vec<Installed> {
    if !cfg!(target_os = "macos") {
        return Vec::new();
    }
    let Some(places) = Places::here() else { return Vec::new() };
    tokio::task::spawn_blocking(move || scan(&places)).await.unwrap_or_default()
}

/// The app at `app` is the maker's: `codesign` checks its seal against the
/// same Developer ID requirement as the port's listener.
pub async fn app_signed(app: &Path, server: LocalServer) -> Result<(), String> {
    let literal = format!("={}", server.requirement());
    let path = app.to_str().ok_or("the app's path isn't valid UTF-8")?;
    let (signed, _) = super::workers::run_tool("/usr/bin/codesign", &["--verify", "-R", &literal, path]).await?;
    if !signed {
        return Err(format!("{path} isn't signed by {}'s maker", server.name()));
    }
    Ok(())
}

/// A server whose app may be opened for a job, and whose models on disk are
/// offered before it runs: Ollama only (LM Studio unproven, see above).
pub fn can_start(server: LocalServer) -> bool {
    server == LocalServer::Ollama
}

/// Open the maker's app (in the background, through the system's launcher)
/// and wait, at most [`START_WAIT`], for its server to answer on its port
/// with its maker's process ([`super::workers::detect_checked_one`]). The
/// person said yes to this server before (the caller checks).
pub async fn start(server: LocalServer, app: &Path) -> Result<(), String> {
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (server, app);
        return Err("starting a model server is for macOS only".into());
    }
    #[allow(unreachable_code)]
    {
        if !can_start(server) {
            return Err(format!("{} isn't opened for a job: open it yourself", server.name()));
        }
        app_signed(app, server).await?;
        let path = app.to_str().ok_or("the app's path isn't valid UTF-8")?;
        crate::log_to_file(&format!("[local-agent] starting {} for a model call", server.name()));
        let (opened, _) = super::workers::run_tool("/usr/bin/open", &["-g", "-a", path]).await?;
        if !opened {
            return Err(format!("{} couldn't be opened", server.name()));
        }
        let until = tokio::time::Instant::now() + START_WAIT;
        while tokio::time::Instant::now() < until {
            tokio::time::sleep(START_POLL).await;
            if super::workers::detect_checked_one(server).await.running {
                return Ok(());
            }
        }
        Err(format!("{} was opened, but its server didn't answer within {} seconds", server.name(), START_WAIT.as_secs()))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn touch(p: &Path) {
        std::fs::create_dir_all(p.parent().unwrap()).unwrap();
        std::fs::write(p, b"{}").unwrap();
    }

    fn places(root: &Path) -> Places {
        Places {
            home: root.join("home"),
            ollama_models: None,
            app_roots: vec![root.join("Applications"), root.join("home/Applications")],
            command_dirs: vec![root.join("brew/bin"), root.join("usr/local/bin")],
        }
    }

    #[test]
    fn ollama_names_come_from_its_manifest_folders_as_its_server_lists_them() {
        let dir = tempfile::tempdir().unwrap();
        let m = dir.path().join("manifests");
        touch(&m.join("registry.ollama.ai/library/qwen3/1.7b"));
        touch(&m.join("registry.ollama.ai/library/gpt-oss/120b-cloud"));
        touch(&m.join("registry.ollama.ai/library/nomic-embed-text/latest"));
        touch(&m.join("registry.ollama.ai/someone/tiny/q4"));
        touch(&m.join("hf.co/org/model-gguf/Q4_K_M"));
        touch(&m.join("registry.ollama.ai/library/.hidden/x"));
        assert_eq!(ollama_models(dir.path()), vec!["hf.co/org/model-gguf:Q4_K_M", "qwen3:1.7b", "someone/tiny:q4"]);
    }

    #[test]
    fn lmstudio_names_are_publisher_and_model_folders_that_hold_something() {
        let dir = tempfile::tempdir().unwrap();
        touch(&dir.path().join("qwen/qwen3-8b/qwen3-8b-q4.gguf"));
        touch(&dir.path().join("mlx-community/llama-3/sub/weights.safetensors"));
        std::fs::create_dir_all(dir.path().join("empty/nothing")).unwrap();
        touch(&dir.path().join("nomic/nomic-embed/x.gguf"));
        assert_eq!(lmstudio_models(dir.path()), vec!["mlx-community/llama-3", "qwen/qwen3-8b"]);
    }

    #[test]
    fn an_app_at_a_standard_place_or_a_command_linked_into_it_is_installed() {
        let dir = tempfile::tempdir().unwrap();
        let p = places(dir.path());
        assert!(scan(&p).is_empty(), "nothing installed: nothing found");

        std::fs::create_dir_all(dir.path().join("Applications/Ollama.app/Contents/Resources")).unwrap();
        touch(&dir.path().join("Applications/Ollama.app/Contents/Resources/ollama"));
        touch(&p.home.join(".ollama/models/manifests/registry.ollama.ai/library/qwen3/1.7b"));
        let found = scan(&p);
        assert_eq!(found.len(), 1);
        assert_eq!(found[0].server, LocalServer::Ollama);
        assert!(!found[0].command_only);
        assert_eq!(found[0].models, vec!["qwen3:1.7b"]);

        std::fs::create_dir_all(p.home.join("Applications/LM Studio.app")).unwrap();
        touch(&p.home.join(".lmstudio/models/qwen/qwen3-8b/a.gguf"));
        let found = scan(&p);
        assert_eq!(found[1].server, LocalServer::LmStudio);
        assert_eq!(found[1].models, vec!["qwen/qwen3-8b"]);
    }

    #[cfg(unix)]
    #[test]
    fn a_command_outside_the_app_is_a_build_that_is_never_started() {
        let dir = tempfile::tempdir().unwrap();
        let p = places(dir.path());
        touch(&dir.path().join("Cellar/ollama/0.9/bin/ollama"));
        std::fs::create_dir_all(dir.path().join("brew/bin")).unwrap();
        std::os::unix::fs::symlink(dir.path().join("Cellar/ollama/0.9/bin/ollama"), dir.path().join("brew/bin/ollama")).unwrap();
        let found = scan(&p);
        assert_eq!(found.len(), 1);
        assert!(found[0].command_only && found[0].app.is_none());

        // The cask links the command into the app: that is the app.
        let app = dir.path().join("elsewhere/Ollama.app/Contents/Resources/ollama");
        touch(&app);
        std::fs::remove_file(dir.path().join("brew/bin/ollama")).unwrap();
        std::os::unix::fs::symlink(&app, dir.path().join("brew/bin/ollama")).unwrap();
        let found = scan(&p);
        assert!(!found[0].command_only);
        assert!(found[0].app.as_ref().unwrap().ends_with("Ollama.app"));
    }

    #[tokio::test]
    async fn only_ollama_is_ever_opened_for_a_job() {
        assert!(can_start(LocalServer::Ollama));
        assert!(!can_start(LocalServer::LmStudio));
        let refused = start(LocalServer::LmStudio, Path::new("/Applications/LM Studio.app")).await;
        assert!(refused.is_err(), "LM Studio is never opened");
    }

    #[test]
    fn ollama_models_honours_its_own_folder_setting() {
        let dir = tempfile::tempdir().unwrap();
        let mut p = places(dir.path());
        std::fs::create_dir_all(dir.path().join("Applications/Ollama.app")).unwrap();
        touch(&dir.path().join("disk/manifests/registry.ollama.ai/library/llama3.2/3b"));
        p.ollama_models = Some(dir.path().join("disk"));
        assert_eq!(scan(&p)[0].models, vec!["llama3.2:3b"]);
    }
}
