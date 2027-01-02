/**
 * The wide layout's columns (lib/app-layout.ts), each as wide as the person
 * drags it (column-resize-handle.tsx), kept on this device:
 *
 *   list     the left one: the app's sections, the open one unfolded
 *   right    the one at the right edge, whatever is in it: the chat beside a
 *            page or a capture, or any of the panels, on Home and on every page
 *
 * A width the person set is a variable on <html> (`--wide-<id>-set`), written
 * before first paint (theme-script.tsx) and on every frame of a drag, so a
 * drag never renders React. styles/app-layout-wide.css turns it into the
 * width drawn, with the default where nothing is set and a cap in a small
 * window; columnWidth and rightWithin are the same sums for the space plan
 * (space-plan.ts).
 *
 * No React here: the root layout's theme script reads the names.
 */
export type WideColumn = 'list' | 'right'

export const WIDE_COLUMNS_STORAGE_KEY = 'ni-wide-columns'

interface ColumnSpec {
  /** Its width until the person drags it, px. */
  initial: number
  min: number
  max: number
}

/** The least the middle column keeps, a page or the chat alike (styles/app-layout-wide.css has the same). */
export const MIN_WIDE_MAIN_PX = 360

/** The most of the window the left column takes, never less than its default. */
const LIST_SHARE = 0.3

export const WIDE_COLUMNS: Record<WideColumn, ColumnSpec> = {
  // Never narrower than the header's controls beside the Mac's window buttons (rail/app-rail.tsx), which stand in this column.
  list: { initial: 248, min: 210, max: 360 },
  right: { initial: 380, min: 300, max: 760 },
}

/** On <html> while Studio's tab is in the right column (side-panels.tsx): four tabs need more room. */
export const SIDE_STUDIO_ATTR = 'data-side-studio'
/** The right column's least width then, px (styles/app-layout-wide.css has the same). */
export const STUDIO_MIN_RIGHT_PX = 340

/** The least the column is now, px. */
export function columnMin(id: WideColumn): number {
  const studio = id === 'right' && typeof document !== 'undefined' && document.documentElement.hasAttribute(SIDE_STUDIO_ATTR)
  return studio ? STUDIO_MIN_RIGHT_PX : WIDE_COLUMNS[id].min
}

const IDS = Object.keys(WIDE_COLUMNS) as WideColumn[]

export function columnVar(id: WideColumn): string {
  return `--wide-${id}-set`
}

const listeners = new Set<() => void>()

/** Tells `listener` when a column's width changed, on every frame of a drag. */
export function subscribeColumns(listener: () => void): () => void {
  listeners.add(listener)
  return () => void listeners.delete(listener)
}

/** The width the person set, px; null while it has its default. */
function setWidth(id: WideColumn): number | null {
  if (typeof document === 'undefined') return null
  const px = parseFloat(document.documentElement.style.getPropertyValue(columnVar(id)))
  return Number.isFinite(px) ? px : null
}

function windowCap(id: WideColumn): number {
  const { initial, min, max } = WIDE_COLUMNS[id]
  if (id === 'right') return max
  // It gives way to the least the middle and the right columns keep beside it.
  return Math.max(min, Math.min(max, Math.max(initial, LIST_SHARE * window.innerWidth), window.innerWidth - MIN_WIDE_MAIN_PX - columnMin('right')))
}

/** How wide the column is drawn, px. The right one also gives way to the middle: rightWithin. */
export function columnWidth(id: WideColumn): number {
  const width = setWidth(id) ?? WIDE_COLUMNS[id].initial
  return typeof window === 'undefined' ? width : Math.max(columnMin(id), Math.min(width, windowCap(id)))
}

/** The right column's width where it and the middle one share `room` px: it gives way first, down to its least. */
export function rightWithin(width: number, room: number): number {
  return Math.min(width, Math.max(columnMin('right'), room - MIN_WIDE_MAIN_PX))
}

/** `px` within the column's limits, and within `room`: the most it can have beside what stands next to it. */
export function clampColumn(id: WideColumn, px: number, room = Infinity): number {
  return Math.round(Math.max(columnMin(id), Math.min(px, windowCap(id), room)))
}

/** Studio's tab is in the right column, or gone: its least width changes, and with it what is laid out beside it. */
export function setStudioInColumn(on: boolean): void {
  document.documentElement.toggleAttribute(SIDE_STUDIO_ATTR, on)
  for (const listener of [...listeners]) listener()
}

/** Draw the column at `px` (null: its default). Kept only by saveColumns. */
export function setColumnWidth(id: WideColumn, px: number | null): void {
  const style = document.documentElement.style
  if (px === null) style.removeProperty(columnVar(id))
  else style.setProperty(columnVar(id), `${px}px`)
  for (const listener of [...listeners]) listener()
}

/** Keep the widths as they are now. */
export function saveColumns(): void {
  const widths: Partial<Record<WideColumn, number>> = {}
  for (const id of IDS) {
    const px = setWidth(id)
    if (px !== null) widths[id] = px
  }
  try {
    if (Object.keys(widths).length > 0) window.localStorage.setItem(WIDE_COLUMNS_STORAGE_KEY, JSON.stringify(widths))
    else window.localStorage.removeItem(WIDE_COLUMNS_STORAGE_KEY)
  } catch {
    // Storage refused: the widths last until the window closes.
  }
}
