/**
 * A work run handed to the person's own coding agent on their computer
 * (docs/plans/models-and-jobs.md, phase 5): the Dreamer or a helper whose job
 * the person set to "Your Claude Code on <computer>", "Your Codex on <computer>" or "Your
 * GitHub Copilot on <computer>".
 *
 * What is handed over is the job's TASK, never a model call: our server does
 * not call the agent, does not see its sign-in and does not route anything
 * through the person's plan. The computer's app starts the agent (Claude
 * Code, Codex or GitHub Copilot), restricted (our tools only, over our MCP server `ni`; no shell, no files, no
 * folder of the person's; `report` and `finish {summary}` its only manager
 * tools) in a background session (734, store.ts createBackgroundSession).
 * The agent reads the run's whole brief with `get_job_brief`
 * (src/lib/local-agent/background-tools.ts), calls the run's tools through
 * the same execution as the work-agent's (work-run-tool-call.ts: every risky
 * call held for the person, like a run on a computer's model), and its
 * `finish` settles the run as the work-agent's finish_work does
 * (settle-work-run.ts).
 *
 * At dispatch (routeWorkRunOwnAgent, work-run-execute before the eve
 * session): the job set to an own agent, the computer ready (online, its app
 * says `backgroundJobs`, the agent offered there, the computer's own yes for
 * background jobs, room for one more) → the session is made and the run is
 * stamped (agent_run.own_agent_device_id / own_agent_session_id) and set
 * running; no eve session starts. Not ready → the job's rule (phase 3):
 * wait for the computer (an ai_job_wait on the run), fall back to our models
 * (stamped fell_back_from with the agent's engine), or skip.
 *
 * At the session's end (settleOwnAgentSession, from store.ts
 * settleActionRunStatus, which every end of a job's turn passes): a finish
 * settles the run completed with the agent's summary; a failure fails it,
 * except an ending without a result that the computer, not the work, caused
 * (C6: the computer never started it in time, its lease lapsed mid-job, or
 * the agent's sign-in, plan limit or rate limit stopped it): there the
 * person's rule decides, as it does when the computer is offline at the
 * start. A rule that falls back sends the run back to queued, stamped fell
 * back, dispatched once more on our models (never twice: the stamp sends
 * every later dispatch to our models); one that skips fails it with the
 * reason. An interrupted session is ended too, so it no longer holds one of
 * the computer's two places. One usage row per session end: no cost,
 * the agent's engine, place device, payer own_agent.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { workRunJobKey } from './run-work-spec-rebuild'
import { settleQueuedRun } from './work-run-local-route'
import { settleWorkRun } from './settle-work-run'
import { emitChildSettled } from './delegation'
import { mirrorAgentRunStatus } from '@/lib/work/agent-run-mirror'
import { jobDefinition, OWN_AGENT_ENGINE_JOBS, isOwnAgentEngine, ownAgentEngineOfWorker, OWN_AGENT_WORKER, type JobKey, type JobRule, type JobWaitThen } from '@/lib/ai/jobs/catalog'
import type { BackgroundWorkerId } from '@/lib/environments/types'
import { decideUnavailable, effectiveJobRule } from '@/lib/ai/jobs/offline'
import { ruleFallsBack } from '@/lib/ai/jobs/local-route'
import { resolveJob, type ResolvedJob } from '@/lib/ai/jobs/resolve'
import { startJobWait, waitLabel } from '@/lib/ai/jobs/waits'
import { ownAgentRefusal, OWN_AGENT_LABELS, type OwnAgentDevice } from '@/lib/ai/jobs/own-agent'
import type { OwnAgentEngine } from '@/lib/ai/jobs/api-types'
import { readOwnAgentDevices } from '@/lib/local-agent/own-agent-devices'
import type { SendEvent } from '@/lib/local-agent/presence'

type Svc = SupabaseClient
type Ref = { agentRunId: string; workspaceId: string }

/** At most this many background jobs at once on one computer (the app runs 3 jobs at once in all). */
export const OWN_AGENT_JOBS_PER_COMPUTER_MAX = 2

/** The short task line a background session carries; the agent reads the whole brief with get_job_brief. */
export const OWN_AGENT_REQUEST_PREFIX = 'Background job from Native Intelligence.'

const isMissingColumn = (e: { code?: string } | null) => !!e && (e.code === '42703' || e.code === 'PGRST204')

