/**
 * The main agent answered by the person's own Claude Code, Codex or GitHub Copilot on their
 * own computer (docs/plans/models-and-jobs.md, "Built: the main agent on your
 * Claude Code"), chosen per job: `main_messages` (their own messages from
 * Slack, by text and in team chat) and `main_scheduled` (the turns the agent
 * takes on its own in the home thread: check-ins, the digest, the Dreamer's
 * and helpers' reports, relays).
 *
 * What is handed over is the TURN, never a model call: our server does not
 * call the agent, never sees its sign-in and sends nothing through the
 * person's plan. The computer's app starts the agent, restricted
 * (our tools only, over our MCP server `ni`; no shell, no files; `report` and
 * `finish {summary}` its only manager tools) in a background session with no
 * run (store.ts createChatTurnSession; the key names the turn). The agent
 * reads the turn with `get_job_brief` (the main agent's own system prompt,
 * the conversation so far and the new message, and how to answer), calls
 * tools through the Mac body's worker path (every risky call held as the
 * person's card), and its `finish` summary IS the reply.
 *
 * The home-turn consumers (src/lib/inngest/{home-turn,slack-turn,text-turn,
 * team-chat-turn}.ts) run it between the claim and the send:
 *   1. `own-agent-start` (startOwnAgentHomeTurn): the job set to Claude Code,
 *      Codex or GitHub Copilot and the computer ready (online, its app says
 *      `backgroundJobs` (for Codex, 0.2.123 on; GitHub Copilot, 0.2.125 on), the agent offered there, the computer's own
 *      yes, room for one more) → the
 *      session is made, then the computer rung. Not ready → our models right
 *      away for the person's messages; a scheduled turn by its rule (skip
 *      skips it; wait or fall back: our models now, since a turn that waits
 *      would hold the thread's lease).
 *   2. `own-agent-check-n` / `own-agent-wait-n` (checkOwnAgentTurn): woken by
 *      the session's end (settleOwnAgentChatTurn's event) or every
 *      OWN_AGENT_TURN_POLL. Not claimed within OWN_AGENT_TURN_CLAIM_DEADLINE_MS
 *      → the session is ended where it stands (queued) and the turn falls
 *      back to our models. Still working at OWN_AGENT_TURN_CEILING_MS → the
 *      computer is asked to stop; its end is then the answer.
 *   3. the consumer's own send step, with ownAgentHomeTurnResult in place of
 *      the eve send: the SAME finish path (finishHomeTurn writes the reply as
 *      `home-turn:<row>`, its source line naming "Codex on <computer>";
 *      a channel turn posts it back).
 *
 * Never a fall-back once the agent started: a session that ended without a
 * finish after its computer took it may already have changed something
 * (an internal write runs at once), so the person is told in the reply, and
 * nothing is run a second time on our models.
 *
 * The person's own messages typed in the app's chat come the same way, as a
 * home turn of reason 'app_message' (src/lib/inngest/app-message-turn.ts),
 * in the home thread only: the chat's mint says when to hand the next one
 * over (ownAgentTakesAppMessages), api/account/chat/hand-over writes it and
 * asks for the turn, and the reply arrives as the turn's message, live.
 *
 * Not here (see the plan's "Not verified"): the turns that carry a person's
 * yes on a card (reason 'approval') and phone calls stay on our models.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { jobDefinition, OWN_AGENT_WORKER, isOwnAgentEngine, ownAgentEngineOfWorker } from '@/lib/ai/jobs/catalog'
import type { BackgroundWorkerId } from '@/lib/environments/types'
import { HOME_TURN_REASON_JOB } from '@/lib/ai/jobs/keys'
import { THIRD_PARTY_HOME_TURN_REASONS } from '@/lib/ai/jobs/local-route'
import { effectiveJobRule } from '@/lib/ai/jobs/offline'
import { resolveJob } from '@/lib/ai/jobs/resolve'
import { readConversationJobSetting } from '@/lib/ai/jobs/conversation-setting'
import { ownAgentRefusal, OWN_AGENT_LABELS, type OwnAgentDevice } from '@/lib/ai/jobs/own-agent'
import type { JobRule } from '@/lib/ai/jobs/catalog'
import type { OwnAgentEngine } from '@/lib/ai/jobs/api-types'
import { readOwnAgentDevices } from '@/lib/local-agent/own-agent-devices'
import type { ChatTurnJob } from '@/lib/local-agent/chat-turn-key'
import { chatTurnOfKey } from '@/lib/local-agent/chat-turn-key'
import type { SendEvent } from '@/lib/local-agent/presence'
import { HOME_TURN_QUIET, isQuietReply, type HomeTurnRequestedData } from './home-turn'
import { createEveTurnPartsState, snapshotEveTurnParts } from './eve-turn-parts'
import {
  homeTurnUpdateBody,
  newHomeTurnReadState,
  sendHomeTurn,
  touchHomeTurn,
  type HomeTurnPlan,
  type HomeTurnRow,
  type HomeTurnStepResult,
} from './home-turn-server'
import { homeTurnMessageId } from './home-turn'
import { appMessageTurnsReady } from './app-message-ready'

type Svc = SupabaseClient

/** How long the computer has to take the turn before it runs on our models instead. */
export const OWN_AGENT_TURN_CLAIM_DEADLINE_MS = 45_000
/** The longest a turn on the person's own agent may run: then the computer is asked to stop, and its end is the answer. */
export const OWN_AGENT_TURN_CEILING_MS = 10 * 60_000
/** How long one wait for the session's end lasts before the turn looks again (Inngest duration). */
export const OWN_AGENT_TURN_POLL = '15s'
/** The most waits (the ceiling, the stop's own end and some room). */
export const OWN_AGENT_TURN_MAX_WAITS = 48
/** The event a chat turn's session sends when it ends. */
export const OWN_AGENT_TURN_SETTLED_EVENT = 'local-agent/own-agent-turn.settled'
/** The longest reply (the adapter's own bound on `finish`'s summary). */
export const OWN_AGENT_REPLY_MAX_CHARS = 8000
/** The usage feature a chat turn's session row carries. */
export const OWN_AGENT_TURN_USAGE_FEATURE = 'ai_chat'
/** How much of the turn's update the session's request holds (the store's limit is 16,000 bytes). */
const REQUEST_MAX_BYTES = 15_000
/** At most this many background jobs on one computer (own-agent-run.ts OWN_AGENT_JOBS_PER_COMPUTER_MAX). */
const JOBS_PER_COMPUTER_MAX = 2

