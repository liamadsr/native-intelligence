// More than one camera in a take: every camera chosen records at once to its own file, each under its letter, from the
// recorder (the browser's and the Mac's, with today's app and the next one) through the request and the draft opened at
// Stop. And the countdown: as long as was picked, none at all, or skipped. Made-up devices and bytes.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { BrowserRecorder } from '../browser'
import { RecordingController, type RecordingStart } from '../controller'
import { DesktopRecorder, type StudioRecorderBridge } from '../desktop'
import { compareFiled, localTracks } from '../filing'
import { recordingRequest, uploadOrder } from '../finish'
import { LiveError, type LiveApi } from '../live'
import { provisionalDraft, swapAssets } from '../provisional'
import type { FinishedTake, Recorder, TakeFile, TakeOptions } from '../types'

vi.mock('@tauri-apps/api/event', () => ({ emit: async () => {}, listen: async () => () => {} }))
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers() })

const offline: LiveApi = {
  get: async () => { throw new LiveError('no', 404) },
  post: async () => { throw new LiveError('no', 404) },
  remove: async () => undefined as never,
  put: async () => { throw new Error('no') },
}
const OPTIONS: TakeOptions = {
  screen: { kind: 'shared' }, camera: { deviceId: 'cam-a' }, microphone: { deviceId: 'mic-2' }, systemAudio: false, hideCursor: true,
  extraCameras: [{ slot: 'B', deviceId: 'cam-b', name: 'Desk camera' }, { slot: 'D', deviceId: 'cam-d', name: 'Overhead' }],
}

/** A made-up browser: one stream per device asked for, and MediaRecorders that hand over ten bytes at Stop. */
function browser(missing: string[] = []) {
  const opened: { kind: string; id: string; stopped: boolean }[] = []
  class Track extends EventTarget {
    readyState = 'live'
    constructor(readonly kind: string, readonly label: string, private readonly row?: { stopped: boolean }) { super() }
    getSettings() { return { width: 1280, height: 720, frameRate: 30 } }
    stop() { if (this.row) this.row.stopped = true }
  }
  class Stream {
    constructor(readonly all: Track[]) {}
    getTracks() { return this.all }
    getVideoTracks() { return this.all.filter((t) => t.kind === 'video') }
    getAudioTracks() { return this.all.filter((t) => t.kind === 'audio') }
  }
  class Rec extends EventTarget {
    static isTypeSupported = (type: string) => type.startsWith('video/mp4') || type.startsWith('audio/mp4')
    state = 'inactive'
    mimeType: string
    constructor(readonly stream: Stream, options: { mimeType?: string }) { super(); this.mimeType = options.mimeType ?? 'video/mp4' }
    start() { this.state = 'recording'; this.dispatchEvent(new Event('start')) }
    stop() {
      this.state = 'inactive'
      this.dispatchEvent(Object.assign(new Event('dataavailable'), { data: new Blob([new Uint8Array(10)]) }))
      this.dispatchEvent(new Event('stop'))
    }
  }
  vi.stubGlobal('MediaStream', Stream)
  vi.stubGlobal('MediaRecorder', Rec)
  vi.stubGlobal('navigator', { mediaDevices: {
    getDisplayMedia: async () => new Stream([new Track('video', 'A tab')]),
    getUserMedia: async (asked: { video: false | { deviceId?: { exact: string } }; audio: false | { deviceId?: { exact: string } } }) => {
      const kind = asked.video ? 'video' : 'audio'
      const id = (asked.video || asked.audio || {}).deviceId?.exact ?? 'default'
      if (missing.includes(id)) throw Object.assign(new Error('gone'), { name: 'OverconstrainedError' })
      const row = { kind, id, stopped: false }
      opened.push(row)
      return new Stream([new Track(kind, id, row)])
    },
  } })
  return opened
}
const handlers = { onStatus: () => undefined, onEnded: () => undefined }

