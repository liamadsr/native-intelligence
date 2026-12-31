/// System tray (menu bar) for Native Intelligence Desktop.
///
/// Shows the Native Intelligence icon in the macOS menu bar with the next meeting's title + countdown,
/// "● Rec" while a capture records and "● Mic" while a voice session listens (both at
/// once, not at the next tick), and "Working in <folder>" while a local agent's turn
/// runs on this Mac ("Needs you in <folder>" while one waits for an answer).
/// Clicking it opens a menu of what matters now, and nothing else ([`menu_groups`]):
/// today's remaining meetings (tomorrow's once they are over), the agents working on
/// this Mac with their Stop, and always Open, Check for Updates, Settings and Quit.
/// Which model an agent uses is in Settings › Model providers; the switch that turns
/// agents off is in the app's own menu (app_menu.rs), and here only when it matters.
///
/// Mirrors the native app's StatusBarController + MeetingMenuBuilder.

use std::sync::{Arc, Mutex};
use std::time::Duration;

use chrono::{DateTime, Local, NaiveDate, TimeZone};
use serde::Deserialize;
use serde_json;
use tauri::menu::{Menu, MenuItem, PredefinedMenuItem, Submenu};
use tauri::tray::TrayIconBuilder;
use tauri::{App, AppHandle, Emitter, Manager};

use crate::local_agent::{LocalAgentService, TrayJob, TrayJobState, TrayView};
use crate::state::{AppState, CalendarEvent};

/// Write tray-specific debug log to /tmp/native-intelligence-tray.log (0600, `crate::open_log`)
fn tlog(msg: &str) {
    use std::io::Write;
    if let Ok(mut f) = crate::open_log(&crate::side_log_path("native-intelligence-tray.log")) {
        let _ = writeln!(f, "[{}] {}", chrono::Local::now().format("%H:%M:%S"), msg);
    }
    eprintln!("[tray] {}", msg);
}

// MARK: - Constants

const MAX_TITLE_LENGTH: usize = 20;
/// A working local agent's folder name in the title beside a meeting's.
const AGENT_LABEL_BESIDE_MEETING: usize = 12;
const POLL_INTERVAL: Duration = Duration::from_secs(300); // 5 minutes
const TITLE_REFRESH_INTERVAL: Duration = Duration::from_secs(30);
/// How often the title checks what has the mic. A voice session says so at
/// once ([`refresh_mic`]); a capture's start or stop shows within this.
const MIC_CHECK_INTERVAL: Duration = Duration::from_secs(1);

/// How often the menu checks what it shows (the minutes to a meeting, a
/// capture's start or stop). It is drawn again only when that changed.
const MENU_CHECK_INTERVAL: Duration = Duration::from_secs(1);
/// "Start Capture" shows from this long before a meeting until it ends.
const CAPTURE_BEFORE: i64 = 10 * 60;
/// The longest folder name a row shows, in characters.
const FOLDER_MAX: usize = 40;

const OPEN: &str = "open-ni";
const CHECK_FOR_UPDATES: &str = "check-for-updates";
/// In the app's own menu too (app_menu.rs): one id, one handler.
pub(crate) const SETTINGS: &str = "settings";
const MEETING: &str = "event-";
const START_CAPTURE: &str = "start-event-";
/// Off and on are two ids, not one toggle: a menu drawn before a change can
/// never do the opposite of what it says.
const AGENTS_OFF: &str = "local-agents-off";
const AGENTS_ON: &str = "local-agents-on";
const LOCAL_AGENT_OPEN: &str = "local-agent-open-";
const LOCAL_AGENT_STOP: &str = "local-agent-stop-";
const RESTART_TO_UPDATE: &str = "restart-to-update";
const QUIT: &str = "quit";

const TURN_OFF: &str = "Turn Off Agents on This Mac";
const TURN_ON: &str = "Turn On Agents on This Mac";

/// A click on an agent's row: `{ jobId }`, for the page to open it. A page
/// that doesn't know the event just has its window brought forward.
const AGENT_CLICKED: &str = "tray-agent-clicked";
/// Windows only: the notices the installer carries (Licenses/
/// THIRD_PARTY_NOTICES.txt beside Dial8.exe). macOS shows them from the app
/// menu's Help (app_menu.rs); Windows has no app menu.
#[cfg_attr(not(target_os = "windows"), allow(dead_code))]
const OPEN_LICENSES: &str = "open-source-licenses";

/// A random prefix, new each launch, on the id of every tray item that acts
/// natively, in either menu (turning agents off or on, an agent's row and its
/// Stop, Restart to Update, Quit). The tray's `on_menu_event` is a GLOBAL listener: tauri
/// calls it for every menu event in the app, not just tray clicks. So a menu
/// built anywhere else with one of these ids would act as the tray item.
/// The web can't build menus (the capability grants no `core:menu` /
/// `core:tray`, security review 2026-10-31 P0-3); this keeps it that way even
/// if a permission comes back: an id without this launch's prefix never
/// reaches a native action. Never logged.
fn native_prefix() -> &'static str {
    static PREFIX: std::sync::OnceLock<String> = std::sync::OnceLock::new();
    PREFIX.get_or_init(|| format!("n{}:", uuid::Uuid::new_v4().simple()))
}

/// A native-only item's id: this launch's prefix + `base`.
fn native_id(base: impl AsRef<str>) -> String {
    format!("{}{}", native_prefix(), base.as_ref())
}

/// The local agents section as the actor last published it (`None` until it
/// does). The menu is rebuilt from it with the calendar's parts.
static LOCAL_AGENTS: Mutex<Option<TrayView>> = Mutex::new(None);

/// The local agents' actor published a new view: keep it and redraw (the
/// menu, and the title at once rather than at the next 30 s tick).
pub(crate) fn set_local_agents(app: &AppHandle, view: TrayView) {
    *LOCAL_AGENTS.lock().unwrap() = Some(view);
    redraw();
    update_tray_title(app);
}

/// The cloud browser's Mac exit while it runs (crate::browser_exit): whether
/// it's up, and the sites it reached today (the busiest, and how many in all).
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct BrowserExitTray {
    pub up: bool,
    pub sites: Vec<crate::browser_exit::SiteCount>,
    pub total: usize,
}

static BROWSER_EXIT: Mutex<Option<BrowserExitTray>> = Mutex::new(None);

/// The exit started, changed or stopped (None): redraw the menu if it changed.
pub(crate) fn set_browser_exit(_app: &AppHandle, view: Option<BrowserExitTray>) {
    {
        let mut current = BROWSER_EXIT.lock().unwrap();
        if *current == view {
            return;
        }
        *current = view;
    }
    redraw();
}

/// What has the mic, as the title shows it (security review 2026-10-31 P1-5:
/// the menu bar is the one place it always shows, the windows hidden or not).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum MicUse {
    Off,
    /// A voice session: dictation (here or right ⌥), voice mode, Interactive. "● Mic".
    Voice,
    /// A capture recording. "● Rec".
    Capture,
}

/// What the title last showed: a busy lock (a capture starting or stopping
/// holds it) keeps it, rather than blanking the prefix.
static SHOWN_MIC: Mutex<MicUse> = Mutex::new(MicUse::Off);

/// What has the mic now, or None while the capture's lock is busy. try_lock,
/// never lock: a start/stop_recording holding the guard must not stall the
/// caller. (A capture and a voice session never run together: each ends or
/// refuses the other.)
fn mic_use(app: &AppHandle) -> Option<MicUse> {
    if crate::commands::recording::capture_live(&app.state::<AppState>())? {
        return Some(MicUse::Capture);
    }
    let voice = app.try_state::<crate::voice::VoiceService>().is_some_and(|v| v.live());
    Some(if voice { MicUse::Voice } else { MicUse::Off })
}

/// The mic was taken or let go (or may have been): redraw the title if what
/// it shows is no longer so. Cheap when nothing changed.
pub(crate) fn refresh_mic(app: &AppHandle) {
    if mic_use(app).is_some_and(|now| now != *SHOWN_MIC.lock().unwrap()) {
        update_tray_title(app);
    }
}

