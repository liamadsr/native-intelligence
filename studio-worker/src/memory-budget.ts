/**
 * How much of the worker's memory an export may take, and the Chrome tabs and x264 threads that keep it there.
 *
 * Why: on 2026-11-30 every export of a 3472×2266 60 fps screen recording failed at about a third with FFmpeg killed
 * (SIGKILL) while piping a frame. The container has 4 CPUs and 6 GB (deploy/studio/compose.yaml), but x264 was left to
 * pick its own threads, and it counts the machine's cores, not the container's quota: 18 frame threads (1.5 × 12),
 * each holding frames of 7.9 MP. With the render's tabs beside it, that is more than 6 GB, and the kernel kills it.
 *
 * The estimate of an export's peak (bytes; `px` the frame's pixels, width × height):
 *
 *   peak = BASELINE                                   Node, the bundle's server, Chrome's browser process, the compositor
 *        + tabs × px × TAB_BYTES_PER_PIXEL            each Chrome tab: its page, its layers, its screenshots, and the
 *                                                     frames waiting their turn (BGRA, 4 bytes a pixel, a few each)
 *        + videoCache                                 Remotion's cache of decoded frames (offthreadVideoCacheSizeInBytes)
 *        + X264_BASE + px × (X264_PER_PIXEL + threads × X264_PER_PIXEL_THREAD)    FFmpeg with x264
 *
 * and an export goes ahead only with peak ≤ HEADROOM × the memory the worker may use (availableMemory: the
 * container's limit). The constants, measured:
 *
 * - x264 (FFmpeg 6.1, `-preset veryfast -crf 18`, BGRA raw frames in, the BT.709 scaler, yuv420p out; peak RSS):
 *   at 3472×2266 (7.87 MP) 18 threads 2099 MB, 12 1558, 6 1183, 4 1040, 2 917; at 1920×1080 (2.07 MP) 12 threads
 *   495 MB, 4 319, 2 290. About 10.6 bytes a pixel per thread, and 100 to 120 a pixel besides (its input queue, the
 *   scaler, the lookahead): X264_PER_PIXEL_THREAD 11, X264_PER_PIXEL 110, X264_BASE 40 MB. Four threads encoded as
 *   fast as eighteen on four cores (9.5 s against 9.1 s for 240 frames); one thread took 27 s.
 * - A Chrome tab: 216 bytes a pixel on a Mac (config.ts, localTabs: 1.7 GB a tab at 3472×2266); counted at 240 here,
 *   for the frames each tab has waiting in turn (Remotion hands FFmpeg frames in order).
 * - The baseline: 700 MB (Node with the bundle served, Chrome's browser and GPU processes, Remotion's compositor).
 *
 * At 4 CPUs and 6 GB this gives (exportBudget, test/memory-budget.test.ts): 1920×1080 3 tabs and 4 threads (about
 * 2.7 GB of the 4.2 allowed); 2560×1600 2 and 4 (3.4 GB); 3472×2266 1 tab and 4 threads (3.9 GB); 3840×2160 1 and 4
 * (4.0 GB). At 2 CPUs and 3 GB, 1920×1080 1 and 2 (1.7 of 2.1 GB), and the larger formats are refused. Pure, all of it.
 */

/** The share of the worker's memory an export may plan to use: the rest is the estimate's margin (and the page cache). */
export const HEADROOM = 0.7
export const MB = 1024 ** 2
export const BASELINE = 700 * MB
export const TAB_BYTES_PER_PIXEL = 240
export const X264_BASE = 40 * MB
export const X264_PER_PIXEL = 110
export const X264_PER_PIXEL_THREAD = 11
/** x264's threads: never fewer (one thread is three times slower), never more (past the CPUs they only hold frames). */
export const MIN_THREADS = 2
export const MAX_THREADS = 8
/** Remotion's cache of decoded video frames: a few frames a tab at the frame's size, within these bounds. */
export const VIDEO_CACHE_MIN = 256 * MB
export const VIDEO_CACHE_MAX = 1024 * MB
export const VIDEO_CACHE_FRAMES_PER_TAB = 8