async function sendWithInngest(event: { name: string; id?: string; data: Record<string, unknown> }): Promise<unknown> {
  const { inngest } = await import('@/lib/inngest/client')
  return inngest.send(event)
}

// ── The decision (pure) ─────────────────────────────────────────────────────

export type OwnAgentDecision =
  /** Hand the run to the agent on this computer. */
  | { kind: 'hand_over'; deviceId: string; computer: string }
  /** Run on our models (the job's default), recorded as fallen back from the agent. */
  | { kind: 'ours'; reason: string }
  /** Wait for the computer, then `then`. */
  | { kind: 'wait'; deviceId: string; computer: string; waitMinutes: number; then: JobWaitThen }
  /** This run doesn't happen. */
  | { kind: 'skip'; reason: string }

export interface DecideOwnAgentInput {
  jobKey: JobKey
  engine: OwnAgentEngine
  deviceId: string
  device: OwnAgentDevice | null
  /** Background jobs already live on that computer. */
  liveOnDevice: number
  /** The person's saved rule for the job, or null (the job's own). */
  saved: JobRule | null
  /** False for the dispatch a wait's end sent: the computer had its time. */
  canWait: boolean
}

/** The dispatch's decision (see the file header). Pure. */
export function decideOwnAgent(input: DecideOwnAgentInput): OwnAgentDecision {
  const job = jobDefinition(input.jobKey)
  const label = OWN_AGENT_LABELS[input.engine]
  const computer = input.device?.name.trim() || 'your computer'
  const refusal = ownAgentRefusal(input.device, input.engine)
  const room = input.liveOnDevice < OWN_AGENT_JOBS_PER_COMPUTER_MAX
  if (!refusal && input.device?.online && room) return { kind: 'hand_over', deviceId: input.deviceId, computer }
  // Why not, in the run's words.
  const why = refusal
    ? refusal.problem.replace(/[.]\s*$/, '')
    : !input.device!.online
      ? `${computer} isn’t connected`
      : `${label} on ${computer} is already running ${OWN_AGENT_JOBS_PER_COMPUTER_MAX} background jobs`
  // Only a computer that is merely offline is worth waiting for: one that
  // said no, can't, or is gone sends nothing to wait for.
  const reason = !refusal && input.device?.online ? 'full' : 'offline'
  const decision = decideUnavailable({ job, origin: 'person', reason, saved: input.saved })
  const waitable = input.canWait && !refusal && !!input.device && !input.device.online
  if (decision.kind === 'wait' && waitable) {
    return { kind: 'wait', deviceId: input.deviceId, computer, waitMinutes: decision.waitMinutes, then: decision.then }
  }
  const then = decision.kind === 'wait' ? decision.then : decision.kind === 'fallback' ? 'fallback' : 'skip'
  if (then === 'fallback') return { kind: 'ours', reason: `${why}, so it ran on our models` }
  return { kind: 'skip', reason: `${why}, so this run was skipped` }
}

// ── The dispatch ────────────────────────────────────────────────────────────

export type WorkRunOwnAgentRoute =
  /** Not an own-agent run (or before 734): the local route and the eve session decide as before. */
  | { kind: 'unchanged' }
  /** On our models, fallen back from the agent: the eve session starts. */
  | { kind: 'ours' }
  /** Handed to the agent: no eve session; the session's end settles the run. */
  | { kind: 'handed'; sessionId: string }
  | { kind: 'waiting'; waitId: string | null }
  | { kind: 'skipped'; reason: string }

type RunRow = {
  status: string
  triggered_by: string | null
  ai_team_member_id: string | null
  flow_id: string | null
  server_helper: string | null
  origin: string | null
  task_prompt: string | null
  fell_back_from: string | null
  own_agent_device_id: string | null
  own_agent_session_id: string | null
  /** 733's column; undefined when 733 isn't there (the hand-over's stamp then leaves it out). */
  local_model_device_id?: string | null
}

const RUN_BASE = 'status, triggered_by, ai_team_member_id, flow_id, server_helper, origin, task_prompt, fell_back_from, own_agent_device_id, own_agent_session_id'

