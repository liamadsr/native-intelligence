/**
 * A server job's model calls, answered by the model on one of the person's
 * computers (docs/plans/models-and-jobs.md, phase 4; migration 733,
 * public.local_model_call). Server only.
 *
 * The job stays here: its agent loop, its tools, its data. One model call at a
 * time goes over:
 *
 *   1. the internal route (src/app/api/internal/local-model/v1/chat/completions)
 *      writes the cleaned request as a `pending` row and rings the person's
 *      doorbell (`model_call`), then waits on the row ({@link awaitLocalCall});
 *   2. the computer's app (the relay, src/lib/local-agent/relay-core.ts) sees
 *      the call in its pending list at once from the doorbell (else from its
 *      5-second poll), claims it ({@link claimLocalCall}: `claimed`, the
 *      request handed over once), hands it to Rust (`local_models_call`),
 *      which sends it to the model the person confirmed on that computer and
 *      nowhere else, and posts the answer ({@link answerLocalCall});
 *   3. the route reads the answer, clears the row's request and answer (they
 *      hold the person's data), checks it (local-model-wire.ts), logs its
 *      usage, and hands it to the agent.
 *
 * Every change is one conditional write from the status before it, so a late
 * answer after a time-out, a second claim and a double post each find nothing.
 *
 * The person's data leaves the row as soon as it isn't needed (S7): the
 * request when the computer answers (or fails, or the call expires), the
 * answer when the route reads it; and {@link sweepLocalCalls} (the agent-run
 * reaper's 15-minute cron) clears both from any call past its end that
 * nobody read (the route's request was cut off), expires calls left
 * `pending` or `claimed`, and deletes rows older than a day.
 *
 * Order (2026-12-07): a computer answers one call at a time, so its pending
 * list is in the order it should take them ({@link localCallPriority}: a
 * meeting's calls first, then the ones a person is waiting on, then the
 * rest, each oldest first), and while a meeting uses that computer's model
 * ({@link meetingHoldOn}) the calls of the jobs that can wait are not listed
 * at all ({@link heldDuringMeeting}): a call in flight can't be interrupted,
 * and one background step takes minutes. They carry on when it ends.
 *
 * Time-outs: a call nobody picks up in {@link LOCAL_CALL_PICKUP_MS} while
 * the computer is free to take it is `expired` (the computer is asleep or its
 * app is closed). The clock doesn't run while the computer is busy with
 * another call or the call is held for a meeting: that is only checked once
 * the pick-up time has passed, so an ordinary call costs nothing more. A
 * call kept waiting that way gives up after {@link LOCAL_CALL_QUEUE_MS} in
 * all, and says why (`busy`). A picked-up call not answered in
 * {@link LOCAL_CALL_ANSWER_MS}, or whose computer stops checking in
 * meanwhile (ONLINE_WINDOW_MS), is `expired` too. Either way the route
 * answers the agent with a plain reason, and nothing hangs.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { chosenServerOnThisComputer, cleanLocalModels, jobModelsOf, type LocalJobModel, type LocalModelsReport } from './local-models'
import { jobModelProblem } from './local-models-view'
import { isOnline } from './store'
import { MAX_REPORTED_COMPLETION_TOKENS, MAX_REPORTED_PROMPT_TOKENS } from './local-model-wire'
import { JOB_KEYS, jobDefinition, type JobKey } from '@/lib/ai/jobs/catalog'
import { readJobSettings } from '@/lib/ai/jobs/store'

type Svc = SupabaseClient

export const LOCAL_CALL_TABLE = 'local_model_call'
/** How long a call waits for the computer to pick it up, counted only while the computer is free to. */
export const LOCAL_CALL_PICKUP_MS = 45_000
/** How long a picked-up call may take to answer (a long local generation on a slow computer). */
export const LOCAL_CALL_ANSWER_MS = 5 * 60_000
/**
 * The longest a call waits in all for its turn while the computer is busy
 * with other calls or a meeting holds it. Three minutes: a background step
 * already in flight takes one to three and a half, and every caller stops
 * sooner or soon after (a chat turn's call at four minutes, a meeting's at
 * its lease, a work run's request is cut by its own fetch at five), so a call
 * that waits longer would only be answered for nobody.
 */
