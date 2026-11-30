/**
 * The export's memory budget (src/memory-budget.ts): the tabs and x264 threads chosen per frame size and machine, the
 * cgroup readers the machine is read with, x264's arguments in every encode, and the trimmed failure.
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { cgroupCpus, cgroupMemory, renderTabs } from '../src/config.ts'
import { encoderArgs } from '../src/encoders.ts'
import { failureMessage } from '../src/runner.ts'
import {
  exportBudget, exportPeak, HEADROOM, looksLikeOom, MIN_THREADS, oomSentence, tooBigSentence, trimError, withX264Threads, x264Bytes, x264ThreadArgs, x264Threads,
} from '../src/memory-budget.ts'

const GB = 1024 ** 3, MB = 1024 ** 2
const sizes = { '1920×1080': [1920, 1080], '2560×1600': [2560, 1600], '3472×2266': [3472, 2266], '3840×2160': [3840, 2160] } as const
const budget = (size: keyof typeof sizes, cpus: number, memoryBytes: number) =>
  exportBudget({ width: sizes[size][0], height: sizes[size][1], cpus, memoryBytes, tabs: renderTabs(cpus) })
const pick = (b: ReturnType<typeof exportBudget>) => ({ tabs: b.tabs, threads: b.threads, tooBig: b.tooBig })

test('the server (4 CPUs, 6 GB): tabs and threads per frame size, each within 70 % of the memory', () => {
  assert.deepEqual(pick(budget('1920×1080', 4, 6 * GB)), { tabs: 3, threads: 4, tooBig: false })
  assert.deepEqual(pick(budget('2560×1600', 4, 6 * GB)), { tabs: 2, threads: 4, tooBig: false })
  // The owner's recording: it was killed with three tabs and x264 at 18 threads.
  assert.deepEqual(pick(budget('3472×2266', 4, 6 * GB)), { tabs: 1, threads: 4, tooBig: false })
  assert.deepEqual(pick(budget('3840×2160', 4, 6 * GB)), { tabs: 1, threads: 4, tooBig: false })
  for (const size of Object.keys(sizes) as (keyof typeof sizes)[]) {
    const b = budget(size, 4, 6 * GB)
    assert.ok(b.peak <= b.allowed, size)
    assert.equal(b.allowed, Math.floor(HEADROOM * 6 * GB))
  }
})

test('a smaller worker (2 CPUs, 3 GB): one tab, two threads, and the large formats refused before they start', () => {
  assert.deepEqual(pick(budget('1920×1080', 2, 3 * GB)), { tabs: 1, threads: 2, tooBig: false })
  assert.deepEqual(pick(budget('2560×1600', 2, 3 * GB)), { tabs: 1, threads: 2, tooBig: true })
  assert.deepEqual(pick(budget('3472×2266', 2, 3 * GB)), { tabs: 1, threads: 2, tooBig: true })
  assert.deepEqual(pick(budget('3840×2160', 2, 3 * GB)), { tabs: 1, threads: 2, tooBig: true })
})

test('the old choice at 3472×2266 (3 tabs, x264 at 18 threads) is well past 6 GB; threads give way before tabs, and tabs never exceed what was asked', () => {
  assert.ok(exportPeak({ width: 3472, height: 2266, tabs: 3, threads: 18 }) > 6 * GB)
  // x264's estimate against the measurement (FFmpeg 6.1, 240 frames): 18 threads 2099 MB, 4 threads 1040 MB.
  // The estimate is never below what was measured, and within 15 % of it.
  for (const [w, h, threads, measured] of [[3472, 2266, 18, 2099], [3472, 2266, 4, 1040], [3472, 2266, 2, 917], [1920, 1080, 12, 495], [1920, 1080, 4, 319]] as const) {
    const mb = x264Bytes(w * h, threads) / MB
    assert.ok(mb >= measured && mb <= measured * 1.15, `${w}×${h} ${threads} threads: ${mb.toFixed(0)} MB against ${measured}`)
  }
  // Where a third tab is worth two fewer threads, the budget takes it.
  const b = exportBudget({ width: 2560, height: 1440, cpus: 4, memoryBytes: 6 * GB, tabs: 3 })
  assert.equal(b.tabs, 3)
  assert.ok(b.threads >= MIN_THREADS)
  assert.equal(exportBudget({ width: 640, height: 360, cpus: 16, memoryBytes: 64 * GB, tabs: 2 }).tabs, 2)
  assert.equal(exportBudget({ width: 640, height: 360, cpus: 16, memoryBytes: 64 * GB, tabs: 2 }).threads, 8, 'at most 8 threads')
})

test('x264 threads from the quota, never the cores; its arguments in every x264 encode, none in a hardware one', () => {
  assert.equal(x264Threads(4), 4)
  assert.equal(x264Threads(1), 2)
  assert.equal(x264Threads(18), 8)
  assert.deepEqual(x264ThreadArgs(4), ['-threads', '4', '-x264-params', 'lookahead-threads=1'])
  assert.deepEqual(x264ThreadArgs(8).slice(-1), ['lookahead-threads=1'])
  assert.deepEqual(encoderArgs('x264', 3472, 2266, 60, 'quality', 4).slice(-4), ['-threads', '4', '-x264-params', 'lookahead-threads=1'])
  assert.deepEqual(encoderArgs('lossless', 640, 360, 30, 'quality', 2).slice(-4), ['-threads', '2', '-x264-params', 'lookahead-threads=1'])
  assert.ok(!encoderArgs('videotoolbox', 3472, 2266, 60, 'quality', 4).includes('-threads'))
  assert.ok(!encoderArgs('x264', 3472, 2266, 60).includes('-threads'), 'unchanged without threads')
})

test("renderMedia's FFmpeg: threads before the output of an x264 run, a copy left alone", () => {
  // The shape of Remotion's pre-stitcher (shared memory in, x264 out): its own -threads:v 1 is the input's.
  const pre = ['-nostdin', '-threads:v', '1', '-f', 'remotionshm', '-i', 'remotion', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-preset', 'veryfast', '-crf', '18', '-fps_mode', 'passthrough', '-y', '/tmp/pre-encode.mp4']
  const out = withX264Threads(pre, 4)
  assert.deepEqual(out.slice(-6), ['-y', '-threads', '4', '-x264-params', 'lookahead-threads=1', '/tmp/pre-encode.mp4'])
  assert.deepEqual(out.slice(0, pre.length - 1), pre.slice(0, -1))
  const stitch = ['-i', '/tmp/pre-encode.mp4', '-c:v', 'copy', '-c:a', 'aac', '-y', '/tmp/out.mp4']
  assert.deepEqual(withX264Threads(stitch, 4), stitch)
  const already = ['-c:v', 'libx264', '-threads', '2', 'o.mp4']
  assert.deepEqual(withX264Threads(already, 4), already)
})

test('the cgroup readers: cpu.max and memory.max (v2), the v1 files, and no limit', () => {
  const files = (m: Record<string, string>) => (p: string) => m[p] ?? null
  assert.equal(cgroupCpus(files({ '/sys/fs/cgroup/cpu.max': '400000 100000\n' })), 4)
  assert.equal(cgroupCpus(files({ '/sys/fs/cgroup/cpu.max': '200000 100000' })), 2)
  assert.equal(cgroupCpus(files({ '/sys/fs/cgroup/cpu.max': 'max 100000\n' })), null)
  assert.equal(cgroupCpus(files({ '/sys/fs/cgroup/cpu/cpu.cfs_quota_us': '400000\n', '/sys/fs/cgroup/cpu/cpu.cfs_period_us': '100000\n' })), 4)
  assert.equal(cgroupCpus(files({ '/sys/fs/cgroup/cpu/cpu.cfs_quota_us': '-1\n', '/sys/fs/cgroup/cpu/cpu.cfs_period_us': '100000\n' })), null)
  assert.equal(cgroupCpus(() => null), null)
  assert.equal(cgroupMemory(files({ '/sys/fs/cgroup/memory.max': '6442450944\n' })), 6 * GB)
  assert.equal(cgroupMemory(files({ '/sys/fs/cgroup/memory.max': '3221225472' })), 3 * GB)
  assert.equal(cgroupMemory(files({ '/sys/fs/cgroup/memory.max': 'max\n' })), null)
  assert.equal(cgroupMemory(files({ '/sys/fs/cgroup/memory/memory.limit_in_bytes': '9223372036854771712\n' })), null)
  assert.equal(cgroupMemory(() => null), null)
})

/** What the failed job 9c5fd873 carried (shortened: the banner was several KB). */
const KILLED = [
  'FFmpeg quit with code 1 (signal SIGKILL) while piping frame 1119',
  'ffmpeg version 6.1.1 Copyright (c) 2000-2023 the FFmpeg developers',
  '  built with gcc 13 (Debian 13.2.0-25)',
  `  configuration: ${'--enable-something '.repeat(150)}`,
  '  libavutil      58. 29.100 / 58. 29.100',
  '  libavcodec     60. 31.102 / 60. 31.102',
  "Input #0, remotionshm, from 'remotion':",
  '  Duration: N/A, start: 0.000000, bitrate: N/A',
  '  Stream #0:0: Video: rawvideo (BGRA / 0x41524742), bgra, 3472x2266, 60 fps, 60 tbr, 60 tbn',
  'Stream mapping:',
  '  Stream #0:0 -> #0:0 (rawvideo (native) -> h264 (libx264))',
  '[libx264 @ 0x55] using cpu capabilities: MMX2 SSE2Fast SSSE3 SSE4.2 AVX FMA3 BMI2 AVX2',
  '[libx264 @ 0x55] profile High, level 5.2, 4:2:0, 8-bit',
  "Output #0, mp4, to '/tmp/pre-encode.mp4':",
  '    encoder         : Lavc60.31.102 libx264',
  'frame= 1118 fps= 11 q=23.0 size=   51200kB time=00:00:18.61 bitrate=22528.0kbits/s speed=0.18x',
  'Killed',
].join('\n')