/** x264's threads for `cpus` CPUs (a container's quota, config.ts availableCpus): one per CPU, within MIN..MAX. */
export function x264Threads(cpus: number): number {
  return Math.max(MIN_THREADS, Math.min(MAX_THREADS, Math.floor(cpus)))
}

/** x264's lookahead threads for its `threads`: x264's own share (a sixth), at least one. */
export function lookaheadThreads(threads: number): number {
  return Math.max(1, Math.floor(threads / 6))
}

/** FFmpeg with x264, encoding frames of `px` pixels with `threads` threads (measured: above). */
export function x264Bytes(px: number, threads: number): number {
  return X264_BASE + px * (X264_PER_PIXEL + threads * X264_PER_PIXEL_THREAD)
}

/** Remotion's decoded-frame cache for `tabs` tabs at `px` pixels (BGRA). */
export function videoCacheBytes(px: number, tabs: number): number {
  return Math.max(VIDEO_CACHE_MIN, Math.min(VIDEO_CACHE_MAX, tabs * VIDEO_CACHE_FRAMES_PER_TAB * px * 4))
}

/** The estimated peak of an export with `tabs` Chrome tabs and `threads` x264 threads (the formula above). */
export function exportPeak(o: { width: number; height: number; tabs: number; threads: number }): number {
  const px = o.width * o.height
  return BASELINE + o.tabs * px * TAB_BYTES_PER_PIXEL + videoCacheBytes(px, o.tabs) + x264Bytes(px, o.threads)
}

export interface ExportBudget {
  /** Chrome tabs (renderMedia's concurrency). */
  tabs: number
  /** x264's threads (`-threads`) and lookahead threads. */
  threads: number
  lookahead: number
  /** Remotion's decoded-frame cache (offthreadVideoCacheSizeInBytes). */
  videoCache: number
  /** The estimate with these, and what it may be (HEADROOM × memory). */
  peak: number
  allowed: number
  /** True when even 1 tab and MIN_THREADS go past `allowed`: the export is refused with a sentence (tooBig). */
  tooBig: boolean
}

/**
 * The most Chrome tabs (up to `tabs`, the CPUs' or STUDIO_RENDER_CONCURRENCY's) and x264 threads (up to x264Threads of
 * the CPUs) whose estimated peak stays within HEADROOM of `memoryBytes`. Threads give way first (past the CPUs they only
 * hold frames, and two encode nearly as fast as four), then tabs; at 1 tab and MIN_THREADS, if still over, `tooBig`.
 */
export function exportBudget(o: { width: number; height: number; cpus: number; memoryBytes: number; tabs: number }): ExportBudget {
  const allowed = Math.floor(HEADROOM * o.memoryBytes)
  const px = o.width * o.height
  const most = x264Threads(o.cpus)
  const pick = (tabs: number, threads: number, tooBig: boolean): ExportBudget =>
    ({ tabs, threads, lookahead: lookaheadThreads(threads), videoCache: videoCacheBytes(px, tabs), peak: exportPeak({ ...o, tabs, threads }), allowed, tooBig })
  for (let tabs = Math.max(1, Math.floor(o.tabs)); tabs >= 1; tabs--) {
    for (let threads = most; threads >= MIN_THREADS; threads--) {
      if (exportPeak({ ...o, tabs, threads }) <= allowed) return pick(tabs, threads, false)
      // Fewer threads first only on the last tab: with tabs to spare, a tab is worth more memory than two threads.
      if (tabs > 1 && threads <= Math.max(MIN_THREADS, most - 2)) break
    }
  }
  return pick(1, MIN_THREADS, true)
}

/** The budget as a log line: what was chosen and why. */
export function budgetLine(b: ExportBudget, o: { width: number; height: number; cpus: number; memoryBytes: number }): string {
  const gb = (n: number) => (n / 1024 ** 3).toFixed(1)
  return `Memory budget for ${o.width}×${o.height}: ${b.tabs} tab${b.tabs === 1 ? '' : 's'}, x264 ${b.threads} threads (lookahead ${b.lookahead}), `
    + `video cache ${Math.round(b.videoCache / MB)} MB; about ${gb(b.peak)} GB of the ${gb(b.allowed)} GB allowed `
    + `(${Math.round(HEADROOM * 100)} % of ${gb(o.memoryBytes)} GB, ${o.cpus} CPUs)`
}