/// Check the mic every [`MIC_CHECK_INTERVAL`], for a capture's start and stop
/// (and anything else that missed telling [`refresh_mic`]).
fn watch_mic(app: AppHandle) {
    std::thread::spawn(move || loop {
        std::thread::sleep(MIC_CHECK_INTERVAL);
        refresh_mic(&app);
    });
}

pub fn api_base_url() -> &'static str {
    #[cfg(debug_assertions)]
    {
        // A debug build can be pointed at another local port (NI_DEV_PORT), so two checkouts'
        // dev servers and dev apps need not share :3000. capabilities/dev.json lists the ports
        // a page may call the app's commands from.
        static URL: std::sync::OnceLock<String> = std::sync::OnceLock::new();
        URL.get_or_init(|| format!("http://localhost:{}", dev_port().unwrap_or(3000)))
    }
    #[cfg(not(debug_assertions))]
    {
        crate::nav_guard::APP_URL
    }
}

/// The local port a debug build was told to use instead of 3000 (`NI_DEV_PORT`), if any.
/// With it set the build also runs beside another instance of the app (lib.rs).
#[cfg(debug_assertions)]
pub fn dev_port() -> Option<u16> {
    std::env::var("NI_DEV_PORT").ok()?.trim().parse::<u16>().ok().filter(|p| *p >= 1024)
}

// MARK: - Setup

/// Initialize the system tray. Called from lib.rs setup.
pub fn setup_tray(app: &App) -> Result<(), Box<dyn std::error::Error>> {
    // macOS: a template image the menu bar tints. Windows draws tray icons as
    // they are, and a black template vanishes on a dark taskbar: the app's
    // own icon there.
    #[cfg(not(target_os = "windows"))]
    let icon_bytes: &[u8] = include_bytes!("../icons/tray-icon.png");
    #[cfg(target_os = "windows")]
    let icon_bytes: &[u8] = include_bytes!("../icons/32x32.png");
    let icon = tauri::image::Image::from_bytes(icon_bytes)?;

    // As with nothing going on, until the drawer's first look.
    let menu = build_menu(app.handle(), &menu_groups(&Now::idle(Local::now())))?;

    let _tray = TrayIconBuilder::with_id("ni-tray")
        .icon(icon)
        .icon_as_template(true)
        .menu(&menu)
        .show_menu_on_left_click(true)
        .tooltip("Native Intelligence")
        .on_menu_event(|app, event| {
            handle_menu_event(app, event.id().as_ref());
        })
        .build(app)?;

    watch_mic(app.handle().clone());
    start_drawing(app.handle().clone());
    tlog("[tray] system tray initialized");
    Ok(())
}

/// Start background polling for calendar events.
pub fn start_calendar_polling(app_handle: AppHandle) {
    let should_stop = Arc::new(Mutex::new(false));

    std::thread::spawn(move || {
        tlog("[tray] calendar polling thread started");

        let rt = tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .expect("failed to create tokio runtime for tray polling");

        let mut ticks_since_refresh: u32 = 0;
        // How many 30s ticks between full refreshes (300s / 30s = 10)
        let refresh_every_n_ticks: u32 = (POLL_INTERVAL.as_secs() / TITLE_REFRESH_INTERVAL.as_secs()) as u32;

        loop {
            if *should_stop.lock().unwrap() {
                break;
            }

            // Check if auth token was just set (triggers immediate refresh)
            let token_changed = {
                let state = app_handle.state::<AppState>();
                let mut flag = state.auth_token_changed.lock().unwrap();
                if *flag {
                    *flag = false;
                    true
                } else {
                    false
                }
            };

            if token_changed {
                tlog("auth token changed — triggering immediate calendar refresh");
            }

            if token_changed || ticks_since_refresh == 0 || ticks_since_refresh >= refresh_every_n_ticks {
                // Full refresh: fetch events from API + redraw the menu + update title
                rt.block_on(refresh_calendar_cache(&app_handle));
                redraw();
                ticks_since_refresh = 0;
            }

            // Always update the title text (countdown changes every 30s)
            update_tray_title(&app_handle);

            ticks_since_refresh += 1;
            std::thread::sleep(TITLE_REFRESH_INTERVAL);
        }
    });
}

// MARK: - Menu Construction

/// One line of the menu.
#[derive(Debug, Clone, PartialEq, Eq)]
enum Row {
    Item { id: String, words: String },
    /// Words only, dim.
    Note(String),
    /// The agent's browser, with its sites in a submenu.
    Browser(BrowserExitTray),
}

impl Row {
    fn item(id: impl Into<String>, words: impl Into<String>) -> Row {
        Row::Item { id: id.into(), words: words.into() }
    }

    /// An item that acts in Rust only: its id carries [`native_prefix`].
    fn native(id: impl AsRef<str>, words: impl Into<String>) -> Row {
        Row::item(native_id(id), words)
    }
}

/// Everything the menu depends on.
struct Now<'a> {
    time: DateTime<Local>,
    today: &'a [CalendarEvent],
    tomorrow: &'a [CalendarEvent],
    /// A capture is really recording ([`MicUse::Capture`]).
    recording: bool,
    agents: Option<&'a TrayView>,
    browser: Option<&'a BrowserExitTray>,
    /// An update only waits for the restart.
    update_ready: bool,
}

impl Now<'_> {
    fn idle(time: DateTime<Local>) -> Self {
        Now {
            time,
            today: &[],
            tomorrow: &[],
            recording: false,
            agents: None,
            browser: None,
            update_ready: false,
        }
    }
}

/// The menu, as groups with a separator between them: Open, the meetings,
/// the agents, the agent's browser, and the end group. A group with nothing
/// to say isn't there. Pure.
fn menu_groups(now: &Now) -> Vec<Vec<Row>> {
    // First, and the primary way back in: close-to-tray can hide the main
    // window with no other affordance on screen.
    let mut groups = vec![vec![Row::item(OPEN, "Open Native Intelligence")]];
    groups.extend(meeting_groups(now));
    if let Some(view) = now.agents.filter(|v| v.shown) {
        groups.extend(agent_groups(view, now.time));
    }
    if let Some(browser) = now.browser {
        groups.push(vec![Row::Browser(browser.clone())]);
    }
    let mut end = vec![
        // A restart would end a capture: it is offered once that is over.
        if now.update_ready && !now.recording {
            Row::native(RESTART_TO_UPDATE, "Restart to Update")
        } else {
            Row::item(CHECK_FOR_UPDATES, "Check for Updates")
        },
        Row::item(SETTINGS, "Settings\u{2026}"),
    ];
    #[cfg(target_os = "windows")]
    end.push(Row::native(OPEN_LICENSES, "Open Source Licenses"));
    end.push(Row::native(QUIT, "Quit Native Intelligence"));
    groups.push(end);
    groups
}

/// Today's meetings that aren't over; tomorrow's once there are none. The
/// next one is headed by when it starts. "Start Capture" sits under a meeting
/// from [`CAPTURE_BEFORE`] until it ends, unless a capture records already.
fn meeting_groups(now: &Now) -> Vec<Vec<Row>> {
    let row = |e: &CalendarEvent| Row::item(format!("{MEETING}{}", e.id), format_event_label(e, now.time));
    let left: Vec<&CalendarEvent> = now
        .today
        .iter()
        .filter(|e| parse_iso8601(&e.end).is_some_and(|end| end > now.time))
        .collect();
    if left.is_empty() {
        if now.tomorrow.is_empty() {
            return Vec::new();
        }
        let mut group = vec![Row::Note("Tomorrow".into())];
        group.extend(now.tomorrow.iter().map(row));
        return vec![group];
    }
    let mut groups = Vec::new();
    let mut group = Vec::new();
    if let Some(start) = next_meeting(now.today, now.time).and_then(|e| parse_iso8601(&e.start).map(|s| (e, s))) {
        group.push(Row::Note(if start.1 <= now.time {
            "In progress".into()
        } else {
            format!("Starts {}", format_countdown(start.0, now.time))
        }));
    }
    for event in left {
        group.push(row(event));
        let soon = parse_iso8601(&event.start).is_some_and(|s| (s - now.time).num_seconds() <= CAPTURE_BEFORE);
        if soon && !now.recording {
            group.push(Row::item(format!("{START_CAPTURE}{}", event.id), "Start Capture"));
            groups.push(std::mem::take(&mut group));
        }
    }
    if !group.is_empty() {
        groups.push(group);
    }
    groups
}