test('a render killed for memory: a plain sentence with its size, and the useful end of what FFmpeg said', () => {
  assert.ok(KILLED.length > 3000)
  assert.ok(looksLikeOom(new Error(KILLED)))
  assert.ok(looksLikeOom(new Error('ffmpeg failed (killed by SIGKILL, most often the memory limit)')))
  assert.ok(looksLikeOom(new Error('child exited with code 137')))
  assert.ok(!looksLikeOom(new Error('ffmpeg failed (exit 1): Unknown encoder')))
  assert.ok(!looksLikeOom(new Error('Page crashed!')), 'a crashed tab keeps its own message')
  const sentence = oomSentence({ width: 3472, height: 2266, detail: KILLED })
  assert.match(sentence, /^The server ran out of memory making this 3472×2266 video\. Choose a smaller format/)
  assert.match(sentence, /signal SIGKILL\) while piping frame 1119/)
  assert.match(sentence, /Killed\)$/)
  assert.doesNotMatch(sentence, /configuration:|libavutil|Stream #|using cpu capabilities|frame= 1118/)
  assert.ok(sentence.length < 500, String(sentence.length))
})

test('any error stored for a job: its first line and last useful lines, never the banner', () => {
  const trimmed = trimError(KILLED)
  assert.equal(trimmed, 'FFmpeg quit with code 1 (signal SIGKILL) while piping frame 1119 | Killed')
  assert.equal(failureMessage(new Error(KILLED), null), trimmed)
  assert.equal(trimError('one line'), 'one line')
  assert.equal(trimError(''), '')
  assert.ok(trimError('x'.repeat(5000)).length <= 600)
  assert.equal(failureMessage(new Error(''), null), 'The studio worker failed without a message')
})

test('too big for this worker: a sentence that says how much and what to do', () => {
  const b = budget('3472×2266', 2, 3 * GB)
  const s = tooBigSentence({ width: 3472, height: 2266, peak: b.peak, allowed: b.allowed })
  assert.match(s, /^This 3472×2266 video is too large for the server to export: it needs about \d+\.\d GB of memory and the server has 2\.1 GB for it\. Choose a smaller format/)
})