export const LOCAL_CALL_QUEUE_MS = 3 * 60_000
/**
 * A meeting holds a computer's background calls while its calls reached that
 * computer this recently, or its capture was written this recently: three
 * minutes covers a quiet stretch of the meeting, and lets go of a capture
 * left open by a recorder that died (abandoned.ts).
 */
export const MEETING_HOLD_MS = 3 * 60_000
/**
 * A recording holds them for this long from its start whether or not it is
 * written: nobody may speak in a meeting's first minutes (people still
 * joining), so nothing writes the capture and no call is made, and a
 * background call taken then is in the way of the meeting's first one.
 * Bounded, so a recorder that died at once holds no longer than this.
 */
export const MEETING_START_HOLD_MS = 10 * 60_000
/** Pending calls read to put in order, and listed to the computer. */
const PENDING_SCAN = 24
const PENDING_LISTED = 4

/** Why a call gave up waiting for its turn (its row's reason). */
export const BUSY_REASON = 'your computer was busy with another model call'
export const MEETING_BUSY_REASON = 'your computer was busy with a meeting'

const isJobKey = (k: string): k is JobKey => (JOB_KEYS as readonly string[]).includes(k)

/**
 * A call's place in its computer's line, lower first, from its job alone
 * (the catalog's urgency): a meeting's calls (0), then a job someone is
 * waiting on now (1: the person's own messages), then 'soon' (2: scheduled
 * turns, drafts, helpers, briefings), then 'whenever' (3: the Dreamer,
 * memory). A job the catalog doesn't know waits with 'soon'. Pure.
 */
export function localCallPriority(jobKey: string): number {
  if (jobKey === 'meetings') return 0
  if (!isJobKey(jobKey)) return 2
  const urgency = jobDefinition(jobKey).urgency
  return urgency === 'now' ? 1 : urgency === 'soon' ? 2 : 3
}

/**
 * Whether a job's calls wait while a meeting uses the computer: every one
 * nobody is waiting on now. Not a recording's own title and notes
 * (`recording_notes`): they are written right after the meeting's pass, inside
 * the hold's last minutes, and are part of what the person is waiting for. Pure.
 */
export function heldDuringMeeting(jobKey: string): boolean {
  return jobKey !== 'recording_notes' && localCallPriority(jobKey) >= 2
}

/**
 * Whether a meeting is using this computer's model now: a meeting's call
 * reached it in the last {@link MEETING_HOLD_MS}, or the person's Meetings
 * job runs on it and one of their captures is open and was written that
 * recently (a live recorder writes on every utterance) or was started in
 * the last {@link MEETING_START_HOLD_MS} (a meeting nobody has spoken in
 * yet). Together they cover a meeting before its first call. Only read when a held
 * job's call is waiting. A failed read is no meeting: background work is
 * never held for ever on a read that can't be done.
 */
export async function meetingHoldOn(svc: Svc, userId: string, deviceId: string, now = Date.now()): Promise<boolean> {
  const since = new Date(now - MEETING_HOLD_MS).toISOString()
  const startedSince = new Date(now - MEETING_START_HOLD_MS).toISOString()
  const open = () => svc.from('captures').select('id').eq('user_id', userId).is('ended_at', null).neq('status', 'archived').neq('is_eval', true)
  try {
    const [calls, captures, started, settings] = await Promise.all([
      svc.from(LOCAL_CALL_TABLE).select('id').eq('user_id', userId).eq('device_id', deviceId).eq('job_key', 'meetings').gt('created_at', since).limit(1),
      open().gt('updated_at', since).limit(1),
      open().gt('created_at', startedSince).limit(1),
      readJobSettings(svc, userId, ['meetings']).catch(() => []),
    ])
    if (!calls.error && (calls.data ?? []).length > 0) return true
    const meetingsHere = settings.some((s) => s.jobKey === 'meetings' && s.engine === 'local' && s.deviceId === deviceId)
    if (!meetingsHere) return false
    return (!captures.error && (captures.data ?? []).length > 0) || (!started.error && (started.data ?? []).length > 0)
  } catch {
    return false
  }
}
/** How often a picked-up call checks that its computer still checks in. */
const ALIVE_CHECK_MS = 10_000
/** Rows older than this are deleted when a new call is written (their request and answer were cleared already). */
export const LOCAL_CALL_KEEP_MS = 24 * 3_600_000

