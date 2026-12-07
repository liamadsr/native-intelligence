/**
 * Condense a long meeting's transcript in parts on the person's own computer,
 * before the after-meeting pass reads the notes (local-transcript-fit.ts has
 * the rule; the live-agent route calls this for a batch signed to a computer
 * that doesn't fit).
 *
 * One `meeting_condense` utility call per part (eve's utility agent, so every
 * model call stays on eve), one after another: a computer answers one call at
 * a time. Each is pinned to the turn's own computer by passing its
 * `local-model/<computer>` slug as the model: runUtilityTask signs it into the
 * call's token as is (no job read, no fallback inside the call), the spec
 * serves it as the computer's model, and the local-model route bills it to the
 * meetings job (local-model-caller.ts utilityCaller, UTILITY_KIND_JOB).
 *
 * All parts share one budget (CONDENSE_TOTAL_MS): the route's own turn on the
 * computer then gets what is left of its wall, so the two never pass the
 * edge's 15 minutes. Any failure (a part fails, times out or comes back empty,
 * the computer goes away, the budget runs out) is `ok: false` with a reason:
 * the caller then runs the pass on our model with the whole transcript.
 *
 * A caller that goes away does not stop it: the pass is also started by the
 * server (the abandoned-capture finalizer), which stops waiting long before
 * the pass ends and reads its stamp later.
 */
import { runUtilityTask } from '@/lib/eve/utility/run-utility'
import { MEETING_CONDENSE_LOCAL_TIMEOUT_MS } from '@/lib/eve/utility/spec'
import { condensePartMessage, partWordLimit } from './local-transcript-fit'

/** The most condensing may take, all parts together. */
export const CONDENSE_TOTAL_MS = 6 * 60 * 1000
/** The least time a part's call is started with: less is a part that can't finish. */
export const MIN_PART_MS = 20_000

export type CondenseOutcome =
  | { ok: true; notes: string[]; ms: number }
  | { ok: false; reason: string; ms: number; partsDone: number }

export async function condenseTranscriptOnComputer(args: {
  parts: readonly string[]
  perPartTokens: number
  /** The turn's `local-model/<computer>` slug. */
  model: string
  workspaceId: string
  userId: string
  totalMs?: number
  now?: () => number
}): Promise<CondenseOutcome> {
  const now = args.now ?? Date.now
  const begun = now()
  const end = begun + (args.totalMs ?? CONDENSE_TOTAL_MS)
  const words = String(partWordLimit(args.perPartTokens))
  const count = args.parts.length
  const notes: string[] = []
  for (let i = 0; i < count; i++) {
    const left = end - now()
    if (left < MIN_PART_MS) {
      return { ok: false, reason: `condensing ran out of time after ${i} of ${count} parts`, ms: now() - begun, partsDone: i }
    }
    try {
      const result = await runUtilityTask({
        kind: 'meeting_condense',
        workspaceId: args.workspaceId,
        userId: args.userId,
        model: args.model,
        message: condensePartMessage(args.parts[i], i, count),
        params: { part: String(i + 1), parts: String(count), words },
        // What is left of the budget, at most the kind's own clock for one part.
        timeoutMs: Math.min(left, MEETING_CONDENSE_LOCAL_TIMEOUT_MS),
      })
      const text = result.text.trim()
      if (!text) return { ok: false, reason: `part ${i + 1} of ${count} came back empty`, ms: now() - begun, partsDone: i }
      // A small model may ignore the word limit: its notes are cut to the part's share (three characters a token,
      // as the fit is estimated), so one long part never sends the whole pass to our model.
      const most = Math.max(1, args.perPartTokens) * 3
      notes.push(text.length > most ? text.slice(0, most).trimEnd() : text)
    } catch (err) {
      const why = err instanceof Error ? err.message : String(err)
      return { ok: false, reason: `part ${i + 1} of ${count} failed: ${why}`, ms: now() - begun, partsDone: i }
    }
  }
  return { ok: true, notes, ms: now() - begun }
}