async function sendWithInngest(event: { name: string; id?: string; data: Record<string, unknown> }): Promise<unknown> {
  const { inngest } = await import('@/lib/inngest/client')
  return inngest.send(event)
}

// ── The decision (pure) ─────────────────────────────────────────────────────

/**
 * The job of a home turn that the person's own agent may answer, or null. Not a turn
 * that carries the person's yes on a card (`approval`: the approved call ran
 * on our server, and eve's turn that held it goes on there), not a call, not
 * a guest's turn (their agent is the owner's, on our models), not a turn
 * that carries another person's words. Pure.
 */
export function ownAgentTurnJob(data: Pick<HomeTurnRequestedData, 'reason' | 'guestId'>): ChatTurnJob | null {
  if (data.guestId || data.reason === 'approval' || data.reason === 'call') return null
  // Another person's words (a guest's ask, another person's agent asking or
  // answering) never drive the owner's own agent and never go to their
  // computer: those turns stay on our models (local-route.ts
  // THIRD_PARTY_HOME_TURN_REASONS), where a guest's ask is also answered.
  if (THIRD_PARTY_HOME_TURN_REASONS.has(data.reason)) return null
  // The person's message typed in the app (735): always theirs to answer, whatever the reason table says.
  if (data.reason === 'app_message') return 'main_messages'
  const job = (HOME_TURN_REASON_JOB as Record<string, string>)[data.reason]
  return job === 'main_messages' || job === 'main_scheduled' ? job : null
}

export type OwnAgentTurnDecision =
  | { kind: 'hand_over'; deviceId: string; computer: string }
  /** Run on our models now, the reply marked as fallen back. */
  | { kind: 'ours'; reason: string }
  /** This scheduled turn doesn't happen (its rule skips). */
  | { kind: 'skip'; reason: string }

/**
 * Whether the turn goes to the person's own agent. The person's messages never wait and
 * are never skipped: our models answer at once. A scheduled turn follows its
 * rule, a wait counted as falling back (a turn that waited would hold the
 * thread's lease for every other turn). Pure.
 */
