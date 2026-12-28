/**
 * One short piece of work on the person's own Claude Code, Codex or GitHub
 * Copilot (docs/plans/models-and-jobs.md, "Built: every job that can run on
 * your own coding agent"): a title, a draft, a memory pass, the look-ahead,
 * or one turn of the meeting copilot, for a caller that waits for the answer.
 *
 * What is handed over is the TASK, never a model call: our server does not
 * call the agent, never sees its sign-in and sends nothing through the
 * person's plan. The computer's app starts the agent in the same restricted
 * background session every other handed-over job gets (734: our tools only,
 * no shell, no files). The agent reads the task with `get_job_brief`, answers
 * with `submit_answer` (its input is the answer's own schema, checked here, so
 * a malformed answer can be corrected at once) and calls `finish`.
 *
 * The caller is a request or a job step that waits, so this module polls the
 * session's row and the task's row until the answer is in, the session ended
 * without one, or the caller's time is up:
 *   - not claimed within `claimMs`: the session is ended where it stands and
 *     the work is `lost` with `began: false` (nothing ran);
 *   - claimed and then failed, stopped or out of time: `lost`, `began: true`.
 *     A one-shot has no effects, so its caller may run it again on our models;
 *     a meeting turn's caller looks at the calls it made first.
 *
 * The private text (the brief, the answer, the calls) is on the row only
 * while the work runs: closeTask clears it, whatever the outcome, and the
 * daily purge removes rows older than a day.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { z } from 'zod'
import { OWN_AGENT_WORKER, type JobKey } from '@/lib/ai/jobs/catalog'
import type { OwnAgentEngine } from '@/lib/ai/jobs/api-types'
import { OWN_AGENT_LABELS, ownAgentRefusal, type OwnAgentDevice } from '@/lib/ai/jobs/own-agent'
import type { BackgroundWorkerId } from '@/lib/environments/types'
import type { LiveAgentTokenClaims } from '@/lib/live-agent/live-agent-run-token'
import { readOwnAgentDevices } from './own-agent-devices'

type Svc = SupabaseClient

/** How long the computer has to take a task before its caller gives up on it. */
export const OWN_AGENT_TASK_CLAIM_MS = 30_000
/** How often the waiting caller looks. */
export const OWN_AGENT_TASK_POLL_MS = 1_000
/** A task's row outlives its caller's time by this, so a late call is refused rather than unknown. */
const EXPIRY_MARGIN_MS = 60_000
/** Rows older than this are purged, whatever became of them. */
export const OWN_AGENT_TASK_KEEP_MS = 24 * 60 * 60_000
/** The adapter's own bound on `finish`'s summary: one that long was cut. */
const FINISH_MAX_CHARS = 8_000
/** At most this many background jobs on one computer (own-agent-run.ts OWN_AGENT_JOBS_PER_COMPUTER_MAX). */
const JOBS_PER_COMPUTER_MAX = 2

/** One tool call a meeting turn made, in order (own_agent_task_add_call). */
export interface OwnAgentTaskCall {
  callId: string
  toolName: string
  input: unknown
  output: unknown
  isError?: true
}

export interface OwnAgentTaskBrief {
  /** How to do the work and how to answer. */
  how_to_answer: string
  /** The instructions our own models would have had as their system prompt, or null. */
  instructions: string | null
  /** The work itself. */
  task: string
}

/** Where a task goes: the job's setting, resolved. */
export interface OwnAgentTarget {
  engine: OwnAgentEngine
  deviceId: string
  model: string | null
  effort: string | null
}

export interface OwnAgentTaskRow {
  id: string
  user_id: string
  workspace_id: string
  job_key: string
  kind: string
  brief: OwnAgentTaskBrief | null
  answer_schema: Record<string, unknown> | null
  live: LiveAgentTokenClaims | null
  calls: OwnAgentTaskCall[]
  answered_at: string | null
  closed_at: string | null
  expires_at: string
}

const TASK_COLUMNS = 'id, user_id, workspace_id, job_key, kind, brief, answer_schema, live, calls, answered_at, closed_at, expires_at'

export type OwnAgentTaskOutcome =
  /** `answer`: what submit_answer took; null when the agent only finished. `text`: its finish summary. */
  | { kind: 'done'; answer: unknown; text: string; calls: OwnAgentTaskCall[]; sessionId: string }
  /** No answer. `began`: the computer took it (a meeting turn may have written something). `notReady`: this server can't hand work over at all yet. */
  | { kind: 'lost'; reason: string; began: boolean; calls: OwnAgentTaskCall[]; timedOut?: true; notReady?: true }