export type LocalCallSubject = { kind: 'agent_run'; id: string } | { kind: 'utility' }

/** One computer's model, as its app last said (user_device.local_models). */
export interface DeviceModel {
  deviceId: string
  name: string
  online: boolean
  /** The app answers model calls (`localModelCalls`), runs local models, and the person chose one there. */
  capable: boolean
  /** The chosen model's name (a label: the computer runs its own choice). */
  modelLabel: string | null
  /** A model is picked there, but on another machine on its network (S1): no job's calls go to it. */
  networkServer: boolean
  /**
   * The job named its own model there ("Local models found for you, one per
   * job"): the app takes it (`localModelPerJob`), and the call carries it.
   */
  perJob: boolean
  /** The model's window as the computer last read it, else null. */
  contextWindow: number | null
  /** Why the job's own model can't run there now, in one sentence; null when it can (or no model was named). */
  modelProblem: string | null
}

/**
 * The job's own model on a computer: whether it can run there, and why not.
 * Only a model a server on the computer itself lists (running, or installed
 * and startable), whose server has the person's yes for jobs. Pure.
 */
export function jobModelOn(report: LocalModelsReport | null, model: string, computer: string): { found: LocalJobModel | null; problem: string | null } {
  const models = jobModelsOf(report)
  return { found: models.find((m) => m.model === model) ?? null, problem: jobModelProblem(models, model, computer) }
}

const isMissing = (e: { code?: string; message?: string } | null | undefined) =>
  !!e && (e.code === '42P01' || e.code === 'PGRST205' || e.code === '42703' || /does not exist|could not find/i.test(e.message ?? ''))

/**
 * The person's computer and the model a job runs on there, or null (not
 * theirs, or gone: removed from their computers too). `jobModel`: the job's own model (its setting), else the
 * model picked on the computer.
 */
export async function readDeviceModel(svc: Svc, userId: string, deviceId: string, now = Date.now(), jobModel: string | null = null): Promise<DeviceModel | null> {
  const { data, error } = await svc.from('user_device').select('id, name, last_seen_at, local_models, capabilities').eq('user_id', userId).eq('id', deviceId).is('removed_at', null).maybeSingle()
  if (error) {
    if (isMissing(error)) return null
    throw new Error(`device read failed: ${error.message}`)
  }
  if (!data) return null
  const row = data as { id: string; name: string | null; last_seen_at: string | null; local_models: unknown; capabilities?: unknown }
  const report = cleanLocalModels(row.local_models)
  const chosen = report?.chosen ?? null
  const caps = Array.isArray(row.capabilities) ? (row.capabilities as unknown[]) : []
  const answers = caps.includes('localModelCalls')
  const name = row.name ?? ''
  const online = isOnline(row.last_seen_at, now)
  if (jobModel) {
    // The job's own model: an app that takes one, the model on a server it allowed (S1: on the computer itself).
    if (!answers || !caps.includes('localModelPerJob')) {
      const problem = `Update the Native Intelligence app on ${name || 'that computer'} to run ${jobModel} for this job.`
      return { deviceId: row.id, name, online, capable: false, modelLabel: null, networkServer: false, perJob: false, contextWindow: null, modelProblem: problem }
    }
    const { found, problem } = jobModelOn(report, jobModel, name || 'that computer')
    const capable = !problem
    return {
      deviceId: row.id,
      name,
      online,
      capable,
      modelLabel: capable ? jobModel : null,
      networkServer: false,
      perJob: true,
      contextWindow: found?.contextWindow ?? null,
      modelProblem: problem,
    }
  }
  const picked = answers && report?.canRunLocal === true && !!chosen?.server && !!chosen.model
  // A job's calls go only to a model server on the computer itself (S1).
  const here = picked && chosenServerOnThisComputer(report)
  const window = here ? (report!.servers.find((s) => s.id === chosen!.server)?.contextWindows[chosen!.model!] ?? null) : null
  return {
    deviceId: row.id,
    name,
    online,
    capable: here,
    modelLabel: here ? chosen!.model : null,
    networkServer: picked && !here,
    perJob: false,
    contextWindow: window,
    modelProblem: null,
  }
}

