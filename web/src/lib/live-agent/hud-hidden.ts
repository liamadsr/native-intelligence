/**
 * The live agent's panel put away for a call, the call still recording: the
 * HUD's hide button (components/live-hud/agent-hud-view.tsx) and the main
 * app's "Show live agent" (components/live-hud/show-live-agent-button.tsx).
 *
 * Kept by the window recording the call, for that capture alone: the next
 * call starts with the panel on screen. In sessionStorage, so a reload of the
 * window during the call keeps it as it was.
 *
 *   - desktop: hooks/use-agent-nudge-relay.ts hides and shows the HUD's
 *     window (its page, its history and the nudges stay), and leaves it alone
 *     meanwhile;
 *   - web: components/live-hud/web-hud.tsx draws no panel.
 *
 * Client-safe: no server imports.
 */
import { useSyncExternalStore } from 'react'

const STORAGE_KEY = 'ni-live-hud-hidden'

/** The capture whose panel is hidden; undefined until read. */
let hiddenFor: string | null | undefined
const listeners = new Set<() => void>()

function current(): string | null {
  if (hiddenFor === undefined) {
    if (typeof window === 'undefined') return null
    try {
      hiddenFor = window.sessionStorage.getItem(STORAGE_KEY)
    } catch {
      hiddenFor = null
    }
  }
  return hiddenFor
}

function set(captureId: string | null): void {
  if (current() === captureId) return
  hiddenFor = captureId
  try {
    if (captureId) window.sessionStorage.setItem(STORAGE_KEY, captureId)
    else window.sessionStorage.removeItem(STORAGE_KEY)
  } catch {
    // Storage refused: it lasts until the window reloads.
  }
  for (const listener of [...listeners]) listener()
}

export function hideLiveHud(captureId: string): void {
  set(captureId)
}

export function showLiveHud(captureId: string): void {
  if (current() === captureId) set(null)
}

export function liveHudHidden(captureId: string | null | undefined): boolean {
  return !!captureId && current() === captureId
}

export function subscribeLiveHudHidden(listener: () => void): () => void {
  listeners.add(listener)
  return () => void listeners.delete(listener)
}

/** Did the person hide the panel for this capture? */
export function useLiveHudHidden(captureId: string | null | undefined): boolean {
  return useSyncExternalStore(subscribeLiveHudHidden, () => liveHudHidden(captureId), () => false)
}

/** Tests only: forget what was read, as a reload does. */
export function __resetLiveHudHiddenForTests(): void {
  hiddenFor = undefined
}