/** The sentence an export too big for this worker fails with (before it starts). */
export function tooBigSentence(o: { width: number; height: number; peak: number; allowed: number }): string {
  const gb = (n: number) => (n / 1024 ** 3).toFixed(1)
  return `This ${o.width}×${o.height} video is too large for the server to export: it needs about ${gb(o.peak)} GB of memory and the server has ${gb(o.allowed)} GB for it. `
    + 'Choose a smaller format (1920 pixels wide, or 2560) and export again.'
}

/**
 * x264 arguments for FFmpeg (output options, before the output file): its threads and lookahead threads, so it never
 * sizes itself from the machine's cores. Pure.
 */
export function x264ThreadArgs(threads: number): string[] {
  return ['-threads', String(threads), '-x264-params', `lookahead-threads=${lookaheadThreads(threads)}`]
}

/**
 * renderMedia's FFmpeg arguments with x264's threads set (for its `ffmpegOverride`, after any other override): added
 * just before the output (the last argument) of a run that encodes with libx264; a run that copies the picture (the
 * stitcher after a pre-encode, `-c:v copy`) is left as it is. Pure.
 */
export function withX264Threads(args: string[], threads: number): string[] {
  const at = args.findIndex((a, i) => (a === '-c:v' || a === '-vcodec' || a === '-codec:v') && args[i + 1] === 'libx264')
  if (at < 0 || args.includes('-threads')) return args
  return [...args.slice(0, -1), ...x264ThreadArgs(threads), args.at(-1)!]
}

/**
 * Whether a render's error is the system's memory limit: a process killed with SIGKILL (FFmpeg's "signal SIGKILL",
 * Node's "killed by SIGKILL", exit 137, the kernel's "Killed"), or a process saying it is out of memory. A tab that
 * crashed is not counted: it has other causes, and Chrome's own failures keep their message. Pure.
 */
export function looksLikeOom(err: unknown): boolean {
  const text = String((err as Error)?.message ?? err)
  return /SIGKILL|\bsignal 9\b|code 137\b|exit 137\b|^Killed$|Out of memory|out-of-memory|\bOOM\b|ENOMEM|Cannot allocate memory/im.test(text)
}

/** Lines of FFmpeg's banner and stream listing that say nothing about why it failed. */
const NOISE = /^\s*(ffmpeg version|built with|configuration:|lib(avutil|avcodec|avformat|avdevice|avfilter|swscale|swresample|postproc)\s|Input #|Output #|Stream #|Stream mapping|Metadata:|Duration:|encoder\s*:|handler_name|vendor_id|major_brand|minor_version|compatible_brands|creation_time|Side data|cpb:|\[libx264 @ [^\]]+\] (using|profile|264 - core)|x264 \[info\]|Press \[q\]|frame=\s*\d+ fps=)/i

/**
 * An error's text for the person and the job row: its first line and its last meaningful lines (FFmpeg's banner, its
 * configuration and its stream listing dropped), at most `max` characters. Pure.
 */
export function trimError(text: string, max = 600): string {
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean)
  if (lines.length === 0) return ''
  const first = lines[0]!.length > 300 ? `${lines[0]!.slice(0, 299)}…` : lines[0]!
  const tail = lines.slice(1).filter((l) => !NOISE.test(l)).slice(-4)
  let out = [first, ...tail].join(' | ')
  if (out.length > max) out = `${out.slice(0, max - 1)}…`
  return out
}

/** The failure an export ends with when its render was killed for memory: a plain sentence, then the useful tail. */
export function oomSentence(o: { width: number; height: number; detail: string }): string {
  const tail = trimError(o.detail, 300)
  return `The server ran out of memory making this ${o.width}×${o.height} video. Choose a smaller format (1920 pixels wide, or 2560) and export again.`
    + (tail ? ` (${tail})` : '')
}