/// The agents on this Mac (web/docs/plans/local-agents.md §1, invariant 6):
/// a group for each that works, asks or is stopping (one that only waits for
/// a message runs nothing, and closes itself), then the switch while it
/// matters: "Turn On" when they are off, "Turn Off" while the hour's starts
/// are used up. Otherwise the switch is in the app's own menu ([`agents_switch`]).
fn agent_groups(view: &TrayView, time: DateTime<Local>) -> Vec<Vec<Row>> {
    let shown: Vec<&TrayJob> = view.jobs.iter().filter(|j| j.state != TrayJobState::Waiting).collect();
    let mut groups: Vec<Vec<Row>> = shown
        .iter()
        .map(|job| {
            let who = job.agent.as_deref().unwrap_or("Your agent");
            let folder = truncate_title(&job.label, FOLDER_MAX);
            let words = match (job.state, job.background) {
                (TrayJobState::Stopping, false) => {
                    let who = job.agent.as_deref().unwrap_or("your agent");
                    return vec![Row::Note(format!("Stopping {who} in {folder}\u{2026}"))];
                }
                (TrayJobState::Stopping, true) => {
                    let who = job.agent.as_deref().unwrap_or("your agent");
                    return vec![Row::Note(format!("Stopping {who}\u{2019}s background job\u{2026}"))];
                }
                (TrayJobState::Asking, false) => format!("{who} needs you in {folder}"),
                (TrayJobState::Asking, true) => format!("{who} needs you for a background job"),
                (_, false) => format!("{who} is working in {folder}"),
                (_, true) => format!("{who} is running a background job"),
            };
            // The same agent twice: which one its Stop ends.
            let twin = shown
                .iter()
                .any(|o| o.id != job.id && o.agent == job.agent && o.state != TrayJobState::Stopping);
            let who = job.agent.as_deref().unwrap_or("Your Agent");
            let stop = match (twin, job.background) {
                (false, _) => format!("Stop {who}"),
                (true, false) => format!("Stop {who} in {folder}"),
                (true, true) => format!("Stop {who}\u{2019}s Background Job"),
            };
            vec![
                Row::native(format!("{LOCAL_AGENT_OPEN}{}", job.id), words),
                Row::native(format!("{LOCAL_AGENT_STOP}{}", job.id), stop),
            ]
        })
        .collect();
    let full = view.full.filter(|f| (f.until as i64) > time.timestamp_millis());
    if view.off {
        groups.push(vec![Row::native(AGENTS_ON, TURN_ON)]);
    } else if let Some(full) = full {
        groups.push(vec![
            Row::Note(format!("{} agents started here in the last hour", full.started)),
            Row::native(AGENTS_OFF, TURN_OFF),
        ]);
    }
    groups
}

/// The switch in the app's own menu: there whenever agents have anything to
/// do with this Mac ([`TrayView::shown`]). (its native id's base, its words)
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
fn agents_switch(view: Option<&TrayView>) -> Option<(&'static str, &'static str)> {
    let view = view.filter(|v| v.shown)?;
    Some(if view.off { (AGENTS_ON, TURN_ON) } else { (AGENTS_OFF, TURN_OFF) })
}

fn build_menu(app: &AppHandle, groups: &[Vec<Row>]) -> tauri::Result<Menu<tauri::Wry>> {
    let menu = Menu::new(app)?;
    let mut notes = 0;
    let mut note = |words: &str| {
        notes += 1;
        MenuItem::with_id(app, format!("note-{notes}"), menu_text(words), false, None::<&str>)
    };
    for (i, group) in groups.iter().enumerate() {
        if i > 0 {
            menu.append(&PredefinedMenuItem::separator(app)?)?;
        }
        for row in group {
            match row {
                Row::Item { id, words } => menu.append(&MenuItem::with_id(app, id, menu_text(words), true, None::<&str>)?)?,
                Row::Note(words) => menu.append(&note(words)?)?,
                Row::Browser(view) => menu.append(&browser_menu(app, view)?)?,
            }
        }
    }
    Ok(menu)
}

/// `&` marks a shortcut letter in a menu item's words: a meeting's or a
/// folder's own is doubled, or it would vanish.
fn menu_text(words: &str) -> String {
    words.replace('&', "&&")
}

/// The cloud browser's Mac exit (web/docs/plans/cloud-browser.md, C4):
/// while it runs, say so, with the sites it reached today.
fn browser_menu(app: &AppHandle, view: &BrowserExitTray) -> tauri::Result<Submenu<tauri::Wry>> {
    let title = if view.up { "Agent's browser is using this Mac" } else { "Agent's browser: connecting to this Mac…" };
    let submenu = Submenu::with_id(app, "browser-exit", title, true)?;
    let heading = match view.total {
        0 => "No sites yet today".to_string(),
        1 => "1 site today".to_string(),
        n => format!("{n} sites today"),
    };
    submenu.append(&MenuItem::with_id(app, "browser-exit-sites", &heading, false, None::<&str>)?)?;
    for (i, site) in view.sites.iter().enumerate() {
        submenu.append(&MenuItem::with_id(app, format!("browser-exit-site-{i}"), &site.host, false, None::<&str>)?)?;
    }
    Ok(submenu)
}

/// Wakes the drawer ([`start_drawing`]).
static REDRAW: std::sync::OnceLock<std::sync::mpsc::Sender<()>> = std::sync::OnceLock::new();

/// Something the menus show changed: look now, not at the next check.
pub(crate) fn redraw() {
    if let Some(drawer) = REDRAW.get() {
        let _ = drawer.send(());
    }
}

/// The one thread that draws the tray's menu and the app menu's agents
/// switch: so two changes at once are never drawn out of order, and an open
/// menu is replaced only when its words really changed.
fn start_drawing(app: AppHandle) {
    let (tx, rx) = std::sync::mpsc::channel::<()>();
    if REDRAW.set(tx).is_err() {
        return;
    }
    std::thread::spawn(move || {
        let mut drawn: Option<Vec<Vec<Row>>> = None;
        #[cfg(target_os = "macos")]
        let mut switch: Option<(&'static str, &'static str)> = None;
        let mut recording = false;
        loop {
            let _ = rx.recv_timeout(MENU_CHECK_INTERVAL);
            while rx.try_recv().is_ok() {}
            // On a busy capture lock, what it was stays.
            recording = mic_use(&app).map_or(recording, |mic| mic == MicUse::Capture);
            let (today, tomorrow) = {
                let state = app.state::<AppState>();
                let c = state.calendar_cache.lock().unwrap();
                (c.today_events.clone(), c.tomorrow_events.clone())
            };
            let agents = LOCAL_AGENTS.lock().unwrap().clone();
            let browser = BROWSER_EXIT.lock().unwrap().clone();
            let groups = menu_groups(&Now {
                time: Local::now(),
                today: &today,
                tomorrow: &tomorrow,
                recording,
                agents: agents.as_ref(),
                browser: browser.as_ref(),
                update_ready: crate::app_update::ready(),
            });
            if drawn.as_ref() != Some(&groups) {
                match build_menu(&app, &groups) {
                    Ok(menu) => {
                        if let Some(tray) = app.tray_by_id("ni-tray") {
                            let _ = tray.set_menu(Some(menu));
                        }
                        drawn = Some(groups);
                    }
                    Err(e) => tlog(&format!("[tray] failed to create menu: {e}")),
                }
            }
            #[cfg(target_os = "macos")]
            {
                let now = agents_switch(agents.as_ref());
                if now != switch {
                    let was = switch.map(|(id, _)| native_id(id));
                    let id = now.map(|(id, _)| native_id(id));
                    let shown = id.as_deref().zip(now.map(|(_, words)| words));
                    match crate::app_menu::show_agents_switch(&app, was.as_deref(), shown) {
                        Ok(()) => switch = now,
                        Err(e) => tlog(&format!("[tray] the app menu's agents switch: {e}")),
                    }
                }
            }
        }
    });
}

