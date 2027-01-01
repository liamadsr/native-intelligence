//! The call HUD's overlay panel (`src/native/window_helper.m`) against the real
//! AppKit and WebKit.
//!
//! WHY: the HUD was meant to float over full-screen calls from 2026-10-20, but
//! never did. The window's class was swapped after it was built, and by then
//! WebKit was observing it, so the swap was refused on every launch and one log
//! line said so. Only a window with a web view in it shows that, so this builds
//! one, in a process of its own (AppKit needs the main thread). It is never shown.

#![cfg(target_os = "macos")]

use std::path::Path;
use std::process::Command;

#[test]
fn the_call_hud_is_a_panel_that_floats_over_full_screen_apps() {
    let root = Path::new(env!("CARGO_MANIFEST_DIR"));
    let native = root.join("src/native");
    let binary = Path::new(env!("CARGO_TARGET_TMPDIR")).join("overlay_panel_check");
    let built = Command::new("clang")
        .args(["-fobjc-arc", "-fmodules", "-mmacos-version-min=14.4", "-I"])
        .arg(&native)
        .arg(root.join("tests/fixtures/overlay_panel_check.m"))
        .arg(native.join("window_helper.m"))
        .args(["-framework", "Cocoa", "-framework", "WebKit", "-framework", "QuartzCore", "-o"])
        .arg(&binary)
        .output()
        .expect("clang");
    assert!(built.status.success(), "{}", String::from_utf8_lossy(&built.stderr));

    let run = Command::new(&binary).output().expect("overlay_panel_check");
    assert!(
        run.status.success(),
        "{}{}",
        String::from_utf8_lossy(&run.stdout),
        String::from_utf8_lossy(&run.stderr)
    );
}
