/**
 * A work run waiting for the person's computer (models-and-jobs phase 4;
 * ai_job_wait rows with subject_kind 'agent_run', started by
 * src/lib/agent-run/work-run-local-route.ts). The same wait as a coding
 * session's (waits.ts), with the run as what waits:
 *   - the run stays `queued` in agent_run and holds no slot (its dispatch
 *     ended when the wait began);
 *   - back: the wait reads 'ran' and the run is dispatched again
 *     (`work/run.requested`, `after_wait`), which sends it to the computer;
 *   - out: the rule's `then`: fall back (stamped fell back from 'local', then
 *     dispatched on our models) or skip (settled failed, with the reason);
 *   - Cancel: settled canceled; Run now: dispatched on our models at once.
 * Every change is one conditional write from 'waiting' (moveWait), so the
 * computer, the Inngest run and a click race cleanly.
 *
 * The dispatch is SENT before the wait is marked (C4): a send that fails
 * leaves the wait 'waiting', so the Inngest step's retry (or the person's
 * next click) sends it again, and the event id (the wait's) makes the sends
 * one dispatch. A run that was cancelled or reaped meanwhile is labelled so
 * ('cancelled', with why), never 'ran'. A fall back is stamped from the
 * engine the job was set to when it began waiting (C13; 'local' when the
 * wait doesn't say).
 */
import { NEEDS_SEAT_CODE, NEEDS_SEAT_MESSAGE } from '@/lib/billing/free-account'
import { onFreeAccount } from '@/lib/billing/free-account.server'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { SendEvent } from '@/lib/local-agent/presence'
import { readDeviceModel } from '@/lib/local-agent/local-model-calls'
import { settleQueuedRun, stampRunModelPlace } from '@/lib/agent-run/work-run-local-route'
import { isJobKey, jobDefinition } from './catalog'
import { waitWords } from './offline'
import { announceWaitResolved, moveWait, waitEndFor, type AiJobWaitRow, type WaitActionResult } from './waits'
import type { JobEngine } from './catalog'
import type { AiJobWaitItem, AiJobWaitStatus } from './wait-types'

type Svc = SupabaseClient

type RunRow = { id: string; status: string; workspace_id: string }

async function sendWithInngest(event: { name: string; id?: string; data: Record<string, unknown> }): Promise<unknown> {
  const { inngest } = await import('@/lib/inngest/client')
  return inngest.send(event)
}

async function loadRun(svc: Svc, wait: AiJobWaitRow): Promise<RunRow | null> {
  const { data, error } = await svc
    .from('agent_run')
    .select('id, status, workspace_id')
    .eq('id', wait.subject_id)
    .eq('triggered_by', wait.user_id)
    .maybeSingle()
  if (error) throw new Error(`run read failed: ${error.message}`)
  return (data as RunRow | null) ?? null
}

/** Dispatch the waiting run again, once per wait (the event id is the wait's). */
async function redispatch(run: RunRow, waitId: string, send: SendEvent | undefined): Promise<void> {
  await (send ?? sendWithInngest)({
    name: 'work/run.requested',
    id: `work-run-after-wait:${waitId}`,
    data: { agent_run_id: run.id, workspace_id: run.workspace_id, after_wait: true },
  })
}

/** The engine a run that falls back from this wait is stamped with (C13). Pure. */
export function fellBackEngineOf(wait: Pick<AiJobWaitRow, 'engine'>): JobEngine {
  return wait.engine ?? 'local'
}

/** A run that moved on without its wait: 'ran' when it is going, 'cancelled' (with why) when it was stopped. */
async function endWaitForRun(svc: Svc, wait: AiJobWaitRow, run: RunRow | null, userId?: string): Promise<AiJobWaitStatus> {
  const end = waitEndFor(run?.status)
  await moveWait(svc, { waitId: wait.id, ...(userId ? { userId } : {}), from: 'waiting', to: end.status, reason: end.reason })
  return end.status
}

/** What the run's page says when the wait ran out and the rule skips. Pure. */
export function runWaitOverReason(wait: Pick<AiJobWaitRow, 'started_at' | 'expires_at'>, computer: string): string {
  const minutes = Math.round((Date.parse(wait.expires_at) - Date.parse(wait.started_at)) / 60_000)
  return `${computer.trim() || 'your computer'} didn’t connect within ${waitWords(minutes)}, so this run was skipped`
}

/** checkWaitNow for a run: over when the run isn't queued any more, or the computer is online now (then it is dispatched). */
export async function checkRunWaitNow(svc: Svc, wait: AiJobWaitRow, deps: { send?: SendEvent; now?: number } = {}): Promise<'open' | 'done'> {
  const run = await loadRun(svc, wait)
  if (!run || run.status !== 'queued') {
    await endWaitForRun(svc, wait, run)
    return 'done'
  }
  const device = await readDeviceModel(svc, wait.user_id, wait.device_id, deps.now).catch(() => null)
  if (device?.online) {
    await redispatch(run, wait.id, deps.send)
    await moveWait(svc, { waitId: wait.id, from: 'waiting', to: 'ran', reason: 'computer_online' })
    return 'done'
  }
  return 'open'
}

