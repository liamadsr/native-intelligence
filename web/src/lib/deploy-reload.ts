/**
 * New deploy → reload when idle, for every web surface (the main window on web
 * and desktop, the HUD windows, the bots overlay).
 *
 * A window that stays open across a deploy keeps running its old bundle against
 * the new server. Mostly that is harmless, but not when the client and server
 * speak a versioned protocol: an eve bump that raises the message stream
 * version makes the old eve client throw "Unsupported message stream version"
 * on every send, AFTER the POST was accepted, so the turn runs and bills behind
 * an error. So a stale window reloads itself as soon as nothing would be lost.
 *
 * FLAT COST, NO TIMERS. Nothing polls:
 *   - every same-origin `/api/` response carries the deployment's build id in
 *     `x-ni-build` (next.config.mjs headers), which the existing fetch patch
 *     hands to {@link noteServerBuild} (lib/workspace-fetch.ts) for free;
 *   - on `visibilitychange` (to visible) and `focus`, a window that has not
 *     heard from the server for {@link RECHECK_AFTER_MS} asks `/api/version`
 *     once, so an idle window still notices on return.
 *
 * RELOAD ONLY WHEN IDLE. Surfaces register blockers (a reply streaming, an
 * unsent composer draft, a live recording, an occupied overlay) with
 * {@link registerReloadBlocker}; a stale window reloads at the first check with
 * none busy: when the new build is seen, on visibility / focus, and whenever a
 * blocker tells it it went idle ({@link reloadIfIdle}). The chat thread itself
 * is written to storage on pagehide (tabs/tab-context.tsx), so a reload keeps it.
 *
 * ONE RELOAD AT A TIME. The desktop's cache-buster reloads after a roll-out too;
 * whichever comes first marks it and the other stays out (lib/deploy-reload-mark.ts).
 *
 * A FEW TIMES PER BUILD AT MOST. Once the mark has lapsed, a window still on the old
 * build (the reload failed, or landed on the old build mid-swap) may try again,
 * {@link MAX_RELOADS_PER_BUILD} times in all for a given server build
 * (sessionStorage), so a server still handing out the old bundle can never loop it.
 *
 * {@link reloadForStaleStream} is the backstop: the eve transports call it with
 * any stream error, and an unsupported-stream-version error reloads at once
 * instead of surfacing (the page shows the thread as stored on reload).
 */
import { clientBuildId } from './build-id'
import { readDeployReloadMark, writeDeployReloadMark } from './deploy-reload-mark'

/** The response header a deployment stamps with its build id (next.config.mjs). */
export const BUILD_HEADER = 'x-ni-build'
/** Where a window notes the server build it last reloaded for (survives the reload). */
export const RELOADED_FOR_KEY = 'ni:deploy-reloaded-for'
/** How many times it has reloaded for that build. */
export const RELOAD_TRIES_KEY = 'ni:deploy-reload-tries'
export const MAX_RELOADS_PER_BUILD = 3
/** A window back in view re-asks the server only if it has not heard from it for this long. */
export const RECHECK_AFTER_MS = 60_000

const BUILD_ID = /^[\w.-]{1,100}$/

type Blocker = () => boolean
const blockers = new Set<Blocker>()
let staleFor: string | null = null
let lastHeardAt = 0
let installed = false
/** This page, as the mark names it (the inline cache-buster reads the same value). */
let page = pageId()
let testPages = 0

function pageId(): string {
  return typeof performance === 'undefined' ? '' : String(performance.timeOrigin)
}

/** For tests: a reload stand-in, and a reset of the module state (a new page). */
let doReload: () => void = () => window.location.reload()
export function __setReloadForTests(fn: () => void): void {
  doReload = fn
}
export function __resetDeployReloadForTests(): void {
  blockers.clear()
  staleFor = null
  lastHeardAt = 0
  page = `${pageId()}#${++testPages}`
}

/**
 * Register a busy check; while any returns true the window does not reload.
 * Read on demand (never polled). Returns the unregister function.
 */
export function registerReloadBlocker(isBusy: Blocker): () => void {
  blockers.add(isBusy)
  return () => {
    blockers.delete(isBusy)
  }
}

/** Whether this window is running an older build than the server's. */
export function isStaleBundle(): boolean {
  return staleFor !== null
}