describe('the browser’s recorder', () => {
  it('records every camera chosen, each to its own file under its letter, and lets go of them all', async () => {
    const opened = browser()
    const recorder = new BrowserRecorder(offline)
    await recorder.chooseShare(false)
    await recorder.prepare(OPTIONS)
    expect(opened.map((o) => `${o.kind} ${o.id}`)).toEqual(['audio mic-2', 'video cam-a', 'video cam-b', 'video cam-d'])
    await recorder.start(handlers)
    const take = await recorder.stop()
    expect(take.files.map((f) => [f.role, f.slot, f.device])).toEqual([['screen', undefined, undefined], ['camera', undefined, undefined], ['camera-1', 'B', 'Desk camera'], ['camera-2', 'D', 'Overhead'], ['microphone', undefined, undefined]])
    expect(take.files[2]!.name).toMatch(/^Camera B .*\.mp4$/)
    expect(opened.every((o) => o.stopped)).toBe(true)
  })

  it('leaves out an extra camera that is not there, and says so, without losing the take', async () => {
    browser(['cam-b'])
    const recorder = new BrowserRecorder(offline)
    await recorder.chooseShare(false)
    await recorder.prepare(OPTIONS)
    await recorder.start(handlers)
    const take = await recorder.stop()
    // The one left keeps its own letter.
    expect(take.files.filter((f) => f.slot).map((f) => [f.role, f.slot])).toEqual([['camera-1', 'D']])
    expect(take.note).toBe('Camera B could not be opened, so it was left out.')
  })

  it('a camera or the microphone that drops out mid-take is said at once, and the rest goes on recording', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
    browser()
    const made: { stop(): void; state: string }[] = []
    const Plain = globalThis.MediaRecorder as unknown as new (...args: unknown[]) => { stop(): void; state: string }
    vi.stubGlobal('MediaRecorder', Object.assign(class extends Plain { constructor(...args: unknown[]) { super(...args); made.push(this) } }, { isTypeSupported: () => true }))
    const recorder = new BrowserRecorder(offline)
    await recorder.chooseShare(false)
    await recorder.prepare(OPTIONS)
    const said: unknown[] = []
    const onEnded = vi.fn()
    await recorder.start({ onStatus: (status) => { said.push(status.dropped?.map((d) => [d.role, d.name])) }, onEnded })
    vi.advanceTimersByTime(250)
    expect(said.at(-1)).toBeUndefined()
    // The browser ends a recorder by itself when its device goes: screen, camera A, B, D, microphone in that order.
    made[2]!.stop()
    vi.advanceTimersByTime(250)
    expect(said.at(-1)).toEqual([['camera-1', 'Desk camera']])
    made[4]!.stop()
    vi.advanceTimersByTime(250)
    expect(said.at(-1)).toEqual([['camera-1', 'Desk camera'], ['microphone', undefined]])
    expect(onEnded).not.toHaveBeenCalled()
    expect(made[0]!.state).toBe('recording')
    const take = await recorder.stop()
    expect(take.files).toHaveLength(5)
    expect(take.note).toBe('Desk camera dropped out at 0:00. Your voice stopped at 0:00. What was recorded before that is kept.')
  })
})

