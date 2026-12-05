/**
 * This device's place for the sky's weather, in Automatic (weather-place.ts):
 * its ~11 km cell, asked for once and kept ON THE DEVICE only.
 *
 * Where the position comes from:
 *  - the Mac app: Location Services through the `sky_location` command
 *    (desktop commands/location.rs), rounded in native code. The web view's
 *    own navigator.geolocation is always refused there (WKWebView asks a
 *    delegate wry doesn't implement). A Mac app without the command (older
 *    build), or with one that crashes (MAC_BUILDS_WITHOUT_SAFE_LOCATION), has
 *    no device location: the time zone stands.
 *  - a browser, and the Windows app (WebView2): navigator.geolocation, behind
 *    the standard permission prompt, rounded here the moment it arrives.
 *
 * Never a prompt out of nowhere: `ask: false` (the feed's launch and
 * comeback refreshes) only reads a position the person already allowed (the
 * Permissions API says `granted`, or the Mac says authorized); otherwise it
 * reports the state and asks nothing. `ask: true` is the person pressing
 * "Use my location" (conditions line, Settings).
 *
 * Kept: `{ lat, lon, at, tz }` in localStorage, one decimal each. Used while
 * under a week old, refreshed silently once over three hours old (when the
 * app comes back to the foreground), and dropped when the time zone changes
 * (the person travelled: the old cell would be the wrong city). Only the cell
 * goes to the server, with the weather request; it is never stored there.
 *
 * A denial is remembered (DENIED_KEY), so the quiet "Use my location" offer
 * goes away; a later grant clears it.
 */

import { desktopOS, isDesktopApp } from '@/lib/platform'
import { roundCoord } from './location'

export const DEVICE_CELL_KEY = 'ni.sky.deviceCell.v1'
export const DEVICE_DENIED_KEY = 'ni.sky.deviceLocationDenied.v1'

/** Refresh the cell (silently, when allowed) once it's this old. */
export const DEVICE_CELL_REFRESH_MS = 3 * 60 * 60_000
/** Use a cell at most this old; past it, the time zone again until a refresh. */
export const DEVICE_CELL_MAX_AGE_MS = 7 * 24 * 60 * 60_000

export interface DeviceCell {
  lat: number
  lon: number
  /** When the position was taken (ms since the epoch). */
  at: number
  /** The browser's IANA time zone then: a different one now means the person moved. */
  tz: string
}

export type DeviceLocationStatus =
  /** A position (rounded), now saved. */
  | 'granted'
  /** Not asked yet: the offer can ask. */
  | 'prompt'
  /** Refused, or Location Services off. */
  | 'denied'
  /** Allowed, but no position came (timeout, no fix). */
  | 'unavailable'
  /** No way to ask here (no geolocation, an older Mac app). */
  | 'unsupported'

export function currentTimeZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone ?? ''
  } catch {
    return ''
  }
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
const inRange = (v: unknown, limit: number): v is number => typeof v === 'number' && Number.isFinite(v) && Math.abs(v) <= limit

/**
 * The saved cell if it's usable: valid, under DEVICE_CELL_MAX_AGE_MS old (and
 * not from the future), from this same time zone. Null otherwise; never throws.
 */
export function loadDeviceCell(now: number = Date.now(), tz: string = currentTimeZone()): DeviceCell | null {
  let text: string | null = null
  try {
    text = window.localStorage.getItem(DEVICE_CELL_KEY)
  } catch {
    return null
  }
  if (!text) return null
  let v: unknown
  try {
    v = JSON.parse(text)
  } catch {
    return null
  }
  if (!isRecord(v) || !inRange(v.lat, 90) || !inRange(v.lon, 180) || typeof v.at !== 'number' || typeof v.tz !== 'string') return null
  const age = now - v.at
  if (!Number.isFinite(age) || age < -60 * 60_000 || age >= DEVICE_CELL_MAX_AGE_MS) return null
  if (v.tz !== tz) return null
  return { lat: roundCoord(v.lat), lon: roundCoord(v.lon), at: v.at, tz: v.tz }
}

/** Keep a position as its cell (rounded here, whatever it was). */
export function saveDeviceCell(lat: number, lon: number, now: number = Date.now(), tz: string = currentTimeZone()): DeviceCell {
  const cell: DeviceCell = { lat: roundCoord(lat), lon: roundCoord(lon), at: now, tz }
  try {
    window.localStorage.setItem(DEVICE_CELL_KEY, JSON.stringify(cell))
    window.localStorage.removeItem(DEVICE_DENIED_KEY)
  } catch {
    // Storage blocked: the cell still serves this session's request.
  }
  return cell
}

