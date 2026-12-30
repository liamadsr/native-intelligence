//! Back and Forward from a mouse's side buttons that arrive as swipes.
//!
//! The mouse's own software (Logitech's Options+) turns its side buttons into
//! macOS swipe events, which a web page never sees. `native/swipe_helper.m`
//! hears them, one press is made one step here, and the window they were for
//! is told (`ni-history-nav`: `back` or `forward`). The page moves its own
//! trail, as its arrows do (web/src/lib/navigation/app-trail.ts). Side buttons
//! that arrive as buttons are the page's own `mouseup`.
//!
//! macOS only: on Windows the web view walks its history for them itself.

/// A gesture that never says it ended is over this long after its last event.
const GESTURE_GAP_SECS: f64 = 0.15;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Direction {
    Back,
    Forward,
}

impl Direction {
    /// AppKit's swipe: a positive `deltaX` is a swipe left, the way back.
    fn of(delta_x: f64) -> Option<Self> {
        if delta_x > 0.0 {
            Some(Self::Back)
        } else if delta_x < 0.0 {
            Some(Self::Forward)
        } else {
            None
        }
    }

    fn name(self) -> &'static str {
        match self {
            Self::Back => "back",
            Self::Forward => "forward",
        }
    }
}

/// One press, one step: the first sideways event of a gesture counts, and the
/// rest are the same press until it ends or goes quiet.
#[derive(Debug, Default)]
struct Gesture {
    /// When its last event came, once it has made its step.
    taken: Option<f64>,
}

impl Gesture {
    fn on_event(&mut self, delta_x: f64, over: bool, at: f64) -> Option<Direction> {
        if self.taken.is_some_and(|last| at - last >= GESTURE_GAP_SECS) {
            self.taken = None;
        }
        let step = if self.taken.is_none() {
            Direction::of(delta_x)
        } else {
            None
        };
        if over {
            self.taken = None;
        } else if step.is_some() || self.taken.is_some() {
            self.taken = Some(at);
        }
        step
    }
}

#[cfg(target_os = "macos")]
mod macos {
    use super::Gesture;
    use std::ffi::c_void;
    use std::os::raw::c_ulong;
    use std::sync::atomic::{AtomicU32, Ordering};
    use std::sync::{Mutex, OnceLock};
    use tauri::{AppHandle, Emitter, EventTarget, Manager};

    /// NSEventPhaseEnded | NSEventPhaseCancelled.
    const OVER: c_ulong = (1 << 3) | (1 << 4);
    const EVENT: &str = "ni-history-nav";
    /// How many swipes a launch writes to the log: enough to see what a mouse sends.
    const LOGGED: u32 = 12;

    static APP: OnceLock<AppHandle> = OnceLock::new();
    static GESTURE: Mutex<Gesture> = Mutex::new(Gesture { taken: None });
    static SEEN: AtomicU32 = AtomicU32::new(0);

    extern "C" {
        // swipe_helper.m: idempotent, main thread.
        fn swipe_helper_install(cb: extern "C" fn(*mut c_void, f64, c_ulong, f64));
    }

    pub fn install(app: &AppHandle) {
        if APP.set(app.clone()).is_err() {
            return;
        }
        // SAFETY: on the main thread (setup), with a callback that lives for the process.
        unsafe { swipe_helper_install(on_swipe) };
    }

    /// Main thread, once per swipe event in a window of ours.
    extern "C" fn on_swipe(ns_window: *mut c_void, delta_x: f64, phase: c_ulong, at: f64) {
        let Some(app) = APP.get() else { return };
        // Compared by address only.
        let label = app
            .webview_windows()
            .into_iter()
            .find(|(_, window)| window.ns_window().is_ok_and(|w| w == ns_window))
            .map(|(label, _)| label);
        let Some(label) = label.filter(|l| crate::is_dashboard_label(l)) else {
            return;
        };
        if SEEN.fetch_add(1, Ordering::Relaxed) < LOGGED {
            crate::log_to_file(&format!(
                "[swipe] deltaX={delta_x} phase={phase} window={label}"
            ));
        }
        let step = GESTURE.lock().unwrap_or_else(|e| e.into_inner()).on_event(
            delta_x,
            phase & OVER != 0,
            at,
        );
        if let Some(direction) = step {
            let _ = app.emit_to(EventTarget::labeled(&label), EVENT, direction.name());
        }
    }
}

/// Start listening. Once, on the main thread (lib.rs setup()).
#[cfg(target_os = "macos")]
pub fn install(app: &tauri::AppHandle) {
    macos::install(app);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_positive_delta_is_back_and_a_negative_one_forward() {
        assert_eq!(
            Gesture::default().on_event(1.0, false, 0.0),
            Some(Direction::Back)
        );
        assert_eq!(
            Gesture::default().on_event(-1.0, false, 0.0),
            Some(Direction::Forward)
        );
        assert_eq!(Direction::Back.name(), "back");
        assert_eq!(Direction::Forward.name(), "forward");
    }

    #[test]
    fn a_vertical_swipe_is_neither() {
        assert_eq!(Gesture::default().on_event(0.0, false, 0.0), None);
    }

    #[test]
    fn one_gesture_is_one_step_however_many_events_it_sends() {
        let mut g = Gesture::default();
        assert_eq!(g.on_event(0.0, false, 1.00), None);
        assert_eq!(g.on_event(1.0, false, 1.01), Some(Direction::Back));
        assert_eq!(g.on_event(1.0, false, 1.10), None);
        // Quiet is counted from its last event, not its first.
        assert_eq!(g.on_event(1.0, false, 1.20), None);
        assert_eq!(g.on_event(1.0, true, 1.21), None);
    }

    #[test]
    fn the_next_press_counts_as_soon_as_the_last_has_ended() {
        let mut g = Gesture::default();
        assert_eq!(g.on_event(1.0, false, 1.00), Some(Direction::Back));
        assert_eq!(g.on_event(0.0, true, 1.01), None);
        assert_eq!(g.on_event(-1.0, false, 1.05), Some(Direction::Forward));
    }

    #[test]
    fn events_with_no_phase_are_separate_presses_once_there_is_a_gap() {
        let mut g = Gesture::default();
        assert_eq!(g.on_event(1.0, false, 1.00), Some(Direction::Back));
        assert_eq!(g.on_event(1.0, false, 1.05), None);
        assert_eq!(g.on_event(1.0, false, 1.21), Some(Direction::Back));
    }

    #[test]
    fn a_step_on_the_event_that_ends_a_gesture_leaves_nothing_behind() {
        let mut g = Gesture::default();
        assert_eq!(g.on_event(1.0, true, 1.00), Some(Direction::Back));
        assert_eq!(g.on_event(1.0, true, 1.02), Some(Direction::Back));
    }
}
