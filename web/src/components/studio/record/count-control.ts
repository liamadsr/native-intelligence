// The countdown in the Mac's floating control: it shows over the app being recorded before anything is, so the person can
// switch to it, and its Start now and Cancel are the count's own. The same window then becomes the take's control. Window
// to window inside the app (events, and a copy in this origin's storage for a window that opens after the first tick);
// never off this computer. Also which cameras the take records, for the control's row of pictures.
import type { CameraSlot } from '@/lib/studio/engine/storyboard'

export type ControlCamera = { slot: CameraSlot; name: string; deviceId?: string | null }
export type ControlCount = { sessionId: string; left: number; cameras: ControlCamera[]; microphone: boolean }
export type CountPress = { sessionId: string; kind: 'start' | 'cancel' }
/** What the recording controller drives (controller.ts). */
export type CountControl = {
  show: (count: ControlCount) => Promise<void>
  tick: (count: ControlCount) => void
  hide: () => void
  onPress: (sessionId: string, cb: (kind: CountPress['kind']) => void) => () => void
}

const TICK_EVENT = 'studio-recorder-count://tick', PRESS_EVENT = 'studio-recorder-count://press'
const COUNT_KEY = 'ni:studio:control-count', CAMERAS_KEY = 'ni:studio:control-cameras'

const isCameras = (raw: unknown): raw is ControlCamera[] => Array.isArray(raw) && raw.length <= 4 && raw.every((c) => !!c && typeof c === 'object' && ['A', 'B', 'C', 'D'].includes((c as ControlCamera).slot) && typeof (c as ControlCamera).name === 'string')
export function isCount(raw: unknown): raw is ControlCount {
  const c = raw as ControlCount | null
  return !!c && typeof c === 'object' && typeof c.sessionId === 'string' && Number.isInteger(c.left) && c.left >= 0 && c.left <= 10 && typeof c.microphone === 'boolean' && isCameras(c.cameras)
}

const store = { get: (key: string): unknown => { try { return JSON.parse(localStorage.getItem(key) ?? 'null') } catch { return null } },
  set: (key: string, value: unknown) => { try { if (value === null) localStorage.removeItem(key); else localStorage.setItem(key, JSON.stringify(value)) } catch { /* the event still carries it */ } } }
/** The cameras of the take being recorded (one take at a time); null when it ends. */
export const keepControlCameras = (cameras: ControlCamera[] | null) => store.set(CAMERAS_KEY, cameras)
export const readControlCameras = (): ControlCamera[] => { const raw = store.get(CAMERAS_KEY); return isCameras(raw) ? raw : [] }

async function emit(event: string, payload: unknown) { try { await (await import('@tauri-apps/api/event')).emit(event, payload) } catch { /* not in the desktop app */ } }
function listen(event: string, cb: (payload: unknown) => void): () => void {
  let off: (() => void) | null = null, stopped = false
  void import('@tauri-apps/api/event').then(async (e) => { const un = await e.listen(event, ({ payload }) => cb(payload)); if (stopped) un(); else off = un }).catch(() => {})
  return () => { stopped = true; off?.() }
}

/** The Studio page's side. */
export const floatingCount: CountControl = {
  show: async (count) => {
    store.set(COUNT_KEY, count)
    const { studioRecorder } = await import('@/lib/tauri-bridge')
    await studioRecorder.showControl(count.sessionId)
  },
  tick: (count) => { store.set(COUNT_KEY, count.left > 0 ? count : null); void emit(TICK_EVENT, count) },
  hide: () => { store.set(COUNT_KEY, null); void import('@/lib/tauri-bridge').then(({ studioRecorder }) => studioRecorder.hideControl()).catch(() => {}) },
  onPress: (sessionId, cb) => listen(PRESS_EVENT, (raw) => { const p = raw as CountPress | null; if (p?.sessionId === sessionId && (p.kind === 'start' || p.kind === 'cancel')) cb(p.kind) }),
}

/** The control's side: the count this window was opened for, now and as it goes. */
export function watchCount(sessionId: string, cb: (count: ControlCount) => void): () => void {
  const left = store.get(COUNT_KEY)
  if (isCount(left) && left.sessionId === sessionId) cb(left)
  return listen(TICK_EVENT, (raw) => { if (isCount(raw) && raw.sessionId === sessionId) cb(raw) })
}
export const pressCount = (press: CountPress) => void emit(PRESS_EVENT, press)