export function decideOwnAgentTurn(input: {
  job: ChatTurnJob
  engine: OwnAgentEngine
  deviceId: string
  device: OwnAgentDevice | null
  liveOnDevice: number
  saved: JobRule | null
}): OwnAgentTurnDecision {
  const label = OWN_AGENT_LABELS[input.engine]
  const computer = input.device?.name.trim() || 'your computer'
  const refusal = ownAgentRefusal(input.device, input.engine)
  if (!refusal && input.device?.online && input.liveOnDevice < JOBS_PER_COMPUTER_MAX) return { kind: 'hand_over', deviceId: input.deviceId, computer }
  const why = refusal
    ? refusal.problem.replace(/[.]\s*$/, '')
    : !input.device!.online
      ? `${computer} isn’t connected`
      : `${label} on ${computer} is already running ${JOBS_PER_COMPUTER_MAX} background jobs`
  if (input.job === 'main_scheduled') {
    const { rule } = effectiveJobRule(jobDefinition(input.job), 'person', input.saved)
    if (rule.ifUnavailable === 'skip') return { kind: 'skip', reason: `${why}, so this turn was skipped` }
  }
  return { kind: 'ours', reason: `${why}, so our models answered` }
}

// ── The reply (pure) ────────────────────────────────────────────────────────

/** How a chat turn's session ended, as its row says. Pure. */
export type OwnAgentTurnEnd =
  | { kind: 'open' }
  | { kind: 'finished'; summary: string }
  | { kind: 'failed'; reason: string }

export function ownAgentTurnEnd(session: {
  worker?: string | null
  status: string
  last_signal: 'ask' | 'finish' | null
  last_signal_text: string | null
  error: string | null
}): OwnAgentTurnEnd {
  if (session.status === 'waiting') {
    // Its turn ended. A question has nobody to answer it here: its words are the reply (it asks the person).
    return { kind: 'finished', summary: (session.last_signal_text ?? '').trim() }
  }
  if (session.status === 'interrupted') return { kind: 'failed', reason: 'Your computer stopped working on it before it finished.' }
  if (session.status === 'failed' || session.status === 'expired' || session.status === 'cancelled') {
    const said = (session.error ?? '').trim()
    const reason =
      session.status === 'expired'
        ? said || 'Your computer didn’t start it in time.'
        : session.status === 'cancelled'
          ? said || 'It was stopped on your computer.'
          : said || `${OWN_AGENT_LABELS[ownAgentEngineOfWorker(session.worker) ?? 'claude_code']} failed.`
    return { kind: 'failed', reason }
  }
  return { kind: 'open' }
}

/**
 * The words written for the turn. A finish's summary as it is (at most
 * OWN_AGENT_REPLY_MAX_CHARS); on a scheduled turn the no-reply marker stays
 * (finishHomeTurn writes nothing for it); the person's own message always
 * gets a reply. A session that ended without a finish, or was still open at
 * the ceiling, tells the person, and says nothing was run again. Pure.
 */
export function ownAgentReplyText(end: OwnAgentTurnEnd, job: ChatTurnJob, who: string): string {
  if (end.kind === 'finished') {
    const text = end.summary.slice(0, OWN_AGENT_REPLY_MAX_CHARS)
    if (isQuietReply(text)) return job === 'main_scheduled' ? HOME_TURN_QUIET : `${who} finished without a reply.`
    return text
  }
  const reason = end.kind === 'failed' ? end.reason.trim().replace(/\s+/g, ' ').slice(0, 400) : 'It was still working when its time ran out.'
  return `${who} stopped before it answered. ${/[.!?]$/.test(reason) ? reason : `${reason}.`} It may already have done part of the work, so nothing was run again on our models. Ask again if you’d like another try.`
}

// ── Step 1: the hand-over ───────────────────────────────────────────────────

type ResolvedOwnAgent = Awaited<ReturnType<typeof resolveJob>> & { ownAgent: NonNullable<Awaited<ReturnType<typeof resolveJob>>['ownAgent']> }

/**
 * The job's setting and its computer, read, and the decision on them
 * (decideOwnAgentTurn): `none` when the job isn't on a computer's own agent.
 * The hand-over and the
 * app's mint (ownAgentTakesAppMessages) read the same.
 */
async function ownAgentReadiness(
  svc: Svc,
  job: ChatTurnJob,
  ids: { userId: string; workspaceId: string },
  deps: { now?: number },
): Promise<
  | { kind: 'none' }
  | {
      kind: 'decided'
      resolved: ResolvedOwnAgent
      engine: OwnAgentEngine
      deviceId: string
      device: OwnAgentDevice | null
      liveOnDevice: number
      saved: JobRule | null
      decision: OwnAgentTurnDecision
    }
