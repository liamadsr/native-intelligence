/** Each file of a take is saved on its own: one that fails waits while the others go up, and only it is sent again. Made-up files. */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { recordingRequest, uploadTake, type UploadProgress } from '../finish'
import type { FinishedTake, Recorder, TakeFile, TakeRole } from '../types'

const file = (role: TakeRole, over: Partial<TakeFile> = {}): TakeFile => ({ role, name: `${role}.mp4`, contentType: 'video/mp4', bytes: 10, offsetSeconds: 0, durationSeconds: 60, ...over })
const take = (): FinishedTake => ({ kind: 'desktop', sessionId: 's', trace: null, sourceCursorHidden: false, transcript: null, durationSeconds: 60,
  files: [file('screen'), file('camera', { device: 'Front camera' }), file('camera-1', { slot: 'B', device: 'Phone', gaps: [[51, 60]] }), file('camera-2', { slot: 'C', device: 'Desk camera', offsetSeconds: 0.2 })] })
let sent: TakeRole[], broken: Set<TakeRole>, now: UploadProgress[]
const recorder = { upload: async (_: FinishedTake, f: TakeFile) => { sent.push(f.role); if (broken.has(f.role)) throw new Error('No connection'); return `key-${f.role}` } } as unknown as Recorder
const progress = (files: UploadProgress[]) => { now = files }
beforeEach(() => { sent = []; broken = new Set(); now = [] })

describe('saving a take, file by file', () => {
  it('goes on with the others, and sends only the one that failed again', async () => {
    broken.add('camera-1')
    const ask = vi.fn(async (failed: UploadProgress[]) => { expect(failed.map(f => f.role)).toEqual(['camera-1']); expect(now.filter(f => f.done).map(f => f.role)).toEqual(['screen', 'camera', 'camera-2']); broken.clear(); return { retry: 'camera-1' as const } })
    const keys = await uploadTake(recorder, take(), progress, ask)
    expect(sent).toEqual(['screen', 'camera', 'camera-1', 'camera-2', 'camera-1'])
    expect(Object.keys(keys).sort()).toEqual(['camera', 'camera-1', 'camera-2', 'screen'])
    expect(now.every(f => f.done && !f.failed)).toBe(true)
  })
  it('makes the video without it when asked, naming what is still to come', async () => {
    broken.add('camera-2')
    const t = take(), keys = await uploadTake(recorder, t, progress, async () => 'without')
    const body = recordingRequest(t, keys, { kind: 'new' })
    expect(body).not.toHaveProperty('camera-2')
    expect(body).toMatchObject({ left: [{ role: 'camera-2', name: 'camera-2.mp4', slot: 'C', offsetSeconds: 0.2 }] })
  })
  it('with nobody to ask, says which file it was; trying again sends only that one', async () => {
    broken.add('camera-2')
    const t = take()
    await expect(uploadTake(recorder, t, progress)).rejects.toThrow('Camera C was not saved: No connection')
    sent = []; broken.clear()
    await uploadTake(recorder, t, progress)
    expect(sent).toEqual(['camera-2'])
  })
  it('never makes a video without the screen', async () => {
    broken.add('screen')
    const ask = vi.fn()
    await expect(uploadTake(recorder, take(), progress, ask)).rejects.toThrow('No connection')
    expect(ask).not.toHaveBeenCalled()
  })
  it('says how far a camera that dropped out for good got', async () => {
    await uploadTake(recorder, take(), progress)
    expect(now.find(f => f.role === 'camera-1')!.upTo).toBe(51)
    expect(now.find(f => f.role === 'camera')!.upTo).toBeUndefined()
  })
})