/** The server build a response named (a Headers or a raw value). Mismatch → stale, and reload if idle. */
export function noteServerBuild(build: string | null | undefined, now: number = Date.now()): void {
  lastHeardAt = now
  const mine = clientBuildId()
  if (!mine || !build || !BUILD_ID.test(build) || build === mine) return
  staleFor = build
  reloadIfIdle()
}

/** Read the build header off a response (any status). */
export function noteResponseBuild(res: Pick<Response, 'headers'>): void {
  try {
    noteServerBuild(res.headers.get(BUILD_HEADER))
  } catch {
    /* a response without readable headers says nothing */
  }
}

/** Reload now if this window is stale and nothing registered is busy. */
export function reloadIfIdle(): boolean {
  if (!staleFor || typeof window === 'undefined') return false
  for (const isBusy of blockers) {
    try {
      if (isBusy()) return false
    } catch {
      return false // an unreadable blocker counts as busy
    }
  }
  return reloadFor(staleFor) === 'reloaded'
}

/**
 * The eve transports' backstop: an "Unsupported message stream version" error
 * means this bundle's eve client is older than the server's. Reload at once
 * (whatever is busy: every send would fail the same way) and return true so the
 * caller shows nothing; any other error returns false.
 */
export function reloadForStaleStream(err: unknown): boolean {
  if (!isUnsupportedStreamVersionError(err) || typeof window === 'undefined') return false
  // Once per server build: the version itself stands in when no build is known.
  const build = staleFor ?? `stream:${String((err as Error).message).match(/version: (\w+)/)?.[1] ?? 'unknown'}`
  return reloadFor(build, true) !== 'no'
}

/** eve's client throws `TypeError("Unsupported message stream version: N.")` (client/stream-version.js). */
export function isUnsupportedStreamVersionError(err: unknown): boolean {
  const message = err instanceof Error ? err.message : typeof err === 'string' ? err : ''
  return /Unsupported message stream version/.test(message)
}

/**
 * Reload for this server build, unless a reload is already under way from this
 * page ('under-way'), or one was just made for it or it had its tries ('no').
 * `urgent` is the stream backstop: once per build, without waiting out a reload the
 * cache-buster made.
 */
function reloadFor(build: string, urgent = false): 'reloaded' | 'under-way' | 'no' {
  const now = Date.now()
  const mark = readDeployReloadMark(now)
  if (mark?.page === page) return 'under-way'
  try {
    const store = window.sessionStorage
    const tries = store.getItem(RELOADED_FOR_KEY) === build ? Number(store.getItem(RELOAD_TRIES_KEY)) || 1 : 0
    if (tries >= MAX_RELOADS_PER_BUILD) return 'no'
    // Urgent interrupts whatever is busy, so it goes once and never as a retry.
    if (urgent ? tries > 0 : mark?.build === build) return 'no'
    store.setItem(RELOADED_FOR_KEY, build)
    store.setItem(RELOAD_TRIES_KEY, String(tries + 1))
    if (store.getItem(RELOADED_FOR_KEY) !== build) return 'no'
    writeDeployReloadMark({ build, at: now, page })
  } catch {
    return 'no' // can't note it, so it could loop: never reload
  }
  doReload()
  return 'reloaded'
}

/**
 * Install the visibility / focus checks once per window. Called by the fetch
 * patch (every surface that loads lib/workspace-fetch.ts gets it).
 */
export function installDeployReload(): void {
  if (installed || typeof window === 'undefined' || typeof document === 'undefined') return
  installed = true
  const onReturn = () => {
    if (document.visibilityState === 'hidden') {
      // Out of sight is the best moment: nobody is looking at what reloads.
      reloadIfIdle()
      return
    }
    if (reloadIfIdle()) return
    if (staleFor || !clientBuildId() || Date.now() - lastHeardAt < RECHECK_AFTER_MS) return
    lastHeardAt = Date.now()
    void fetch('/api/version', { cache: 'no-store' })
      .then(async (res) => {
        noteResponseBuild(res)
        if (staleFor) return
        const body = (await res.json().catch(() => null)) as { buildId?: unknown } | null
        if (typeof body?.buildId === 'string') noteServerBuild(body.buildId)
      })
      .catch(() => {})
  }
  document.addEventListener('visibilitychange', onReturn)
  window.addEventListener('focus', onReturn)
}