> {
  const resolved = await resolveJob(job, { userId: ids.userId, workspaceId: ids.workspaceId, supabase: svc })
  if (!isOwnAgentEngine(resolved.engine) || !resolved.ownAgent) return { kind: 'none' }
  const engine = resolved.engine as OwnAgentEngine
  const deviceId = resolved.deviceId ?? ''
  const { liveBackgroundJobs } = await import('@/lib/agent-run/own-agent-run')
  const [device] = deviceId ? await readOwnAgentDevices(svc, ids.userId, { deviceId, now: deps.now }) : []
  const liveOnDevice = device ? await liveBackgroundJobs(svc, ids.userId, deviceId) : 0
  const saved = resolved.ruleSource === 'setting' ? resolved.rule : null
  const decision = decideOwnAgentTurn({ job, engine, deviceId, device: device ?? null, liveOnDevice, saved })
  return { kind: 'decided', resolved: resolved as ResolvedOwnAgent, engine, deviceId, device: device ?? null, liveOnDevice, saved, decision }
}

/**
 * Whether the person's next message typed in the app goes to their own
 * coding agent (the chat mint's `handOver`, api/account/chat/eve-session):
 * the main agent's messages set to the person's own coding agent (readConversationJobSetting,
 * the job's row or the account's pick) and the computer ready now, by the
 * same check the hand-over makes. Never throws: a read that fails is no.
 * Readiness can change before the turn runs; the turn then falls back to our
 * models itself, server-side, as any of the job's turns. Off until migration
 * 735 is applied (app-message-ready.ts), asked only once the setting names
 * an own agent.
 */
export async function ownAgentTakesAppMessages(
  reader: Svc,
  ids: { userId: string; workspaceId: string },
  deps: { now?: number; service?: () => Svc | Promise<Svc> } = {},
): Promise<boolean> {
  try {
    // The setting first, read with the caller's client (their own row is
    // theirs to read): most mints stop here, with nothing else read.
    const setting = await readConversationJobSetting(reader, ids.userId, 'main_messages')
    if (!setting || !isOwnAgentEngine(setting.engine)) return false
    const svc = deps.service ? await deps.service() : reader
    // The database must take the turn's reason (migration 735): until then the message runs on our models.
    if (!(await appMessageTurnsReady(svc))) return false
    const ready = await ownAgentReadiness(svc, 'main_messages', ids, deps)
    return ready.kind === 'decided' && ready.decision.kind === 'hand_over'
  } catch {
    return false
  }
}

export type OwnAgentTurnStart =
  /** The job isn't on an own agent (or not a job it answers): the turn goes as before. */
  | { kind: 'none' }
  | { kind: 'ours'; reason: string; engine?: OwnAgentEngine }
  | { kind: 'skip'; reason: string }
  /** `engine` is absent on a turn handed before Codex could answer one (a step's saved output): it was Claude Code's. */
  | { kind: 'handed'; sessionId: string; label: string; job: ChatTurnJob; handedAt: number; model: string | null; engine?: OwnAgentEngine }

/** The session's request: the turn's update, within the store's limit. Pure. */
export function ownAgentTurnRequest(update: string): string {
  let text = update
  while (new TextEncoder().encode(text).length > REQUEST_MAX_BYTES) text = text.slice(0, Math.floor(text.length * 0.9))
  return text
}

/**
 * Step 1 (see the header). `plan` must be the hydrated one (a channel turn's
 * words read back), or a loader for it, read only once the turn is handed
 * over; the step returns ids and labels only, never words. Idempotent on the
 * turn: a retried step finds the session it made.
 *
 * Every turn of every person passes here, so the job's stored setting is
 * read first, alone (readConversationJobSetting): a person whose job isn't
 * on a computer's own agent costs that one read and nothing else.
 */
