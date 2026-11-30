/**
 * x264's threads, from what the worker may use (a container's CPU quota and memory limit: config.ts, availableCpus and
 * availableMemory), never from the machine's cores.
 *
 * Why: left to itself x264 counts the cores it can see. In the server's container (`cpus: "4"`, `memory: 6g`,
 * deploy/studio/compose.yaml) on a 12-core machine that is 18 frame threads (1.5 × 12) and 6 lookahead threads, each
 * holding frames: on 2026-11-30 a 3472×2266 export was killed (SIGKILL) by the container's memory limit that way.
 *
 * Measured (FFmpeg 6.1, `-preset veryfast -crf 18`, BGRA frames in, the BT.709 scaler, yuv420p out; peak RSS):
 * at 3472×2266 18 threads 2099 MB, 12 1558, 6 1183, 4 1040, 2 917; at 1920×1080 12 threads 495 MB, 4 319, 2 290.
 * About 11 bytes a pixel per thread (76 MB a thread at 3472×2266). On 4 cores, 4 threads encoded as fast as 18 (9.5 s
 * against 9.1 s for 240 frames); 1 thread took 27 s.
 *
 * So: one thread per CPU, at least 2, at most 8, and no more than one per GB the worker may use (a thread costs under
 * 0.1 GB even at 3472×2266; the rest of that GB is left for what runs beside the encoder, Chrome's tabs first).
 * Lookahead threads: x264's own share, a sixth, at least 1. Pure but for workerThreads.
 */
import { availableCpus, availableMemory } from './config.ts'

export const MIN_THREADS = 2
export const MAX_THREADS = 8
const GB = 1024 ** 3

/** x264's threads for `cpus` CPUs and `memoryBytes` of memory (above). */
export function x264Threads(cpus: number, memoryBytes = Infinity): number {
  return Math.max(MIN_THREADS, Math.min(MAX_THREADS, Math.floor(cpus), Math.floor(memoryBytes / GB)))
}

/** x264's lookahead threads for its `threads`. */
export function lookaheadThreads(threads: number): number {
  return Math.max(1, Math.floor(threads / 6))
}

/** x264's thread arguments (output options). */
export function x264ThreadArgs(threads: number): string[] {
  return ['-threads', String(threads), '-x264-params', `lookahead-threads=${lookaheadThreads(threads)}`]
}

let cached: number | null = null
/** This worker's x264 threads (its quota and its limit, read once). */
export function workerThreads(): number {
  cached ??= x264Threads(availableCpus(), availableMemory())
  return cached
}

/**
 * FFmpeg arguments with x264's threads set: right after each `-c:v libx264` (an output option, so before that output's
 * file whatever follows). Arguments that already say `-threads` or `-x264-params` (a conform that sets its own threads,
 * assets.ts) are left as they are, as is any run without x264 (Remotion's input-side `-threads:v 1` is not `-threads`).
 * Pure.
 */
export function withX264Threads(args: readonly string[], threads: number): string[] {
  if (args.includes('-threads') || args.includes('-x264-params')) return [...args]
  const out: string[] = []
  for (let i = 0; i < args.length; i++) {
    out.push(args[i]!)
    if ((args[i - 1] === '-c:v' || args[i - 1] === '-vcodec' || args[i - 1] === '-codec:v') && args[i] === 'libx264') out.push(...x264ThreadArgs(threads))
  }
  return out
}