/** Ready to answer now: online, and a model picked there. Pure. */
export function deviceReady(d: DeviceModel | null): d is DeviceModel & { modelLabel: string } {
  return !!d && d.online && d.capable && !!d.modelLabel
}

/** A computer a job can be set to think on: the settings page's picker. */
export interface LocalComputer {
  deviceId: string
  name: string
  /** The model picked on the computer itself; empty when none is (a job then names its own). */
  modelLabel: string
  online: boolean
  /** The app takes a job's own model (`localModelPerJob`). */
  perJob?: boolean
  /** Every model it offers jobs (perJob only), allowed or not. */
  models?: LocalJobModel[]
}

/**
 * The person's own computers that can take a job (an app that answers model
 * calls, a model picked there), online or not: a job may be set to a computer
 * that is asleep, and its rule says what happens then. Only `userId`'s own
 * devices are read. Never throws: none on any error, and none before 733 (no
 * queue to send calls through).
 */
export async function readLocalComputers(svc: Svc, userId: string, now = Date.now()): Promise<LocalComputer[]> {
  try {
    const probe = await svc.from(LOCAL_CALL_TABLE).select('id').limit(1)
    if (probe.error) return []
    const { data, error } = await svc.from('user_device').select('id, name, last_seen_at, local_models, capabilities').eq('user_id', userId).is('removed_at', null)
    if (error) return []
    const out: LocalComputer[] = []
    for (const r of (data ?? []) as Array<{ id: string; name: string | null; last_seen_at: string | null; local_models: unknown; capabilities?: unknown }>) {
      const report = cleanLocalModels(r.local_models)
      const chosen = report?.chosen ?? null
      const caps = Array.isArray(r.capabilities) ? (r.capabilities as unknown[]) : []
      if (!caps.includes('localModelCalls')) continue
      // Its model is on another machine on the network: not for a job (S1; the Engines card says why).
      const chosenHere = report?.canRunLocal === true && !!chosen?.server && !!chosen.model && chosenServerOnThisComputer(report)
      const perJob = caps.includes('localModelPerJob')
      // One per job: a model on a server it allowed for jobs is enough, with no model picked on the computer.
      const models = perJob ? jobModelsOf(report) : []
      if (!chosenHere && !models.some((m) => m.allowed && !m.problem)) continue
      out.push({
        deviceId: r.id,
        name: r.name || 'Your computer',
        modelLabel: chosenHere ? chosen!.model! : '',
        online: isOnline(r.last_seen_at, now),
        ...(perJob ? { perJob: true, models } : {}),
      })
    }
    return out
  } catch {
    return []
  }
}

export interface EnqueueInput {
  userId: string
  deviceId: string
  jobKey: string
  subject: LocalCallSubject
  request: unknown
  modelLabel: string
}

/** Write a pending call. Returns its id. Throws when the table isn't there (733 unapplied) or the write fails. */
export async function enqueueLocalCall(svc: Svc, input: EnqueueInput, now = Date.now()): Promise<string> {
  // Old rows first, best effort (their request and answer are already cleared).
  void Promise.resolve(svc.from(LOCAL_CALL_TABLE).delete().lt('created_at', new Date(now - LOCAL_CALL_KEEP_MS).toISOString())).catch(() => {})
  const { data, error } = await svc
    .from(LOCAL_CALL_TABLE)
    .insert({
      user_id: input.userId,
      device_id: input.deviceId,
      job_key: input.jobKey,
      subject_kind: input.subject.kind,
      subject_id: input.subject.kind === 'agent_run' ? input.subject.id : null,
      status: 'pending',
      request: input.request,
      model_label: input.modelLabel.slice(0, 256),
      created_at: new Date(now).toISOString(),
      // Its whole wait in the line, then its answer, and a minute to spare: the sweep never ends a call still waiting its turn.
      expires_at: new Date(now + Math.max(LOCAL_CALL_PICKUP_MS, LOCAL_CALL_QUEUE_MS) + LOCAL_CALL_ANSWER_MS + 60_000).toISOString(),
    })
    .select('id')
    .maybeSingle()
  if (error || !data) throw new Error(`local model call not written: ${error?.message ?? 'no row'}`)
  return (data as { id: string }).id
}

