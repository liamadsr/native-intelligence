# What the next desktop release carries

Merged changes that do nothing for people until a new desktop build is released (`./release.sh`, on the Mac).
Remove an entry once a release has shipped it.

## Double-click on the window's top zooms again

Tauri's drag script zooms the window on a double-click of a drag strip (`data-tauri-drag-region`) with
`plugin:window|internal_toggle_maximize`, and the app's capabilities granted only `start_dragging`: the double-click
was refused by the ACL (Sentry JAVASCRIPT-NEXTJS-CG, since the top bar's strip stays under a full-screen card).
`core:window:allow-internal-toggle-maximize` is now in `capabilities/default.json` and `dev.json`
(`tests/app_commands.rs` holds it).

Check on a Mac after the build:

- [ ] Double-click the empty top strip of the main window: it zooms, and again: it goes back. With a card full
      screen too (the card ends up minimized, as before).

## The sky's weather from the Mac's location (`sky_location`)

The web side ("Weather location" in Settings, "Use my location" under the empty chat's weather line) works with
every desktop build, but in the Mac app it can only use the time zone or a picked city until this build ships: the
web view's own `navigator.geolocation` is always refused in WKWebView (wry 0.54 doesn't answer WebKit's geolocation
permission request), so the app asks Location Services itself.

- **`sky_location { ask }`** (`src-tauri/src/commands/location.rs`, `src/native/location_helper.m`): one coarse Core
  Location position, rounded to one decimal (~11 km) in the helper before it leaves native code, and again in Rust.
  `ask: false` never shows a prompt. Granted in `capabilities/default.json` and `dev.json`, listed in `build.rs`.
- **`Info.plist`**: `NSLocationUsageDescription` and `NSLocationWhenInUseUsageDescription` (without them macOS refuses
  silently). `release.sh` merges both into the bundle and refuses a bundle without them.
- **Entitlements** (`entitlements.plist`, `entitlements.production.plist`):
  `com.apple.security.personal-information.location`, which the hardened runtime needs for Core Location.
- **`build.rs`** compiles the helper and links `CoreLocation`.

An older build answers the command with "not found": the web app treats that as no device location (the time zone
stands) and doesn't offer "Use my location" there.

Check on a Mac after the build:

- [ ] Empty chat, Automatic: "Not your weather? Use my location" shows; pressing it shows the macOS prompt naming the
      usage text.
- [ ] Allow: the line says your city (e.g. "Clear · 4° · New York"), and System Settings › Privacy & Security ›
      Location Services lists Native Intelligence.
- [ ] Don't Allow: the line stays on the time zone's city and the offer goes away.
- [ ] Quit and relaunch: no prompt; the city stays.

## Studio: exports on this computer, with our own FFmpeg

Every Studio export in the desktop app goes to our server today: FFmpeg's pin in
`src-tauri/src/studio_local/components.json` is a placeholder, so the app says "FFmpeg is not available for this
version yet". This release can carry the real pin. Nothing works for anyone until a **signed desktop release
carries the filled pins**, so before `./release.sh`:

1. Run the workflow: Actions › "Studio FFmpeg (desktop)" › Run workflow. Note the run number `<N>`.
2. Upload both zips to R2 at `studio-ffmpeg/7.1.5-r<N>/studio-ffmpeg-<target>.zip`.
3. Run `desktop/scripts/pin-studio-ffmpeg.mjs` for both targets.
4. Commit `components.json` through a pull request.
5. Release (`./release.sh`, and the Windows build).
6. Once the release is installed on the Mac and an export runs there (the checklist below): switch exports on our
   server off, if that is still the decision (2026-11-30: "for the export I don't even think we should have a backend
   export option"). Put `STUDIO_SERVER_EXPORT=off` in the server's `deploy/app/.env` and roll out (`sudo ./deploy.sh`).
   Both are the owner's call; the new line in `deploy/app/.env.example` holds automatic deploys until a person has
   taken care of it. Not before step 5: with it off and no released app able to export, nobody can export at all.
   Back: empty it and roll out again.

The exact commands are in `desktop/README.md`, "Hosting and pinning our FFmpeg".

With `STUDIO_SERVER_EXPORT=off` (web side, already in the code, off only once set):
- The Export dialog offers this computer only. There is no "Export on our server instead", "Finish on the server" or
  fall-back to the server. Where this computer can't export, it says what fixes it: the app in a browser (with the
  download link when this deployment offers one), "Update the app to export", or FFmpeg not available yet.
- The agent's `export_studio_video` (and `ni_export_studio_video`) queues the export for the person's computer when
  the app is open there (seen in the last two minutes). The app's main window then offers it as a toast ("Save on this
  computer" / "Not now") and runs it here, uploaded to the Studio so the agent can hand over its link. With no app
  open, the tool says the app is needed. An offer not taken ends after 15 minutes.
- A video with code scenes can't be exported at all: only the server could make them, and they are off in
  production anyway (`STUDIO_CODE_SCENES`).
- The worker's other jobs are unchanged: imports, stills, thumbnails, transcription, and the agent's motion ads,
  reels and formats.

Also in this build, whatever the pin:
- The hosts the app downloads from are read from `components.json`'s `downloadHosts` (the pin script adds R2's host
  there).
- The app's sentences for a computer that can't export no longer say "so this video exports on our server". The
  page says where it goes, by the server's setting.

The web side needs no new build: the Export dialog already defaults to this computer when the app says it can, and
offers "Export on our server instead" beside it (and the way back) while exports on our server are on.

Check on a Mac with Apple silicon after the build:

