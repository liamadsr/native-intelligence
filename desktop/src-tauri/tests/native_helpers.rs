//! The Objective-C helpers in `src/native/` (built by `build.rs` with ARC).
//!
//! WHY: 0.2.116 crashed when a person pressed "Use my location". The location
//! helper kept its semaphore in an `assign` property: under ARC a dispatch
//! object is an Objective-C object, so the new semaphore was freed right after
//! it was stored, and the first wait read freed memory (SIGSEGV in a Tokio
//! worker). clang said so ("object will be released after assignment"), but
//! only as a warning in a build log. Neither check here needs a Mac: they read
//! the sources, so `cargo test` on any platform holds them.

use std::fs;
use std::path::Path;

fn read_source<P: AsRef<Path>>(path: P) -> String {
    fs::read_to_string(path).unwrap().replace("\r\n", "\n")
}

/// A property that doesn't keep its value (`assign`, `unsafe_unretained`)
/// may hold only a plain C value: never an object pointer, `id`, or a
/// dispatch object (`dispatch_*_t`), which are objects under ARC.
#[test]
fn native_helpers_keep_the_objects_they_hold() {
    let dir = Path::new(env!("CARGO_MANIFEST_DIR")).join("src/native");
    let mut checked = 0;
    for entry in fs::read_dir(&dir).unwrap() {
        let path = entry.unwrap().path();
        if path.extension().and_then(|e| e.to_str()) != Some("m") {
            continue;
        }
        let name = path.file_name().unwrap().to_string_lossy().to_string();
        for (i, line) in read_source(&path).lines().enumerate() {
            let line = line.trim();
            let Some(rest) = line.strip_prefix("@property(") else { continue };
            let Some((attrs, decl)) = rest.split_once(')') else { continue };
            let attrs: Vec<&str> = attrs.split(',').map(str::trim).collect();
            if !attrs.iter().any(|a| *a == "assign" || *a == "unsafe_unretained") {
                continue;
            }
            let ty = decl.trim().trim_end_matches(';');
            let ty = ty.rsplit_once(char::is_whitespace).map(|(t, _)| t).unwrap_or(ty).trim();
            let holds_object = ty.contains('*') || ty == "id" || ty.starts_with("id<") || ty.starts_with("dispatch_");
            assert!(
                !holds_object,
                "{name}:{}: `{line}` holds an object without keeping it: make it strong (weak for a back-reference)",
                i + 1
            );
            checked += 1;
        }
    }
    assert!(checked > 0, "no assign properties found: has src/native moved?");
}

/// Every helper built with ARC is built with its unsafe-assign warning as an
/// error, so a Mac build stops where 0.2.116's only warned.
#[test]
fn every_arc_helper_is_built_with_unsafe_assign_as_an_error() {
    let build = read_source(Path::new(env!("CARGO_MANIFEST_DIR")).join("build.rs"));
    let arc = build.matches(".flag(\"-fobjc-arc\")").count();
    let strict = build.matches(".flag(\"-Werror=arc-unsafe-retained-assign\")").count();
    assert!(arc > 0, "no ARC helpers in build.rs: has the build moved?");
    assert_eq!(arc, strict, "build.rs: each .flag(\"-fobjc-arc\") needs .flag(\"-Werror=arc-unsafe-retained-assign\")");
}
