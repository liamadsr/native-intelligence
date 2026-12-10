# Native Intelligence Desktop (Tauri v2)

Cross-platform desktop app wrapping the Native Intelligence web app with native audio capture.

## Prerequisites

- [Rust](https://rustup.rs/) (1.87+)
- [Node.js](https://nodejs.org/) (20+)
- Tauri CLI: `cargo install tauri-cli --version "^2"`
- Xcode Command Line Tools (Swift, Metal)
- `brew install cmake ninja` — builds the local speech-to-text sidecar
- After cloning: `GIT_LFS_SKIP_SMUDGE=1 git submodule update --init` (the local-stt
  `build.sh` also does this on first build)

## Project Structure

```
dial8-desktop/
  scripts/
    sidecars.sh    # build / stage / sign every sidecar (used by dev.sh, build.sh, release.sh)
    licenses.sh    # stage third-party notices into the bundle (same callers)
    licenses/      # notice generators, standard license texts (spdx/), copyright holders (holders.tsv)
    modules/bump.sh  # move a sidecar's upstream submodule, rebuild, re-bench
  src-tauri/
    src/           # Rust backend (audio capture, IPC commands, deep-link handling)
      modules/     # local modules: sidecar supervisor, model downloads, local-stt
    sidecars/      # one folder per sidecar; each has build.sh → .out/bin, .out/lib, .out/licenses
      system-audio-capture/  # Swift: system audio tap, meeting detection, calendar
      local-stt/             # C++: on-device transcription (NVIDIA NeMo-Speech.cpp)
      studio-recorder/       # Swift: Studio takes (screen, window, camera, mic, input trace)
    Cargo.toml
    tauri.conf.json
    capabilities/  # Tauri permission config
    icons/         # App icons
```

Adding a sidecar = adding a folder under `src-tauri/sidecars/` with a `build.sh`;
the build/release scripts pick it up. Its `build.sh` must also write
`.out/licenses/NOTICES.txt` (plus the license texts it cites) — one with no
third-party code writes a NOTICES.txt saying so, as `system-audio-capture/build.sh`
does. Nothing writes it for a sidecar: release.sh stops on a staged sidecar without it.

Third-party notices: `licenses_stage` (scripts/licenses.sh) rebuilds `Contents/Resources/Licenses/`
on every dev.sh / build.sh dev / release.sh run, before signing, from three sources:

- the Rust crates statically linked into the main executable — exactly the set in Cargo's
  build graph for the release build (`cargo tree -e normal,no-proc-macro --features
  tauri/custom-protocol`, host target), with each crate's own license files
  (`scripts/licenses/rust_crates.py`; `cargo metadata` only for crate details);
- the Rust standard library it also links, from the toolchain's own `COPYRIGHT-library`
  and license texts (`scripts/licenses/rust_std.py`; needs the `rust-docs` rustup component);
- each staged sidecar's `.out/licenses/`,

folded into the self-contained `THIRD_PARTY_NOTICES.txt` that Help → Open Source Licenses
opens (from a copy in the app's cache folder). Nothing to refresh by hand. After a
dependency change, `python3 -B scripts/licenses/rust_crates.py /tmp/lic` exits 1 naming
any crate it can't cover (add its standard text to `scripts/licenses/spdx/`; if the
crate's authors aren't the holders of that text, add a row to `scripts/licenses/holders.tsv`).
`./build.sh prod` bundles have no sidecars and no notices: local testing only.

Local modules (a sidecar + downloadable models + an on/off setting) are described
in `web/docs/plans/local-modules.md`.

The webview loads the Native Intelligence web app — `localhost:3000` in dev, `https://nativeintelligence.dev` in production.

## Development

### Quick iteration (no deep-link testing)

```bash
# Terminal 1: Start the Next.js dev server
cd ../web && npm run dev

# Terminal 2: Start Tauri dev mode
cd dial8-desktop && cargo tauri dev
```

This runs the Rust backend + webview pointing at `localhost:3000`. Hot-reload works for the frontend. Rust changes trigger a recompile.

**Note:** Deep links (`dial8desktop://`) do NOT work in `cargo tauri dev` on macOS because there's no `.app` bundle to register the URL scheme with Launch Services.

### Testing deep links (auth flow)

Deep links require a bundled `.app` installed on the system:

```bash
# 1. Make sure frontendDist points to localhost for dev testing
#    In src-tauri/tauri.conf.json, set:
#    "frontendDist": "http://localhost:3000"

# 2. Build debug bundle
cd dial8-desktop && cargo tauri build --debug

# 3. Install to /Applications
rm -rf "/Applications/Native Intelligence.app"
cp -r "src-tauri/target/debug/bundle/macos/Native Intelligence.app" /Applications/

# 4. Start the Next.js dev server
cd ../web && npm run dev

# 5. Open the app
open "/Applications/Native Intelligence.app"
```

To see Rust-side logs (deep-link debug output), run from terminal:

```bash
"/Applications/Native Intelligence.app/Contents/MacOS/dial8-desktop"
```

To verify the URL scheme is registered:

```bash
/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister -dump | grep dial8desktop
```

## Production Build

```bash
# 1. Set frontendDist to production URL
#    In src-tauri/tauri.conf.json, set:
#    "frontendDist": "https://nativeintelligence.dev"

# 2. Build release
cd dial8-desktop && cargo tauri build

# 3. Output locations:
#    macOS .app:  src-tauri/target/release/bundle/macos/Native Intelligence.app
#    macOS .dmg:  src-tauri/target/release/bundle/dmg/Native Intelligence_<version>_aarch64.dmg
#    Windows:     src-tauri/target/release/bundle/nsis/Dial8_<version>_x64-setup.exe
```

## Windows

This Mac can't build for Windows, so GitHub does (`.github/workflows/windows.yml`, `windows-latest`):

Windows still installs under the product's earlier name, Dial8 (`src-tauri/tauri.windows.conf.json`
overrides `productName` for Windows only). The installer finds an earlier install by its product
name: under a new name it would install a second copy beside the old one, whose shortcuts would
keep opening the old version. The name changes on Windows once the installer removes that earlier
install first.

- **Every PR and push to main:** `cargo check` + `cargo test` on Windows, plus the browser-exit crate's tests.
- **A release:** `./release.sh --version X.Y.Z --notes "..."` runs it all on the Mac:
  - It dispatches the Windows build of the pushed commit first, so both build at once. The tree must
    be clean and HEAD pushed.
  - After the Mac build it downloads `Dial8_X.Y.Z_x64-setup.exe` and checks its SHA-256.
  - It signs the exe for the updater with the key in `src-tauri/keys/` (it never goes to GitHub).
  - It uploads it twice: `Dial8_X.Y.Z_x64-setup.exe` for the updater, and over `Dial8-setup.exe`, the
    website's download.
  - The `desktop_releases` row gets `windows-x86_64` beside `darwin-aarch64`.
  - If the Windows build fails, macOS is still published and Windows users stay on their version.
    `--skip-windows` releases macOS alone.
  - Windows goes out with a release only once its Authenticode signing is set up
    (`docs/WINDOWS_SIGNING.md`; release.sh checks the `ARTIFACT_SIGNING_ACCOUNT` repository variable).
    `--windows` sends it before that, unsigned.
- **A test build without releasing:** `gh workflow run windows.yml` (no version = tauri.conf.json's),
  then `gh run download` the `dial8-windows-x64` artifact.

The installer is NSIS, per-user (no admin prompt), x64. Release builds are Authenticode-signed with
Azure Artifact Signing once its repository variables are set (`docs/WINDOWS_SIGNING.md`); until then,
and for PR test builds, Windows shows SmartScreen's "Unknown publisher" (More info → Run anyway). Updates verify the minisign
signature and the installer's own VERSIONINFO, then wait for the person's "Restart now" to run it
(`src-tauri/src/app_update.rs`). The plan, and what works on Windows in each phase, is in
`web/docs/plans/windows-desktop.md`.

## Studio exports on this computer

`src-tauri/src/studio_local/` runs a Studio export on the person's own computer (macOS on Apple
silicon, Windows x64) with the Studio's local runner (`studio-worker/src/local-main.ts`), and saves
any export, made here or on the server, to a place picked in the native save panel. Commands:
`studio_local_{status, prepare, export_start, export_cancel, export_events, export_save_again}` and
`studio_export_{pick_destination, save_parts, save_cancel, reveal}` (web `src/lib/tauri-bridge.ts`,
`studioLocalExport`). Saved places are remembered for "Show in Finder / Explorer" in
`<app data>/studio-local/saved.json` (owner only, 200 at most, 90 days).

- **What ships in the app:** the runner (`runner.cjs`, its packages, a prebuilt render bundle), built
  from this checkout's `studio-worker` at build time by `scripts/studio-runner.sh` into
  `src-tauri/target/studio-runner/` (about 47 MB, never committed) and staged into
  `Contents/Resources/studio-runner/` (macOS) or the installer's `studio-runner/` (Windows,
  `.github/workflows/windows.yml`). `release.sh` builds it from committed source and checks the staged
  copy file by file against its `STUDIO_RUNNER.json`. `dev.sh` and `build.sh` stage one only if it was
  built: `TAURI_DIR=$PWD/src-tauri; source scripts/studio-runner.sh; studio_runner_build`.