- [ ] Studio › Export on a recording: "This computer needs a one-time download of …", with Export on our server
      instead beside it.
- [ ] Download and export: progress, then the video saved where you chose. The app's log says
      `[studio-local] ffmpeg 7.1.5-r<N>: ready` and the encoder is VideoToolbox (the dialog's encoder line).
- [ ] The same on a long screen recording at the display's own size (the one that ran out of memory on the server).
- [ ] Export on our server instead still works from the same dialog (while `STUDIO_SERVER_EXPORT` is empty).
- [ ] Ask the Studio's agent to export a video with the app open: with `STUDIO_SERVER_EXPORT=off`, the app offers it;
      Save on this computer makes it here and the agent hands over the Studio link.
- [ ] On Windows x64: the same, with Media Foundation (`h264_mf`); its encoder rungs are only proven on a real
      Windows computer.

## Studio: the script and checklist in the floating control

The web side (the panel, the follower, the checklist, the Record dialog's "Script & checklist") works with every
desktop build. An older build keeps the control a pill, and shows the script and checklist only in the Record
dialog for a window take of another app, with manual scrolling. These two need the new build:

- **`studio_recorder_control_size`**: grows the recording control into its panel and back. Only the control's own
  page may call it: the command checks the caller's window (`may_size_control`). It is clamped and kept on its
  display. It is granted in `capabilities/default.json` and `dev.json` like every app command
  (`tests/capability_policy.rs` pins the caller check).
- **`studio-recorder://live-words`**: the words Local transcription hears while a take records, sent to the app's own
  windows only. Finals go at once; interims at most every 150 ms. The transcript after Stop is unchanged
  (`LiveGate`, `collect`). `studio_recorder_start` answers `liveWords: true | false`, and builds before this leave it out.

Nothing changes in the Swift sidecars: the recorder already leaves the app's floating windows out of a display take,
and the control is content-protected at any size.

Check on a Mac after the build:

- [ ] A display take with a script: the control opens into the panel.
- [ ] The panel is not in the recording (look at the take).
- [ ] The panel follows while you read, with Local transcription on.
- [ ] Resize from the corner.
- [ ] Unplug a second display with the panel on it: it comes back onto the main one within about 5 s.
- [ ] Turn Local transcription off: the panel says so, and scrolling by hand works.

### With recording anywhere (the take outlives the Studio card)

Once a take starts recording, the Record dialog closes itself, so the whole app can be used and shown. Stop is the
floating control's.

On a build older than this release, the script and checklist of a window take of another app showed only in the
Record dialog. They now show only when the person reopens the dialog ("Show" in the Studio's recording bar), and it
is modal again then. The new build's panel replaces this: one more reason to ship it.

Unchanged on every build:
- Quitting the app, or closing its window, while a take records: the take is finalized and offered at the next
  launch, as before.
- A main-window reload mid-take: the Mac keeps recording and the floating control still stops it. The page doesn't
  pick the running take back up. Once stopped, it is sent and filed as a take left over (the shell brings the
  recording controller up for it), and "Recording saved" is said when it is.

## Coding chats: the model and effort the person picks (721)

The web side ships first and is safe on every build: the composer's Model and Effort pickers show only for a coding
agent whose Mac's offer says `takesModel`, which no build before this one sends. On an older build nothing changes:
no pickers, and the agent runs on its own defaults. A job started on a choice is never handed to a build that can't
run it: the page refuses it with a sentence (`MODEL_UNSUPPORTED`), and so does the server for a page too old to pass
it on (`MODEL_PAGE_OUTDATED_REASON`).

What this build carries:

- **Re-vendor the local agent first** (`scripts/local-agent-bundle.sh`, from main once this has merged). The bundle's
  `workers/registry.json` now lists each agent's `models` and `efforts`, and its `worker.mjs` passes the choice to
  the CLI. Claude Code gets `--model <alias>` and `--effort <level>` on every launch, a resume included. Codex gets
  `model` on `thread/start` / `thread/resume` and `effort` on every `turn/start`. The committed copy under
  `src-tauri/resources/local-agent/` predates this: without the re-vendor, the build offers no choice.
- **`local_agent_start`** takes `model` and `effort`. They are checked against the bundle's registry for that agent:
  a model it doesn't list, or an effort that model doesn't take, is refused with a sentence. They are refused
  without a `worker`. They are kept on the job (`state.json`'s `workerModel` / `workerEffort`) and passed on every
  launch as `LOCAL_AGENT_WORKER_MODEL` / `LOCAL_AGENT_WORKER_EFFORT`. A later start may not name others.
- **`local_agent_status`'s `workers`**: each offer adds `takesModel: true`, `models` and `efforts` when its registry
  entry lists any.

What it offers: Claude Code, its documented aliases (`opus`, `sonnet`, `haiku`) and levels (`low` to `max`).
Codex, efforts only (`low`, `medium`, `high`), on its default model. Its model list is its own (`model/list`), to
be read at run time later, never written here.

Check on a Mac after the build (with Claude Code and Codex installed and allowed):

- [ ] Code → Claude Code: Model and Effort show under the box. Pick Opus and High, start a chat. The line in the
      open chat says the model Claude Code reports, and High.
- [ ] `ps` on the running `claude` shows `--model opus --effort high`.
- [ ] Stop the app mid-job and start it again (a resume): still `--model opus --effort high`.
- [ ] Codex: no Model picker. Pick Effort Low and start: its turns run on low (the app-server log, or the line).
- [ ] Native Intelligence's own agent: no pickers.
- [ ] An older build on another Mac: no pickers for that Mac's agents.
