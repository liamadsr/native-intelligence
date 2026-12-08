# What the next desktop release carries

Merged changes that do nothing for people until a new desktop build is released (`./release.sh`, on the Mac).
Remove an entry once a release has shipped it.

## Local models: two model calls at once

The app answers two of the server's model calls at a time instead of one (`CALLS_AT_ONCE` in
`src-tauri/src/local_agent/model_calls.rs`) and reports the number in its status. The page keeps one of
the two for a meeting's or a person's call, so a background job (the Dreamer) never makes a meeting or a
chat wait for its step to end. With an older app nothing changes: one call at a time, a meeting's first.
Whether the two are answered side by side depends on the model server (Ollama's `OLLAMA_NUM_PARALLEL`,
LM Studio's "Max Concurrent Predictions").

To check on the released build: record a meeting on a local model while a second job runs on the same
computer, and see the meeting's live notes keep arriving.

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