/** A made-up Mac app; `extraRoles`: one that knows the extra cameras' files. */
function mac(extraRoles: boolean) {
  const started: Record<string, unknown>[] = [], asked: string[] = [], live: string[][] = []
  const roles = ['screen', 'camera', 'camera-1', 'camera-2', 'microphone']
  const files = roles.map((role, i) => ({ role, path: `/t/${role}.${role === 'microphone' ? 'm4a' : 'mp4'}`, bytes: 10 + i, firstPts: 5 + i / 10, durationSeconds: 4, width: 640, height: 360, frames: 120, fps: 30 }))
  const bridge = {
    permissions: async () => ({ screenRecording: 'granted', microphone: 'granted', camera: 'granted' }),
    targets: async () => ({ displays: [], apps: [], cameras: [], microphones: [], ...(extraRoles ? { extraRoles: true } : {}) }),
    start: async (options: Record<string, unknown>) => { started.push(options); if (!options.extraCameras) files.splice(2, 2); return { sessionId: 's-1', files, ...(extraRoles ? { extraRoles: true } : {}) } },
    stop: async () => ({ sessionId: 's-1', t0: 5, files }),
    takeMedia: async () => ({ tracks: files.filter((f) => extraRoles || !f.role.startsWith('camera-')).map((f) => ({ role: f.role, sha256: f.role.length.toString(16).repeat(64).slice(0, 64), bytes: f.bytes })), waveform: null }),
    hold: async () => ({ held: true }),
    onSegment: () => () => undefined,
    segments: async (_s: string, role: string) => { asked.push(role); return { segments: [] } },
    linkLive: async () => undefined, planPieces: async () => ({}), putPiece: async () => ({}),
  } as unknown as StudioRecorderBridge
  const api: LiveApi = { ...offline, post: async (_path, body) => { live.push((body as { tracks: { role: string; slot?: string }[] }).tracks.map((t) => `${t.role}${t.slot ?? ''}`)); return { take: { id: 't-1', keys: {} } } as never } }
  return { recorder: new DesktopRecorder(bridge, api), started, asked, live, bridge }
}
const MAC_OPTIONS: TakeOptions = { ...OPTIONS, screen: { kind: 'display', displayId: 1 } }

