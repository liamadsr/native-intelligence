/**
 * What a failed job says: a plain first sentence, then the useful end of what a tool said, never FFmpeg's banner.
 *
 * On 2026-11-30 an export's stored error was FFmpeg's whole configuration banner and stream listing (several KB), with
 * the cause, a SIGKILL from the container's memory limit, buried in it. Pure, all of it.
 */

/**
 * Whether an error is most likely the system's memory limit: a process killed with SIGKILL (FFmpeg's "signal SIGKILL",
 * Node's "killed by SIGKILL", exit 137, the kernel's "Killed") or one saying it is out of memory. A crashed Chrome tab
 * is not counted: it has other causes, and keeps its own message.
 */
export function looksLikeOom(err: unknown): boolean {
  const text = String((err as Error)?.message ?? err)
  return /SIGKILL|\bsignal 9\b|code 137\b|exit 137\b|^Killed$|Out of memory|out-of-memory|\bOOM\b|ENOMEM|Cannot allocate memory/im.test(text)
}

/** Lines of FFmpeg's banner and stream listing that say nothing about why it failed. */
const NOISE = /^\s*(ffmpeg version|built with|configuration:|lib(avutil|avcodec|avformat|avdevice|avfilter|swscale|swresample|postproc)\s|Input #|Output #|Stream #|Stream mapping|Metadata:|Duration:|encoder\s*:|handler_name|vendor_id|major_brand|minor_version|compatible_brands|creation_time|Side data|cpb:|\[libx264 @ [^\]]+\] (using|profile|264 - core)|x264 \[info\]|Press \[q\]|frame=\s*\d+ fps=)/i

/** An error's text: its first line and its last useful lines (the banner and the stream listing dropped), at most `max` characters. */
export function trimError(text: string, max = 600): string {
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean)
  if (lines.length === 0) return ''
  const first = lines[0]!.length > 300 ? `${lines[0]!.slice(0, 299)}…` : lines[0]!
  const tail = lines.slice(1).filter((l) => !NOISE.test(l)).slice(-4)
  const out = [first, ...tail].join(' | ')
  return out.length > max ? `${out.slice(0, max - 1)}…` : out
}

/** The failure for a job killed for memory: a plain sentence (naming the video's size when known), then the useful tail. */
export function oomSentence(detail: string, size?: { width: number; height: number } | null): string {
  const tail = trimError(detail, 300)
  const what = size ? `making this ${size.width}×${size.height} video` : 'doing this'
  return `The server ran out of memory ${what}.${size ? ' A smaller format needs less.' : ''}` + (tail ? ` (${tail})` : '')
}