// ── Whether the computer can take it ────────────────────────────────────────

/** Why the computer can't take a task now, or null when it can. Pure. */
export function ownAgentTaskProblem(device: OwnAgentDevice | null, engine: OwnAgentEngine, liveOnDevice: number): string | null {
  const refusal = ownAgentRefusal(device, engine)
  if (refusal) return refusal.problem.replace(/[.]\s*$/, '')
  const name = device!.name.trim() || 'your computer'
  if (!device!.online) return `${name} isn’t connected`
  if (liveOnDevice >= JOBS_PER_COMPUTER_MAX) return `${OWN_AGENT_LABELS[engine]} on ${name} is already running ${JOBS_PER_COMPUTER_MAX} background jobs`
  return null
}

/** The same, read now. A failed read is a problem, never a guess that it can. */
export async function readOwnAgentTaskProblem(svc: Svc, userId: string, target: Pick<OwnAgentTarget, 'engine' | 'deviceId'>): Promise<string | null> {
  const [device] = target.deviceId ? await readOwnAgentDevices(svc, userId, { deviceId: target.deviceId }) : []
  if (!device) return ownAgentTaskProblem(null, target.engine, 0)
  const { liveBackgroundJobs } = await import('@/lib/agent-run/own-agent-run')
  return ownAgentTaskProblem(device, target.engine, await liveBackgroundJobs(svc, userId, target.deviceId))
}

// ── The answer's shape ──────────────────────────────────────────────────────

/** A text answer's schema. */
export const TEXT_ANSWER_SCHEMA: Record<string, unknown> = { type: 'string', minLength: 1 }

/** A zod schema as the JSON Schema the agent answers in. Throws for a schema that can't be written as one. */
export function answerJsonSchema(schema: z.ZodType): Record<string, unknown> {
  const { $schema: _dialect, ...json } = z.toJSONSchema(schema, { io: 'input', unrepresentable: 'any' }) as Record<string, unknown>
  return json
}

/** What is wrong with an answer, for the agent to correct, or null. The caller's own schema has the last word. */
export function answerProblem(schema: Record<string, unknown> | null, answer: unknown): string | null {
  if (answer === undefined || answer === null) return 'submit_answer needs `answer`'
  if (!schema) return null
  let check: z.ZodType
  try {
    check = z.fromJSONSchema(schema as Parameters<typeof z.fromJSONSchema>[0]) as z.ZodType
  } catch {
    return null
  }
  const parsed = check.safeParse(answer)
  if (parsed.success) return null
  return parsed.error.issues
    .slice(0, 8)
    .map((i) => `${['answer', ...i.path].join('.')}: ${i.message}`)
    .join('; ')
}

// ── The task's row ──────────────────────────────────────────────────────────

/** The task, or null when there is none, it is over, or its time is up. */
export async function readOpenTask(svc: Svc, args: { taskId: string; userId: string }, now = Date.now()): Promise<OwnAgentTaskRow | null> {
  const { data, error } = await svc.from('own_agent_task').select(TASK_COLUMNS).eq('id', args.taskId).eq('user_id', args.userId).maybeSingle()
  if (error) throw new Error(error.message)
  const row = data as OwnAgentTaskRow | null
  if (!row || row.closed_at || Date.parse(row.expires_at) <= now) return null
  return row
}

/** Keep the answer, once: false when the task is over or was answered already. */
export async function storeAnswer(svc: Svc, args: { taskId: string; userId: string; answer: unknown }): Promise<boolean> {
  const { data, error } = await svc
    .from('own_agent_task')
    .update({ answer: args.answer, answered_at: new Date().toISOString() })
    .eq('id', args.taskId)
    .eq('user_id', args.userId)
    .is('closed_at', null)
    .is('answered_at', null)
    .select('id')
  if (error) throw new Error(error.message)
  return ((data ?? []) as unknown[]).length > 0
}

/** Keep one meeting turn's tool call for the caller that waits. Never throws: the call itself has run. */
export async function recordTaskCall(svc: Svc, taskId: string, call: OwnAgentTaskCall): Promise<void> {
  const { error } = await svc.rpc('own_agent_task_add_call', { p_task: taskId, p_call: call })
  if (error) console.warn('[own-agent-task] recording a call failed:', error.message)
}

/** The task is over: nothing more is taken from its agent, and its private text goes. */
async function closeTask(svc: Svc, taskId: string): Promise<void> {
  const { error } = await svc
    .from('own_agent_task')
    .update({ closed_at: new Date().toISOString(), brief: null, answer_schema: null, live: null, answer: null, calls: [] })
    .eq('id', taskId)
  if (error) console.warn('[own-agent-task] closing failed:', error.message)
}

