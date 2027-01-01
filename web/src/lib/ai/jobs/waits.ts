/**
 * Jobs waiting for one of the person's computers (docs/plans/models-and-jobs.md
 * §4, phase 3; migration 732, public.ai_job_wait). Server only.
 *
 * A wait is a row (what, which computer, since, until, what then) and one
 * Inngest run (src/lib/inngest/ai-job-wait.ts) that sleeps in
 * `step.waitForEvent('device/online')` until the computer comes back
 * (src/lib/local-agent/presence.ts) or the wait runs out. Nothing polls.
 *
 * Every change of a row is ONE conditional write from 'waiting' (or, to undo
 * a claim that lost to the computer, from the status it just took): a double
 * click, a computer that comes back at the same moment, and the Inngest run
 * all race on that write, and exactly one wins.
 *
 * Two kinds of thing wait: a queued local_agent_session (coding on a
 * computer), and a queued work run set to the model on the person's computer
 * (phase 4, subject 'agent_run': run-waits.ts, which each step below hands
 * such a wait to).
 *
 * Without migration 732 the table isn't there: nothing is recorded (the job
 * still waits as its rule says, by its session's own expiry), the list is
 * empty, and Run now / Cancel find nothing waiting.
 */
import type { NEEDS_SEAT_CODE } from '@/lib/billing/free-account'
import type { SupabaseClient } from '@supabase/supabase-js'
import { endQueuedSession, isOnline, RULE_WAIT_MARGIN_MS, SESSION_SELECT, type DbSession } from '@/lib/local-agent/store'
import type { SendEvent } from '@/lib/local-agent/presence'
import { isJobKey, jobDefinition, type JobEngine, type JobKey, type JobRule, type JobWaitThen } from './catalog'
import { waitWords } from './offline'
import { savedRuleOf } from './resolve'
import { localAgentEngine } from './usage'
import { AI_JOB_SETTING_TABLE, isMissingTableError, parseJobSettingRow, type JobSettingRow } from './store'
import type { AiJobWaitItem, AiJobWaitStatus, AiJobWaitSubject } from './wait-types'

type Svc = SupabaseClient

export const AI_JOB_WAIT_TABLE = 'ai_job_wait'
export const WAIT_STARTED_EVENT = 'ai-job/wait.started'
/** Sent when a wait ends some other way than its Inngest run (Run now, Cancel): stops that run (its cancelOn). */
export const WAIT_RESOLVED_EVENT = 'ai-job/wait.resolved'

export interface WaitStartedData {
  waitId: string
  userId: string
  deviceId: string
  expiresAt: string
}

export interface AiJobWaitRow {
  id: string
  user_id: string
  workspace_id: string | null
  job_key: string
  device_id: string
  subject_kind: AiJobWaitSubject
  subject_id: string
  label: string
  then_action: JobWaitThen
  /** The engine the job was set to when it began waiting (C13); null: not said. */
  engine: JobEngine | null
  started_at: string
  expires_at: string
  status: AiJobWaitStatus
  resolved_at: string | null
  reason: string | null
}

const WAIT_COLUMNS = 'id, user_id, workspace_id, job_key, device_id, subject_kind, subject_id, label, then_action, engine, started_at, expires_at, status, resolved_at, reason'

async function sendWithInngest(event: { name: string; id?: string; data: Record<string, unknown> }): Promise<unknown> {
  const { inngest } = await import('@/lib/inngest/client')
  return inngest.send(event)
}

/** A label for a wait: the request's first line, short. Pure. */
export function waitLabel(text: string): string {
  const first = text.split('\n').map((l) => l.trim()).find(Boolean) ?? ''
  return first.length <= 120 ? first : `${first.slice(0, 119)}…`
}

/** How long a session waiting by a rule stays queued: the wait and a margin (the wait's own end settles it first). Pure. */
export function ruleWaitTtlMs(waitMinutes: number): number {
  return waitMinutes * 60_000 + RULE_WAIT_MARGIN_MS
}

// ── The saved rule ─────────────────────────────────────────────────────────

/**
 * The person's saved rule for a job (ai_job_setting), or null: none, a job
 * whose rule isn't set per person, no table yet, or a read that failed (the
 * job's own default then applies, which is today's behaviour). One small read,
 * made only on the path where a computer is unavailable or about to be waited on.
 */