async function readRun(svc: Svc, ref: Ref): Promise<RunRow | null> {
  const read = (cols: string) => svc.from('agent_run').select(cols).eq('id', ref.agentRunId).eq('workspace_id', ref.workspaceId).maybeSingle()
  // Every column the hand-over's stamp writes is read first (C10): a stamp
  // that would fail is found before a session is made.
  let { data, error } = await read(`${RUN_BASE}, local_model_device_id`)
  if (isMissingColumn(error)) ({ data, error } = await read(RUN_BASE))
  // Before 734: no agent to hand anything to; the run goes as before.
  if (isMissingColumn(error)) return null
  if (error) throw new Error(`run read failed: ${error.message}`)
  return (data as RunRow | null) ?? null
}

/** Stamp a run as fallen back from the person's own agent, `engine` (732's column; 734's cleared). */
export async function stampOwnAgentFellBack(svc: Svc, ref: Ref, engine: OwnAgentEngine): Promise<void> {
  const { error } = await svc
    .from('agent_run')
    .update({ fell_back_from: engine, own_agent_device_id: null, own_agent_session_id: null })
    .eq('id', ref.agentRunId)
    .eq('workspace_id', ref.workspaceId)
  if (error && !isMissingColumn(error)) throw new Error(`run stamp failed: ${error.message}`)
}

/**
 * Background jobs live on one computer now (a work run's or a chat turn's). A
 * main-agent session only kept open for the person's next message isn't one:
 * it gives up its place to whatever needs it (store.ts insertBackground).
 */
export async function liveBackgroundJobs(svc: Svc, userId: string, deviceId: string): Promise<number> {
  const { data, error } = await svc
    .from('local_agent_session')
    .select('status, last_signal, stop_requested_at, idempotency_key')
    .eq('user_id', userId)
    .eq('device_id', deviceId)
    .eq('mode', 'background')
    .in('status', ['queued', 'starting', 'running', 'waiting', 'interrupted'])
    .limit(20)
  // A count that can't be read is a full computer (never more than it may run).
  if (error) return OWN_AGENT_JOBS_PER_COMPUTER_MAX
  const { isWarmChatSession } = await import('@/lib/local-agent/store')
  return ((data ?? []) as Array<Parameters<typeof isWarmChatSession>[0]>).filter((r) => !isWarmChatSession(r)).length
}

/**
 * The decision for one dispatch, and what it did (see the file header).
 * Only a run the person started for themselves goes to their computer: no
 * teammate's and no flow's (the same rule as phase 4's local route).
 */