fn format_event_label(event: &CalendarEvent, now: DateTime<Local>) -> String {
    let time_range = match (parse_iso8601(&event.start), parse_iso8601(&event.end)) {
        (Some(start), Some(end)) => {
            format!(
                "{}  {} - {}",
                event.title,
                start.format("%-I:%M %p"),
                end.format("%-I:%M %p")
            )
        }
        _ => event.title.clone(),
    };

    // Add "Now" indicator for in-progress events
    if let (Some(start), Some(end)) = (parse_iso8601(&event.start), parse_iso8601(&event.end)) {
        if start <= now && end > now {
            return format!("{}  \u{25CF} Now", time_range);
        }
    }

    time_range
}

// MARK: - Tray Title

fn update_tray_title(app_handle: &AppHandle) {
    let today_events = {
        let state = app_handle.state::<AppState>();
        let c = state.calendar_cache.lock().unwrap();
        c.today_events.clone()
    };

    let tray = match app_handle.tray_by_id("ni-tray") {
        Some(t) => t,
        None => return,
    };

    // Once the main window can be hidden, the menu bar is the ONLY place a live
    // recording (or a voice session) is still visible — without this the mic is
    // on with zero on-screen trace. On a busy capture lock, what it showed stays.
    let now = mic_use(app_handle);
    let mic = {
        let mut shown = SHOWN_MIC.lock().unwrap();
        *shown = now.unwrap_or(*shown);
        *shown
    };
    // try_lock, never lock: the local agents' view is swapped in by another
    // thread. On contention the agents part is skipped for one tick.
    let jobs: Vec<TrayJob> = LOCAL_AGENTS
        .try_lock()
        .ok()
        .and_then(|g| g.as_ref().map(|v| v.jobs.clone()))
        .unwrap_or_default();
    let time = Local::now();
    let meeting = next_meeting(&today_events, time)
        .map(|next| (truncate_title(&next.title, MAX_TITLE_LENGTH), format_countdown(next, time)));
    let agents = local_agents_title(&jobs, meeting.is_some());
    let title = compose_title(mic, meeting, agents);
    let _ = tray.set_title(Some(title_to_set(title.as_deref())));
    // A Windows tray icon has no title beside it: the same words go in its
    // tooltip.
    #[cfg(target_os = "windows")]
    let _ = tray.set_tooltip(Some(match &title {
        Some(t) => format!("Native Intelligence · {t}"),
        None => "Native Intelligence".to_string(),
    }));
}

/// What the tray is told for a title. No title is the EMPTY one, never `None`:
/// on macOS tray-icon ignores `set_title(None)`, so the last text stayed up
/// ("● Rec" for hours after the day's last call, when no next meeting's
/// countdown came to replace it).
fn title_to_set(title: Option<&str>) -> &str {
    title.unwrap_or("")
}

/// The menu bar title's local agents part (local-agents.md §5, "Native Intelligence is
/// working in web"; the Native Intelligence icon is right beside it): while a
/// question waits for the person, that; else while a turn runs, never for an
/// idle or stopping job. Shorter beside a meeting's countdown.
fn local_agents_title(jobs: &[TrayJob], beside_meeting: bool) -> Option<String> {
    let max = if beside_meeting { AGENT_LABEL_BESIDE_MEETING } else { MAX_TITLE_LENGTH };
    if let Some(asking) = jobs.iter().find(|j| j.state == TrayJobState::Asking) {
        return Some(format!("Needs you in {}", truncate_title(&asking.label, max)));
    }
    let working: Vec<&TrayJob> = jobs.iter().filter(|j| j.state == TrayJobState::Working).collect();
    match working.as_slice() {
        [] => None,
        [one] => Some(format!("Working in {}", truncate_title(&one.label, max))),
        many => Some(format!("{} agents working", many.len())),
    }
}

/// " ● Rec Standup · in 5m · Working in site" (" ● Mic …" for a voice
/// session): each part only when it applies; `None` clears the title.
fn compose_title(mic: MicUse, meeting: Option<(String, String)>, agents: Option<String>) -> Option<String> {
    let rec_prefix = match mic {
        MicUse::Off => "",
        MicUse::Voice => "\u{25CF} Mic ",
        MicUse::Capture => "\u{25CF} Rec ",
    };
    let mic_on = mic != MicUse::Off;
    let agents_suffix = agents.as_deref().map(|a| format!(" \u{00B7} {a}")).unwrap_or_default();
    match (meeting, agents) {
        (Some((title, countdown)), _) => Some(format!(" {rec_prefix}{title} \u{00B7} {countdown}{agents_suffix}")),
        (None, Some(_)) if mic_on => Some(format!(" {}{agents_suffix}", rec_prefix.trim_end())),
        (None, Some(a)) => Some(format!(" {a}")),
        (None, None) if mic_on => Some(format!(" {}", rec_prefix.trim_end())),
        (None, None) => None,
    }
}

// MARK: - Calendar Fetch

#[derive(Deserialize)]
struct CalendarApiResponse {
    events: Vec<CalendarEvent>,
}

async fn refresh_calendar_cache(app_handle: &AppHandle) {
    let token = {
        let state = app_handle.state::<AppState>();
        let guard = state.auth_token.lock().unwrap();
        guard.clone()
    };

    let now = Local::now();
    let today_start = now
        .date_naive()
        .and_hms_opt(0, 0, 0)
        .and_then(local_datetime);
    let tomorrow_end = now
        .date_naive()
        .succ_opt()
        .and_then(|d| d.succ_opt())
        .and_then(|d| d.and_hms_opt(0, 0, 0))
        .and_then(local_datetime);

    let (Some(time_min), Some(time_max)) = (today_start, tomorrow_end) else {
        tlog("[tray] failed to compute date range");
        return;
    };

    // Collect all events from both sources
    let mut all_events: Vec<CalendarEvent> = Vec::new();

    // 1. Fetch server events (requires auth token)
    if let Some(ref token) = token {
        let url = format!(
            "{}/api/calendar/events?timeMin={}&timeMax={}&maxResults=200",
            api_base_url(),
            time_min.to_rfc3339(),
            time_max.to_rfc3339()
        );

        tlog(&format!("fetching calendar from server: {}", url));

        let client = reqwest::Client::new();
        match client
            .get(&url)
            .header("Authorization", format!("Bearer {}", token))
            .timeout(Duration::from_secs(15))
            .send()
            .await
        {
            Ok(response) if response.status().is_success() => {
                match response.json::<CalendarApiResponse>().await {
                    Ok(api_response) => {
                        tlog(&format!(
                            "server API returned {} events",
                            api_response.events.len()
                        ));
                        all_events.extend(api_response.events);
                    }
                    Err(e) => {
                        tlog(&format!("[tray] failed to parse calendar response: {}", e));
                    }
                }
            }
            Ok(response) => {
                tlog(&format!(
                    "[tray] calendar API returned status {}",
                    response.status()
                ));
            }
            Err(e) => {
                tlog(&format!("[tray] calendar fetch error: {}", e));
            }
        }
    } else {
        tlog("no auth token — skipping server calendar fetch");
    }

    // 2. Fetch local Exchange events via EventKit sidecar
    let local_events = fetch_local_exchange_events(&time_min.to_rfc3339(), &time_max.to_rfc3339()).await;
    let local_count = local_events.len();
    if local_count > 0 {
        tlog(&format!("local Exchange returned {} events", local_count));
        all_events.extend(local_events);
    }

    // 3. Deduplicate by title+start+end (same event from OAuth and local)
    dedup_events(&mut all_events);

    tlog(&format!(
        "total events after merge+dedup: {}",
        all_events.len()
    ));

    let now_chrono = Local::now();
    let today_date = now_chrono.date_naive();
    let tomorrow_date = today_date.succ_opt().unwrap_or(today_date);

    // Split events into today (remaining, non-all-day) and tomorrow (non-all-day, up to 5)
    let mut today_events: Vec<CalendarEvent> = Vec::new();
    let mut tomorrow_events: Vec<CalendarEvent> = Vec::new();

    for event in all_events {
        if event.is_all_day {
            continue;
        }

        let (start_dt, end_dt) = match (parse_iso8601(&event.start), parse_iso8601(&event.end)) {
            (Some(s), Some(e)) => (s, e),
            _ => continue,
        };

        let event_date = start_dt.date_naive();

        if event_date == today_date && end_dt > now_chrono {
            today_events.push(event);
        } else if event_date == tomorrow_date {
            tomorrow_events.push(event);
        }
    }

    // Sort by parsed start time: sources mix UTC ("...Z") and local offsets
    // ("...-05:00"), so the raw strings don't order chronologically.
    today_events.sort_by_key(|e| parse_iso8601(&e.start));
    tomorrow_events.sort_by_key(|e| parse_iso8601(&e.start));
    tomorrow_events.truncate(5);

    let event_count = today_events.len() + tomorrow_events.len();

    // Store in cache
    {
        let state = app_handle.state::<AppState>();
        let mut cache = state.calendar_cache.lock().unwrap();
        cache.today_events = today_events;
        cache.tomorrow_events = tomorrow_events;
        cache.last_refresh = Some(std::time::Instant::now());
    }

    tlog(&format!(
        "[tray] calendar cache refreshed: {} events",
        event_count
    ));
}