export async function readSavedJobRule(svc: Svc, userId: string, jobKey: JobKey): Promise<JobRule | null> {
  try {
    const { data, error } = await svc
      .from(AI_JOB_SETTING_TABLE)
      .select('job_key, engine, model, effort, device_id, if_unavailable, wait_minutes, wait_then, updated_at')
      .eq('user_id', userId)
      .eq('job_key', jobKey)
      .maybeSingle()
    if (error) {
      if (!isMissingTableError(error)) console.warn('[ai-jobs] rule read failed, using the default:', error.message)
      return null
    }
    const setting = data ? parseJobSettingRow(data as JobSettingRow) : null
    return setting ? savedRuleOf(jobDefinition(jobKey), setting) : null
  } catch (err) {
    console.warn('[ai-jobs] rule read failed, using the default:', err instanceof Error ? err.message : err)
    return null
  }
}

// ── Starting and ending a wait ──────────────────────────────────────────────

export interface StartJobWaitInput {
  userId: string
  workspaceId: string | null
  jobKey: JobKey
  deviceId: string
  subjectKind: AiJobWaitSubject
  subjectId: string
  label: string
  waitMinutes: number
  then: JobWaitThen
  /** The engine the job is set to (what a fall back is stamped as fallen back from). */
  engine?: JobEngine | null
}

/**
 * Record a wait and start its Inngest run. The row first, then the event,
 * only for a row this call wrote. A second call for the same subject (a
 * retried dispatch) finds the unique key and returns the wait already there
 * (C5): its Inngest run is the one that wakes the job, so nothing is sent.
 * Null when nothing was recorded (no table, a failed write). Never throws:
 * the job waits by its session's own expiry either way.
 */
export async function startJobWait(svc: Svc, input: StartJobWaitInput, deps: { send?: SendEvent; now?: number } = {}): Promise<string | null> {
  const now = deps.now ?? Date.now()
  const expiresAt = new Date(now + input.waitMinutes * 60_000).toISOString()
  try {
    const { data, error } = await svc
      .from(AI_JOB_WAIT_TABLE)
      .insert({
        user_id: input.userId,
        workspace_id: input.workspaceId,
        job_key: input.jobKey,
        device_id: input.deviceId,
        subject_kind: input.subjectKind,
        subject_id: input.subjectId,
        label: input.label.slice(0, 300),
        then_action: input.then,
        engine: input.engine ?? null,
        started_at: new Date(now).toISOString(),
        expires_at: expiresAt,
        status: 'waiting',
      })
      .select('id')
      .maybeSingle()
    if (error?.code === '23505') return existingWaitId(svc, input)
    if (error || !data) {
      if (error && !isMissingTableError(error)) console.warn('[ai-jobs] wait not recorded:', error.message)
      return null
    }
    const waitId = (data as { id: string }).id
    const payload: WaitStartedData = { waitId, userId: input.userId, deviceId: input.deviceId, expiresAt }
    try {
      await (deps.send ?? sendWithInngest)({ name: WAIT_STARTED_EVENT, id: `ai-job-wait:${waitId}`, data: { ...payload } })
    } catch (err) {
      // The row stands: the session's own expiry still ends the wait.
      console.warn('[ai-jobs] wait event not sent:', err instanceof Error ? err.message : err)
    }
    return waitId
  } catch (err) {
    console.warn('[ai-jobs] wait not recorded:', err instanceof Error ? err.message : err)
    return null
  }
}

/** The wait already recorded for a subject (the unique key a second start hit), or null. */
async function existingWaitId(svc: Svc, input: Pick<StartJobWaitInput, 'userId' | 'subjectKind' | 'subjectId'>): Promise<string | null> {
  const { data, error } = await svc
    .from(AI_JOB_WAIT_TABLE)
    .select('id')
    .eq('user_id', input.userId)
    .eq('subject_kind', input.subjectKind)
    .eq('subject_id', input.subjectId)
    .maybeSingle()
  if (error || !data) return null
  return (data as { id: string }).id
}

/**
 * How a wait ends when what waited moved on without it (C4): it ran, or it
 * was stopped. A session or run that was cancelled, failed or expired before
 * the computer took it did NOT run: its wait reads 'cancelled', with why.
 * Pure.
 */
