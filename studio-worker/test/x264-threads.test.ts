/**
 * x264's threads from the container's quota and memory (src/x264.ts), the cgroup readers they come from, and the
 * plain, trimmed failure text (src/failure-text.ts).
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { cgroupCpus, cgroupMemory } from '../src/config.ts'
import { looksLikeOom, oomSentence, trimError } from '../src/failure-text.ts'
import { threaded } from '../src/media.ts'
import { failureMessage } from '../src/runner.ts'
import { JobError } from '../src/jobs/context.ts'
import { lookaheadThreads, withX264Threads, x264ThreadArgs, x264Threads } from '../src/x264.ts'

const GB = 1024 ** 3

test('x264 threads: one per CPU of the quota, 2 to 8, at most one per GB', () => {
  // The server: 4 CPUs, 6 GB (a 12-core machine; x264 alone chose 18).
  assert.equal(x264Threads(4, 6 * GB), 4)
  assert.equal(x264Threads(2, 3 * GB), 2)
  assert.equal(x264Threads(1, 2 * GB), 2, 'never one: three times slower')
  assert.equal(x264Threads(12, 64 * GB), 8)
  assert.equal(x264Threads(8, 3 * GB), 3, 'memory bounds it')
  assert.equal(x264Threads(8, 1 * GB), 2)
  assert.equal(x264Threads(4), 4)
  assert.equal(lookaheadThreads(4), 1)
  assert.equal(lookaheadThreads(8), 1)
  assert.equal(lookaheadThreads(12), 2)
  assert.deepEqual(x264ThreadArgs(4), ['-threads', '4', '-x264-params', 'lookahead-threads=1'])
})

test('every libx264 output gets its threads right after the codec; a copy, another encoder or a set thread count is left alone', () => {
  // The shape of Remotion's pre-stitcher: its own -threads:v 1 is the input's.
  const remotion = ['-nostdin', '-threads:v', '1', '-f', 'remotionshm', '-i', 'remotion', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-preset', 'veryfast', '-y', '/tmp/pre.mp4']
  assert.deepEqual(withX264Threads(remotion, 4), ['-nostdin', '-threads:v', '1', '-f', 'remotionshm', '-i', 'remotion', '-c:v', 'libx264', '-threads', '4', '-x264-params', 'lookahead-threads=1',
    '-pix_fmt', 'yuv420p', '-preset', 'veryfast', '-y', '/tmp/pre.mp4'])
  // Two outputs (the motion ads' crop): each gets its own.
  const two = ['-i', 'in.mp4', '-c:v', 'libx264', 'a.mp4', '-vcodec', 'libx264', 'b.mp4']
  assert.equal(withX264Threads(two, 2).filter((a) => a === '-threads').length, 2)
  for (const args of [['-i', 'a', '-c:v', 'copy', 'o.mp4'], ['-i', 'a', '-c:v', 'h264_videotoolbox', 'o.mp4'], ['-threads', '2', '-i', 'a', '-c:v', 'libx264', 'o.mp4'], ['-i', 'a', '-c:a', 'aac', 'o.m4a']])
    assert.deepEqual(withX264Threads(args, 4), args)
  // Every FFmpeg the worker runs goes through this; other tools never.
  assert.ok(threaded('ffmpeg', ['-i', 'a', '-c:v', 'libx264', 'o.mp4']).includes('-threads'))
  assert.ok(threaded('/usr/bin/ffmpeg', ['-i', 'a', '-c:v', 'libx264', 'o.mp4']).includes('-x264-params'))
  assert.deepEqual(threaded('ffprobe', ['-c:v', 'libx264']), ['-c:v', 'libx264'])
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

/** What the failed export 9c5fd873 carried (shortened: the banner was several KB). */
const KILLED = [
  'FFmpeg quit with code 1 (signal SIGKILL) while piping frame 1119',
  'ffmpeg version 6.1.1 Copyright (c) 2000-2023 the FFmpeg developers',
  '  built with gcc 13 (Debian 13.2.0-25)',
  `  configuration: ${'--enable-something '.repeat(150)}`,
  '  libavutil      58. 29.100 / 58. 29.100',
  "Input #0, remotionshm, from 'remotion':",
  '  Duration: N/A, start: 0.000000, bitrate: N/A',
  '  Stream #0:0: Video: rawvideo (BGRA / 0x41524742), bgra, 3472x2266, 60 fps, 60 tbr, 60 tbn',
  'Stream mapping:',
  '  Stream #0:0 -> #0:0 (rawvideo (native) -> h264 (libx264))',
  '[libx264 @ 0x55] using cpu capabilities: MMX2 SSE2Fast SSSE3 SSE4.2 AVX FMA3 BMI2 AVX2',
  '[libx264 @ 0x55] profile High, level 5.2, 4:2:0, 8-bit',
  "Output #0, mp4, to '/tmp/pre-encode.mp4':",
  'frame= 1118 fps= 11 q=23.0 size=   51200kB time=00:00:18.61 bitrate=22528.0kbits/s speed=0.18x',
  'Killed',
].join('\n')

test('a process killed for memory: a plain sentence (with the size where known) and the useful end, never the banner', () => {
  assert.ok(KILLED.length > 3000)
  assert.ok(looksLikeOom(KILLED))
  assert.ok(looksLikeOom(new Error('ffmpeg failed (killed by SIGKILL, most often the memory limit)')))
  assert.ok(looksLikeOom(new Error('child exited with code 137')))
  assert.ok(!looksLikeOom(new Error('ffmpeg failed (exit 1): Unknown encoder')))
  assert.ok(!looksLikeOom(new Error('Page crashed!')))
  const sentence = oomSentence(KILLED, { width: 3472, height: 2266 })
  assert.equal(sentence, 'The server ran out of memory making this 3472×2266 video. A smaller format needs less. (FFmpeg quit with code 1 (signal SIGKILL) while piping frame 1119 | Killed)')
  // Any job (an ad, a reel): the runner says it the same way, without a size.
  assert.equal(failureMessage(new Error(KILLED), null), 'The server ran out of memory doing this. (FFmpeg quit with code 1 (signal SIGKILL) while piping frame 1119 | Killed)')
  // A job's own sentence is never rewritten.
  assert.equal(failureMessage(new JobError(sentence), null), sentence)
})

test('any other error stored for a job: its first line and last useful lines', () => {
  const banner = KILLED.replace(' (signal SIGKILL)', '').replace('Killed', 'Error while filtering: Invalid argument')
  assert.equal(trimError(banner), 'FFmpeg quit with code 1 while piping frame 1119 | Error while filtering: Invalid argument')
  assert.equal(failureMessage(new Error(banner), null), trimError(banner, 1500))
  assert.equal(trimError('one line'), 'one line')
  assert.equal(trimError(''), '')
  assert.ok(trimError('x'.repeat(5000)).length <= 600)
  assert.equal(failureMessage(new Error(''), null), 'The studio worker failed without a message')
})