/// Fetch local Exchange calendar events from macOS Calendar.app via the sidecar.
/// Returns an empty vec if EventKit access is not granted or no Exchange calendars exist.
async fn fetch_local_exchange_events(time_min: &str, time_max: &str) -> Vec<CalendarEvent> {
    use crate::commands::calendar::get_local_exchange_events;

    match get_local_exchange_events(time_min.to_string(), time_max.to_string()).await {
        Ok(events) => events,
        Err(e) => {
            // This is expected if user hasn't connected local Exchange — don't spam logs
            if !e.contains("not granted") {
                tlog(&format!("[tray] local Exchange fetch error: {}", e));
            }
            Vec::new()
        }
    }
}

/// Deduplicate events by title + start time (truncated to minute).
/// When duplicates exist, prefer server events over local ones.
fn dedup_events(events: &mut Vec<CalendarEvent>) {
    use std::collections::HashSet;

    let mut seen = HashSet::new();
    events.retain(|event| {
        // Normalize start time to the UTC minute for dedup: the same meeting
        // can arrive as "...T15:00:00.000Z" from one source and
        // "...T10:00:00-05:00" from another.
        let start_key = match parse_iso8601(&event.start) {
            Some(dt) => (dt.timestamp().div_euclid(60)).to_string(),
            None => event.start.chars().take(16).collect::<String>(),
        };
        let key = format!("{}|{}", event.title.to_lowercase(), start_key);
        seen.insert(key)
    });
}

// MARK: - Menu Event Handler

/// Find and focus the best app window.
/// Prefers the focused window, then "main", then any workspace window, then any non-HUD window.
///
/// This is also THE restore path for close-to-tray — the tray "Open Native Intelligence" item,
/// the macOS Dock-click (RunEvent::Reopen), and the single-instance second-launch
/// callback all funnel through here rather than growing their own copies. `show()`
/// un-hides a `hide()`-ed window (not just a minimized one), which is exactly what
/// the CloseRequested interception leaves behind.
pub(crate) fn focus_main_window(app: &AppHandle) -> bool {
    // Every borderless always-on-top overlay this app can float. Both must be
    // excluded everywhere below: a HUD that happens to be focused is NOT the
    // window the user asked to restore, and satisfying the request with it
    // would swallow the restore and leave main hidden. (`crate::is_hud_label`
    // owns the label set for every subsystem.)
    use crate::is_hud_label as is_hud;

    // Check if any window is already focused — return it
    for (label, window) in app.webview_windows() {
        if is_hud(&label) {
            continue;
        }
        if window.is_focused().unwrap_or(false) {
            let _ = window.show();
            return true;
        }
    }

    // Try the default "main" label
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.show();
        let _ = window.unminimize();
        let _ = window.set_focus();
        return true;
    }

    // Fallback: find any workspace window or non-HUD window
    for (label, window) in app.webview_windows() {
        if !is_hud(&label) {
            tlog(&format!("focusing fallback window: {}", label));
            let _ = window.show();
            let _ = window.unminimize();
            let _ = window.set_focus();
            return true;
        }
    }

    tlog("no main window found to focus");
    false
}

/// Bring the MAIN window forward unconditionally, for tray items that emit a
/// one-shot the dashboard acts on.
///
/// Distinct from `focus_main_window` on purpose: that one satisfies a bare
/// "show me the app" request and short-circuits on any already-focused non-HUD
/// window, which leaves a workspace popout frontmost. The web side elects the
/// MAIN window to handle broadcast tray one-shots (so two open windows can't
/// both act on one click), so the tray must surface the window that will do the
/// work — otherwise the intent runs in a hidden window and its navigation and
/// toasts are invisible. This also matches pre-popout semantics, where a tray
/// intent always ran in main's workspace.
///
/// Falls back to `focus_main_window` when there is no `main` (close-to-tray off
/// + main closed while a popout keeps the process alive), so the click still
/// surfaces something.
fn surface_main_window(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
        return;
    }
    focus_main_window(app);
}

fn handle_menu_event(app: &AppHandle, id: &str) {
    // Native actions only for an id carrying this launch's prefix
    // ([`native_prefix`]); the prefix itself is never logged.
    if let Some(native) = id.strip_prefix(native_prefix()) {
        tlog(&format!("menu event (native): {}", native));
        handle_native_menu_event(app, native);
        return;
    }
    tlog(&format!("menu event: {}", id));
    match id {
        OPEN => {
            focus_main_window(app);
        }
        // Every arm below emits an event whose ONLY consumer is the main
        // webview's UI, so each restores main first (as "settings" already
        // did). With close-to-tray, main is routinely hidden when a tray item
        // is clicked — emitting without restoring dead-ends the event in an
        // invisible window and the click silently does nothing.
        //
        // `surface_main_window`, not `focus_main_window`: these emits are
        // broadcasts that the web side elects the MAIN window to handle, so the
        // window brought forward must be the one that will act. Emits stay
        // broadcasts so older web bundles (which act in whichever window hears
        // them) keep working.
        CHECK_FOR_UPDATES => {
            surface_main_window(app);
            let _ = app.emit("check-for-updates", ());
        }
        // The tray's and the app menu's (app_menu.rs).
        SETTINGS => {
            surface_main_window(app);
            let _ = app.emit("navigate", "/account/settings");
        }
        _ if id.starts_with(START_CAPTURE) => {
            surface_main_window(app);
            let event_id = id.strip_prefix(START_CAPTURE).unwrap_or("");
            // Find the full event in cache and emit it so the frontend can call from-event API
            let event_payload = {
                let state = app.state::<AppState>();
                let cache = state.calendar_cache.lock().unwrap();
                cache
                    .today_events
                    .iter()
                    .chain(cache.tomorrow_events.iter())
                    .find(|e| e.id == event_id)
                    .cloned()
            };
            if let Some(event) = event_payload {
                let _ = app.emit("start-capture-from-event", &event);
            } else {
                // Fallback: emit just the id so frontend can handle it
                let _ = app.emit("start-capture-from-event", serde_json::json!({ "id": event_id }));
            }
        }
        _ if id.starts_with(MEETING) => {
            surface_main_window(app);
            let event_id = id.strip_prefix(MEETING).unwrap_or("");
            let start = {
                let state = app.state::<AppState>();
                let cache = state.calendar_cache.lock().unwrap();
                let mut events = cache.today_events.iter().chain(cache.tomorrow_events.iter());
                events.find(|e| e.id == event_id).map(|e| e.start.clone())
            };
            let _ = app.emit("navigate", meeting_path(event_id, start.as_deref()));
        }
        _ => {}
    }
}

