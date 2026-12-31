#pragma once

/// Swipe events for the Rust side (src/history_swipe.rs).
///
/// Why: a mouse's side buttons often arrive as swipes, not as buttons. The
/// mouse's own software (Logitech's Options+) sends an NSEventTypeSwipe for
/// Back and Forward, as a trackpad's three-finger swipe between pages does,
/// and the web view gives the page no event for one.

/// Invoked on the main thread for each swipe event in one of the app's own
/// windows. `ns_window`: the NSWindow it is for (never NULL). `phase`: the
/// event's NSEventPhase, as it is. `at`: the event's timestamp, seconds.
typedef void (*swipe_event_cb)(void *ns_window, double delta_x, unsigned long phase, double at);

/// Watch the app's own swipe events. Idempotent: only the first call installs
/// the monitor, which lives for the process lifetime. Events pass through
/// unchanged. Call from the main thread (lib.rs setup() does).
void swipe_helper_install(swipe_event_cb cb);
