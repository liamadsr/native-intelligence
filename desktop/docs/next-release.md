# What the next desktop release carries

Merged changes that do nothing for people until a new desktop build is released (`./release.sh`, on the Mac).
Remove an entry once a release has shipped it.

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

## Local models found for you, one per job

The web side is merged with it, but nothing changes for a person until this build is installed: an app without it
never reports `localModelPerJob`, so its computer keeps the one chosen model and the old picker.

This build:
- Finds Ollama and LM Studio on the Mac, running or only installed, and Ollama's models on disk
  (`src-tauri/src/local_agent/installed.rs`), and reports them with each model's context window. LM Studio is
  reported as installed, but its models are listed only while its server runs, and it is never opened for a job
  (unproven: not installed on the build Mac).
- Asks once per model server ("Let Native Intelligence use the models in … on this computer?") before any job may
  send it text; the model already chosen on this computer is not a yes for its server's other models. The yes is
  taken back from the tray (Model › "Jobs may use …") or the Engines tab, with no confirm.
- Runs each job on the model its setting names, on an allowed server here, and opens the maker-signed Ollama app
  when it is installed but not running (at most 45 s).
- Refuses, before the call, a job's own model without tools, a cloud model, or one whose window is under 32,768
  tokens. The model chosen for the agent on this computer is called as before, unchecked.
- Reuses its look at the servers for 5 minutes on the once-a-minute heartbeat.

Check on a Mac after the build (with Ollama installed, and LM Studio if possible: it was never tried for real):

- [ ] Settings › Models › Engines: each server's state (Running / Installed, not running), its models with their
      window, and "Not allowed for jobs yet" with Allow.
- [ ] Allow: one confirm on the Mac naming the server and its address; then "Jobs may use its models".
- [ ] A job's picker lists "<model> on <this Mac>" with Ollama (and the window) under it; past 12 options, the
      search and Show all work. Pick one; the row says it runs there.
- [ ] Run that job (or Dreamer's next run): it answers from the Mac; the usage row is engine `local`.
- [ ] Quit Ollama, run it again: the app opens Ollama in the background and the job still answers.
- [ ] Take the yes back from the tray: the job's row says the server doesn't have the yes any more, and its next
      call is refused with that sentence.
- [ ] The agent on this computer still answers on its chosen model, and a job set to that model still runs with
      no yes for its server (even at Ollama's default context).
- [ ] On Windows: the app builds and runs; no local models are listed (macOS only).
