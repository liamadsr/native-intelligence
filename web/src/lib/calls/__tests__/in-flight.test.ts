/**
 * The live-call markers (src/lib/calls/in-flight.ts): a roll-out reads them to
 * say how many calls the old worker still holds, and waits only while there
 * are some (deploy/app/deploy.sh). A marker that outlived its call would make
 * every later roll-out wait for nothing, so: it goes however the call ends.
 */
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { LIVE_CALLS_DIR, liveCallCount, markerName, trackLiveCall } from '../in-flight'

let dir: string
beforeEach(async () => {
  dir = join(await mkdtemp(join(tmpdir(), 'ni-live-calls-test-')), 'calls')
})
afterEach(async () => {
  await rm(join(dir, '..'), { recursive: true, force: true })
})

describe('live-call markers', () => {
  it('one marker while a call runs (its kind, never a word), none once it ends', async () => {
    let release!: () => void
    const call = trackLiveCall('live_abc', 'meeting', () => new Promise<string>((r) => (release = () => r('done'))), { dir, now: () => Date.parse('2026-11-30T18:00:00.000Z') })
    await vi.waitFor(async () => expect(await liveCallCount({ dir })).toBe(1))
    expect(JSON.parse(await readFile(join(dir, 'live_abc'), 'utf8'))).toEqual({ kind: 'meeting', startedAt: '2026-11-30T18:00:00.000Z' })
    release()
    expect(await call).toBe('done')
    expect(await liveCallCount({ dir })).toBe(0)
  })

  it('a call that fails still takes its marker with it, and the failure is passed on', async () => {
    await expect(trackLiveCall('live_x', 'phone', async () => Promise.reject(new Error('attach refused')), { dir })).rejects.toThrow('attach refused')
    expect(await readdir(dir)).toEqual([])
  })

  it('counts each call this process holds, and nothing when there is no folder', async () => {
    const releases: Array<() => void> = []
    const calls = ['a', 'b'].map((id) => trackLiveCall(id, 'phone', () => new Promise<void>((r) => releases.push(r)), { dir }))
    await vi.waitFor(async () => expect(await liveCallCount({ dir })).toBe(2))
    releases.forEach((r) => r())
    await Promise.all(calls)
    expect(await liveCallCount({ dir: join(dir, 'missing') })).toBe(0)
  })

  it('a marker that cannot be written never stops the call', async () => {
    await writeFile(join(dir, '..', 'blocked'), 'a file, not a folder')
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    expect(await trackLiveCall('live_y', 'meeting', async () => 7, { dir: join(dir, '..', 'blocked') })).toBe(7)
    expect(warn).toHaveBeenCalled()
    warn.mockRestore()
  })

  it('names a marker from the session id only by safe characters, and in the folder deploy.sh reads', () => {
    expect(markerName('rtc_u1_abc-123')).toBe('rtc_u1_abc-123')
    expect(markerName('../../etc/passwd')).toBe('______etc_passwd')
    expect(markerName('')).toBe('call')
    expect(LIVE_CALLS_DIR).toBe('/tmp/ni-live-calls')
  })
})