/** finishWait for a run (see the file header). */
export async function finishRunWait(svc: Svc, wait: AiJobWaitRow, cameOnline: boolean, deps: { send?: SendEvent; now?: number } = {}): Promise<AiJobWaitStatus | 'gone'> {
  const run = await loadRun(svc, wait)
  if (!run || run.status !== 'queued') return endWaitForRun(svc, wait, run)
  const ref = { agentRunId: run.id, workspaceId: run.workspace_id }
  // C3: at the wait's end, is the computer back after all (its wake-up sent
  // before this run listened)? Then it takes the job, not the rule.
  const back = cameOnline || (await readDeviceModel(svc, wait.user_id, wait.device_id, deps.now).catch(() => null))?.online === true
  if (back) {
    await redispatch(run, wait.id, deps.send)
    if (!(await moveWait(svc, { waitId: wait.id, from: 'waiting', to: 'ran', reason: 'computer_online' }))) return 'gone'
    return 'ran'
  }
  if (wait.then_action === 'fallback') {
    await stampRunModelPlace(svc, ref, { fellBackFrom: fellBackEngineOf(wait) })
    await redispatch(run, wait.id, deps.send)
    if (!(await moveWait(svc, { waitId: wait.id, from: 'waiting', to: 'fell_back', reason: 'wait_over' }))) return 'gone'
    return 'fell_back'
  }
  if (!(await moveWait(svc, { waitId: wait.id, from: 'waiting', to: 'skipped', reason: 'wait_over' }))) return 'gone'
  const device = await readDeviceModel(svc, wait.user_id, wait.device_id).catch(() => null)
  await settleQueuedRun(svc, ref, { status: 'failed', reason: runWaitOverReason(wait, device?.name ?? '') })
  return 'skipped'
}

/** Cancel: the wait ends and the run is settled canceled. */
export async function cancelRunWait(svc: Svc, wait: AiJobWaitRow, userId: string, deps: { send?: SendEvent } = {}): Promise<WaitActionResult> {
  const run = await loadRun(svc, wait)
  const claimed = await moveWait(svc, { waitId: wait.id, userId, from: 'waiting', to: 'cancelled', reason: 'cancelled_by_person' })
  if (!claimed) return { ok: false, status: 409, code: 'NOT_WAITING', message: 'It isn’t waiting any more.' }
  if (run && run.status === 'queued') {
    await settleQueuedRun(svc, { agentRunId: run.id, workspaceId: run.workspace_id }, { status: 'canceled', reason: 'you cancelled it while it waited for your computer' })
  }
  await announceWaitResolved(wait.id, deps)
  return { ok: true, wait: claimed }
}

/** Run now: on our models at once (the person's click is the yes), recorded as fallen back from the computer. */
export async function runRunWaitNow(svc: Svc, wait: AiJobWaitRow, userId: string, deps: { send?: SendEvent } = {}): Promise<WaitActionResult & { agentRunId?: string | null }> {
  if (await onFreeAccount(userId)) return { ok: false, status: 403, code: NEEDS_SEAT_CODE, message: NEEDS_SEAT_MESSAGE }
  const run = await loadRun(svc, wait)
  if (!run || run.status !== 'queued') {
    const ended = await endWaitForRun(svc, wait, run, userId)
    if (ended === 'cancelled') return { ok: false, status: 409, code: 'NOT_WAITING', message: 'It isn’t waiting any more.' }
    return { ok: false, status: 409, code: 'COMPUTER_TOOK_IT', message: 'It already started.' }
  }
  const claimed = await moveWait(svc, { waitId: wait.id, userId, from: 'waiting', to: 'fell_back', reason: 'run_now' })
  if (!claimed) return { ok: false, status: 409, code: 'NOT_WAITING', message: 'It isn’t waiting any more.' }
  const ref = { agentRunId: run.id, workspaceId: run.workspace_id }
  await stampRunModelPlace(svc, ref, { fellBackFrom: fellBackEngineOf(wait) })
  try {
    await redispatch(run, wait.id, deps.send)
  } catch (err) {
    // C4: not sent, so not run: the wait goes back to waiting (its Inngest
    // run still sleeps) and the click can be tried again.
    await stampRunModelPlace(svc, ref, { fellBackFrom: null })
    await moveWait(svc, { waitId: wait.id, userId, from: 'fell_back', to: 'waiting', reason: null })
    throw err
  }
  await announceWaitResolved(wait.id, deps)
  return { ok: true, wait: claimed, agentRunId: run.id }
}

/** The Activity tab's rows for runs that wait (still queued; one that isn't is settled 'ran' and left out). */
export async function runWaitItems(svc: Svc, userId: string, waits: readonly AiJobWaitRow[]): Promise<AiJobWaitItem[]> {
  if (waits.length === 0) return []
  const { data, error } = await svc.from('agent_run').select('id, status').eq('triggered_by', userId).in('id', waits.map((w) => w.subject_id))
  if (error) throw new Error(`runs read failed: ${error.message}`)
  const status = new Map(((data ?? []) as Array<{ id: string; status: string }>).map((r) => [r.id, r.status]))
  const out: AiJobWaitItem[] = []
  for (const w of waits) {
    if (status.get(w.subject_id) !== 'queued') {
      const end = waitEndFor(status.get(w.subject_id))
      await moveWait(svc, { waitId: w.id, userId, from: 'waiting', to: end.status, reason: end.reason })
      continue
    }
    if (!isJobKey(w.job_key)) continue
    const device = await readDeviceModel(svc, userId, w.device_id).catch(() => null)
    out.push({
      id: w.id,
      jobKey: w.job_key,
      jobLabel: jobDefinition(w.job_key).label,
      label: w.label,
      deviceName: device?.name ?? '',
      since: w.started_at,
      until: w.expires_at,
      then: w.then_action,
      canRunNow: true,
    })
  }
  return out
}