export async function startOwnAgentHomeTurn(
  svc: Svc,
  data: HomeTurnRequestedData,
  plan: HomeTurnPlan | (() => Promise<HomeTurnPlan>),
  row: Pick<HomeTurnRow, 'id'>,
  deps: { now?: number } = {},
): Promise<OwnAgentTurnStart> {
  const job = ownAgentTurnJob(data)
  if (!job) return { kind: 'none' }
  const setting = await readConversationJobSetting(svc, data.userId, job)
  if (!setting || !isOwnAgentEngine(setting.engine)) return { kind: 'none' }
  const ready = await ownAgentReadiness(svc, job, data, deps)
  if (ready.kind !== 'decided') return ready
  const { resolved, engine, deviceId, device, liveOnDevice, saved, decision } = ready
  if (decision.kind === 'ours') return { ...decision, engine }
  if (decision.kind !== 'hand_over') return decision
  const hydrated = typeof plan === 'function' ? await plan() : plan
  const update = homeTurnUpdateBody(row.id, data.reason, hydrated)
  if (!update) return { kind: 'none' }

  const { createChatTurnSession, isOwnAgentFull, ringBackgroundSession } = await import('@/lib/local-agent/store')
  const label = `${OWN_AGENT_LABELS[engine]} on ${decision.computer}`
  const personWords = job === 'main_messages' ? (hydrated.channelMessages ?? []).map((m) => m.text) : []
  let made: Awaited<ReturnType<typeof createChatTurnSession>>
  try {
    made = await createChatTurnSession(svc, {
      userId: data.userId,
      workspaceId: data.workspaceId,
      deviceId: decision.deviceId,
      worker: OWN_AGENT_WORKER[engine] as BackgroundWorkerId,
      model: resolved.ownAgent.model,
      effort: resolved.ownAgent.effort,
      job,
      conversationId: data.conversationId,
      turnId: row.id,
      request: ownAgentTurnRequest(update),
      personWords,
    })
  } catch (err) {
    if (!isOwnAgentFull(err)) throw err
    // Another job took the last place at the same moment: as for a full computer.
    const full = decideOwnAgentTurn({ job, engine, deviceId, device: device ?? null, liveOnDevice: JOBS_PER_COMPUTER_MAX, saved })
    if (full.kind === 'hand_over') return { kind: 'ours', reason: `${label} had no room for it, so our models answered`, engine }
    return full.kind === 'ours' ? { ...full, engine } : full
  }
  const handed = { kind: 'handed' as const, sessionId: made.session.id, label, job, handedAt: Date.parse(made.session.createdAt) || (deps.now ?? Date.now()), model: resolved.ownAgent.model, engine }
  // A retried step: the session it made already. Never rung twice once taken.
  if (!made.created && made.session.status !== 'queued') return handed
  await ringBackgroundSession(svc, data.userId, made.session.id)
  return handed
}

// ── Step 2: waiting for it ──────────────────────────────────────────────────

export type OwnAgentTurnProgress =
  | { kind: 'working' }
  /** Its session ended (or was stopped at the ceiling and ended): the answer step reads it. */
  | { kind: 'ended' }
  /** The computer never took it: the turn runs on our models. */
  | { kind: 'fallback'; reason: string }

/** Where the turn's session stands (see the header). Ids only. */
export async function checkOwnAgentTurn(
  svc: Svc,
  args: { userId: string; sessionId: string; label: string; handedAt: number; rowId: string },
  deps: { now?: number } = {},
): Promise<OwnAgentTurnProgress> {
  const now = deps.now ?? Date.now()
  // The turn's lease: a row nobody touched for a while is another run's to resume.
  await touchHomeTurn(svc, args.rowId)
  const { loadSession, endQueuedSession, requestStop } = await import('@/lib/local-agent/store')
  const row = await loadSession(svc, args.userId, args.sessionId)
  if (!row) return { kind: 'fallback', reason: `${args.label} lost the turn, so our models answered` }
  if (row.status === 'queued') {
    if (now - args.handedAt < OWN_AGENT_TURN_CLAIM_DEADLINE_MS) return { kind: 'working' }
    const reason = `${args.label} didn’t pick it up in time, so our models answered`
    const ended = await endQueuedSession(svc, { userId: args.userId, sessionId: args.sessionId, status: 'cancelled', reason })
    // Taken meanwhile: it is the computer's now.
    return ended ? { kind: 'fallback', reason } : { kind: 'working' }
  }
  const end = ownAgentTurnEnd(row)
  if (end.kind === 'open') {
    if (now - args.handedAt >= OWN_AGENT_TURN_CEILING_MS && !row.stop_requested_at) await requestStop(svc, args.userId, args.sessionId).catch(() => null)
    return { kind: 'working' }
  }
  // Ended before any computer took it (the row's own backstop): nothing ran.
  if (!row.claimed_at) return { kind: 'fallback', reason: `${args.label} never started it, so our models answered` }
  return { kind: 'ended' }
}