export async function routeWorkRunOwnAgent(svc: Svc, ref: Ref, opts: { afterWait?: boolean; now?: number } = {}): Promise<WorkRunOwnAgentRoute> {
  const run = await readRun(svc, ref)
  if (!run || !run.triggered_by) return { kind: 'unchanged' }
  if (isOwnAgentEngine(run.fell_back_from)) return { kind: 'ours' }
  // A retried dispatch after the hand-over: never a second session.
  if (run.own_agent_session_id) return { kind: 'handed', sessionId: run.own_agent_session_id }
  if (run.ai_team_member_id || run.flow_id) return { kind: 'unchanged' }
  const jobKey = workRunJobKey(run.server_helper, run.origin)
  if (!OWN_AGENT_ENGINE_JOBS.has(jobKey)) return { kind: 'unchanged' }
  const resolved = await resolveJob(jobKey, { userId: run.triggered_by, workspaceId: ref.workspaceId, supabase: svc })
  if (!isOwnAgentEngine(resolved.engine) || !resolved.ownAgent) return { kind: 'unchanged' }
  // A wait's end stamps every run it falls back 'local' (run-waits.ts: its
  // rule ran out, or the person clicked Run now): on our models, and the run
  // records the engine it really fell back from.
  const engine = resolved.engine as OwnAgentEngine
  if (run.fell_back_from) {
    await stampOwnAgentFellBack(svc, ref, engine)
    return { kind: 'ours' }
  }
  const deviceId = resolved.deviceId ?? ''
  const [device] = deviceId ? await readOwnAgentDevices(svc, run.triggered_by, { deviceId, now: opts.now }) : []
  const liveOnDevice = device ? await liveBackgroundJobs(svc, run.triggered_by, deviceId) : 0
  const decision = decideOwnAgent({
    jobKey,
    engine,
    deviceId,
    device: device ?? null,
    liveOnDevice,
    saved: resolved.ruleSource === 'setting' ? resolved.rule : null,
    canWait: !opts.afterWait,
  })
  let next: OwnAgentDecision = decision
  if (decision.kind === 'hand_over') {
    const out = await handOver(svc, ref, { run: { ...run, triggered_by: run.triggered_by }, resolved, deviceId: decision.deviceId })
    if (out.kind !== 'full') return out
    // Another dispatch took the last place at the same moment (S5): the rule, as for a full computer.
    next = decideOwnAgent({ jobKey, engine, deviceId, device: device ?? null, liveOnDevice: OWN_AGENT_JOBS_PER_COMPUTER_MAX, saved: resolved.ruleSource === 'setting' ? resolved.rule : null, canWait: !opts.afterWait })
  }
  switch (next.kind) {
    case 'hand_over':
      // Not reached: a full computer is never handed to.
      return { kind: 'skipped', reason: `${next.computer} has no room for this job` }
    case 'ours':
      await stampOwnAgentFellBack(svc, ref, engine)
      return { kind: 'ours' }
    case 'wait': {
      const waitId = await startJobWait(svc, {
        userId: run.triggered_by,
        workspaceId: ref.workspaceId,
        jobKey,
        deviceId: next.deviceId,
        subjectKind: 'agent_run',
        subjectId: ref.agentRunId,
        label: waitLabel(run.task_prompt ?? ''),
        waitMinutes: next.waitMinutes,
        then: next.then,
        engine,
      }, opts.now !== undefined ? { now: opts.now } : {})
      // Nothing would wake the run: its rule's `then` applies now.
      if (!waitId) {
        if (next.then === 'fallback') {
          await stampOwnAgentFellBack(svc, ref, engine)
          return { kind: 'ours' }
        }
        const reason = `${next.computer} isn’t connected, so this run was skipped`
        await settleQueuedRun(svc, ref, { status: 'failed', reason })
        return { kind: 'skipped', reason }
      }
      return { kind: 'waiting', waitId }
    }
    case 'skip':
      await settleQueuedRun(svc, ref, { status: 'failed', reason: next.reason })
      return { kind: 'skipped', reason: next.reason }
  }
}

/** The session's worker for an own agent's registry id: Claude Code, Codex or GitHub Copilot, nothing else. Pure. */
export function backgroundWorkerOf(worker: string): BackgroundWorkerId {
  const engine = ownAgentEngineOfWorker(worker)
  if (!engine) throw new Error(`${worker} doesn’t run background jobs`)
  return OWN_AGENT_WORKER[engine] as BackgroundWorkerId
}

/** The task line the session carries (the brief itself is get_job_brief's). Pure. */
export function ownAgentRequest(taskPrompt: string | null): string {
  const first = (taskPrompt ?? '').trim().split('\n')[0]?.trim() ?? ''
  const line = first.length > 300 ? `${first.slice(0, 299)}…` : first
  return `${OWN_AGENT_REQUEST_PREFIX} Call get_job_brief first: it holds the whole brief.${line ? ` Task: ${line}` : ''}`
}

/**
 * Hand the run over (C10: check first, ring last). The run must still be
 * queued; the session is made WITHOUT ringing the computer; the run is
 * stamped (one conditional write, every column read beforehand); only then
 * is the computer rung. Anything that fails before the ring ends the session
 * (the computer was never told), so no job runs for a run that isn't
 * stamped with it. A computer already running its two (734's trigger, S5)
 * is "full": the caller's rule applies.
 */