export function waitEndFor(subjectStatus: string | null | undefined): { status: 'ran' | 'cancelled'; reason: string | null } {
  if (!subjectStatus) return { status: 'cancelled', reason: 'job_gone' }
  if (subjectStatus === 'cancelled' || subjectStatus === 'canceled' || subjectStatus === 'canceling') return { status: 'cancelled', reason: 'job_cancelled' }
  if (subjectStatus === 'failed' || subjectStatus === 'expired' || subjectStatus === 'timed_out') return { status: 'cancelled', reason: 'job_ended' }
  return { status: 'ran', reason: null }
}

/**
 * Move a wait from `from` to `to`, as one conditional write. The row as it
 * now is, or null when it wasn't in `from` (someone else moved it first) or
 * there is no table.
 */
export async function moveWait(
  svc: Svc,
  args: { waitId: string; userId?: string; from: AiJobWaitStatus; to: AiJobWaitStatus; reason?: string | null },
): Promise<AiJobWaitRow | null> {
  let q = svc
    .from(AI_JOB_WAIT_TABLE)
    .update({ status: args.to, resolved_at: args.to === 'waiting' ? null : new Date().toISOString(), reason: args.reason ?? null })
    .eq('id', args.waitId)
    .eq('status', args.from)
  if (args.userId) q = q.eq('user_id', args.userId)
  const { data, error } = await q.select(WAIT_COLUMNS).maybeSingle()
  if (error) {
    if (isMissingTableError(error)) return null
    throw new Error(`wait update failed: ${error.message}`)
  }
  return (data as AiJobWaitRow | null) ?? null
}

/** One wait, the person's own (or any, from the Inngest run). Null when none, or no table. */
export async function loadWait(svc: Svc, waitId: string, userId?: string): Promise<AiJobWaitRow | null> {
  let q = svc.from(AI_JOB_WAIT_TABLE).select(WAIT_COLUMNS).eq('id', waitId)
  if (userId) q = q.eq('user_id', userId)
  const { data, error } = await q.maybeSingle()
  if (error) {
    if (isMissingTableError(error)) return null
    throw new Error(`wait read failed: ${error.message}`)
  }
  return (data as AiJobWaitRow | null) ?? null
}

async function loadSubjectSession(svc: Svc, wait: AiJobWaitRow): Promise<DbSession | null> {
  const { data, error } = await svc.from('local_agent_session').select(SESSION_SELECT).eq('id', wait.subject_id).eq('user_id', wait.user_id).maybeSingle()
  if (error) throw new Error(`session read failed: ${error.message}`)
  return (data as DbSession | null) ?? null
}

/** Tell the wait's Inngest run it is over (Run now, Cancel). Never throws. */
export async function announceWaitResolved(waitId: string, deps: { send?: SendEvent } = {}): Promise<void> {
  try {
    await (deps.send ?? sendWithInngest)({ name: WAIT_RESOLVED_EVENT, id: `ai-job-wait-resolved:${waitId}`, data: { waitId } })
  } catch (err) {
    console.warn('[ai-jobs] wait-resolved event not sent:', err instanceof Error ? err.message : err)
  }
}

// ── The Inngest run's two steps ─────────────────────────────────────────────

/**
 * The run's first step: is the wait already over? Over when it isn't waiting
 * any more, when its session isn't queued (a computer took it, or it ended),
 * or when the computer is online now (it takes queued jobs itself): the wait
 * is then marked 'ran'. 'open' when it still waits.
 */
export async function checkWaitNow(svc: Svc, waitId: string, now = Date.now()): Promise<'open' | 'done'> {
  const wait = await loadWait(svc, waitId)
  if (!wait || wait.status !== 'waiting') return 'done'
  if (wait.subject_kind === 'agent_run') return (await import('./run-waits')).checkRunWaitNow(svc, wait, { now })
  const session = await loadSubjectSession(svc, wait)
  if (!session || session.status !== 'queued') {
    const end = waitEndFor(session?.status)
    await moveWait(svc, { waitId, from: 'waiting', to: end.status, reason: end.reason })
    return 'done'
  }
  if (isOnline(session.device?.last_seen_at, now)) {
    await moveWait(svc, { waitId, from: 'waiting', to: 'ran', reason: 'computer_online' })
    return 'done'
  }
  return 'open'
}

