/**
 * The three looks a customer's website can wear: the same blocks with other
 * colors, type and corners (the approved design's "The page looks like the
 * shop, not like us"). A color taken from their photos replaces a look's main
 * one, darkened until white reads on it.
 */
import type { LookId } from './types'
import { LOOKS } from './types'

export interface Look {
  label: string
  bg: string
  ink: string
  soft: string
  main: string
  onMain: string
  /** What the headings are written in. */
  heading: string
  card: string
  panel: string
  field: string
  fieldLine: string
  fieldInk: string
  line: string
  serif: boolean
  headWeight: number
  centered: boolean
  radius: { button: string; picture: string; card: string; field: string }
}

export const LOOK_STYLES: Readonly<Record<LookId, Look>> = {
  garden: {
    label: 'Warm', bg: '#fdf9f2', ink: '#1d2a22', soft: '#4b564d', main: '#22452f', onMain: '#ffffff', heading: '#22452f',
    card: '#ffffff', panel: '#e7ecdf', field: '#ffffff', fieldLine: '#8b9282', fieldInk: '#1d2a22', line: '#e4dfd2',
    serif: true, headWeight: 300, centered: false, radius: { button: '28px', picture: '28px', card: '24px', field: '12px' },
  },
  harbor: {
    label: 'Bold', bg: '#12263f', ink: '#f4f1ea', soft: '#c3c8cd', main: '#ffb84d', onMain: '#12263f', heading: '#f4f1ea',
    card: '#1b3353', panel: '#1b3353', field: '#ffffff', fieldLine: '#7d8ba0', fieldInk: '#12263f', line: '#2b4163',
    serif: false, headWeight: 700, centered: false, radius: { button: '8px', picture: '12px', card: '12px', field: '8px' },
  },
  studio: {
    label: 'Calm', bg: '#f6efe9', ink: '#2b2320', soft: '#5f534d', main: '#8c3b2e', onMain: '#ffffff', heading: '#2b2320',
    card: '#fffaf6', panel: '#ecdfd5', field: '#ffffff', fieldLine: '#998880', fieldInk: '#2b2320', line: '#ddd0c6',
    serif: true, headWeight: 300, centered: true, radius: { button: '0', picture: '0', card: '0', field: '0' },
  },
}

export const nextLook = (look: LookId): LookId => LOOKS[(LOOKS.indexOf(look) + 1) % LOOKS.length]

const HEX = /^#[0-9a-f]{6}$/i
const rgb = (hex: string): [number, number, number] => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as [number, number, number]
const toHex = (c: readonly number[]) => `#${c.map((v) => Math.round(Math.min(255, Math.max(0, v))).toString(16).padStart(2, '0')).join('')}`
function luminance(hex: string): number {
  const [r, g, b] = rgb(hex).map((v) => {
    const s = v / 255
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}
export function contrast(a: string, b: string): number {
  const [x, y] = [luminance(a), luminance(b)].sort((m, n) => n - m)
  return (x + 0.05) / (y + 0.05)
}

/** The first of their photos' colors strong enough to be a page's main one, dark enough for white to read on; null when none is. */
export function accentFrom(colors: ReadonlyArray<string | null>): string | null {
  for (const color of colors) {
    if (!color || !HEX.test(color)) continue
    let c: number[] = rgb(color)
    const max = Math.max(...c)
    if (max < 40 || (max - Math.min(...c)) / max < 0.28) continue
    for (let i = 0; i < 24 && contrast(toHex(c), '#ffffff') < 6.5; i++) c = c.map((v) => v * 0.92)
    return toHex(c)
  }
  return null
}

/** A look in the site's own color. The dark look keeps its own: a photo's color doesn't read on it. */
export function lookOf(id: LookId, accent: string | null): Look {
  const look = LOOK_STYLES[id]
  if (!accent || !HEX.test(accent) || id === 'harbor' || contrast(accent, look.bg) < 4.5) return look
  return { ...look, main: accent, ...(id === 'garden' ? { heading: accent } : {}) }
}
