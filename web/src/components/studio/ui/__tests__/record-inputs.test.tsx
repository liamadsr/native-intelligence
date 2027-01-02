// @vitest-environment jsdom
/**
 * The Record dialog uses what "Cameras and mic" says: every chosen camera, the microphone and the count; what is not
 * connected is said before Start; and the same window opens from Change. Made-up devices.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, useState } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import type { TrackInputs } from '@/lib/studio/engine/storyboard'

;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
vi.mock('@/lib/tauri-bridge', () => ({ studioRecorder: { hasControlPanel: async () => true } }))
vi.mock('@tauri-apps/api/event', () => ({ emit: async () => {}, listen: async () => () => {} }))

import { RecordDialog } from '../RecordDialog'

const noop = () => {}, anoop = async () => {}
const CAMS = [{ id: 'c1', name: 'Front camera', isDefault: true }, { id: 'c2', name: 'Desk camera', isDefault: false }, { id: 'c3', name: 'Overhead', isDefault: false }]
const MICS = [{ id: 'm1', name: 'Built-in mic', isDefault: true }, { id: 'm2', name: 'Desk mic', isDefault: false }]
const INPUTS: TrackInputs = { cameras: { A: { deviceId: 'c1', name: 'Front camera' }, B: { deviceId: 'c2', name: 'Desk camera' }, C: { deviceId: 'c3', name: 'Overhead' } }, microphone: { deviceId: 'm2', name: 'Desk mic' }, countdown: 5 }
let root: Root | null = null, host: HTMLElement | null = null
beforeEach(() => { localStorage.clear(); vi.stubGlobal('fetch', vi.fn(async (url: string) => url.includes('/prompter/') ? Response.json({ prompter: { script: '', items: [] } }) : Response.json({ recordings: [], scripts: [] }))) })
afterEach(() => { act(() => root?.unmount()); host?.remove(); root = null; host = null; vi.unstubAllGlobals(); document.body.innerHTML = '' })

const recording = (over: Record<string, unknown> = {}) => ({ recorderState: { state: 'browser', desktopShell: false }, targets: null, permissions: null, browserDevices: { cameras: CAMS, microphones: MICS }, share: { surface: 'browser', label: 'Example', hasAudio: false }, sessions: [], active: null, selected: null, presenting: null, filing: {}, localTakes: [], localBusy: [],
  loadingTargets: false, working: false, error: null, uploads: [], liveTracks: [], savedTakes: [], refreshTargets: anoop, chooseShare: anoop, clearShare: noop, stop: anoop, cancel: anoop, startNow: noop, retry: anoop, mark: noop, slide: noop, cameraStreams: () => [],
  recoverSaved: anoop, discardSaved: anoop, unlockDevices: anoop, requestPermissions: anoop, checkPermissions: anoop, takeLive: null, ...over }) as never
const start = vi.fn(async (_: unknown) => {})
function Host({ rec, first, punch }: { rec: never; first: TrackInputs | null; punch?: unknown }) {
  const [inputs, set] = useState(first)
  return <RecordDialog close={noop} recording={rec} start={start as never} open={noop} punch={punch as never} inputs={inputs} setInputs={first ? (patch) => set((i) => ({ ...i, ...patch })) : undefined} />
}
async function render(rec: never, first: TrackInputs | null, punch?: unknown) {
  start.mockClear(); host = document.createElement('div'); document.body.appendChild(host)
  await act(async () => { root = createRoot(host!); root.render(<Host rec={rec} first={first} punch={punch} />) })
  await act(async () => { await new Promise((r) => setTimeout(r, 0)) })
}
const dialog = () => document.querySelector('[role="dialog"]') as HTMLElement
const button = (text: string) => [...dialog().querySelectorAll('button')].find((b) => b.textContent === text || b.getAttribute('aria-label') === text) as HTMLButtonElement
const press = async (text: string) => { await act(async () => { button(text).click() }) }

describe('starting a recording', () => {
  it('records every chosen camera, the chosen microphone, after the chosen count', async () => {
    await render(recording(), INPUTS)
    expect(dialog().textContent).toContain('3 cameras, all at once')
    expect(dialog().textContent).toContain('Starts after a 5 second count.')
    await press('Start recording')
    expect(start).toHaveBeenCalledWith(expect.objectContaining({ cameraId: 'c1', cameraName: 'Front camera', microphoneId: 'm2', countdownSeconds: 5,
      extraCameras: [{ slot: 'B', deviceId: 'c2', name: 'Desk camera' }, { slot: 'C', deviceId: 'c3', name: 'Overhead' }] }))
  })
  it('tells scenes which cameras recorded', async () => {
    await render(recording(), INPUTS, { projectId: 'p', fromFrame: 0, toFrame: 0, label: 'Scene 1', beatIds: ['b1'] })
    await press('Start recording')
    expect(start).toHaveBeenCalledWith(expect.objectContaining({ placement: { kind: 'beats', projectId: 'p', beatIds: ['b1'], marks: [], extraCameraSlots: ['B', 'C'] } }))
  })
  it('says which camera is missing, and starts without it', async () => {
    await render(recording({ browserDevices: { cameras: CAMS.slice(0, 2), microphones: MICS } }), { ...INPUTS, countdown: 0 })
    expect(dialog().textContent).toContain('2 of 3 are ready')
    expect(dialog().textContent).toContain('Overhead isn’t connected.')
    expect(dialog().textContent).toContain('Starts right away.')
    await press('Start with 2 cameras')
    expect(start).toHaveBeenCalledWith(expect.objectContaining({ countdownSeconds: 0, extraCameras: [{ slot: 'B', deviceId: 'c2', name: 'Desk camera' }] }))
  })
  it('the switch turns every camera off, and the choices stay', async () => {
    await render(recording(), INPUTS)
    await press('Record your camera')
    await press('Start recording')
    expect(start).toHaveBeenLastCalledWith(expect.objectContaining({ cameraId: false, extraCameras: [] }))
    await press('Record your camera')
    expect(dialog().textContent).toContain('3 cameras, all at once')
  })
  it('a Mac app that can’t send more than one camera records camera A, and says so first', async () => {
    const targets = { displays: [{ displayId: 1, name: 'Main display', width: 10, height: 10, scale: 1, isMain: true }], apps: [], cameras: CAMS, microphones: MICS }
    await render(recording({ recorderState: { state: 'desktop' }, targets, permissions: { screenRecording: 'granted', camera: 'granted', microphone: 'granted', accessibility: 'granted', inputMonitoring: 'granted', traceFull: true } }), INPUTS)
    expect(dialog().textContent).toContain('Update Native Intelligence to record more than one camera. This one records Camera A.')
    await press('Start recording')
    expect(start).toHaveBeenCalledWith(expect.objectContaining({ cameraId: 'c1', extraCameras: [] }))
  })
})

describe('changing what records', () => {
  it('Change opens Cameras and mic, and comes back with the choices in use', async () => {
    await render(recording(), { cameras: { A: INPUTS.cameras!.A } })
    await press('Change: Your cameras')
    expect(dialog().textContent).toContain('Every camera you choose records at the same time.')
    await press('5 s')
    await press('Done')
    expect(dialog().textContent).toContain('Starts after a 5 second count.')
  })
  it('with no video open, the choices are kept on this computer', async () => {
    await render(recording(), null)
    await press('Change: Your cameras')
    await press('None')
    await press('Done')
    expect(dialog().textContent).toContain('Starts right away.')
    expect(JSON.parse(localStorage.getItem('ni:studio:record-prefs-v1')!).inputs).toMatchObject({ countdown: 0 })
  })
})

describe('the countdown and saving', () => {
  const counting = { id: 's', status: 'countdown', createdAt: '', camera: true, microphone: true, elapsedMs: 0, countdownRemaining: 4, cameras: ['A', 'B', 'C'].map((slot, i) => ({ slot, name: CAMS[i]!.name })) }
  it('counts with the cameras shown, and Start now skips the rest; Escape cancels', async () => {
    const startNow = vi.fn(), cancel = vi.fn(async () => {})
    await render(recording({ active: counting, startNow, cancel }), INPUTS)
    expect(dialog().textContent).toContain('4')
    expect(dialog().textContent).toContain('3 cameras and your mic are ready.')
    expect(dialog().textContent).toContain('B Desk camera')
    await press('Start now')
    expect(startNow).toHaveBeenCalledWith('s')
    await act(async () => { dialog().dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })) })
    expect(cancel).toHaveBeenCalledWith('s')
  })
  it('each file is saved on a line of its own, by camera', async () => {
    const uploads = [{ role: 'screen', fraction: 1 }, { role: 'camera', fraction: 0.5, device: 'Front camera' }, { role: 'camera-1', label: 'Camera C', fraction: 0.2, device: 'Overhead' }, { role: 'microphone', fraction: 0 }]
    await render(recording({ active: { ...counting, status: 'finalizing', step: 'Uploading', countdownRemaining: undefined }, uploads }), INPUTS)
    expect([...dialog().querySelectorAll('[aria-label="Files being saved"] .sx-t')].map((t) => t.textContent)).toEqual(['Your screen', 'Camera A, Front camera', 'Camera C, Overhead', 'Your voice'])
  })
})

describe('saving, one line per file', () => {
  const up = (role: string, over: Record<string, unknown> = {}) => ({ role, label: role, fraction: 1, done: true, bytes: 1, live: false, ...over })
  const files = [up('screen'), up('camera', { device: 'Front camera' }), up('camera-1', { label: 'Camera B', device: 'Phone', upTo: 51 }), up('camera-2', { label: 'Camera C', device: 'Desk camera', done: false, fraction: 0.4, failed: 'No connection' })]
  const saving = { id: 's1', status: 'finalizing', createdAt: '2027-01-01T10:00:00.000Z', camera: true, microphone: true, elapsedMs: 60_000, step: 'Uploading' }
  it('says what is saved, how far a dropped camera got, and offers the one that is not', async () => {
    const retryFile = vi.fn(), makeWithout = vi.fn()
    await render(recording({ recorderState: { state: 'desktop' }, active: saving, sessions: [saving], uploads: files, retryFile, makeWithout }), INPUTS)
    expect([...dialog().querySelectorAll('[aria-label="Files being saved"] li')].map(li => li.textContent)).toEqual(['Your screenSaved', 'Camera A, Front cameraSaved', 'Camera B, PhoneSaved, up to 0:51', 'Camera C, Desk cameraNot saved yetTry again'])
    expect(dialog().textContent).toContain('Camera C is still on this Mac, so nothing is lost. The video can be put together without it, and you can add it later.')
    await press('Try again'); expect(retryFile).toHaveBeenCalledWith('camera-2')
    await press('Make it without Camera C'); expect(makeWithout).toHaveBeenCalledOnce()
  })
  it('promises nothing a browser can’t keep', async () => {
    await render(recording({ active: saving, sessions: [saving], uploads: files }), INPUTS)
    expect(dialog().textContent).toContain('Camera C is still in this tab. The video can be put together without it, but it can’t be added later.')
  })
})