/**
 * Whether a job set to a computer's model would now only wait there: it is a
 * job that can wait, set to a local model on a computer a meeting is using
 * ({@link meetingHoldOn}). A job's start reads it (the Dreamer's), so a run
 * isn't begun only to have every call held. False on any failed read.
 */
export async function jobHeldByMeeting(svc: Svc, userId: string, jobKey: JobKey, now = Date.now()): Promise<boolean> {
  if (!heldDuringMeeting(jobKey)) return false
  try {
    const [setting] = await readJobSettings(svc, userId, [jobKey])
    if (!setting || setting.engine !== 'local' || !setting.deviceId) return false
    return await meetingHoldOn(svc, userId, setting.deviceId, now)
  } catch {
    return false
  }
}

/**
 * A pending call as the computer is told of it. `waitedOn`: a meeting or a
 * person is waiting on it now ({@link localCallPriority} 0 or 1). A computer
 * whose app answers two calls at once keeps one of the two for these, so
 * background work never fills both (relay-core.ts takeModelCalls).
 */
export interface PendingLocalCall {
  id: string
  waitedOn: boolean
}

/**
 * The computer's pending calls (ids only: it claims each to read it), in the
 * order it should take them: {@link localCallPriority}, then oldest first.
 * While a meeting uses the computer ({@link meetingHoldOn}), the calls of
 * jobs that can wait are left out; the hold is read only when one of them
 * would be listed. An app that answers in the order it first saw the calls
 * (before 2026-12-07) still answers every one. None without the table.
 */
export async function pendingLocalCalls(svc: Svc, userId: string, deviceId: string, now = Date.now()): Promise<PendingLocalCall[]> {
  const { data, error } = await svc
    .from(LOCAL_CALL_TABLE)
    .select('id, job_key, created_at')
    .eq('user_id', userId)
    .eq('device_id', deviceId)
    .eq('status', 'pending')
    .gt('expires_at', new Date(now).toISOString())
    .order('created_at', { ascending: true })
    .limit(PENDING_SCAN)
  if (error) {
    if (isMissing(error)) return []
    throw new Error(`local model calls read failed: ${error.message}`)
  }
  const rows = ((data ?? []) as Array<{ id: string; job_key: string; created_at: string }>).map((r, i) => ({ ...r, priority: localCallPriority(r.job_key), i }))
  // Stable: the read's own order (oldest first) breaks a tie.
  rows.sort((a, b) => a.priority - b.priority || a.i - b.i)
  let listed = rows.slice(0, PENDING_LISTED)
  if (listed.some((r) => heldDuringMeeting(r.job_key)) && (await meetingHoldOn(svc, userId, deviceId, now))) {
    listed = rows.filter((r) => !heldDuringMeeting(r.job_key)).slice(0, PENDING_LISTED)
  }
  return listed.map((r) => ({ id: r.id, waitedOn: r.priority <= 1 }))
}

/** {@link pendingLocalCalls}, ids only. */
export async function pendingLocalCallIds(svc: Svc, userId: string, deviceId: string, now = Date.now()): Promise<string[]> {
  return (await pendingLocalCalls(svc, userId, deviceId, now)).map((c) => c.id)
}

/**
 * The computer takes a call: `pending` → `claimed`, once. Its request (cleaned
 * by the app: no model, no address, no secret), or null when it isn't this
 * person's computer's, isn't pending any more (taken, timed out) or expired.
 */
export async function claimLocalCall(svc: Svc, userId: string, deviceId: string, callId: string, now = Date.now()): Promise<{ request: unknown; modelLabel: string | null } | null> {
  const { data, error } = await svc
    .from(LOCAL_CALL_TABLE)
    .update({ status: 'claimed', claimed_at: new Date(now).toISOString() })
    .eq('id', callId)
    .eq('user_id', userId)
    .eq('device_id', deviceId)
    .eq('status', 'pending')
    .gt('expires_at', new Date(now).toISOString())
    .select('request, model_label')
    .maybeSingle()
  if (error) {
    if (isMissing(error)) return null
    throw new Error(`local model call claim failed: ${error.message}`)
  }
  if (!data) return null
  const row = data as { request: unknown; model_label: string | null }
  return { request: row.request, modelLabel: row.model_label }
}

export type LocalCallAnswer = { reply: unknown } | { reason: string }