- **What is downloaded on first use, pinned and checked:** Node (the local agent's
  `local_agent/runtime.json`, shared), Chrome's headless shell and our FFmpeg with ffprobe
  (`studio_local/components.json`, whose `downloadHosts` are the only hosts any of them may come from).
  FFmpeg is pinned at `7.1.5-r5` since 0.2.124 (macOS); a build without a pin (0.2.123 and older,
  and every Windows release so far) says FFmpeg is not available for this version yet and every export
  runs on the server.
- **Where an export runs:** on this computer whenever it can (the Export dialog says so, with
  "Export on our server instead" beside it and the way back); on the server when it can't, with the
  sentence why (`web/src/components/studio/ui/local-export.ts`, `ExportLocal.tsx`). With the server's
  `STUDIO_SERVER_EXPORT=off`: on this computer only, never the server. Where it can't, the dialog
  says what fixes it. The agent's export goes to the person's open app, whose main window offers it
  (`web/src/components/studio/ui/agent-exports.ts`, `web/src/hooks/use-agent-exports.ts`). The macOS
  release 0.2.124 carries the FFmpeg pin; no Windows release does yet (its signing isn't set up), so
  with it off a Windows app cannot export at all.
- **The app's own sentences** for a computer that can't export (`studio_local_status`'s `reason`)
  never say where the video goes instead: the page decides, by the server's setting.
- **Signing of the downloads (macOS):** the app downloads Node, Chrome and FFmpeg itself (reqwest),
  so they carry no `com.apple.quarantine` flag and Gatekeeper never assesses them; nothing needs
  notarising. Apple silicon still runs no code without a valid signature: Node is signed by its
  project, Chrome's shell by its builder, and our FFmpeg ad hoc (`build.sh` signs each program again
  after `strip`; `package.sh` refuses one whose `codesign --verify --strict` fails). Windows marks
  nothing the app writes this way (no Mark-of-the-Web), so SmartScreen does not see them either.

### Hosting and pinning our FFmpeg (the owner's steps)

Nothing changes for anyone until a **signed desktop release** carries the filled pin.

1. **Build:** GitHub › Actions › "Studio FFmpeg (desktop)" › Run workflow (on `main`).
   `.github/workflows/studio-ffmpeg.yml` builds with `studio-worker/scripts/ffmpeg/build.sh`, checks
   with `package.sh` (the programs run; `-encoders` has h264_videotoolbox / h264_mf; `-buildconf` has
   no `--enable-gpl` or `--enable-nonfree`; system libraries only; a valid signature on macOS) and
   keeps `studio-ffmpeg-darwin-arm64.zip` and `studio-ffmpeg-win32-x64.zip` as the run's artifacts.
   The run's summary gives each zip's SHA-256 and size, and the version to pin: `7.1.5-r<run number>`.
   It uploads nothing anywhere else.
2. **Download** the artifacts: `gh run download <run id> -R liamadsr/native-intelligence -D ffmpeg-r<N>`
   (or from the run's page: then each is a zip holding the zip; the pin script opens it).
3. **Host** each zip on the R2 bucket the desktop releases use, under its version, never overwriting
   (`release.sh`'s credentials, from `.env.release`):

   ```sh
   source desktop/.env.release   # NI_R2_ACCOUNT_ID, NI_R2_ACCESS_KEY_ID, NI_R2_SECRET_ACCESS_KEY, NI_R2_BUCKET, NI_R2_PUBLIC_URL
   for t in darwin-arm64 win32-x64; do
     AWS_ACCESS_KEY_ID="$NI_R2_ACCESS_KEY_ID" AWS_SECRET_ACCESS_KEY="$NI_R2_SECRET_ACCESS_KEY" \
       aws s3 cp "ffmpeg-r<N>/studio-ffmpeg-$t/studio-ffmpeg-$t.zip" \
       "s3://$NI_R2_BUCKET/studio-ffmpeg/7.1.5-r<N>/studio-ffmpeg-$t.zip" \
       --endpoint-url "https://$NI_R2_ACCOUNT_ID.r2.cloudflarestorage.com" --region auto --content-type application/zip
   done
   ```

   Its address is then `$NI_R2_PUBLIC_URL/studio-ffmpeg/7.1.5-r<N>/studio-ffmpeg-<target>.zip`. Keep
   the zips there for as long as any released build pins them (each carries the LGPL source).
4. **Pin** both from the same run (they share one version):

   ```sh
   for t in darwin-arm64 win32-x64; do
     node desktop/scripts/pin-studio-ffmpeg.mjs --target $t --version 7.1.5-r<N> \
       --zip ffmpeg-r<N>/studio-ffmpeg-$t/studio-ffmpeg-$t.zip \
       --url "$NI_R2_PUBLIC_URL/studio-ffmpeg/7.1.5-r<N>/studio-ffmpeg-$t.zip" --add-host
   done
   ```

   It downloads the hosted copy and refuses one that differs from the artifact, refuses a zip that is
   not exactly what `package.sh` makes (layout, `SHA256SUMS`, LGPL), and fills `components.json`:
   url, sha256, size, unpackedBytes, each binary's sha256 and size, the version, and (with
   `--add-host`, the first time) the bucket's host in `downloadHosts`. Tests:
   `node --test desktop/scripts/*.test.mjs`; `cargo test studio_local` holds the filled pin.
5. **Commit** `components.json` (a pull request; `desktop-scripts.yml` runs the pin script's tests).
6. **Release** the signed desktop app from `main` with `./release.sh` (and the Windows build). Then,
   on a Mac with Apple silicon: Studio › Export shows "one-time download", it downloads, and an
   export runs here (`~/Library/Logs/…` `[studio-local] ffmpeg … ready`).
- **Trying it in a debug build:** `NI_STUDIO_FFMPEG_DIR=/opt/homebrew/bin` (a folder with `ffmpeg` and
  `ffprobe`) and `NI_STUDIO_RUNNER_DIR=<a folder built by studio-worker/scripts/build-local-runner.ts>`.
  Both are read only by a debug build.
- **Process control:** macOS: the runner leads its own process group, and the app also tracks and
  kills its descendants (FFmpeg and Chrome run in groups of their own); a watchdog given to Node stops
  the runner if the app dies. Windows: a Job Object with kill-on-close.
- **Not fenced:** the runner, Chrome and FFmpeg run with the person's own rights. No Seatbelt profile
  on macOS yet; Windows has no equivalent.

## Config Toggle: Dev vs Production

The only thing that changes between dev and prod is `frontendDist` in `src-tauri/tauri.conf.json`:

| Mode | `frontendDist` |
|------|---------------|
| Dev  | `http://localhost:3000` |
| Prod | `https://nativeintelligence.dev` |

`devUrl` is only used by `cargo tauri dev` and doesn't affect builds.

**Two checkouts at once.** A debug build loads `http://localhost:3000`. To run a second checkout's dev app beside
it, start that checkout's web app on port 3001 and launch its build with `NI_DEV_PORT=3001 ./dev.sh`: that build
loads `http://localhost:3001`, runs as its own instance (no single-instance check), and leaves any other running
copy alone. Only ports 3000 and 3001 may call the app's commands (`capabilities/dev.json`). The setting is read by
debug builds only. The two copies share one bundle id, so they share the app's data folder and permissions.

## Auth Flow (Desktop)

1. User clicks "Sign in with Google" in the Tauri webview
2. OAuth URL opens in the **system browser** (not the webview)
3. After Google auth, Supabase redirects to `/auth/desktop-callback?code=...`
4. The callback page redirects to `dial8desktop://auth/callback?code=...`
5. macOS opens the Tauri app via the registered URL scheme
6. Rust receives the deep-link event, forwards to the webview
7. The webview exchanges the code for a Supabase session client-side

### Supabase Setup

The following redirect URLs must be whitelisted in Supabase Dashboard → Authentication → URL Configuration → Redirect URLs:

- `http://localhost:3000/auth/desktop-callback` (dev)
- `https://nativeintelligence.dev/auth/desktop-callback` (prod)
- `https://dial8.ai/auth/desktop-callback` (prod, for builds that still load that address: keep it while that domain serves the app)

## Key Crates

| Crate | Purpose |
|-------|---------|
| `cpal` | Cross-platform microphone capture |
| `hound` | WAV file writing |
| `reqwest` | Cloud transcription API calls |
| `tauri-plugin-deep-link` | `dial8desktop://` URL scheme |
| `tauri-plugin-opener` | Open system browser for OAuth |