async function handOver(
  svc: Svc,
  ref: Ref,
  args: { run: RunRow & { triggered_by: string }; resolved: ResolvedJob; deviceId: string },
): Promise<WorkRunOwnAgentRoute | { kind: 'full' }> {
  if (args.run.status !== 'queued') return { kind: 'skipped', reason: 'the run was no longer waiting to start' }
  const { createBackgroundSession, endQueuedSession, isOwnAgentFull, ringBackgroundSession } = await import('@/lib/local-agent/store')
  const own = args.resolved.ownAgent!
  let made: Awaited<ReturnType<typeof createBackgroundSession>>
  try {
    made = await createBackgroundSession(
      svc,
      {
        userId: args.run.triggered_by,
        workspaceId: ref.workspaceId,
        deviceId: args.deviceId,
        worker: backgroundWorkerOf(own.worker),
        model: own.model,
        effort: own.effort,
        agentRunId: ref.agentRunId,
        request: ownAgentRequest(args.run.task_prompt),
      },
      { ring: false },
    )
  } catch (err) {
    if (isOwnAgentFull(err)) return { kind: 'full' }
    throw err
  }
  const userId = args.run.triggered_by
  const sessionId = made.session.id
  // A retry that finds this run's one session already over (an earlier
  // hand-over that failed and ended it): no second session, the rule decides.
  if (!made.created && made.session.status !== 'queued') return { kind: 'full' }
  const endUnrung = async () => {
    // Never rung: end it where it stands (queued), else ask it to stop.
    const ended = await endQueuedSession(svc, { userId, sessionId, status: 'cancelled', reason: 'the job could not be handed over' }).catch(() => null)
    if (!ended) await stopOwnAgentSession(svc, { userId, sessionId })
  }
  let stamped: boolean
  try {
    const now = new Date().toISOString()
    const { data, error } = await svc
      .from('agent_run')
      .update({
        own_agent_device_id: args.deviceId,
        own_agent_session_id: sessionId,
        fell_back_from: null,
        ...('local_model_device_id' in args.run ? { local_model_device_id: null } : {}),
        status: 'running',
        started_at: now,
      })
      .eq('id', ref.agentRunId)
      .eq('workspace_id', ref.workspaceId)
      .eq('status', 'queued')
      .select('id')
    if (error) throw new Error(`run stamp failed: ${error.message}`)
    stamped = !!data && data.length > 0
  } catch (err) {
    await endUnrung()
    throw err
  }
  if (!stamped) {
    // The run moved on meanwhile (a cancel): its session goes too.
    await endUnrung()
    return { kind: 'skipped', reason: 'the run was no longer waiting to start' }
  }
  try {
    await mirrorAgentRunStatus(svc, ref, { status: 'running' })
  } catch (err) {
    console.warn('[own-agent] mirror failed:', err instanceof Error ? err.message : err)
  }
  // Last: the computer is told only about a run stamped with its session.
  try {
    await ringBackgroundSession(svc, userId, sessionId)
  } catch (err) {
    // A failure after the ring ends the session (its end settles the run by the rule).
    await stopOwnAgentSession(svc, { userId, sessionId })
    throw err
  }
  return { kind: 'handed', sessionId }
}

/** Ask the computer to stop a background session. Best-effort. */
export async function stopOwnAgentSession(svc: Svc, args: { userId: string; sessionId: string }): Promise<void> {
  try {
    const { requestStop } = await import('@/lib/local-agent/store')
    await requestStop(svc, args.userId, args.sessionId)
  } catch (err) {
    console.warn('[own-agent] stopping a background job failed:', err instanceof Error ? err.message : err)
  }
}

/** A run that was stopped (canceled, reaped): its background session on the computer stops too. Best-effort. */
export async function stopOwnAgentForRun(svc: Svc, ref: Ref): Promise<boolean> {
  const { data, error } = await svc
    .from('agent_run')
    .select('triggered_by, own_agent_session_id')
    .eq('id', ref.agentRunId)
    .eq('workspace_id', ref.workspaceId)
    .maybeSingle()
  if (error || !data) return false
  const row = data as { triggered_by: string | null; own_agent_session_id: string | null }
  if (!row.own_agent_session_id || !row.triggered_by) return false
  await stopOwnAgentSession(svc, { userId: row.triggered_by, sessionId: row.own_agent_session_id })
  return true
}

// ── The session's end ───────────────────────────────────────────────────────

