// A take's extra cameras. Camera A is the take's `camera`; the others are its files `camera-1` to `camera-3`, numbered
// in the order they were asked for (the Mac's recorder names them so), each with the letter it was chosen for in
// "Cameras and mic". The letter travels with the file: with only C chosen, `camera-1` is camera C.
export const EXTRA_CAMERA_ROLES = ['camera-1', 'camera-2', 'camera-3'] as const
export type ExtraCameraRole = (typeof EXTRA_CAMERA_ROLES)[number]
export const EXTRA_CAMERA_SLOTS = ['B', 'C', 'D'] as const
export type ExtraCameraSlot = (typeof EXTRA_CAMERA_SLOTS)[number]

export const isExtraCamera = (role: unknown): role is ExtraCameraRole => EXTRA_CAMERA_ROLES.includes(role as ExtraCameraRole)
/** The letter an extra camera has when nothing said which: its place in the order. */
export const slotOfRole = (role: ExtraCameraRole): ExtraCameraSlot => EXTRA_CAMERA_SLOTS[EXTRA_CAMERA_ROLES.indexOf(role)]!
/** What an extra camera is called, in the edit and on screen: "Camera B". */
export const cameraName = (slot: ExtraCameraSlot) => `Camera ${slot}`

/** The source that is camera `slot` among `sources`: by its name, else (edits whose cameras have names of their own) by its place. */
export function sourceOfSlot<T extends { kind: string; name: string }>(sources: readonly T[] | undefined, slot: ExtraCameraSlot, order: readonly string[] = EXTRA_CAMERA_SLOTS): T | undefined {
  const cameras = (sources ?? []).filter((source) => source.kind === 'camera')
  if (cameras.some((source) => EXTRA_CAMERA_SLOTS.some((letter) => source.name === cameraName(letter)))) return cameras.find((source) => source.name === cameraName(slot))
  const index = order.indexOf(slot)
  return index < 0 ? undefined : cameras[index]
}