/** What the person reads in the chat when a wait ran out. Pure. */
export function waitOverReason(wait: Pick<AiJobWaitRow, 'job_key' | 'then_action' | 'started_at' | 'expires_at'>): string {
  const minutes = Math.round((Date.parse(wait.expires_at) - Date.parse(wait.started_at)) / 60_000)
  const waited = `your computer didn't connect within ${waitWords(minutes)}`
  const job = isJobKey(wait.job_key) ? jobDefinition(wait.job_key) : null
  if (wait.then_action === 'fallback' && job?.fallbackNeedsYes) {
    return `${waited}. It can run in the cloud instead: ask for it in the chat, or start it in a cloud environment`
  }
  return `${waited}, so this run was skipped`
}

/**
 * The run's last step: the computer came back (`cameOnline`), or the wait ran
 * out. Back: 'ran' (it takes the job itself). Out: if its session is still
 * queued, it ends with the rule's outcome said in the chat (its ledger row);
 * a fall back that needs the person's yes (coding) is offered there, never
 * run. Each write is conditional, so Run now or Cancel at the same moment wins
 * or loses cleanly.
 */
export async function finishWait(svc: Svc, waitId: string, cameOnline: boolean): Promise<AiJobWaitStatus | 'gone'> {
  const wait = await loadWait(svc, waitId)
  if (!wait) return 'gone'
  if (wait.status !== 'waiting') return wait.status
  if (wait.subject_kind === 'agent_run') return (await import('./run-waits')).finishRunWait(svc, wait, cameOnline)
  if (cameOnline) {
    await moveWait(svc, { waitId, from: 'waiting', to: 'ran', reason: 'computer_online' })
    return 'ran'
  }
  const session = await loadSubjectSession(svc, wait)
  if (!session || session.status !== 'queued') {
    const end = waitEndFor(session?.status)
    await moveWait(svc, { waitId, from: 'waiting', to: end.status, reason: end.reason })
    return end.status
  }
  // C3: before the rule's outcome, is the computer back after all (its
  // wake-up event sent before this run listened)? Then it takes the job.
  if (isOnline(session.device?.last_seen_at)) {
    await moveWait(svc, { waitId, from: 'waiting', to: 'ran', reason: 'computer_online' })
    return 'ran'
  }
  // Claim the outcome first: a Run now that already claimed it keeps the session.
  const job = isJobKey(wait.job_key) ? jobDefinition(wait.job_key) : null
  const offered = wait.then_action === 'fallback' && job?.fallbackNeedsYes === true
  const claimed = await moveWait(svc, { waitId, from: 'waiting', to: 'skipped', reason: offered ? 'needs_yes' : 'wait_over' })
  if (!claimed) return (await loadWait(svc, waitId))?.status ?? 'gone'
  const ended = await endQueuedSession(svc, { userId: wait.user_id, sessionId: wait.subject_id, status: 'expired', reason: waitOverReason(wait) })
  // The computer took it between the read and the write: it runs after all.
  if (!ended) {
    await moveWait(svc, { waitId, from: 'skipped', to: 'ran', reason: null })
    return 'ran'
  }
  return 'skipped'
}

// ── Run now and Cancel (the Activity tab) ───────────────────────────────────

export type WaitActionResult =
  | { ok: true; wait: AiJobWaitRow }
  | { ok: false; status: 403 | 404 | 409; code: typeof NEEDS_SEAT_CODE | 'NOT_FOUND' | 'NOT_WAITING' | 'COMPUTER_TOOK_IT' | 'NO_FALLBACK'; message: string }

/**
 * Cancel a wait: the wait ends ('cancelled') and its queued job with it. A
 * double click finds it no longer waiting (409 NOT_WAITING); a computer that
 * took the job at that moment keeps it (409 COMPUTER_TOOK_IT, and the wait
 * reads 'ran').
 */
