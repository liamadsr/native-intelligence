# What the next desktop release carries

Merged changes that do nothing for people until a new desktop build is released (`./release.sh`, on the Mac).
Remove an entry once a release has shipped it.

## "Use my location" no longer crashes the app (0.2.116)

In 0.2.116, pressing "Use my location" (the weather line, or Settings › Weather location) quit the app with a
SIGSEGV in a Tokio worker. `location_helper.m` kept its semaphore in an `assign` property. Under ARC a dispatch
object is an Objective-C object, so the new semaphore was freed right after it was stored, and the first
`dispatch_semaphore_wait` read freed memory. Now:

- **The fix:** the property is `strong`.
- **A Mac build stops on this:** every ARC helper is built with `-Werror=arc-unsafe-retained-assign`. clang had
  only warned ("object will be released after assignment").
- **The tests:** `tests/native_helpers.rs` holds both the fix and the build flag, and runs on any platform.
- **0.2.116 itself:** the web app never calls `sky_location` on it (`MAC_BUILDS_WITHOUT_SAFE_LOCATION` in
  `web/src/lib/sky/device-location.ts`). It shows no offer, and the time zone stands. This is live once the server
  is rolled out.

Check on a Mac after the build:

- [ ] The build log has no `arc-unsafe-retained-assign` error (it would stop the build).
- [ ] Empty chat, Automatic: "Not your weather? Use my location" shows. Press it: the macOS prompt shows, and the
      app stays open.
- [ ] Allow: the line says your city. Quit and relaunch: no prompt, no crash, the city stays.
- [ ] Don't Allow (System Settings › Privacy & Security › Location Services, turn the app off, then relaunch): the
      line stays on the time zone's city, and nothing crashes.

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