/** A failure the person's own agent can't get past this time (its sign-in, its plan's limit, a rate limit). */
export const OWN_AGENT_FAILOVER_TEXT =
  /not logged in|please run \/login|\blog ?in\b|sign(?:ed)?[ -]?(?:in|out)|authenticat|usage limit|rate[ -]?limit|limit reached|plan(?:'s)? limit|out of (?:credits|usage)|\b429\b|overloaded/i

/** What a background session's end means for its run. Pure. */
export type OwnAgentSessionEnd =
  | { kind: 'open' }
  | { kind: 'finished'; summary: string }
  | { kind: 'failed'; reason: string; failover: boolean }

export function ownAgentSessionEnd(session: {
  status: string
  last_signal: 'ask' | 'finish' | null
  last_signal_text: string | null
  error: string | null
  stop_requested_at?: string | null
}): OwnAgentSessionEnd {
  if (session.status === 'waiting') {
    // Its turn ended: a finish (or an end without one: what it said last).
    // A question has nobody to answer it in a background job: it ends there.
    if (session.last_signal === 'ask') {
      return { kind: 'failed', reason: `Your coding agent stopped to ask: ${(session.last_signal_text ?? '').trim().slice(0, 300) || 'a question'}`, failover: false }
    }
    const summary = (session.last_signal_text ?? '').trim()
    return { kind: 'finished', summary: summary || 'Your coding agent finished without a summary.' }
  }
  if (session.status === 'interrupted') {
    // Its lease lapsed mid-job (the computer slept, quit or lost the network):
    // nobody resumes a background job, so it ends here, without a result.
    return { kind: 'failed', reason: 'Your computer stopped working on this background job before it finished.', failover: true }
  }
  if (session.status === 'failed' || session.status === 'expired' || session.status === 'cancelled') {
    const said = (session.error ?? '').trim()
    const reason =
      session.status === 'expired'
        ? said || 'Your computer didn’t start this background job in time.'
        : session.status === 'cancelled'
          ? said || 'The background job was stopped on your computer.'
          : said || 'Your coding agent failed.'
    // Expired: the computer never took it (no result, the computer's doing).
    return { kind: 'failed', reason, failover: session.status === 'expired' || (session.status === 'failed' && OWN_AGENT_FAILOVER_TEXT.test(said)) }
  }
  return { kind: 'open' }
}

type SessionForSettle = {
  id: string
  user_id: string
  workspace_id: string
  device_id: string
  status: string
  last_signal: 'ask' | 'finish' | null
  last_signal_text: string | null
  error: string | null
  agent_run_id?: string | null
  /** The coding agent the session ran (`claude-code`, `codex`, `copilot`). */
  worker?: string | null
  requested_model?: string | null
  created_at: string
  stop_requested_at?: string | null
}

/**
 * Settle the run a background session drives, once its session's turn is
 * over (see the file header). Idempotent: a run already settled is left as it
 * is, and the usage row is keyed by the session.
 */
export async function settleOwnAgentSession(svc: Svc, session: SessionForSettle, deps: { send?: SendEvent } = {}): Promise<void> {
  const agentRunId = session.agent_run_id
  if (!agentRunId) return
  const end = ownAgentSessionEnd(session)
  if (end.kind === 'open') return
  const ref = { agentRunId, workspaceId: session.workspace_id }
  const { data: run } = await svc
    .from('agent_run')
    .select('status, triggered_by, server_helper, origin, fell_back_from, own_agent_session_id')
    .eq('id', agentRunId)
    .eq('workspace_id', session.workspace_id)
    .maybeSingle()
  const row = run as { status: string; triggered_by: string | null; server_helper: string | null; origin: string | null; fell_back_from: string | null; own_agent_session_id: string | null } | null
  // Only the session the run is stamped with settles it (a stale one never does).
  if (!row || row.own_agent_session_id !== session.id) return
  const jobKey = workRunJobKey(row.server_helper, row.origin)
  await logOwnAgentUsage(svc, session, jobKey)

  if (end.kind === 'finished') {
    await settleWorkRun(svc, ref, { summary: end.summary, deliverables: [] })
    // Its work is done: the computer ends the agent (it waits for nothing).
    if (session.status === 'waiting' && !session.stop_requested_at) await stopOwnAgentSession(svc, { userId: session.user_id, sessionId: session.id })
    return
  }
  // A question nobody can answer: the agent waits for nothing, so it ends.
  if (session.status === 'waiting' && !session.stop_requested_at) await stopOwnAgentSession(svc, { userId: session.user_id, sessionId: session.id })
  try {
    await applyOwnAgentEnding(svc, session, row, ref, jobKey, end, deps)
  } finally {
    // An interrupted session ends AFTER its run is settled (its own stop
    // passes here again and must find the run already decided): it would
    // otherwise hold one of the computer's two places.
    if (session.status === 'interrupted' && !session.stop_requested_at) await stopOwnAgentSession(svc, { userId: session.user_id, sessionId: session.id })
  }
}

async function applyOwnAgentEnding(
  svc: Svc,
  session: SessionForSettle,
  row: { status: string; triggered_by: string | null; fell_back_from: string | null },
  ref: Ref,
  jobKey: JobKey,
  end: { kind: 'failed'; reason: string; failover: boolean },
  deps: { send?: SendEvent },
): Promise<void> {
  const agentRunId = ref.agentRunId
  if (row.status !== 'running' && row.status !== 'queued') return
  if (end.failover && row.triggered_by && row.fell_back_from === null && (await ruleFallsBackFor(svc, row.triggered_by, session.workspace_id, jobKey))) {
    // Once: the run goes back to queued, stamped fell back, and is dispatched
    // on our models. The stamp sends every later dispatch there.
    const { data: back } = await svc
      .from('agent_run')
      .update({ status: 'queued', fell_back_from: ownAgentEngineOfWorker(session.worker) ?? 'claude_code', own_agent_device_id: null, own_agent_session_id: null })
      .eq('id', agentRunId)
      .eq('workspace_id', session.workspace_id)
      .eq('status', row.status)
      .is('fell_back_from', null)
      .select('id')
    if (back && back.length > 0) {
      await (deps.send ?? sendWithInngest)({
        name: 'work/run.requested',
        id: `work-run-own-agent-fallback:${agentRunId}`,
        data: { agent_run_id: agentRunId, workspace_id: session.workspace_id },
      })
      return
    }
  }
  await failOwnAgentRun(svc, ref, end.reason)
}

async function ruleFallsBackFor(svc: Svc, userId: string, workspaceId: string, jobKey: JobKey): Promise<boolean> {
  try {
    const resolved = await resolveJob(jobKey, { userId, workspaceId, supabase: svc })
    const { rule } = effectiveJobRule(jobDefinition(jobKey), 'person', resolved.ruleSource === 'setting' ? resolved.rule : null)
    return ruleFallsBack(rule)
  } catch {
    return false
  }
}

/** Fail a running (or queued) run with the agent's reason, as the outcome route's settleFailed does. */
async function failOwnAgentRun(svc: Svc, ref: Ref, reason: string): Promise<boolean> {
  const { data } = await svc
    .from('agent_run')
    .update({ status: 'failed', error_message: reason.slice(0, 1000), finished_at: new Date().toISOString() })
    .eq('id', ref.agentRunId)
    .eq('workspace_id', ref.workspaceId)
    .in('status', ['queued', 'running'])
    .select('id, action_id')
  if (!data || data.length === 0) return false
  const actionId = (data[0] as { action_id?: string | null }).action_id ?? null
  if (actionId) await svc.from('actions').update({ agent_run_status: 'failed' }).eq('id', actionId)
  await mirrorAgentRunStatus(svc, ref, { status: 'failed', error: reason })
  await emitChildSettled(svc, { childRunId: ref.agentRunId, workspaceId: ref.workspaceId })
  return true
}

/** The usage feature a background session's row carries. */
export const OWN_AGENT_USAGE_FEATURE = 'work_run'

/**
 * One usage row per background session's end: no cost (the person's own
 * agent, on their own plan, on their computer), the agent's engine, place
 * device, the computer, payer own_agent, the run's job. No tokens: the agent
 * reports none to us. Keyed by the session: written once.
 */
export async function logOwnAgentUsage(svc: Svc, session: SessionForSettle, jobKey: JobKey): Promise<void> {
  try {
    const { logUsage } = await import('@/lib/ai/auth')
    const engine = ownAgentEngineOfWorker(session.worker) ?? 'claude_code'
    const worker = OWN_AGENT_WORKER[engine]
    const model = session.requested_model ? `${worker}/${session.requested_model}` : `${worker}/default`
    await logUsage(session.user_id, {
      provider: worker,
      model,
      feature: OWN_AGENT_USAGE_FEATURE,
      inputTokens: 0,
      outputTokens: 0,
      durationMs: Math.max(0, Date.now() - Date.parse(session.created_at)),
      costUsd: 0,
      idempotencyKey: `own-agent-session:${session.id}`,
      metadata: { workspace_id: session.workspace_id, ...(session.agent_run_id ? { agent_run_id: session.agent_run_id } : {}), own_agent_session: session.id },
      ledger: { jobKey, engine, place: 'device', deviceId: session.device_id, payer: 'own_agent' },
    })
  } catch (err) {
    console.warn('[own-agent] usage row failed:', err instanceof Error ? err.message : err)
  }
}