export async function cancelWait(svc: Svc, args: { userId: string; waitId: string }, deps: { send?: SendEvent } = {}): Promise<WaitActionResult> {
  const wait = await loadWait(svc, args.waitId, args.userId)
  if (!wait) return { ok: false, status: 404, code: 'NOT_FOUND', message: 'Nothing is waiting there.' }
  if (wait.subject_kind === 'agent_run') return (await import('./run-waits')).cancelRunWait(svc, wait, args.userId, deps)
  const claimed = await moveWait(svc, { waitId: wait.id, userId: args.userId, from: 'waiting', to: 'cancelled', reason: 'cancelled_by_person' })
  if (!claimed) return { ok: false, status: 409, code: 'NOT_WAITING', message: 'It isn’t waiting any more.' }
  const ended = await endQueuedSession(svc, { userId: args.userId, sessionId: wait.subject_id, status: 'cancelled', reason: 'you cancelled it while it waited for your computer' })
  if (!ended) {
    await moveWait(svc, { waitId: wait.id, userId: args.userId, from: 'cancelled', to: 'ran', reason: null })
    return { ok: false, status: 409, code: 'COMPUTER_TOOK_IT', message: 'Your computer just picked it up, so it runs there.' }
  }
  await announceWaitResolved(wait.id, deps)
  return { ok: true, wait: claimed }
}

/**
 * Run a waiting job on our models now. Coding (the one kind today) runs as a
 * cloud coding run in the project and environment its folder is linked to
 * (cloud-fallback.ts), the person's click being their yes; with none linked
 * there is nothing to run it on (409 NO_FALLBACK, nothing changed). The wait
 * is claimed first ('fell_back'), then the queued job ends; if the computer
 * took it at that moment the claim is undone ('ran', 409 COMPUTER_TOOK_IT).
 * The run records where it fell back from (agent_run.fell_back_from, and
 * through it its usage rows). Its fire key is the wait's, so a retry returns
 * the same run.
 */
export async function runWaitNow(
  svc: Svc,
  args: { userId: string; waitId: string },
  deps: {
    send?: SendEvent
    fallbackFor?: (svc: Svc, input: { userId: string; workspaceId: string; folderId: string }) => Promise<import('@/lib/local-agent/cloud-fallback').CloudFallback | null>
    startRun?: (svc: Svc, who: { userId: string; workspaceId: string }, input: FallbackRunInput) => Promise<Record<string, unknown>>
  } = {},
): Promise<WaitActionResult & { agentRunId?: string | null }> {
  const wait = await loadWait(svc, args.waitId, args.userId)
  if (!wait) return { ok: false, status: 404, code: 'NOT_FOUND', message: 'Nothing is waiting there.' }
  if (wait.status !== 'waiting') return { ok: false, status: 409, code: 'NOT_WAITING', message: 'It isn’t waiting any more.' }
  if (wait.subject_kind === 'agent_run') return (await import('./run-waits')).runRunWaitNow(svc, wait, args.userId, deps)
  const session = await loadSubjectSession(svc, wait)
  if (!session || session.status !== 'queued') {
    const end = waitEndFor(session?.status)
    await moveWait(svc, { waitId: wait.id, userId: args.userId, from: 'waiting', to: end.status, reason: end.reason })
    if (end.status === 'cancelled') return { ok: false, status: 409, code: 'NOT_WAITING', message: 'It isn’t waiting any more.' }
    return { ok: false, status: 409, code: 'COMPUTER_TOOK_IT', message: 'Your computer already picked it up, so it runs there.' }
  }
  const workspaceId = session.workspace_id
  const fallbackFor = deps.fallbackFor ?? (await import('@/lib/local-agent/cloud-fallback')).cloudFallbackFor
  const fallback = workspaceId && session.folder_id ? await fallbackFor(svc, { userId: args.userId, workspaceId, folderId: session.folder_id }) : null
  if (!fallback || !workspaceId) {
    return {
      ok: false,
      status: 409,
      code: 'NO_FALLBACK',
      message: 'This folder isn’t linked to a project’s repository with a cloud environment, so it can only run on your computer.',
    }
  }
  const claimed = await moveWait(svc, { waitId: wait.id, userId: args.userId, from: 'waiting', to: 'fell_back', reason: 'run_now' })
  if (!claimed) return { ok: false, status: 409, code: 'NOT_WAITING', message: 'It isn’t waiting any more.' }
  const ended = await endQueuedSession(svc, {
    userId: args.userId,
    sessionId: session.id,
    status: 'cancelled',
    reason: `you ran it in the cloud instead (${fallback.environment}) while it waited for your computer`,
  })
  if (!ended) {
    await moveWait(svc, { waitId: wait.id, userId: args.userId, from: 'fell_back', to: 'ran', reason: null })
    return { ok: false, status: 409, code: 'COMPUTER_TOOK_IT', message: 'Your computer just picked it up, so it runs there.' }
  }
  await announceWaitResolved(wait.id, deps)
  const startRun = deps.startRun ?? (await import('@/lib/chat/cloud-coding-tools')).startFallbackCodingRun
  const out = await startRun(
    svc,
    { userId: args.userId, workspaceId },
    {
      projectId: fallback.projectId,
      environmentId: fallback.environmentId,
      title: waitLabel(session.request),
      request: session.request,
      waitId: wait.id,
      fellBackFrom: wait.engine ?? localAgentEngine(session) ?? 'ours',
    },
  )
  if (out.status === 'refused') {
    await svc.from(AI_JOB_WAIT_TABLE).update({ status: 'skipped', reason: String(out.reason ?? 'not started').slice(0, 500) }).eq('id', wait.id).eq('status', 'fell_back')
    return { ok: false, status: 409, code: 'NO_FALLBACK', message: String(out.reason ?? 'It couldn’t start in the cloud.') }
  }
  return { ok: true, wait: claimed, agentRunId: typeof out.agent_run_id === 'string' ? out.agent_run_id : null }
}

