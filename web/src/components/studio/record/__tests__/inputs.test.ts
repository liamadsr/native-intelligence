// What "Cameras and mic" says, against what is connected now: which cameras record (all at once), which is missing, the
// microphone, and the count. Made-up devices.
import { describe, expect, it } from 'vitest'
import { camerasNow, countdownLine, droppedLine, matchDevice, microphoneNow, missingLine, startCameras, startWord } from '../inputs'

const CAMS = [{ id: 'mac-1', name: 'Front camera', isDefault: true }, { id: 'mac-2', name: 'Desk camera', isDefault: false }, { id: 'mac-3', name: 'Overhead', isDefault: false }]
const saved = { cameras: { A: { deviceId: 'mac-1', name: 'Front camera' }, B: { deviceId: 'web-9', name: 'Desk camera' }, D: { deviceId: 'x', name: 'Phone' } } }

describe('the cameras', () => {
  it('finds a camera by its id, else by its name (the Mac app and a browser have different ids for it)', () => {
    expect(matchDevice(CAMS, { deviceId: 'mac-2', name: 'Renamed' })?.id).toBe('mac-2')
    expect(matchDevice(CAMS, { deviceId: 'web-9', name: 'Desk camera' })?.id).toBe('mac-2')
    expect(matchDevice(CAMS, { deviceId: 'x', name: 'Phone' })).toBeUndefined()
  })
  it('says which are ready and which is missing, and starts with the ready ones under their own letters', () => {
    const now = camerasNow(saved, CAMS)
    expect(now.ready.map((c) => [c.slot, c.deviceId])).toEqual([['A', 'mac-1'], ['B', 'mac-2']])
    expect(now.missing.map((c) => [c.slot, c.name])).toEqual([['D', 'Phone']])
    expect(missingLine(now)).toEqual({ title: '2 of 3 are ready', text: 'Phone isn’t connected. Start now and it’s left out, or connect it and look again.' })
    expect(startWord(now)).toBe('Start with 2 cameras')
    expect(startCameras(now)).toEqual({ cameraId: 'mac-1', cameraName: 'Front camera', extraCameras: [{ slot: 'B', deviceId: 'mac-2', name: 'Desk camera' }] })
  })
  it('two cameras of the same name are two cameras', () => {
    const twins = [{ id: '1', name: 'USB camera', isDefault: true }, { id: '2', name: 'USB camera', isDefault: false }]
    const now = camerasNow({ cameras: { A: { deviceId: 'old-1', name: 'USB camera' }, B: { deviceId: 'old-2', name: 'USB camera' } } }, twins)
    expect(now.ready.map((c) => c.deviceId)).toEqual(['1', '2'])
  })
  it('a browser that has not been allowed yet names nothing: what was chosen is asked for, nothing is called missing', () => {
    const now = camerasNow(saved, [{ id: 'z', name: 'Camera 1', isDefault: true }])
    expect(now.missing).toEqual([])
    expect(now.ready.map((c) => c.slot)).toEqual(['A', 'B', 'D'])
    expect(camerasNow(saved, []).missing.map((c) => c.slot)).toEqual(['A', 'B', 'D'])
  })
  it('with none chosen, the computer’s own camera records', () => {
    expect(startCameras(camerasNow({}, CAMS))).toEqual({ cameraId: null, cameraName: 'Front camera', extraCameras: [] })
  })
  it('one camera chosen that is not A keeps its letter; none ready records no camera', () => {
    expect(startCameras(camerasNow({ cameras: { C: { deviceId: 'mac-3', name: 'Overhead' } } }, CAMS))).toEqual({ cameraId: false, extraCameras: [{ slot: 'C', deviceId: 'mac-3', name: 'Overhead' }] })
    const none = camerasNow({ cameras: { A: { deviceId: 'x', name: 'Phone' } } }, CAMS)
    expect(startCameras(none)).toEqual({ cameraId: false, extraCameras: [] })
    expect(startWord(none)).toBe('Start without a camera')
  })
})

describe('the microphone and the count', () => {
  const MICS = [{ id: 'm1', name: 'Built-in mic', isDefault: true }, { id: 'm2', name: 'Desk mic', isDefault: false }]
  it('the chosen one; the computer’s own when none is chosen, or when the chosen one is not connected (and says so)', () => {
    expect(microphoneNow({ microphone: { deviceId: 'web', name: 'Desk mic' } }, MICS)).toEqual({ deviceId: 'm2', name: 'Desk mic' })
    expect(microphoneNow({}, MICS)).toEqual({ deviceId: null, name: 'Built-in mic' })
    expect(microphoneNow({ microphone: { deviceId: 'x', name: 'Travel mic' } }, MICS)).toEqual({ deviceId: null, name: 'Built-in mic', missing: 'Travel mic' })
  })
  it('says how long the count is', () => {
    expect([undefined, 5, 0].map(countdownLine)).toEqual(['Starts after a 3 second count.', 'Starts after a 5 second count.', 'Starts right away.'])
  })
})

describe('something drops out while it records', () => {
  it('says what and when, and that the rest goes on', () => {
    expect(droppedLine(undefined)).toBeNull()
    expect(droppedLine([])).toBeNull()
    expect(droppedLine([{ role: 'camera-1', name: 'Desk camera', atMs: 51_400 }])).toBe('Desk camera dropped out at 0:51. Everything else is still recording.')
    expect(droppedLine([{ role: 'microphone', atMs: 65_000 }])).toBe('Your voice stopped at 1:05. Everything else is still recording.')
    expect(droppedLine([{ role: 'camera', atMs: 3_000 }, { role: 'microphone', atMs: 9_000 }])).toBe('Camera A dropped out at 0:03. Your voice stopped at 0:09. Everything else is still recording.')
  })
})