/// The tray items that act natively, by their id with this launch's
/// [`native_prefix`] already removed. Only [`handle_menu_event`] calls it, and
/// only for an id that carried the prefix.
fn handle_native_menu_event(app: &AppHandle, id: &str) {
    match id {
        QUIT => {
            app.exit(0);
        }
        #[cfg(target_os = "windows")]
        OPEN_LICENSES => open_licenses(app),
        RESTART_TO_UPDATE => {
            let app = app.clone();
            tauri::async_runtime::spawn(async move {
                // A capture that began since the menu was drawn isn't ended by a click
                // meant for before it: the page's own update notice waits for it.
                let recording = !matches!(mic_use(&app), Some(MicUse::Off | MicUse::Voice));
                let failed = if recording {
                    "a capture is recording".to_string()
                } else {
                    match crate::app_update::app_update_apply(app.clone()).await {
                        Ok(()) => return,
                        Err(e) => e,
                    }
                };
                tlog(&format!("restart to update: {failed}"));
                surface_main_window(&app);
                let _ = app.emit("check-for-updates", ());
            });
        }
        // Native only: no webview command turns local agents on or off.
        AGENTS_OFF | AGENTS_ON => {
            let off = id == AGENTS_OFF;
            let app = app.clone();
            tauri::async_runtime::spawn(async move {
                let Some(svc) = app.try_state::<LocalAgentService>() else { return };
                if let Err(e) = svc.set_off(off).await {
                    tlog(&format!("local agents switch failed: {e}"));
                }
            });
        }
        // Its question if one is up (that is what it waits for), else the job in the app.
        _ if id.starts_with(LOCAL_AGENT_OPEN) => {
            let job_id = id.strip_prefix(LOCAL_AGENT_OPEN).unwrap_or("");
            if crate::local_agent::bring_question_forward(job_id) {
                return;
            }
            surface_main_window(app);
            let _ = app.emit(AGENT_CLICKED, serde_json::json!({ "jobId": job_id }));
        }
        _ if id.starts_with(LOCAL_AGENT_STOP) => {
            let job_id = id.strip_prefix(LOCAL_AGENT_STOP).unwrap_or("").to_string();
            let app = app.clone();
            tauri::async_runtime::spawn(async move {
                let Some(svc) = app.try_state::<LocalAgentService>() else { return };
                if let Err(e) = svc.stop(job_id).await {
                    tlog(&format!("stopping a local agent failed: {e}"));
                }
            });
        }
        _ => {}
    }
}

/// Where the page opens a meeting (lib/chat-cards/open-card.ts
/// `meetingLinkTarget`): the calendar on its day, with it open. A page from
/// before it goes to the chat, which every page has.
fn meeting_path(event_id: &str, start: Option<&str>) -> String {
    let mut query = url::form_urlencoded::Serializer::new(String::new());
    query.append_pair("event", event_id);
    if let Some(start) = start {
        query.append_pair("at", start);
    }
    format!("/account?{}", query.finish())
}

// MARK: - Helpers

/// A local wall-clock time as a `DateTime`, without panicking on a DST
/// change: an ambiguous time takes the earlier instant, and a skipped one
/// (midnight in zones that change at 00:00) the hour after it.
fn local_datetime(dt: chrono::NaiveDateTime) -> Option<DateTime<Local>> {
    Local
        .from_local_datetime(&dt)
        .earliest()
        .or_else(|| Local.from_local_datetime(&(dt + chrono::Duration::hours(1))).earliest())
}

fn parse_iso8601(s: &str) -> Option<DateTime<Local>> {
    // Try parsing with timezone info first
    if let Ok(dt) = DateTime::parse_from_rfc3339(s) {
        return Some(dt.with_timezone(&Local));
    }
    // Try ISO8601 with fractional seconds
    if let Ok(dt) = chrono::DateTime::parse_from_str(s, "%Y-%m-%dT%H:%M:%S%.fZ") {
        return Some(dt.with_timezone(&Local));
    }
    // Try UTC without timezone
    if let Ok(dt) = chrono::NaiveDateTime::parse_from_str(s, "%Y-%m-%dT%H:%M:%S") {
        return Some(Local.from_utc_datetime(&dt));
    }
    // Try date-only (all-day events)
    if let Ok(d) = NaiveDate::parse_from_str(s, "%Y-%m-%d") {
        return d
            .and_hms_opt(0, 0, 0)
            .and_then(local_datetime);
    }
    None
}

fn next_meeting(events: &[CalendarEvent], now: DateTime<Local>) -> Option<&CalendarEvent> {
    // First look for in-progress meeting
    let in_progress = events.iter().find(|e| {
        if let (Some(start), Some(end)) = (parse_iso8601(&e.start), parse_iso8601(&e.end)) {
            start <= now && end > now
        } else {
            false
        }
    });

    if in_progress.is_some() {
        return in_progress;
    }

    // Then look for next upcoming
    events.iter().find(|e| {
        if let Some(start) = parse_iso8601(&e.start) {
            start > now
        } else {
            false
        }
    })
}

/// Format countdown text matching the native app's StatusBarController.statusBarTimeText
fn format_countdown(event: &CalendarEvent, now: DateTime<Local>) -> String {
    let Some(start) = parse_iso8601(&event.start) else {
        return String::new();
    };
    let Some(end) = parse_iso8601(&event.end) else {
        return String::new();
    };

    let interval = start.signed_duration_since(now).num_seconds();

    if interval < 0 {
        // In progress — show time remaining until end
        let remaining = end.signed_duration_since(now).num_seconds();
        if remaining < 60 {
            return "ending".to_string();
        }
        let mins = remaining / 60;
        if mins >= 60 {
            let hours = mins / 60;
            let rem_mins = mins % 60;
            if rem_mins > 0 {
                return format!("{}h {}m left", hours, rem_mins);
            }
            return format!("{}h left", hours);
        }
        return format!("{}m left", mins);
    } else if interval < 60 {
        return "now".to_string();
    } else if interval < 3600 {
        let minutes = interval / 60;
        return format!("in {}m", minutes);
    } else {
        let hours = interval / 3600;
        let minutes = (interval % 3600) / 60;
        if minutes > 0 {
            return format!("in {}h {}m", hours, minutes);
        }
        return format!("in {}h", hours);
    }
}

fn truncate_title(title: &str, max_len: usize) -> String {
    if title.chars().count() <= max_len {
        title.to_string()
    } else {
        let truncated: String = title.chars().take(max_len - 1).collect();
        format!("{}\u{2026}", truncated)
    }
}