describe('the Mac’s recorder', () => {
  it('asks for every camera and the chosen microphone, and sends each up while it records', async () => {
    const m = mac(true)
    await m.recorder.prepare(MAC_OPTIONS)
    await m.recorder.start(handlers)
    expect(m.started[0]).toMatchObject({ camera: { deviceId: 'cam-a' }, extraCameras: [{ deviceId: 'cam-b' }, { deviceId: 'cam-d' }], microphone: { deviceId: 'mic-2' } })
    await vi.waitFor(() => expect(m.live).toEqual([['screen', 'camera', 'camera-1B', 'camera-2D', 'microphone']]))
    const take = await m.recorder.stop()
    expect(take.files.filter((f) => f.slot).map((f) => [f.role, f.slot, f.device, f.offsetSeconds])).toEqual([['camera-1', 'B', 'Desk camera', 0.2], ['camera-2', 'D', 'Overhead', 0.3]])
  })

  it('an app that can’t send the extra cameras’ files is never asked to record them: they are left out, and it says so', async () => {
    const m = mac(false)
    await m.recorder.prepare(MAC_OPTIONS)
    await m.recorder.start(handlers)
    expect(m.started[0]).toMatchObject({ camera: { deviceId: 'cam-a' } })
    expect(m.started[0]).not.toHaveProperty('extraCameras')
    expect((await m.recorder.stop()).note).toBe('Update Native Intelligence to record more than one camera. Camera B and Camera D were left out.')
  })

  it('says which camera or voice went away while it records, takes it back once it is there again, and asks the app to look', async () => {
    const m = mac(true)
    let source = (_: unknown) => {}, status = (_: unknown) => {}
    const asks: string[][] = []
    Object.assign(m.bridge, { onSource: (cb: typeof source) => { source = cb; return () => undefined }, onStatus: (cb: typeof status) => { status = cb; return () => undefined },
      source: async (...args: string[]) => { asks.push(args); return { live: false } } })
    const said: unknown[] = []
    await m.recorder.prepare(MAC_OPTIONS)
    await m.recorder.start({ onStatus: (s) => said.push(s.dropped), onEnded: () => undefined })
    source({ sessionId: 's-1', role: 'camera-1', state: 'lost', name: 'Desk camera', atMs: 51000 })
    source({ sessionId: 's-1', role: 'microphone', state: 'lost', name: 'Made-up pods', atMs: 52000 })
    source({ sessionId: 'another', role: 'camera', state: 'lost', name: 'x', atMs: 1 })
    status({ sessionId: 's-1', elapsedMs: 53000 })
    expect(said.at(-1)).toEqual([{ role: 'camera-1', name: 'Desk camera', atMs: 51000, rejoins: true }, { role: 'microphone', name: 'Made-up pods', atMs: 52000, rejoins: true }])
    source({ sessionId: 's-1', role: 'camera-1', state: 'live', name: 'Desk camera', atMs: 60000 })
    status({ sessionId: 's-1', elapsedMs: 61000 })
    expect(said.at(-1)).toEqual([{ role: 'microphone', name: 'Made-up pods', atMs: 52000, rejoins: true }])
    expect(await m.recorder.bringBack('microphone', 'own-microphone')).toBe(false)
    expect(asks).toEqual([['s-1', 'microphone', 'own-microphone']])
  })

  it('keeps where a camera or the voice was gone with its file, and says it with the take', async () => {
    const m = mac(true)
    const stop = m.bridge.stop
    m.bridge.stop = async (id) => { const raw = await stop(id) as { files: { role: string; gaps?: unknown }[] }; return { ...raw, files: raw.files.map((f) => f.role === 'camera-1' ? { ...f, gaps: [[1, 2.5], ['x', 3]] } : f.role === 'microphone' ? { ...f, gaps: [[2, 3]] } : f) } }
    await m.recorder.prepare(MAC_OPTIONS)
    await m.recorder.start(handlers)
    const done = await m.recorder.stop()
    expect(done.files.filter((f) => f.gaps).map((f) => [f.role, f.gaps])).toEqual([['camera-1', [[1, 2.5]]], ['microphone', [[2, 3]]]])
    expect(done.note).toBe('Desk camera was out from 0:01 to 0:02. Your voice is missing from 0:02 to 0:03.')
    const body = recordingRequest(done, { screen: 'k0', 'camera-1': 'k2' }, { kind: 'new' })
    expect(body).toMatchObject({ 'camera-1': { gaps: [[1, 2.5]] } })
  })

  it('needs the camera allowed for an extra camera alone', async () => {
    const m = mac(true)
    ;(m.bridge as unknown as { permissions: () => Promise<unknown> }).permissions = async () => ({ screenRecording: 'granted', microphone: 'granted', camera: 'denied' })
    await expect(m.recorder.prepare({ ...MAC_OPTIONS, camera: null })).rejects.toThrow(/Camera/)
  })
})

const file = (role: TakeFile['role'], extra: Partial<TakeFile> = {}): TakeFile => ({ role, name: `${role}.mp4`, contentType: 'video/mp4', bytes: 10, offsetSeconds: 0.2, durationSeconds: 4, width: 640, height: 360, frames: 120, fps: 30, ...extra })
const take = (files: TakeFile[]): FinishedTake => ({ kind: 'desktop', sessionId: 's-1', files, trace: null, sourceCursorHidden: true, transcript: null, durationSeconds: 4 })
const hex = (c: string) => `${c}${'0123456789abcdef'.repeat(4)}`.slice(0, 64)

