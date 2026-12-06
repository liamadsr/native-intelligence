/**
 * Coding on a computer, when the computer isn't available
 * (docs/plans/models-and-jobs.md §4, phase 3): the three starts (a person's
 * in chat or the Code tab, an action's Start, a loop's step) ask the ONE
 * decision (src/lib/ai/jobs/offline.ts decideUnavailable) with the person's
 * saved rule for `computer_coding`, and act on it here.
 *
 * With nothing saved it is today's behaviour, exactly: a person's start
 * waits 6 hours then expires; an action's Start is refused and a loop's step
 * skipped while the computer is offline; a full computer or a busy folder
 * refuses or skips. The only addition is that a person's wait is listed
 * ("Waiting for a computer") and woken by the computer's return.
 *
 * A fall back never moves code to a cloud sandbox on its own: coding's
 * fallback needs the person's yes (catalog `fallbackNeedsYes`), so it is
 * offered (the chat's cloud_fallback note, the Activity tab's Run now),
 * never started here.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { decideUnavailable, waitWords, type JobOrigin, type UnavailableDecision, type UnavailableReason } from '@/lib/ai/jobs/offline'
import { readSavedJobRule, ruleWaitTtlMs, startJobWait, waitLabel } from '@/lib/ai/jobs/waits'
import type { JobRule } from '@/lib/ai/jobs/catalog'
import type { SendEvent } from './presence'
import { endQueuedSession, type SessionRow } from './store'

type Svc = SupabaseClient

export const COMPUTER_JOB = 'computer_coding' as const

export interface ComputerRuleDeps {
  /** The person's saved rule (readSavedJobRule); injectable for tests. */
  savedRule?: (svc: Svc, userId: string) => Promise<JobRule | null>
  send?: SendEvent
}

/** The decision for one start, with the person's saved rule read once (null when the read fails: the default applies). */
export async function decideForComputer(
  svc: Svc,
  args: { userId: string; origin: JobOrigin; reason: UnavailableReason },
  deps: ComputerRuleDeps = {},
): Promise<UnavailableDecision> {
  const saved = await (deps.savedRule ?? ((s: Svc, u: string) => readSavedJobRule(s, u, COMPUTER_JOB)))(svc, args.userId).catch(() => null)
  return decideUnavailable({ job: COMPUTER_JOB, origin: args.origin, reason: args.reason, saved })
}

/**
 * How long a new session may wait for its computer under the decision: only
 * a SAVED wait changes it (the wait and a margin); otherwise undefined, so
 * createSession keeps each start's own queue life (today's).
 */
export function queuedTtlFor(decision: UnavailableDecision): number | undefined {
  return decision.kind === 'wait' && decision.source === 'setting' ? ruleWaitTtlMs(decision.waitMinutes) : undefined
}

/** What became of a person's start whose computer is offline. */
export type OfflineOutcome =
  | { kind: 'waiting'; waitMinutes: number; then: 'fallback' | 'skip'; waitId: string | null }
  | { kind: 'fallback_offered'; session: SessionRow | null }
  | { kind: 'skipped'; session: SessionRow | null }

/** The ledger's words for a start that didn't wait (the chat shows them). Pure. */
export function notQueuedReason(kind: 'fallback' | 'skip'): string {
  return kind === 'skip'
    ? 'your computer is offline, and your rule for coding on a computer is to skip the run then'
    : 'your computer is offline, and your rule for coding on a computer is not to wait for it. It can run in the cloud instead: ask for it in the chat, or start it in a cloud environment'
}

/**
 * A person's new start, queued while its computer is offline: wait (recorded,
 * woken by the computer's return), or end it now as the rule says (skipped,
 * or the cloud offered). Never throws for the wait's record (the session's
 * own expiry still ends it).
 */
export async function applyPersonOffline(
  svc: Svc,
  args: { userId: string; workspaceId: string; session: SessionRow; request: string; decision: UnavailableDecision },
  deps: ComputerRuleDeps = {},
): Promise<OfflineOutcome> {
  const d = args.decision
  if (d.kind === 'wait') {
    const waitId = await startJobWait(
      svc,
      {
        userId: args.userId,
        workspaceId: args.workspaceId,
        jobKey: COMPUTER_JOB,
        deviceId: args.session.deviceId,
        subjectKind: 'local_agent_session',
        subjectId: args.session.id,
        label: waitLabel(args.request),
        waitMinutes: d.waitMinutes,
        then: d.then,
      },
      deps.send ? { send: deps.send } : {},
    )
    return { kind: 'waiting', waitMinutes: d.waitMinutes, then: d.then, waitId }
  }
  const ended = await endQueuedSession(svc, { userId: args.userId, sessionId: args.session.id, status: 'expired', reason: notQueuedReason(d.kind) })
  return d.kind === 'skip' ? { kind: 'skipped', session: ended } : { kind: 'fallback_offered', session: ended }
}

/** "waits up to 6 hours for it to come online, then expires" and the like. Pure. */
export function waitingWords(o: { waitMinutes: number; then: 'fallback' | 'skip' }): string {
  return `waits up to ${waitWords(o.waitMinutes)} for it to come online, then ${o.then === 'skip' ? 'expires' : 'ends and the cloud is offered instead'}`
}