/** The computer's answer to a call it claimed: `claimed` → `answered` or `failed`, once. False when it wasn't claimed by this computer (or already timed out). */
export async function answerLocalCall(svc: Svc, userId: string, deviceId: string, callId: string, answer: LocalCallAnswer, now = Date.now()): Promise<boolean> {
  const at = new Date(now).toISOString()
  const patch =
    'reply' in answer
      ? { status: 'answered', reply: answer.reply, answered_at: at, request: null, ...tokensOf(answer.reply) }
      : { status: 'failed', reason: answer.reason.slice(0, 500), answered_at: at, request: null, reply: null }
  const { data, error } = await svc
    .from(LOCAL_CALL_TABLE)
    .update(patch)
    .eq('id', callId)
    .eq('user_id', userId)
    .eq('device_id', deviceId)
    .eq('status', 'claimed')
    .select('id')
    .maybeSingle()
  if (error) {
    if (isMissing(error)) return false
    throw new Error(`local model call answer failed: ${error.message}`)
  }
  return !!data
}

function tokensOf(reply: unknown): { input_tokens?: number; output_tokens?: number } {
  const u = reply && typeof reply === 'object' ? (reply as { usage?: { prompt_tokens?: unknown; completion_tokens?: unknown } }).usage : undefined
  const n = (v: unknown, max: number) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.min(Math.floor(v), max) : undefined)
  const out: { input_tokens?: number; output_tokens?: number } = {}
  // Clamped as the route's check clamps them (S8): a computer's count is never trusted past what it could have read or written.
  const i = n(u?.prompt_tokens, MAX_REPORTED_PROMPT_TOKENS)
  const o = n(u?.completion_tokens, MAX_REPORTED_COMPLETION_TOKENS)
  if (i !== undefined) out.input_tokens = i
  if (o !== undefined) out.output_tokens = o
  return out
}

export type LocalCallOutcome =
  | { kind: 'answered'; reply: unknown }
  | { kind: 'failed'; reason: string }
  /** Nobody picked it up in time while the computer was free to: it is asleep, or its app closed. */
  | { kind: 'not_picked_up' }
  /** It waited its turn too long ({@link LOCAL_CALL_QUEUE_MS}): the computer was busy with other calls, or a meeting held it. */
  | { kind: 'busy'; meeting: boolean }
  /** Picked up but not answered in time, or the computer stopped checking in. */
  | { kind: 'timed_out'; lost: boolean }
  /** The agent hung up first. */
  | { kind: 'aborted' }

export interface AwaitDeps {
  now?: () => number
  sleep?: (ms: number) => Promise<void>
  signal?: AbortSignal
  pickupMs?: number
  answerMs?: number
  queueMs?: number
  /** Epoch ms the caller stops waiting (C7): the call is expired then, as when it hangs up. */
  until?: number
}

type CallRow = { status: string; created_at: string; claimed_at: string | null; reply: unknown; reason: string | null; device_id: string; user_id: string; job_key: string }

/** Why a pending call hasn't been taken, as far as the computer's other calls and a meeting say. */
interface QueueState {
  /** Since when the computer has been free to take it (epoch ms); `now` while it isn't. */
  freeSince: number
  why: 'busy' | 'meeting' | null
}

/**
 * Read why a pending call is still waiting (rule 3 of 2026-12-07), only once
 * its pick-up time has passed: held for a meeting, or another of the
 * computer's calls is in flight (claimed, inside its answer time, and the
 * computer still checking in), or one ended only lately. A failed read says
 * nothing (the plain pick-up clock then decides).
 */
