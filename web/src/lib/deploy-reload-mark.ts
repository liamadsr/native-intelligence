/**
 * One reload after a roll-out, not two.
 *
 * Two things reload a window when the server runs a newer build: lib/deploy-reload.ts
 * (every surface, once idle) and the desktop's cache-buster
 * (components/desktop/cache-buster-script.tsx, inline, at the start of a load).
 * They used to know nothing of each other: the first reloaded the window, and the
 * page it brought at once reloaded again, cancelling that page's scripts halfway
 * (seen on 2026-12-28 in a covered desktop window, which stayed black).
 *
 * So whichever comes first leaves a mark in sessionStorage (this window's own,
 * kept across its reloads), and the other stays out while the mark is fresh. The
 * mark lapses after {@link DEPLOY_RELOAD_MARK_MS}, so a reload that failed, or that
 * still landed on the old build while the roll-out was swapping, can be tried again.
 */
export const DEPLOY_RELOAD_MARK_KEY = 'ni:deploy-reload-mark'
export const DEPLOY_RELOAD_MARK_MS = 30_000

export interface DeployReloadMark {
  /** The server build the reload is for. */
  build: string
  /** When it was asked for (ms). */
  at: number
  /** The page that asked: its `performance.timeOrigin`. The same page still here = the reload is under way. */
  page: string
}

/** The mark while it is fresh; null when there is none, it lapsed, or it can't be read. */
export function readDeployReloadMark(now: number = Date.now()): DeployReloadMark | null {
  try {
    const mark = JSON.parse(window.sessionStorage.getItem(DEPLOY_RELOAD_MARK_KEY) ?? 'null') as DeployReloadMark | null
    if (!mark || typeof mark.build !== 'string' || typeof mark.at !== 'number') return null
    const age = now - mark.at
    // A mark from the future (the clock was set back) would never lapse: none.
    return age >= 0 && age < DEPLOY_RELOAD_MARK_MS ? mark : null
  } catch {
    return null
  }
}

/** Leave the mark. Throws where sessionStorage can't be written. */
export function writeDeployReloadMark(mark: DeployReloadMark): void {
  window.sessionStorage.setItem(DEPLOY_RELOAD_MARK_KEY, JSON.stringify(mark))
}