/** Delete the rows older than a day (the daily purge). A database without 741 has none. */
export async function purgeOwnAgentTasks(svc: Svc, now = Date.now()): Promise<{ ok: boolean; deleted: number }> {
  const { count, error } = await svc
    .from('own_agent_task')
    .delete({ count: 'exact' })
    .lt('created_at', new Date(now - OWN_AGENT_TASK_KEEP_MS).toISOString())
  if (error) {
    if (isMissingTable(error)) return { ok: true, deleted: 0 }
    console.error('[own-agent-task] purge failed:', error.message)
    return { ok: false, deleted: 0 }
  }
  return { ok: true, deleted: count ?? 0 }
}

/** The database is from before migration 741. Pure. */
function isMissingTable(error: { code?: string; message?: string }): boolean {
  return error.code === '42P01' || error.code === 'PGRST205'
}

/** The workspace a call with none belongs to: the person's first. The session needs one. */
async function workspaceOf(svc: Svc, userId: string): Promise<string | null> {
  const { data } = await svc.from('member').select('workspace_id').eq('user_id', userId).order('created_at', { ascending: true }).limit(1)
  return ((data ?? []) as Array<{ workspace_id?: string }>)[0]?.workspace_id ?? null
}

// ── The run ─────────────────────────────────────────────────────────────────

const sleep = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve) => {
    if (signal?.aborted) return resolve()
    const done = () => {
      clearTimeout(timer)
      signal?.removeEventListener('abort', done)
      resolve()
    }
    const timer = setTimeout(done, ms)
    signal?.addEventListener('abort', done, { once: true })
  })

export interface RunOwnAgentTaskArgs {
  userId: string
  workspaceId: string | null
  target: OwnAgentTarget
  jobKey: JobKey
  kind: string
  brief: OwnAgentTaskBrief
  /** The answer's schema; null: the work is its tool calls, and the finish summary all there is to read (a meeting turn). */
  answerSchema: Record<string, unknown> | null
  /** A meeting turn's own claims: its tools are served from them. */
  live?: LiveAgentTokenClaims
  /** What the session's row and the computer's notice say the job is. */
  request: string
  /** Epoch ms: past it the caller stops waiting. */
  deadline: number
  claimMs?: number
  signal?: AbortSignal
  /** Each meeting tool call, as it is seen. */
  onCall?: (call: OwnAgentTaskCall) => void
}

/** Hand the task over and wait for it (see the header). Throws only for a caller's bug; everything the computer does is an outcome. */
export async function runOwnAgentTask(svc: Svc, args: RunOwnAgentTaskArgs, deps: { pollMs?: number } = {}): Promise<OwnAgentTaskOutcome> {
  const { userId, target } = args
  const label = OWN_AGENT_LABELS[target.engine]
  const lost = (reason: string, began = false, calls: OwnAgentTaskCall[] = []): OwnAgentTaskOutcome => ({ kind: 'lost', reason, began, calls })
  // Whether the computer can take it was checked by whoever chose it (readOwnAgentTaskProblem); its places are counted again on insert.
  const workspaceId = args.workspaceId ?? (await workspaceOf(svc, userId))
  if (!workspaceId) return lost('the work belongs to no workspace')

  const { data: made, error } = await svc
    .from('own_agent_task')
    .insert({
      user_id: userId,
      workspace_id: workspaceId,
      device_id: target.deviceId,
      job_key: args.jobKey,
      kind: args.kind,
      brief: args.brief,
      answer_schema: args.answerSchema,
      live: args.live ?? null,
      expires_at: new Date(args.deadline + EXPIRY_MARGIN_MS).toISOString(),
    })
    .select('id')
    .single()
  if (error || !made) {
    if (error && isMissingTable(error)) return { kind: 'lost', reason: 'the database is not ready for it', began: false, calls: [], notReady: true }
    return lost(`the task could not be saved: ${error?.message ?? 'no row'}`)
  }
  const taskId = (made as { id: string }).id

  const store = await import('./store')
  let sessionId: string | null = null
  try {
    try {
      const session = await store.createOwnAgentTaskSession(svc, {
        userId,
        workspaceId,
        deviceId: target.deviceId,
        worker: OWN_AGENT_WORKER[target.engine] as BackgroundWorkerId,
        model: target.model,
        effort: target.effort,
        taskId,
        request: args.request,
        queuedMs: Math.max(OWN_AGENT_TASK_CLAIM_MS, args.claimMs ?? 0) + EXPIRY_MARGIN_MS,
      })
      sessionId = session.id
    } catch (err) {
      return lost(store.isOwnAgentFull(err) ? `${label} was already running ${JOBS_PER_COMPUTER_MAX} background jobs` : `it could not be handed over: ${err instanceof Error ? err.message : String(err)}`)
    }
    await store.ringBackgroundSession(svc, userId, sessionId)
    return await waitForTask(svc, { ...args, taskId, sessionId, label, pollMs: deps.pollMs ?? OWN_AGENT_TASK_POLL_MS })
  } finally {
    await closeTask(svc, taskId)
  }
}

