/**
 * The calls this process is running right now: the person's own phone calls
 * and the meeting agent's meetings (src/app/api/calls/live/route.ts runs each
 * bridge in `after()`, for the whole call). One file per call in
 * LIVE_CALLS_DIR, made when the bridge starts and removed when it ends,
 * however it ends.
 *
 * Why files: a roll-out asks the old worker container how many calls it is
 * still holding (deploy/app/deploy.sh: `docker exec <id> ls`), so it can say
 * what it is waiting for, and nothing else in the stack has to listen for it.
 * Liam, 11-30: "go with the quick fix for meetings during deploys"
 * (docs/plans/agent-joins-meetings.md §9, option B): the call routes run in
 * the worker, which a roll-out lets finish its calls instead of cutting them.
 *
 * The files hold ids and kinds only, never a number or a word said. A file
 * left by a process that died is cleared when the container starts again
 * (deploy/app/entrypoint.sh).
 */
import { mkdir, readdir, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

/** Where the markers live (the container's /tmp; deploy.sh and entrypoint.sh name the same folder). */
export const LIVE_CALLS_DIR = '/tmp/ni-live-calls'

export type LiveCallKind = 'phone' | 'meeting' | 'customer'

export interface InFlightDeps {
  dir?: string
  now?: () => number
}

/** A file name from a session id: letters, digits, `_` and `-` only, so no id can reach outside the folder. Pure. */
export function markerName(sessionId: string): string {
  const safe = sessionId.replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 120)
  return safe || 'call'
}

/**
 * Run `work` (one call's bridge) with its marker in place: written first,
 * removed when the work settles, whether it resolved or threw. A marker that
 * can't be written never stops the call. Resolves or rejects as `work` does.
 */
export async function trackLiveCall<T>(sessionId: string, kind: LiveCallKind, work: () => Promise<T>, deps: InFlightDeps = {}): Promise<T> {
  const dir = deps.dir ?? LIVE_CALLS_DIR
  const file = join(dir, markerName(sessionId))
  try {
    await mkdir(dir, { recursive: true })
    await writeFile(file, JSON.stringify({ kind, startedAt: new Date((deps.now ?? Date.now)()).toISOString() }))
  } catch (err) {
    console.warn(`[live-calls] marker not written for session=${sessionId}: ${err instanceof Error ? err.message : String(err)}`)
  }
  try {
    return await work()
  } finally {
    await rm(file, { force: true }).catch(() => {})
  }
}

/** How many calls this process holds now (the markers in the folder). */
export async function liveCallCount(deps: Pick<InFlightDeps, 'dir'> = {}): Promise<number> {
  try {
    return (await readdir(deps.dir ?? LIVE_CALLS_DIR)).length
  } catch {
    return 0
  }
}