/** The step tools the wait uses (Inngest's, or a test's). */
export interface OwnAgentTurnSteps {
  run<T>(id: string, fn: () => Promise<T>): Promise<unknown>
  waitForEvent(id: string, opts: { event: string; timeout: string; if?: string }): Promise<unknown>
}

export type OwnAgentHomeTurn =
  | { kind: 'none' }
  | { kind: 'ours'; reason: string; engine?: OwnAgentEngine }
  | { kind: 'skip'; reason: string }
  | { kind: 'answered'; sessionId: string; label: string; job: ChatTurnJob; model: string | null; engine?: OwnAgentEngine }

/**
 * Steps 1 and 2, as the consumers run them after the claim. `start` is the
 * consumer's own step body for step 1 (it hydrates a channel turn's plan
 * first). Answered: the consumer's send step builds the reply with
 * ownAgentHomeTurnResult. Ours: the consumer's send step runs on our models
 * with the plan's `ownAgentFellBack` set.
 */
export async function runOwnAgentHomeTurn(
  step: OwnAgentTurnSteps,
  data: HomeTurnRequestedData,
  row: Pick<HomeTurnRow, 'id'>,
  start: () => Promise<OwnAgentTurnStart>,
  svc: () => Svc,
): Promise<OwnAgentHomeTurn> {
  const started = (await step.run('own-agent-start', start)) as OwnAgentTurnStart
  if (started.kind !== 'handed') return started
  const handed = { userId: data.userId, sessionId: started.sessionId, label: started.label, handedAt: started.handedAt, rowId: row.id }
  for (let n = 1; n <= OWN_AGENT_TURN_MAX_WAITS; n++) {
    const progress = (await step.run(`own-agent-check-${n}`, () => checkOwnAgentTurn(svc(), handed))) as OwnAgentTurnProgress
    if (progress.kind === 'fallback') return { kind: 'ours', reason: progress.reason, engine: started.engine }
    if (progress.kind === 'ended') break
    await step.waitForEvent(`own-agent-wait-${n}`, {
      event: OWN_AGENT_TURN_SETTLED_EVENT,
      timeout: OWN_AGENT_TURN_POLL,
      if: `async.data.sessionId == '${started.sessionId}'`,
    })
  }
  // Past the last wait the answer step reads whatever the session says (an open one: it ran out of time).
  // A turn handed before Codex could answer one carries no engine: it was Claude Code's.
  return { kind: 'answered', sessionId: started.sessionId, label: started.label, job: started.job, model: started.model, engine: started.engine ?? 'claude_code' }
}

// ── Step 3: the answer, in the consumer's send step ─────────────────────────

/**
 * The turn's read result from its session (in place of reading eve's): its
 * reply as one text part, marked as the agent's, ready for finishHomeTurn.
 * Inside the consumer's send step, so the words never become a step output.
 */
export async function ownAgentHomeTurnResult(
  svc: Svc,
  data: HomeTurnRequestedData,
  plan: HomeTurnPlan,
  row: Pick<HomeTurnRow, 'id'>,
  answered: Extract<OwnAgentHomeTurn, { kind: 'answered' }>,
): Promise<HomeTurnStepResult> {
  const { loadSession } = await import('@/lib/local-agent/store')
  const session = await loadSession(svc, data.userId, answered.sessionId)
  const end: OwnAgentTurnEnd = session ? ownAgentTurnEnd(session) : { kind: 'failed', reason: 'Its job could not be read.' }
  const text = ownAgentReplyText(end, answered.job, answered.label)
  const parts = createEveTurnPartsState(homeTurnMessageId(row.id))
  parts.parts.push({ type: 'text', text, state: 'done' } as (typeof parts.parts)[number])
  parts.started = true
  const state = {
    ...newHomeTurnReadState(row.id, plan.fromIndex),
    parts: snapshotEveTurnParts(parts),
    ownAgent: { answeredBy: answered.engine ?? 'claude_code', label: answered.label, sessionId: answered.sessionId, model: answered.model, threadSessionId: plan.sessionId || null },
  }
  // A session still open here ran out of time: the computer was asked to stop.
  if (session && end.kind === 'open' && !session.stop_requested_at) {
    const { requestStop } = await import('@/lib/local-agent/store')
    await requestStop(svc, data.userId, answered.sessionId).catch(() => null)
  }
  return { kind: 'read', result: { done: true, end: 'completed', state } }
}