async function waitForTask(
  svc: Svc,
  args: RunOwnAgentTaskArgs & { taskId: string; sessionId: string; label: string; pollMs: number },
): Promise<OwnAgentTaskOutcome> {
  const { userId, sessionId, label } = args
  const store = await import('./store')
  const handedAt = Date.now()
  const claimEnd = handedAt + (args.claimMs ?? OWN_AGENT_TASK_CLAIM_MS)
  let calls: OwnAgentTaskCall[] = []
  let began = false
  let misses = 0
  const stop = () => store.requestStop(svc, userId, sessionId).then(() => {}, () => {})
  for (;;) {
    await sleep(args.pollMs, args.signal)
    let row: Awaited<ReturnType<typeof store.loadSession>>
    let task: { calls: OwnAgentTaskCall[]; answer: unknown; answered_at: string | null } | null
    try {
      // The session first: an ended one has made all its calls by the time they are read.
      row = await store.loadSession(svc, userId, sessionId)
      const { data, error } = await svc.from('own_agent_task').select('calls, answer, answered_at').eq('id', args.taskId).maybeSingle()
      if (error) throw new Error(error.message)
      task = data as typeof task
      misses = 0
    } catch (err) {
      // A read that fails now and then is not the computer's failure.
      if (++misses < 5 && Date.now() < args.deadline && !args.signal?.aborted) continue
      await stop()
      return { kind: 'lost', reason: `the work could not be followed: ${err instanceof Error ? err.message : String(err)}`, began, calls }
    }
    for (const call of (task?.calls ?? []).slice(calls.length)) args.onCall?.(call)
    calls = task?.calls ?? calls
    if (!row || !task) return { kind: 'lost', reason: `${label} lost the work`, began, calls }
    began = began || !!row.claimed_at || calls.length > 0

    // Answered: the caller has what it came for. The agent finishes by itself, and its finish ends the session.
    if (task.answered_at) return { kind: 'done', answer: task.answer, text: '', calls, sessionId }
    const said = (row.last_signal_text ?? '').trim()
    const over = row.status !== 'queued' && row.status !== 'starting' && row.status !== 'running'
    if (over && row.last_signal === 'finish' && !(row.error && !said)) {
      return { kind: 'done', answer: null, text: said.length < FINISH_MAX_CHARS ? said : '', calls, sessionId }
    }
    if (over) {
      if (row.status === 'waiting' || row.status === 'interrupted') await stop()
      const why = (row.error ?? '').trim() || (row.status === 'expired' ? 'it wasn’t picked up in time' : 'it stopped before it answered')
      return { kind: 'lost', reason: `${label}: ${why}`, began, calls }
    }

    const now = Date.now()
    const cut = !!args.signal?.aborted || now >= args.deadline
    if (row.status === 'queued' && (cut || now >= claimEnd)) {
      const reason = `${label} didn’t pick it up in time`
      const ended = await store.endQueuedSession(svc, { userId, sessionId, status: 'cancelled', reason }).catch(() => null)
      if (ended) return { kind: 'lost', reason, began: false, calls, ...(cut ? { timedOut: true as const } : {}) }
      // Taken at that very moment: it is the computer's now.
      began = true
    }
    if (cut) {
      await stop()
      return { kind: 'lost', reason: `${label} was still working when its time ran out`, began: true, calls, timedOut: true }
    }
  }
}

/**
 * A task's session is over (store.ts settleActionRunStatus, which every end
 * passes): nobody continues it, so an agent left waiting is ended and gives
 * up its place. The answer is read by whoever waits (waitForTask). Never throws.
 */
export async function settleOwnAgentTask(svc: Svc, session: { id: string; user_id: string; status: string; stop_requested_at?: string | null }): Promise<void> {
  if ((session.status !== 'waiting' && session.status !== 'interrupted') || session.stop_requested_at) return
  const { stopOwnAgentSession } = await import('@/lib/agent-run/own-agent-run')
  await stopOwnAgentSession(svc, { userId: session.user_id, sessionId: session.id }).catch(() => {})
}
