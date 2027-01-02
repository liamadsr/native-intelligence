// What "Cameras and mic" says (kept with the video, or on this computer when none is open), against what is connected
// right now: which cameras record, which is missing, the microphone, and how long the count is. The Mac app and a browser
// have different ids for the same device, so one is found by its id, else by its name.
import { cameraSlots, type CameraSlot, type TrackInputs } from '@/lib/studio/engine/storyboard'
import { cameraName, isExtraCamera, slotOfRole } from '@/lib/studio/take-cameras'
import { clockLabel } from './media'
import type { DeviceOption, Dropped, ExtraCamera, TakeFile } from './types'

type Saved = { deviceId: string; name: string }
export type ChosenCamera = { slot: CameraSlot; deviceId: string; name: string }
export type CamerasNow = {
  /** The cameras that will record, by letter. */
  ready: ChosenCamera[]
  /** Chosen, and not connected. */
  missing: ChosenCamera[]
  /** None chosen: the computer's own camera records (its name, when known). */
  own: string | null
}

export const COUNTDOWN_SECONDS = 3

/** A browser names nothing until it is allowed: it lists "Camera 1" and so on (browser.ts). */
const unnamed = (list: DeviceOption[]) => list.length > 0 && list.every((d) => /^(Camera|Microphone) \d+$/.test(d.name))

export function matchDevice(list: DeviceOption[], saved: Saved): DeviceOption | undefined {
  return list.find((d) => d.id === saved.deviceId) ?? list.find((d) => d.name === saved.name)
}

export function camerasNow(inputs: TrackInputs, list: DeviceOption[]): CamerasNow {
  const saved = cameraSlots.flatMap((slot) => { const c = inputs.cameras?.[slot]; return c ? [{ slot, deviceId: c.deviceId, name: c.name }] : [] })
  const own = list.find((d) => d.isDefault)?.name ?? null
  // Names not known yet: nothing can be called missing, and each is asked for as it was chosen.
  if (unnamed(list)) return { ready: saved, missing: [], own }
  const taken = new Set(saved.filter((c) => list.some((d) => d.id === c.deviceId)).map((c) => c.deviceId))
  const ready: ChosenCamera[] = [], missing: ChosenCamera[] = []
  for (const camera of saved) {
    const found = list.find((d) => d.id === camera.deviceId) ?? list.find((d) => d.name === camera.name && !taken.has(d.id))
    if (!found) { missing.push(camera); continue }
    taken.add(found.id)
    ready.push({ slot: camera.slot, deviceId: found.id, name: found.name })
  }
  return { ready, missing, own }
}

/** What the recorder is asked for: camera A (null: the computer's own; false: none) and the others by letter. */
export function startCameras(now: CamerasNow): { cameraId: string | null | false; cameraName?: string; extraCameras: ExtraCamera[] } {
  if (!now.ready.length && !now.missing.length) return { cameraId: null, ...(now.own ? { cameraName: now.own } : {}), extraCameras: [] }
  const main = now.ready.find((c) => c.slot === 'A')
  return {
    cameraId: main ? main.deviceId : false,
    ...(main ? { cameraName: main.name } : {}),
    extraCameras: now.ready.flatMap((c) => (c.slot === 'A' ? [] : [{ slot: c.slot, deviceId: c.deviceId, name: c.name }])),
  }
}

const list = (names: string[]) => (names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : names[0] ?? '')

/** What to say about cameras that are not connected (null: all are). */
export function missingLine(now: CamerasNow): { title: string; text: string } | null {
  if (!now.missing.length) return null
  const one = now.missing.length === 1, total = now.ready.length + now.missing.length
  return {
    title: total === 1 ? 'Your camera isn’t ready' : `${now.ready.length || 'None'} of ${total} are ready`,
    text: `${list(now.missing.map((c) => c.name))} ${one ? 'isn’t' : 'aren’t'} connected. Start now and ${one ? 'it’s' : 'they’re'} left out, or connect ${one ? 'it' : 'them'} and look again.`,
  }
}

/** The Start button's words. */
export function startWord(now: CamerasNow): string {
  if (!now.missing.length) return 'Start recording'
  return now.ready.length ? `Start with ${now.ready.length} camera${now.ready.length === 1 ? '' : 's'}` : 'Start without a camera'
}

/** The microphone to record: the chosen one, else the computer's own (null), saying when the chosen one is missing. */
export function microphoneNow(inputs: TrackInputs, mics: DeviceOption[]): { deviceId: string | null; name?: string; missing?: string } {
  const saved = inputs.microphone, own = mics.find((d) => d.isDefault)?.name
  if (!saved) return { deviceId: null, ...(own ? { name: own } : {}) }
  const found = matchDevice(mics, saved)
  if (found) return { deviceId: found.id, name: found.name }
  if (unnamed(mics)) return { deviceId: saved.deviceId, name: saved.name }
  return { deviceId: null, ...(own ? { name: own } : {}), missing: saved.name }
}

export const countdownLine = (seconds: number | undefined): string => {
  const n = seconds ?? COUNTDOWN_SECONDS
  return n > 0 ? `Starts after a ${n} second count.` : 'Starts right away.'
}
/** "3 cameras and your mic are ready." (null with neither). */
export function readyLine(cameras: number, microphone: boolean): string | null {
  if (!cameras) return microphone ? 'Your mic is ready.' : null
  const c = cameras === 1 ? 'Your camera' : `${cameras} cameras`
  return microphone ? `${c} and your mic are ready.` : `${c} ${cameras === 1 ? 'is' : 'are'} ready.`
}

/** What stopped by itself while it recorded, and when: "Desk camera dropped out at 0:51." One sentence each. */
export const droppedWords = (dropped: readonly Dropped[]): string => dropped
  .map((d) => d.role === 'microphone' ? `Your voice stopped at ${clockLabel(d.atMs)}.` : `${d.name || (isExtraCamera(d.role) ? cameraName(slotOfRole(d.role)) : 'Camera A')} dropped out at ${clockLabel(d.atMs)}.`)
  .join(' ')

/** One that is away now, as its own box: what stopped, what goes on, and what can be done. */
export function lostBox(d: Dropped): { title: string; text: string } {
  if (d.role === 'microphone') return { title: `Your voice stopped at ${clockLabel(d.atMs)}`, text: `${d.name || 'Your microphone'} disconnected. Everything else is still recording, without your voice.` }
  return { title: droppedWords([d]).replace(/\.$/, ''), text: 'Everything else is still recording. It joins again by itself when it’s back.' }
}

/** Where a device was gone and came back, said with the finished take (a stretch too short to notice is not). */
export const gapWords = (files: readonly Pick<TakeFile, 'role' | 'slot' | 'device' | 'gaps'>[]): string => files
  .flatMap((f) => { const gaps = (f.gaps ?? []).filter(([from, to]) => to - from >= 1).map(([from, to]) => `from ${clockLabel(from * 1000)} to ${clockLabel(to * 1000)}`)
    if (!gaps.length) return []
    return [f.role === 'microphone' ? `Your voice is missing ${list(gaps)}.` : `${f.device || (isExtraCamera(f.role) ? cameraName(f.slot ?? slotOfRole(f.role)) : 'Camera A')} was out ${list(gaps)}.`] })
  .join(' ')

/** The same while the take goes on, for the bar above the video; null when everything still records. */
export const droppedLine = (dropped: readonly Dropped[] | undefined): string | null => dropped?.length ? `${droppedWords(dropped)} Everything else is still recording.` : null