export interface FallbackRunInput {
  projectId: string
  environmentId: string
  title: string
  request: string
  waitId: string
  fellBackFrom: JobEngine
}



// ── The Activity tab's list ─────────────────────────────────────────────────

/**
 * The person's waits still waiting, soonest to end first, each with its
 * computer's name and whether Run now can run it (a linked cloud
 * environment). One whose session isn't queued any more is settled ('ran')
 * and left out. No table: none.
 */
export async function listWaitingJobs(
  svc: Svc,
  userId: string,
  deps: { fallbackFor?: (svc: Svc, input: { userId: string; workspaceId: string; folderId: string }) => Promise<unknown> } = {},
): Promise<AiJobWaitItem[]> {
  const { data, error } = await svc.from(AI_JOB_WAIT_TABLE).select(WAIT_COLUMNS).eq('user_id', userId).eq('status', 'waiting').order('expires_at', { ascending: true }).limit(50)
  if (error) {
    if (isMissingTableError(error)) return []
    throw new Error(`waits read failed: ${error.message}`)
  }
  const all = (data ?? []) as AiJobWaitRow[]
  if (all.length === 0) return []
  const runWaits = all.filter((w) => w.subject_kind === 'agent_run')
  const runItems = runWaits.length > 0 ? await (await import('./run-waits')).runWaitItems(svc, userId, runWaits) : []
  const waits = all.filter((w) => w.subject_kind !== 'agent_run')
  if (waits.length === 0) return runItems
  const { data: sessions, error: sError } = await svc
    .from('local_agent_session')
    .select(SESSION_SELECT)
    .eq('user_id', userId)
    .in('id', waits.map((w) => w.subject_id))
  if (sError) throw new Error(`sessions read failed: ${sError.message}`)
  const byId = new Map(((sessions ?? []) as DbSession[]).map((s) => [s.id, s]))
  const fallbackFor = deps.fallbackFor ?? (await import('@/lib/local-agent/cloud-fallback')).cloudFallbackFor
  const out: AiJobWaitItem[] = []
  for (const w of waits) {
    const s = byId.get(w.subject_id)
    if (!s || s.status !== 'queued') {
      const end = waitEndFor(s?.status)
      await moveWait(svc, { waitId: w.id, userId, from: 'waiting', to: end.status, reason: end.reason })
      continue
    }
    if (!isJobKey(w.job_key)) continue
    const canRunNow = s.workspace_id && s.folder_id ? (await fallbackFor(svc, { userId, workspaceId: s.workspace_id, folderId: s.folder_id })) !== null : false
    out.push({
      id: w.id,
      jobKey: w.job_key,
      jobLabel: jobDefinition(w.job_key).label,
      label: w.label,
      deviceName: s.device?.name ?? '',
      since: w.started_at,
      until: w.expires_at,
      then: w.then_action,
      canRunNow,
    })
  }
  return [...out, ...runItems].sort((a, b) => Date.parse(a.until) - Date.parse(b.until))
}