async function queueStateOf(svc: Svc, callId: string, row: CallRow, now: number, answerMs: number): Promise<QueueState> {
  const created = Date.parse(row.created_at)
  const free: QueueState = { freeSince: created, why: null }
  try {
    const [held, others] = await Promise.all([
      heldDuringMeeting(row.job_key) ? meetingHoldOn(svc, row.user_id, row.device_id, now) : Promise.resolve(false),
      svc
        .from(LOCAL_CALL_TABLE)
        .select('id, status, answered_at')
        .eq('user_id', row.user_id)
        .eq('device_id', row.device_id)
        .neq('id', callId)
        .gt('claimed_at', new Date(now - answerMs).toISOString()),
    ])
    if (held) return { freeSince: now, why: 'meeting' }
    if (others.error) return free
    const rows = (others.data ?? []) as Array<{ status: string; answered_at: string | null }>
    if (rows.some((r) => r.status === 'claimed')) {
      // A call in flight on a computer that stopped checking in is its own waiter's to end (lost): not busy.
      const { data } = await svc.from('user_device').select('last_seen_at').eq('user_id', row.user_id).eq('id', row.device_id).maybeSingle()
      if (isOnline((data as { last_seen_at?: string | null } | null)?.last_seen_at ?? null, now)) return { freeSince: now, why: 'busy' }
    }
    const ended = rows.map((r) => (r.answered_at ? Date.parse(r.answered_at) : NaN)).filter((n) => Number.isFinite(n) && n > created)
    return ended.length > 0 ? { freeSince: Math.max(...ended), why: 'busy' } : free
  } catch {
    return free
  }
}

/** Move a call out of `from` (pending or claimed) to `expired`, clearing its request. True when this write did it. */
async function expireCall(svc: Svc, callId: string, from: 'pending' | 'claimed', reason: string): Promise<boolean> {
  const { data } = await svc.from(LOCAL_CALL_TABLE).update({ status: 'expired', reason, request: null, reply: null }).eq('id', callId).eq('status', from).select('id').maybeSingle()
  return !!data
}

/**
 * The cron's sweep (S7): every call past its end has neither request nor
 * answer left (a route cut off before it read the answer leaves both), a call
 * still `pending` or `claimed` past its end is `expired`, and rows older than
 * {@link LOCAL_CALL_KEEP_MS} are deleted. Never throws; a table not there yet
 * sweeps nothing.
 */
export async function sweepLocalCalls(svc: Svc, now = Date.now()): Promise<{ expired: number; cleared: number; ok: boolean }> {
  const at = new Date(now).toISOString()
  try {
    const stale = await svc
      .from(LOCAL_CALL_TABLE)
      .update({ status: 'expired', reason: 'nobody waited for its answer', request: null, reply: null })
      .in('status', ['pending', 'claimed'])
      .lt('expires_at', at)
      .select('id')
    if (stale.error) {
      if (isMissing(stale.error)) return { expired: 0, cleared: 0, ok: true }
      throw new Error(stale.error.message)
    }
    let cleared = 0
    for (const col of ['request', 'reply'] as const) {
      const { data, error } = await svc.from(LOCAL_CALL_TABLE).update({ request: null, reply: null }).lt('expires_at', at).not(col, 'is', null).select('id')
      if (error) throw new Error(error.message)
      cleared += Array.isArray(data) ? data.length : 0
    }
    await svc.from(LOCAL_CALL_TABLE).delete().lt('created_at', new Date(now - LOCAL_CALL_KEEP_MS).toISOString())
    return { expired: Array.isArray(stale.data) ? stale.data.length : 0, cleared, ok: true }
  } catch (err) {
    console.warn('[local-model-call] sweep failed:', err instanceof Error ? err.message : err)
    return { expired: 0, cleared: 0, ok: false }
  }
}

/**
 * Wait for a call's answer (see the file header for the time-outs). Reads the
 * row, a little less often as it waits (150 ms up to 1 s): a local answer
 * takes seconds. The answer is read once and the row's request and answer
 * cleared. Never hangs past the time-outs.
 */