export function clearDeviceCell(): void {
  try {
    window.localStorage.removeItem(DEVICE_CELL_KEY)
  } catch {
    // Nothing to clear.
  }
}

export function wasDenied(): boolean {
  try {
    return window.localStorage.getItem(DEVICE_DENIED_KEY) === '1'
  } catch {
    return false
  }
}

function markDenied(): void {
  try {
    window.localStorage.setItem(DEVICE_DENIED_KEY, '1')
    window.localStorage.removeItem(DEVICE_CELL_KEY)
  } catch {
    // Storage blocked: the offer may come back next launch; asking again is harmless.
  }
}

/** Whether a saved cell is old enough to refresh (when allowed, silently). */
export function deviceCellNeedsRefresh(cell: DeviceCell | null, now: number = Date.now()): boolean {
  return !cell || now - cell.at >= DEVICE_CELL_REFRESH_MS
}

type Position = { lat: number; lon: number }
type Located = { status: DeviceLocationStatus; position: Position | null }

const MAC_STATUS: Record<string, DeviceLocationStatus> = {
  granted: 'granted',
  denied: 'denied',
  off: 'denied',
  'not-determined': 'prompt',
  unavailable: 'unavailable',
  not_applicable: 'unsupported',
}

/**
 * Mac builds whose `sky_location` crashes the app: 0.2.116's helper freed the
 * semaphore it waits on (fixed in the next build). The command is never called
 * on them: no device location, the time zone stands, and no "Use my location"
 * offer, as on a build older than the command.
 */
export const MAC_BUILDS_WITHOUT_SAFE_LOCATION: ReadonlySet<string> = new Set(['0.2.116'])

async function locateOnMac(ask: boolean): Promise<Located> {
  try {
    const { tauriBridge } = await import('@/lib/tauri-bridge')
    const version = await tauriBridge.appVersion().catch(() => null)
    if (typeof version === 'string' && MAC_BUILDS_WITHOUT_SAFE_LOCATION.has(version)) {
      return { status: 'unsupported', position: null }
    }
    const r = await tauriBridge.skyLocation(ask)
    const status = MAC_STATUS[r.status] ?? 'unavailable'
    if (status === 'granted' && inRange(r.lat, 90) && inRange(r.lon, 180)) {
      return { status, position: { lat: roundCoord(r.lat), lon: roundCoord(r.lon) } }
    }
    return { status: status === 'granted' ? 'unavailable' : status, position: null }
  } catch {
    // An older Mac app, without the command.
    return { status: 'unsupported', position: null }
  }
}

async function browserPermission(): Promise<'granted' | 'prompt' | 'denied' | null> {
  try {
    const p = await navigator.permissions?.query({ name: 'geolocation' as PermissionName })
    const s = p?.state
    return s === 'granted' || s === 'prompt' || s === 'denied' ? s : null
  } catch {
    return null
  }
}

async function locateInBrowser(ask: boolean): Promise<Located> {
  if (typeof navigator === 'undefined' || !navigator.geolocation) return { status: 'unsupported', position: null }
  const permission = await browserPermission()
  if (permission === 'denied') return { status: 'denied', position: null }
  // Without `ask`, only a position already allowed: never the prompt.
  if (!ask && permission !== 'granted') return { status: 'prompt', position: null }
  return new Promise<Located>((resolve) => {
    navigator.geolocation.getCurrentPosition(
      (pos) =>
        resolve({
          status: 'granted',
          // Rounded the moment it arrives: nothing finer is kept or sent.
          position: { lat: roundCoord(pos.coords.latitude), lon: roundCoord(pos.coords.longitude) },
        }),
      (err) => resolve({ status: err.code === 1 ? 'denied' : 'unavailable', position: null }),
      { enableHighAccuracy: false, maximumAge: 30 * 60_000, timeout: 20_000 },
    )
  })
}

/**
 * Ask the device where it is (see the file's note on `ask`), keep the cell on
 * a position, remember a denial. Never throws.
 */
export async function locateDevice(ask: boolean): Promise<{ status: DeviceLocationStatus; cell: DeviceCell | null }> {
  if (typeof window === 'undefined') return { status: 'unsupported', cell: null }
  const located = isDesktopApp() && desktopOS() === 'macos' ? await locateOnMac(ask) : await locateInBrowser(ask)
  if (located.position) return { status: 'granted', cell: saveDeviceCell(located.position.lat, located.position.lon) }
  if (located.status === 'denied') markDenied()
  return { status: located.status, cell: null }
}