describe('filing a take with more cameras', () => {
  const files = [file('camera-2', { slot: 'D' }), file('camera'), file('camera-1', { slot: 'B' }), file('screen', { offsetSeconds: 0 })]
  it('sends the cameras after the screen, and names each one’s letter to the Studio', () => {
    expect(uploadOrder(files).map((f) => f.role)).toEqual(['screen', 'camera', 'camera-1', 'camera-2'])
    const body = recordingRequest(take(files), { screen: 'k0', camera: 'k1', 'camera-1': 'k2', 'camera-2': 'k3' }, { kind: 'new' })
    expect(body).toMatchObject({ 'camera-1': { uploadKey: 'k2', slot: 'B', offsetSeconds: 0.2 }, 'camera-2': { uploadKey: 'k3', slot: 'D' } })
    expect(body.camera).not.toHaveProperty('slot')
  })

  it('opens a draft at Stop with every camera in it', () => {
    const media = { tracks: [['screen', 'a'], ['camera', 'b'], ['camera-1', 'c'], ['camera-2', 'd']].map(([role, c]) => ({ role: role as TakeFile['role'], sha256: hex(c!), bytes: 10 })), waveform: null }
    const draft = provisionalDraft({ take: take(files), media, projectId: '7e7e7e7e-1111-4222-8333-444444444444', title: 'A take' })!
    expect(draft.project.sources!.map((s) => [s.name, s.assetId])).toEqual([['Camera B', hex('c')], ['Camera D', hex('d')]])
  })

  it('opens a draft whose missing stretch shows the next camera', () => {
    const media = { tracks: [['screen', 'a'], ['camera', 'b'], ['camera-1', 'c']].map(([role, c]) => ({ role: role as TakeFile['role'], sha256: hex(c!), bytes: 10 })), waveform: null }
    const draft = provisionalDraft({ take: take([file('screen', { offsetSeconds: 0 }), file('camera', { gaps: [[1, 2]], offsetSeconds: 0 }), file('camera-1', { slot: 'B', offsetSeconds: 0 })]), media, projectId: '7e7e7e7e-1111-4222-8333-444444444444', title: 'A take' })!
    expect(draft.project.clips.map((clip) => clip.view!.main)).toEqual(['camera', 'src-camera-b', 'camera'])
  })

  it('an edit made meanwhile loses only the camera the Studio could not take: its shots show camera A', () => {
    const media = { tracks: [['screen', 'a'], ['camera', 'b'], ['camera-1', 'c'], ['camera-2', 'd']].map(([role, c]) => ({ role: role as TakeFile['role'], sha256: hex(c!), bytes: 10 })), waveform: null }
    const draft = provisionalDraft({ take: take(files), media, projectId: '7e7e7e7e-1111-4222-8333-444444444444', title: 'A take' })!
    const [b, d] = draft.project.sources!
    const edited = { ...draft.project, clips: draft.project.clips.map((clip) => ({ ...clip, view: { main: b!.id, bubble: false } })) }
    const next = swapAssets(edited, [], { missing: draft.assets.filter((a) => a.id === b!.assetId) })
    expect(next.sources!.map((s) => s.id)).toEqual([d!.id])
    expect(next.clips.map((clip) => clip.view!.main)).toEqual(['camera'])
  })

  it('keeps the files until the Studio holds every camera, and sends a lost one again', async () => {
    const local = (await localTracks({ takeMedia: async () => ({ tracks: [{ role: 'screen', sha256: hex('a'), bytes: 1 }, { role: 'camera-1', sha256: hex('c'), bytes: 1 }] }) }, 's-1'))!
    expect(local.map((t) => t.role)).toEqual(['screen', 'camera-1'])
    const answer = compareFiled({ status: 'done', received: { screen: { sha256: hex('a'), bytes: 1 } }, lost: [{ role: 'camera-1', reason: 'x' }] }, local)
    expect(answer).toMatchObject({ safe: false, resend: ['camera-1'] })
  })
})