export async function awaitLocalCall(svc: Svc, callId: string, deps: AwaitDeps = {}): Promise<LocalCallOutcome> {
  const now = deps.now ?? Date.now
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)))
  const pickupMs = deps.pickupMs ?? LOCAL_CALL_PICKUP_MS
  const answerMs = deps.answerMs ?? LOCAL_CALL_ANSWER_MS
  const queueMs = deps.queueMs ?? LOCAL_CALL_QUEUE_MS
  let delay = 150
  let lastAliveCheck = now()
  // The pick-up clock runs from here (the row's creation until a check moves it).
  let freeSince = 0
  // What kept the call waiting when last read (queueStateOf), if anything did.
  let waitedOn: QueueState['why'] = null
  for (;;) {
    const { data, error } = await svc.from(LOCAL_CALL_TABLE).select('status, created_at, claimed_at, reply, reason, device_id, user_id, job_key').eq('id', callId).maybeSingle()
    if (error) throw new Error(`local model call read failed: ${error.message}`)
    const row = data as CallRow | null
    if (!row) return { kind: 'failed', reason: 'The call to your computer was removed.' }
    const t = now()
    if (row.status === 'answered') {
      await svc.from(LOCAL_CALL_TABLE).update({ request: null, reply: null }).eq('id', callId)
      return { kind: 'answered', reply: row.reply }
    }
    if (row.status === 'failed') return { kind: 'failed', reason: row.reason ?? 'Your computer couldn’t run the model.' }
    if (row.status === 'expired') {
      if (row.claimed_at) return { kind: 'timed_out', lost: false }
      if (row.reason === BUSY_REASON || row.reason === MEETING_BUSY_REASON) return { kind: 'busy', meeting: row.reason === MEETING_BUSY_REASON }
      return { kind: 'not_picked_up' }
    }
    if (deps.signal?.aborted || (deps.until !== undefined && t >= deps.until)) {
      // The caller's deadline came while the call only waited its turn: say what kept it.
      if (!deps.signal?.aborted && row.status === 'pending' && waitedOn) {
        const meeting = waitedOn === 'meeting'
        if (await expireCall(svc, callId, 'pending', meeting ? MEETING_BUSY_REASON : BUSY_REASON)) return { kind: 'busy', meeting }
        continue
      }
      if (await expireCall(svc, callId, row.status === 'claimed' ? 'claimed' : 'pending', 'the job stopped waiting')) return { kind: 'aborted' }
      continue
    }
    if (row.status === 'pending') {
      const created = Date.parse(row.created_at)
      // Kept waiting its turn too long: say what kept it.
      if (waitedOn && t - created > queueMs) {
        const meeting = waitedOn === 'meeting'
        if (await expireCall(svc, callId, 'pending', meeting ? MEETING_BUSY_REASON : BUSY_REASON)) return { kind: 'busy', meeting }
        continue
      }
      if (t - Math.max(created, freeSince) > pickupMs) {
        // Only now, past the pick-up time, is it worth asking whether the computer was free to take it.
        const state = await queueStateOf(svc, callId, row, t, answerMs)
        freeSince = Math.max(freeSince, state.freeSince)
        if (state.why) waitedOn = state.why
        if (t - Math.max(created, freeSince) > pickupMs) {
          if (await expireCall(svc, callId, 'pending', 'your computer didn’t pick it up')) return { kind: 'not_picked_up' }
          continue
        }
      }
    }
    if (row.status === 'claimed' && row.claimed_at) {
      if (t - Date.parse(row.claimed_at) > answerMs) {
        if (await expireCall(svc, callId, 'claimed', 'your computer didn’t answer in time')) return { kind: 'timed_out', lost: false }
        continue
      }
      if (t - lastAliveCheck >= ALIVE_CHECK_MS) {
        lastAliveCheck = t
        const device = await readDeviceModel(svc, row.user_id, row.device_id, t).catch(() => null)
        if (device && !device.online) {
          if (await expireCall(svc, callId, 'claimed', 'your computer stopped checking in')) return { kind: 'timed_out', lost: true }
          continue
        }
      }
    }
    await sleep(delay)
    delay = Math.min(1_000, Math.round(delay * 1.5))
  }
}

/** The plain sentence an outcome that isn't an answer gives the job. Pure. */
export function outcomeReason(o: Exclude<LocalCallOutcome, { kind: 'answered' }>, computer: string): string {
  const name = computer.trim() || 'your computer'
  switch (o.kind) {
    case 'failed':
      return o.reason
    case 'not_picked_up':
      return `${name} didn’t pick up the model call (it may be asleep, or the app closed).`
    case 'busy':
      // The computer was there all along: never "asleep" for a call that only waited its turn.
      return o.meeting
        ? `${name} was busy with a meeting, so this model call stopped waiting for it.`
        : `${name} was busy with another model call, so this one stopped waiting for it.`
    case 'timed_out':
      return o.lost ? `${name} stopped checking in while its model was answering.` : `The model on ${name} took too long to answer.`
    case 'aborted':
      return 'The job stopped waiting for the model on your computer.'
  }
}
