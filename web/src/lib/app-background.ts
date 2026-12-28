/**
 * App background preference for Native Intelligence.
 *
 * The dashboard shell can paint a photo behind the header + chat strip (see
 * `dashboard-shell.tsx`). The default is no photo: plain in the wide layout,
 * the live sky in the floating one (backgroundSlot). The user can upload their own image(s) — persisted in localStorage
 * and reflected onto `<html data-app-bg="...">` so plain CSS in the shell can
 * react to it without threading React state through the tree.
 *
 * The `custom` option is backed by `custom-background.ts`, which stores the
 * uploaded image(s) as data URLs in localStorage and exposes them to the shell
 * as CSS variables. Adding a built-in photo option = add an entry to
 * `backgrounds` with matching `light`/`dark` image paths in /public, plus a CSS
 * rule in tailwind.css keyed on `[data-app-bg='<id>']`. The early-apply script
 * in `theme-script.tsx` reads the same key, so new options need no changes there.
 */

import { getCustomBackground } from './custom-background'
import { desktopOS } from './platform'
import { getAppLayout } from './app-layout'

export interface BackgroundDefinition {
  id: string
  name: string
  description: string
  /**
   * How the option gets its image:
   * - `{ light, dark }` — fixed asset paths in /public (built-in photos).
   * - `null` — no photo (flat surface).
   * - `'custom'` — user-uploaded images, read from CSS vars (see custom-background.ts).
   * - `'sky'` — the live sky (components/sky): time of day and weather where you are.
   * - `'window'` — no image: the desktop window itself turns see-through
   *   (Glass, window-backdrop.ts), so the page floats over the desktop.
   */
  images: { light: string; dark: string } | null | 'custom' | 'sky' | 'window'
  /** Only offered (and only honoured) inside the Mac app: the Windows app
   *  can't make its window see-through. */
  desktopOnly?: boolean
}

/** The id of the user-uploaded background option. */
export const CUSTOM_BACKGROUND_ID = 'custom'

/** The id of the live sky (components/sky/sky-canvas.tsx). */
export const SKY_BACKGROUND_ID = 'sky'

/** See-through window: macOS frosted glass behind the page, its strength on
 * the Opacity slider (window-backdrop.ts). Desktop only. */
export const GLASS_BACKGROUND_ID = 'glass'

/** Whether `id` is Glass, the background that makes the desktop window see-through. */
export function isGlassBackground(id: string | null | undefined): boolean {
  return id === GLASS_BACKGROUND_ID
}

export const backgrounds: BackgroundDefinition[] = [
  {
    id: SKY_BACKGROUND_ID,
    name: 'Sky',
    description: 'The sky where you are: time of day and live weather',
    images: 'sky',
  },
  {
    id: GLASS_BACKGROUND_ID,
    name: 'Glass',
    description: 'See through the window to what’s behind it',
    images: 'window',
    desktopOnly: true,
  },
  {
    id: 'none',
    name: 'None',
    description: 'Flat solid surface',
    images: null,
  },
  {
    id: CUSTOM_BACKGROUND_ID,
    name: 'Custom',
    description: 'Upload your own',
    images: 'custom',
  },
]

/** The options this platform can show: Glass only in the Mac app. */
export function availableBackgrounds(desktop: boolean = desktopOS() === 'macos'): BackgroundDefinition[] {
  return desktop ? backgrounds : backgrounds.filter((b) => !b.desktopOnly)
}

/** A known id this platform can honour (Glass only in the Mac app). */
function isUsableBackground(id: string): boolean {
  const bg = getBackgroundById(id)
  return !!bg && (!bg.desktopOnly || desktopOS() === 'macos')
}

export const BACKGROUND_STORAGE_KEY = 'ni-app-background'

/** The floating layout's, when nothing is stored yet. A stale stored id from a removed
 * option (e.g. the old built-in 'photo') fails `getBackgroundById` and falls
 * back here too. */
export const DEFAULT_BACKGROUND_ID = SKY_BACKGROUND_ID

/**
 * The wide layout (lib/app-layout.ts), the app's default, keeps a background
 * of its own: picking one there never changes the floating layout's. Until one
 * is picked it has the floating layout's pick, which people made before the
 * wide layout was the default; with neither it is plain. The Sky, the floating
 * layout's default, was never stored, so only a pick made since then counts.
 */
export const WIDE_BACKGROUND_STORAGE_KEY = 'ni-app-background-wide'
export const WIDE_DEFAULT_BACKGROUND_ID = 'none'

/** Where the layout on screen keeps its background, where it looks for one, and what it has when nothing is stored. */
function backgroundSlot(): { key: string; read: string[]; fallback: string } {
  return getAppLayout() === 'wide'
    ? { key: WIDE_BACKGROUND_STORAGE_KEY, read: [WIDE_BACKGROUND_STORAGE_KEY, BACKGROUND_STORAGE_KEY], fallback: WIDE_DEFAULT_BACKGROUND_ID }
    : { key: BACKGROUND_STORAGE_KEY, read: [BACKGROUND_STORAGE_KEY], fallback: DEFAULT_BACKGROUND_ID }
}

export function getBackgroundById(id: string): BackgroundDefinition | undefined {
  return backgrounds.find((b) => b.id === id)
}

export function getStoredBackgroundId(): string {
  if (typeof window === 'undefined') return DEFAULT_BACKGROUND_ID
  const { read, fallback } = backgroundSlot()
  const stored = read.map((key) => localStorage.getItem(key)).find(Boolean)
  return stored && isUsableBackground(stored) ? stored : fallback
}

/** The stored background on screen, storing nothing: after the layout changed. */
export function showStoredBackground(): string {
  const id = getStoredBackgroundId()
  document.documentElement.setAttribute('data-app-bg', id)
  return id
}

/**
 * Apply a background the person picked: reflect it onto `<html data-app-bg>`
 * and persist it, the default too (a pick of it is a pick).
 * The shell's CSS keys off the attribute, so this is all that's needed.
 */
export function applyBackground(id: string) {
  const { key, fallback } = backgroundSlot()
  const bg = isUsableBackground(id) ? id : fallback
  document.documentElement.setAttribute('data-app-bg', bg)
  localStorage.setItem(key, bg)
}

/**
 * If the active background is `custom` but the user has cleared BOTH uploaded
 * images, fall back to the default so the shell doesn't render an empty custom
 * option. Returns the id that ended up active. Call after clearing an image.
 */
export function reconcileCustomBackground(): string {
  if (typeof window === 'undefined') return DEFAULT_BACKGROUND_ID
  const current = getStoredBackgroundId()
  if (current !== CUSTOM_BACKGROUND_ID) return current
  const hasAny =
    getCustomBackground('light') !== null || getCustomBackground('dark') !== null
  if (!hasAny) {
    // Both layouts share the images: neither keeps a pick of them.
    for (const key of [BACKGROUND_STORAGE_KEY, WIDE_BACKGROUND_STORAGE_KEY]) {
      if (localStorage.getItem(key) === CUSTOM_BACKGROUND_ID) localStorage.removeItem(key)
    }
    return showStoredBackground()
  }
  return current
}