describe('the countdown', () => {
  const START: RecordingStart = { screen: { kind: 'shared' }, cameraId: 'cam-a', microphoneId: 'mic-2', systemAudio: false, countdownSeconds: 5, placement: { kind: 'new' }, extraCameras: OPTIONS.extraCameras }
  function controller(kind: 'browser' | 'desktop' = 'browser') {
    const calls: unknown[] = []
    const recorder = { kind, prepare: async (o: TakeOptions) => { calls.push(o) }, start: async () => { calls.push('start') }, cancel: async () => { calls.push('cancel') }, dispose: () => undefined, onShareChange: () => undefined } as unknown as Recorder & BrowserRecorder
    vi.stubGlobal('fetch', async () => Response.json({ takes: [] }))
    return { calls, c: new RecordingController({ opener: async () => ({ kind: 'browser', recorder, desktopShell: false }) as never, win: null }) }
  }

  it('hands the recorder every camera and the microphone picked, and counts as long as was picked', async () => {
    vi.useFakeTimers()
    const { c, calls } = controller()
    const going = c.start(START)
    await vi.advanceTimersByTimeAsync(4900)
    expect(calls).toEqual([expect.objectContaining({ camera: { deviceId: 'cam-a' }, extraCameras: OPTIONS.extraCameras, microphone: { deviceId: 'mic-2' } })])
    expect(c.getSnapshot().sessions[0]).toMatchObject({ status: 'countdown', countdownRemaining: 1 })
    await vi.advanceTimersByTimeAsync(200)
    await going
    expect(calls).toContain('start')
  })

  it('starts straight away with no countdown', async () => {
    vi.useFakeTimers()
    const { c, calls } = controller()
    await c.start({ ...START, countdownSeconds: 0 })
    expect(calls).toContain('start')
  })

  it('Start now skips the rest of it', async () => {
    vi.useFakeTimers()
    const { c, calls } = controller()
    const going = c.start(START)
    await vi.advanceTimersByTimeAsync(1500)
    c.startNow(c.getSnapshot().sessions[0]!.id)
    await vi.advanceTimersByTimeAsync(0)
    await going
    expect(calls).toContain('start')
    expect(c.getSnapshot().sessions[0]!.status).toBe('recording')
  })

  it('Cancel during it ends it at once, with nothing recorded', async () => {
    vi.useFakeTimers()
    const { c, calls } = controller()
    const going = c.start(START)
    await vi.advanceTimersByTimeAsync(1500)
    await c.stop(c.getSnapshot().sessions[0]!.id)
    await vi.advanceTimersByTimeAsync(0)
    expect(await going).toBeNull()
    expect(calls).not.toContain('start')
  })

  it('on the Mac shows the count in the floating control, whose Start now and Cancel are this one’s', async () => {
    vi.useFakeTimers()
    const { c, calls } = controller('desktop')
    const shown: unknown[] = []
    let press: ((kind: 'start' | 'cancel') => void) | null = null
    c.countControl = { show: async (count) => { shown.push(['show', count.left, count.cameras.map((x) => `${x.slot} ${x.name}`), count.microphone]) }, tick: (count) => { shown.push(['tick', count.left]) }, hide: () => { shown.push('hide') }, onPress: (_id, cb) => { press = cb; return () => { press = null } } }
    const going = c.start({ ...START, cameraName: 'Front camera' })
    await vi.advanceTimersByTimeAsync(1100)
    expect(shown).toEqual([['show', 5, ['A Front camera', 'B Desk camera', 'D Overhead'], true], ['tick', 4]])
    press!('start')
    await vi.advanceTimersByTimeAsync(10)
    await going
    expect(calls).toContain('start')
    expect(shown).not.toContain('hide')
    expect(press).toBeNull()
  })

  it('Cancel in the floating control records nothing and takes it away', async () => {
    vi.useFakeTimers()
    const { c, calls } = controller('desktop')
    const shown: string[] = []
    let press: ((kind: 'start' | 'cancel') => void) | null = null
    c.countControl = { show: async () => undefined, tick: () => undefined, hide: () => { shown.push('hide') }, onPress: (_id, cb) => { press = cb; return () => undefined } }
    const going = c.start(START)
    await vi.advanceTimersByTimeAsync(1100)
    press!('cancel')
    await vi.advanceTimersByTimeAsync(10)
    await going
    expect(calls).not.toContain('start')
    expect(shown).toEqual(['hide'])
  })
})