/// Windows: open the installer's THIRD_PARTY_NOTICES.txt in the default
/// text viewer (off the main thread: the opener waits on the shell).
#[cfg(target_os = "windows")]
fn open_licenses(app: &AppHandle) {
    use tauri_plugin_opener::OpenerExt;
    let notices = app.path().resource_dir().map(|d| d.join("Licenses").join("THIRD_PARTY_NOTICES.txt"));
    let app = app.clone();
    std::thread::spawn(move || {
        let opened = notices
            .map_err(|e| e.to_string())
            .and_then(|path| app.opener().open_path(path.to_string_lossy(), None::<&str>).map_err(|e| e.to_string()));
        if let Err(e) = opened {
            tlog(&format!("open source licenses: {e}"));
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn native_ids_carry_this_launchs_prefix_and_strip_back() {
        let prefix = native_prefix();
        assert!(prefix.starts_with('n') && prefix.ends_with(':') && prefix.len() == 34, "{prefix}");
        // Stable for the launch: every item and the handler agree.
        assert_eq!(native_prefix(), prefix);
        for base in [QUIT, AGENTS_OFF, AGENTS_ON, RESTART_TO_UPDATE, "local-agent-open-abc", "local-agent-stop-abc"] {
            let id = native_id(base);
            assert_eq!(id.strip_prefix(native_prefix()), Some(base));
        }
    }

    #[test]
    fn a_forged_id_without_the_prefix_never_reaches_a_native_action() {
        // What a menu built elsewhere (hostile web JS, if core:menu ever came
        // back) would carry: the bare base ids, or a guessed prefix.
        for forged in [
            "quit",
            "local-agents-off",
            "local-agents-on",
            "restart-to-update",
            "local-agent-open-abc",
            "local-agent-stop-abc",
            "n00000000000000000000000000000000:local-agents-on",
        ] {
            assert_eq!(forged.strip_prefix(native_prefix()), None, "{forged}");
        }
        // Without the prefix they reach the plain handler, which names none of
        // them and ignores what it doesn't know.
        let code = include_str!("tray.rs").split("mod tests {").next().unwrap();
        let start = code.find("fn handle_menu_event(").unwrap();
        let end = code.find("fn handle_native_menu_event(").unwrap();
        for native in ["AGENTS_OFF", "AGENTS_ON", "RESTART_TO_UPDATE", "LOCAL_AGENT_", "QUIT", "set_off"] {
            assert!(!code[start..end].contains(native), "{native} acts without the prefix");
        }
    }

    #[test]
    fn no_command_a_page_can_call_turns_agents_on_or_off() {
        // The only caller of the switch outside the actor is the native menu handler.
        assert_eq!(include_str!("tray.rs").split("mod tests {").next().unwrap().matches(".set_off(").count(), 1);
        for (file, code) in [
            ("local_agent/commands.rs", include_str!("local_agent/commands.rs")),
            ("app_menu.rs", include_str!("app_menu.rs")),
            ("lib.rs", include_str!("lib.rs")),
        ] {
            assert!(!code.contains("set_off("), "{file}");
        }
    }

    // ── What the menu shows, state by state (the design's frames) ──────────

    /// Today at `h`:`m`, on a day that is the same in every zone the tests run in.
    fn at(h: u32, m: u32) -> DateTime<Local> {
        Local.with_ymd_and_hms(2026, 12, 30, h, m, 0).unwrap()
    }

    fn event(id: &str, title: &str, from: DateTime<Local>, to: DateTime<Local>) -> CalendarEvent {
        serde_json::from_value(serde_json::json!({
            "id": id, "title": title, "start": from.to_rfc3339(), "end": to.to_rfc3339(),
        }))
        .unwrap()
    }

    fn two_meetings() -> Vec<CalendarEvent> {
        vec![
            event("dr", "Design review", at(14, 0), at(14, 30)),
            event("tb", "Tilden Books check-in", at(16, 15), at(16, 45)),
        ]
    }

    /// The menu as text: a group per line, `(dim)` before what can't be clicked.
    fn drawn(now: &Now) -> Vec<String> {
        let row = |r: &Row| match r {
            Row::Item { words, .. } => words.clone(),
            Row::Note(words) => format!("(dim) {words}"),
            Row::Browser(_) => "(browser)".into(),
        };
        menu_groups(now).iter().map(|g| g.iter().map(row).collect::<Vec<_>>().join(" / ")).collect()
    }

    /// What is between Open and the end group, which every state has.
    fn middle(now: &Now) -> Vec<String> {
        let mut all = drawn(now);
        assert_eq!(all.remove(0), "Open Native Intelligence");
        let end = all.pop().unwrap();
        assert!(end.starts_with("Check for Updates / Settings\u{2026} / "), "{end}");
        assert!(end.ends_with("Quit Native Intelligence"), "{end}");
        all
    }

    fn agent_job(id: &str, agent: Option<&str>, label: &str, state: TrayJobState) -> TrayJob {
        TrayJob { id: id.into(), label: label.into(), agent: agent.map(Into::into), background: false, state }
    }

    fn view(jobs: Vec<TrayJob>) -> TrayView {
        TrayView { shown: true, off: false, jobs, full: None }
    }

    fn agents_at_noon(view: &TrayView) -> Vec<String> {
        middle(&Now { agents: Some(view), ..Now::idle(at(12, 40)) })
    }

    #[test]
    fn with_nothing_going_on_only_open_updates_settings_and_quit_show() {
        assert!(middle(&Now::idle(at(12, 40))).is_empty());
        // Agents allowed, none working: no switch, no model.
        assert!(agents_at_noon(&view(vec![])).is_empty());
        // Nothing shared: agents aren't mentioned at all.
        assert!(agents_at_noon(&TrayView::default()).is_empty());
    }

    #[test]
    fn meetings_show_with_when_the_next_starts_and_start_capture_only_near_one() {
        let today = two_meetings();
        let shown = |h, m, recording| middle(&Now { today: &today, recording, ..Now::idle(at(h, m)) });
        assert_eq!(
            shown(12, 40, false),
            ["(dim) Starts in 1h 20m / Design review  2:00 PM - 2:30 PM / Tilden Books check-in  4:15 PM - 4:45 PM"]
        );
        assert!(!shown(13, 49, false).concat().contains("Start Capture"), "11 minutes before");
        assert_eq!(
            shown(13, 52, false),
            [
                "(dim) Starts in 8m / Design review  2:00 PM - 2:30 PM / Start Capture",
                "Tilden Books check-in  4:15 PM - 4:45 PM"
            ]
        );
        assert!(shown(13, 50, false)[0].ends_with("/ Start Capture"), "10 minutes before");
        // While it runs, and gone while a capture records.
        assert_eq!(
            shown(14, 10, false)[0],
            "(dim) In progress / Design review  2:00 PM - 2:30 PM  \u{25CF} Now / Start Capture"
        );
        assert!(!shown(14, 10, true).concat().contains("Start Capture"));
        // Over: gone, whenever the calendar was last read.
        assert_eq!(shown(14, 30, false), ["(dim) Starts in 1h 45m / Tilden Books check-in  4:15 PM - 4:45 PM"]);
        assert!(shown(17, 0, false).is_empty());
    }

    #[test]
    fn tomorrows_meetings_wait_until_todays_are_over() {
        let day = chrono::Duration::days(1);
        let today = two_meetings();
        let tomorrow = [event("t", "Standup", at(9, 0) + day, at(9, 15) + day)];
        let shown = |h| middle(&Now { today: &today, tomorrow: &tomorrow, ..Now::idle(at(h, 0)) });
        assert!(!shown(12).concat().contains("Standup"));
        assert_eq!(shown(17), ["(dim) Tomorrow / Standup  9:00 AM - 9:15 AM"]);
    }

    #[test]
    fn a_working_agent_is_named_with_its_stop_on_the_next_line() {
        use TrayJobState::*;
        let claude = |id: &str, label: &str, state| agent_job(id, Some("Claude Code"), label, state);
        assert_eq!(
            agents_at_noon(&view(vec![claude("a", "northwind-site", Working)])),
            ["Claude Code is working in northwind-site / Stop Claude Code"]
        );
        assert_eq!(
            agents_at_noon(&view(vec![claude("a", "northwind-site", Working), agent_job("b", None, "brand-kit", Working)])),
            [
                "Claude Code is working in northwind-site / Stop Claude Code",
                "Your agent is working in brand-kit / Stop Your Agent"
            ]
        );
        assert_eq!(
            agents_at_noon(&view(vec![agent_job("b", None, "northwind-site", Asking)])),
            ["Your agent needs you in northwind-site / Stop Your Agent"]
        );
        // The same agent twice: each Stop says which.
        assert_eq!(
            agents_at_noon(&view(vec![claude("a", "brand-kit", Working), claude("b", "northwind-site", Asking)])),
            [
                "Claude Code is working in brand-kit / Stop Claude Code in brand-kit",
                "Claude Code needs you in northwind-site / Stop Claude Code in northwind-site"
            ]
        );
        // Waiting for a message: nothing runs. Stopping: said, not clickable.
        assert_eq!(
            agents_at_noon(&view(vec![claude("a", "one", Waiting), claude("b", "two", Stopping), claude("c", "three", Working)])),
            ["(dim) Stopping Claude Code in two\u{2026}", "Claude Code is working in three / Stop Claude Code"]
        );
        let background = TrayJob { background: true, ..claude("a", "Background job", Working) };
        assert_eq!(
            agents_at_noon(&view(vec![background])),
            ["Claude Code is running a background job / Stop Claude Code"]
        );
        let long = agents_at_noon(&view(vec![claude("a", &"n".repeat(200), Working)]));
        assert!(long[0].chars().count() < 100, "{long:?}");
    }

    #[test]
    fn every_agent_row_and_the_switch_carry_the_prefix() {
        let mut v = view(vec![
            agent_job("a", None, "one", TrayJobState::Working),
            agent_job("b", None, "two", TrayJobState::Asking),
        ]);
        v.full = Some(crate::local_agent::StartsFull { started: 20, until: u64::MAX / 4 });
        for off in [false, true] {
            v.off = off;
            for row in agent_groups(&v, at(12, 0)).concat() {
                if let Row::Item { id, words } = row {
                    assert!(id.starts_with(native_prefix()), "{words}");
                }
            }
        }
        let ids: Vec<String> = menu_groups(&Now { update_ready: true, ..Now::idle(at(12, 0)) })
            .concat()
            .into_iter()
            .filter_map(|r| match r {
                Row::Item { id, .. } => Some(id),
                _ => None,
            })
            .collect();
        assert!(ids.contains(&native_id(RESTART_TO_UPDATE)) && ids.contains(&native_id(QUIT)), "{ids:?}");
    }

    #[test]
    fn the_switch_is_here_only_when_agents_are_off_or_the_hours_starts_ran_out() {
        let off = TrayView { off: true, ..view(vec![]) };
        assert_eq!(agents_at_noon(&off), ["Turn On Agents on This Mac"]);
        let until = at(13, 0).timestamp_millis() as u64;
        let full = TrayView { full: Some(crate::local_agent::StartsFull { started: 20, until }), ..view(vec![]) };
        assert_eq!(
            agents_at_noon(&full),
            ["(dim) 20 agents started here in the last hour / Turn Off Agents on This Mac"]
        );
        assert!(middle(&Now { agents: Some(&full), ..Now::idle(at(13, 0)) }).is_empty(), "room again");
        assert_eq!(agents_at_noon(&TrayView { off: true, ..full }), ["Turn On Agents on This Mac"]);
        // The app's own menu has it whenever agents have to do with this Mac.
        assert_eq!(agents_switch(None), None);
        assert_eq!(agents_switch(Some(&TrayView::default())), None);
        assert_eq!(agents_switch(Some(&view(vec![]))), Some((AGENTS_OFF, "Turn Off Agents on This Mac")));
        assert_eq!(agents_switch(Some(&off)), Some((AGENTS_ON, "Turn On Agents on This Mac")));
    }

    #[test]
    fn an_update_that_is_ready_takes_the_check_lines_place_but_never_during_a_capture() {
        let end = |recording| drawn(&Now { update_ready: true, recording, ..Now::idle(at(12, 0)) }).pop().unwrap();
        assert!(end(false).starts_with("Restart to Update / Settings\u{2026} / "), "{}", end(false));
        assert!(end(true).starts_with("Check for Updates / Settings\u{2026} / "), "{}", end(true));
    }

    #[test]
    fn the_browsers_row_comes_after_the_agents() {
        let browser = BrowserExitTray { up: true, sites: vec![], total: 0 };
        let working = view(vec![agent_job("a", None, "one", TrayJobState::Working)]);
        let shown = middle(&Now { agents: Some(&working), browser: Some(&browser), ..Now::idle(at(12, 0)) });
        assert_eq!(shown, ["Your agent is working in one / Stop Your Agent", "(browser)"]);
    }

    #[test]
    fn a_meetings_address_carries_its_id_and_start_whole() {
        assert_eq!(
            meeting_path("a_b&c=1/2", Some("2026-12-30T14:00:00-05:00")),
            "/account?event=a_b%26c%3D1%2F2&at=2026-12-30T14%3A00%3A00-05%3A00"
        );
        assert_eq!(meeting_path("dr", None), "/account?event=dr");
    }

    #[test]
    fn an_ampersand_in_a_name_is_kept() {
        assert_eq!(menu_text("Q&A with R&D"), "Q&&A with R&&D");
    }

    fn job(label: &str, state: TrayJobState) -> TrayJob {
        agent_job(&format!("id-{label}"), None, label, state)
    }

    #[test]
    fn the_title_says_a_local_agent_is_working_only_while_its_turn_runs() {
        assert_eq!(local_agents_title(&[], false), None);
        for idle in [TrayJobState::Waiting, TrayJobState::Stopping] {
            assert_eq!(local_agents_title(&[job("site", idle)], false), None, "{idle:?}");
        }
        let one = [
            job("native-intelligence", TrayJobState::Working),
            job("other", TrayJobState::Waiting),
        ];
        assert_eq!(
            local_agents_title(&one, false).as_deref(),
            Some("Working in native-intelligence")
        );
        // Shorter beside a meeting's countdown.
        assert_eq!(
            local_agents_title(&one, true).as_deref(),
            Some("Working in native-inte\u{2026}")
        );
        let long = [job("a-very-long-folder-name-indeed", TrayJobState::Working)];
        assert_eq!(
            local_agents_title(&long, false).as_deref(),
            Some("Working in a-very-long-folder-\u{2026}")
        );
        let two = [job("a", TrayJobState::Working), job("b", TrayJobState::Working)];
        assert_eq!(local_agents_title(&two, true).as_deref(), Some("2 agents working"));
        // A question comes before what works, shorter beside a meeting too.
        let asks = [job("a", TrayJobState::Working), job("northwind-site", TrayJobState::Asking)];
        assert_eq!(local_agents_title(&asks, false).as_deref(), Some("Needs you in northwind-site"));
        assert_eq!(local_agents_title(&asks, true).as_deref(), Some("Needs you in northwind-s\u{2026}"));
    }

    #[test]
    fn the_title_keeps_the_meeting_and_recording_parts_as_they_were() {
        let meeting = || Some(("Standup".to_string(), "in 5m".to_string()));
        let agents = || Some("Working in site".to_string());
        // Unchanged without a local agent.
        assert_eq!(
            compose_title(MicUse::Off, meeting(), None).as_deref(),
            Some(" Standup \u{00B7} in 5m")
        );
        assert_eq!(
            compose_title(MicUse::Capture, meeting(), None).as_deref(),
            Some(" \u{25CF} Rec Standup \u{00B7} in 5m")
        );
        assert_eq!(compose_title(MicUse::Capture, None, None).as_deref(), Some(" \u{25CF} Rec"));
        assert_eq!(compose_title(MicUse::Off, None, None), None);
        // With one, after the rest.
        assert_eq!(
            compose_title(MicUse::Off, meeting(), agents()).as_deref(),
            Some(" Standup \u{00B7} in 5m \u{00B7} Working in site")
        );
        assert_eq!(
            compose_title(MicUse::Capture, None, agents()).as_deref(),
            Some(" \u{25CF} Rec \u{00B7} Working in site")
        );
        assert_eq!(
            compose_title(MicUse::Off, None, agents()).as_deref(),
            Some(" Working in site")
        );
    }

    #[test]
    fn a_mark_that_is_over_is_cleared_with_no_meeting_left_to_replace_it() {
        // The day's last capture, or a dictation, ends: nothing to show. The
        // tray must be handed an empty title (it ignores a missing one).
        for mic in [MicUse::Capture, MicUse::Voice] {
            assert!(!title_to_set(compose_title(mic, None, None).as_deref()).is_empty());
        }
        assert_eq!(title_to_set(compose_title(MicUse::Off, None, None).as_deref()), "");
        // And update_tray_title goes through it.
        let code = include_str!("tray.rs").split("mod tests {").next().unwrap();
        assert_eq!(code.matches("tray.set_title(").count(), 1);
        assert!(code.contains("tray.set_title(Some(title_to_set("));
    }

    #[test]
    fn the_title_says_the_mic_is_on_for_a_voice_session_too() {
        let meeting = || Some(("Standup".to_string(), "in 5m".to_string()));
        assert_eq!(compose_title(MicUse::Voice, None, None).as_deref(), Some(" \u{25CF} Mic"));
        assert_eq!(
            compose_title(MicUse::Voice, meeting(), None).as_deref(),
            Some(" \u{25CF} Mic Standup \u{00B7} in 5m")
        );
        assert_eq!(
            compose_title(MicUse::Voice, None, Some("Working in site".into())).as_deref(),
            Some(" \u{25CF} Mic \u{00B7} Working in site")
        );
    }
}