/**
 * A consumer's send, after runOwnAgentHomeTurn: the own agent's answer, or the
 * eve send on our models (marked as fallen back when the job was set to an
 * own agent and it couldn't take the turn).
 */
export function ownAgentSend(svc: Svc, data: HomeTurnRequestedData, plan: HomeTurnPlan, row: HomeTurnRow, own: OwnAgentHomeTurn): Promise<HomeTurnStepResult> {
  if (own.kind === 'answered') return ownAgentHomeTurnResult(svc, data, plan, row, own)
  if (own.kind === 'none') return sendHomeTurn(svc, data, plan, row)
  return sendHomeTurn(svc, data, { ...plan, ownAgentFellBack: own.reason, ...(own.kind === 'ours' && own.engine ? { ownAgentFellBackFrom: own.engine } : {}) }, row)
}

// ── The session's end ───────────────────────────────────────────────────────

type SessionForSettle = {
  id: string
  /** The coding agent the session ran (`claude-code`, `codex`, `copilot`). */
  worker?: string | null
  user_id: string
  workspace_id: string
  device_id: string
  status: string
  last_signal: 'ask' | 'finish' | null
  last_signal_text: string | null
  error: string | null
  idempotency_key: string | null
  requested_model?: string | null
  created_at: string
  claimed_at?: string | null
  stop_requested_at?: string | null
}

/**
 * A chat turn's session ended its turn (store.ts settleActionRunStatus, which
 * every end passes): one usage row (no cost, the agent's engine, place
 * device, payer own_agent, the turn's job) once the computer took it, the
 * agent ended (it waits for nothing), and the turn waiting for it woken.
 * The reply itself is the turn's (finishHomeTurn). Never throws.
 */
export async function settleOwnAgentChatTurn(svc: Svc, session: SessionForSettle, deps: { send?: SendEvent } = {}): Promise<void> {
  const turn = chatTurnOfKey(session.idempotency_key)
  if (!turn) return
  const end = ownAgentTurnEnd(session)
  if (end.kind === 'open') return
  try {
    if (session.claimed_at) await logOwnAgentTurnUsage(svc, session, turn.job)
    // Its work is done, or it is stuck with nobody to resume it: the computer ends the agent.
    if ((session.status === 'waiting' || session.status === 'interrupted') && !session.stop_requested_at) {
      const { stopOwnAgentSession } = await import('@/lib/agent-run/own-agent-run')
      await stopOwnAgentSession(svc, { userId: session.user_id, sessionId: session.id })
    }
    await (deps.send ?? sendWithInngest)({
      name: OWN_AGENT_TURN_SETTLED_EVENT,
      id: `own-agent-turn-settled:${session.id}:${session.status}`,
      data: { sessionId: session.id },
    })
  } catch (err) {
    console.warn('[own-agent-turn] settling failed:', err instanceof Error ? err.message : err)
  }
}

/**
 * One usage row per chat turn's session: no cost (the person's own agent,
 * on their own plan, on their computer), the chat's feature, the agent's
 * engine, place device, payer own_agent, the turn's job. Keyed by the
 * session: written once.
 */
export async function logOwnAgentTurnUsage(svc: Svc, session: SessionForSettle, job: ChatTurnJob): Promise<void> {
  try {
    const { logUsage } = await import('@/lib/ai/auth')
    const engine = ownAgentEngineOfWorker(session.worker) ?? 'claude_code'
    const worker = OWN_AGENT_WORKER[engine]
    await logUsage(session.user_id, {
      provider: worker,
      model: session.requested_model ? `${worker}/${session.requested_model}` : `${worker}/default`,
      feature: OWN_AGENT_TURN_USAGE_FEATURE,
      inputTokens: 0,
      outputTokens: 0,
      durationMs: Math.max(0, Date.now() - Date.parse(session.created_at)),
      costUsd: 0,
      idempotencyKey: `own-agent-session:${session.id}`,
      metadata: { workspace_id: session.workspace_id, own_agent_session: session.id },
      ledger: { jobKey: job, engine, place: 'device', deviceId: session.device_id, payer: 'own_agent' },
    })
  } catch (err) {
    console.warn('[own-agent-turn] usage row failed:', err instanceof Error ? err.message : err)
  }
}
