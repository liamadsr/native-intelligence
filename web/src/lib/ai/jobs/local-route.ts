/**
 * Where a server job set to "A local model on <computer>" runs this time
 * (docs/plans/models-and-jobs.md, phase 4): on the computer's model when it is
 * there and has one picked, else by the job's rule (phase 3's
 * decideUnavailable): wait for the computer, fall back to our models (the
 * job's default), or skip.
 *
 * Only a computer that is offline can be waited on: it sends `device/online`
 * when it comes back (presence.ts). One that is online with no model picked,
 * or that is gone, sends nothing to wait for, so its `wait` applies its
 * `then` at once. A one-shot (a draft, a title) can't wait either: its caller
 * is waiting for the answer, so its `wait` applies its `then` at once too.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { readDeviceModel, deviceReady, type DeviceModel } from '@/lib/local-agent/local-model-calls'
import { jobDefinition, type JobKey, type JobRule, type JobWaitThen } from './catalog'
import { decideUnavailable, effectiveJobRule } from './offline'
import { chatTurnJobOf, type ChatTurnJobClaims } from './keys'
import type { ResolvedJob } from './resolve'
import { isLiveCallConversation, LIVE_CALL_ENDED_GRACE_MS } from '@/lib/live-agent/live-turn-gate'

export type LocalDecision =
  /** Run on the computer's model. `fallbackOnLoss`: the rule falls back, so losing the computer mid-job moves it to our models. */
  | { kind: 'local'; deviceId: string; modelLabel: string; computer: string; fallbackOnLoss: boolean }
  /** Run on our models (the job's default), recorded as fallen back from the computer. */
  | { kind: 'ours'; fellBackFrom: 'local'; reason: string }
  /** Wait for the computer (a work run only), then `then`. */
  | { kind: 'wait'; deviceId: string; computer: string; waitMinutes: number; then: JobWaitThen }
  /** This run doesn't happen. */
  | { kind: 'skip'; reason: string }

/** Whether a rule ends on our models when the computer isn't there. Pure. */
export function ruleFallsBack(rule: JobRule): boolean {
  return rule.ifUnavailable === 'fallback' || (rule.ifUnavailable === 'wait' && rule.waitThen === 'fallback')
}

export interface DecideLocalInput {
  jobKey: JobKey
  deviceId: string
  device: DeviceModel | null
  /** The person's saved rule for the job, or null (the job's own default). */
  saved: JobRule | null
  /** The work can wait (a background run): false for a one-shot whose caller waits on it. */
  canWait: boolean
}

/** The decision (see the file header). Pure. */
export function decideLocal(input: DecideLocalInput): LocalDecision {
  const job = jobDefinition(input.jobKey)
  const { rule } = effectiveJobRule(job, 'person', input.saved)
  const computer = input.device?.name.trim() || 'your computer'
  if (deviceReady(input.device)) {
    return { kind: 'local', deviceId: input.deviceId, modelLabel: input.device.modelLabel, computer, fallbackOnLoss: ruleFallsBack(rule) }
  }
  const why = !input.device
    ? 'that computer isn’t one of yours any more'
    : !input.device.online
      ? `${computer} isn’t connected`
      : input.device.modelProblem
        ? input.device.modelProblem.split('. ')[0].replace(/\.$/, '')
        : `${computer} has no local model picked`
  const decision = decideUnavailable({ job, origin: 'person', reason: 'offline', saved: input.saved })
  const waitable = input.canWait && !!input.device && !input.device.online
  if (decision.kind === 'wait' && waitable) {
    return { kind: 'wait', deviceId: input.deviceId, computer, waitMinutes: decision.waitMinutes, then: decision.then }
  }
  const then = decision.kind === 'wait' ? decision.then : decision.kind === 'fallback' ? 'fallback' : 'skip'
  if (then === 'fallback') return { kind: 'ours', fellBackFrom: 'local', reason: `${why}, so it ran on our models` }
  return { kind: 'skip', reason: `${why}, so this run was skipped` }
}

/**
 * The decision for a job the person set to a computer's model (`resolved`:
 * resolveJob's answer, engine `local`). One read of the computer. A failed
 * read is treated as the computer not being there.
 */
export async function routeLocalJob(
  svc: SupabaseClient,
  args: { userId: string; resolved: ResolvedJob; canWait: boolean; now?: number },
): Promise<LocalDecision> {
  const deviceId = args.resolved.deviceId ?? ''
  const device = deviceId ? await readDeviceModel(svc, args.userId, deviceId, args.now, args.resolved.localModel ?? null).catch(() => null) : null
  return decideLocal({
    jobKey: args.resolved.jobKey,
    deviceId,
    device,
    saved: args.resolved.ruleSource === 'setting' ? args.resolved.rule : null,
    canWait: args.canWait,
  })
}

/** The words a usage row, a run or a log line carries for a decision. Pure. */
export function localDecisionWords(d: LocalDecision): string {
  switch (d.kind) {
    case 'local':
      return `runs on ${d.modelLabel} on ${d.computer}`
    case 'ours':
    case 'skip':
      return d.reason
    case 'wait':
      return `waits for ${d.computer}`
  }
}

/**
 * Before each step of a work run on a computer's model (the work agent asks
 * GET /api/internal/local-model/v1/ready): where the step runs.
 *   - 'local': the computer is there with a model picked.
 *   - 'ours': it isn't, and the job's rule falls back (or the person has since
 *     moved the job off the computer). The run is re-stamped: no computer,
 *     fell back from 'local' (its usage rows and its page say so), and the
 *     agent runs this step and the rest on the run's own model.
 *   - refused: it isn't, and the rule doesn't fall back (a run already
 *     started can't wait: it holds a slot). The step fails with the sentence.
 * The computer is the run's stamped one; the rule is the person's current one.
 */
export type LocalStepReadiness = { where: 'local' } | { where: 'ours' } | { where: 'refused'; reason: string }

export async function localStepReadiness(
  svc: SupabaseClient,
  args: { userId: string; agentRunId: string; deviceId: string; jobKey: JobKey; resolved: ResolvedJob; now?: number },
): Promise<LocalStepReadiness> {
  // The job's own model as the person's setting says now (they may have changed it since the run started).
  const own = args.resolved.engine === 'local' ? (args.resolved.localModel ?? null) : null
  const device = await readDeviceModel(svc, args.userId, args.deviceId, args.now, own).catch(() => null)
  if (deviceReady(device)) return { where: 'local' }
  const stillLocal = args.resolved.engine === 'local'
  const decision = stillLocal
    ? decideLocal({ jobKey: args.jobKey, deviceId: args.deviceId, device, saved: args.resolved.ruleSource === 'setting' ? args.resolved.rule : null, canWait: false })
    : null
  if (decision && decision.kind === 'skip') return { where: 'refused', reason: `${decision.reason.replace(/, so this run was skipped$/, '')}, so this run stopped.` }
  const { error } = await svc
    .from('agent_run')
    .update({ local_model_device_id: null, ...(stillLocal ? { fell_back_from: 'local' } : {}) })
    .eq('id', args.agentRunId)
  if (error) return { where: 'refused', reason: 'The run couldn’t move to our models.' }
  return { where: 'ours' }
}

/**
 * The home-turn reasons whose turn carries another person's words: a guest's
 * ask, another person's agent asking, and its answer. They always run on our
 * models (never a computer's model, never the person's Claude Code:
 * own-agent-turn.ts ownAgentTurnJob), so a model we do not run never acts on
 * a third party's words and those words never leave our servers.
 */
export const THIRD_PARTY_HOME_TURN_REASONS: ReadonlySet<string> = new Set(['guest_ask', 'agent_ask', 'agent_answer'])

/** The surface of a turn answering another person's agent (channel-turn.ts NI_CHANNEL: agent_ask's channel). */
export const THIRD_PARTY_AGENT_SURFACE = 'dial8'

/**
 * Conversations on a computer's model (docs/plans/models-and-jobs.md, "Built:
 * conversations on a local model"): the main agent's two jobs. Only the
 * person's own home thread and its server turns run there: a teammate's chat
 * (the bot's model), a guest's turn and a device ask (quick asks), a phone
 * call (phone calls), a relay into a bot's thread and the server's idle
 * compaction never do. Nor does a home turn that carries a third party's
 * words (THIRD_PARTY_HOME_TURN_REASONS): those words never go to the
 * person's computer, and a model we do not run never answers a guest. Pure.
 */
export function localConversationJob(claims: ChatTurnJobClaims): 'main_messages' | 'main_scheduled' | null {
  if (claims.teammateId || claims.guestId || claims.relay) return null
  if (claims.surface === 'device_ask' || claims.surface === 'call') return null
  if (claims.server === 'idle_compaction') return null
  if (claims.server === 'home_turn' && claims.homeTurnReason && THIRD_PARTY_HOME_TURN_REASONS.has(claims.homeTurnReason)) return null
  // Another person's agent's message (agent_ask's channel turn; its token names no home-turn reason).
  if (claims.surface === THIRD_PARTY_AGENT_SURFACE) return null
  const job = chatTurnJobOf(claims)
  return job === 'main_messages' || job === 'main_scheduled' ? job : null
}

/**
 * Whether a turn could be the person's own chat with their agent during a
 * call: their own message typed in the app (never a channel's, a server's or
 * a relayed one). Whether the conversation IS a call's is a read
 * (isLiveCallConversation). Pure.
 */
export function mayBeLiveCallChat(claims: ChatTurnJobClaims): boolean {
  return localConversationJob(claims) === 'main_messages' && !claims.server && !claims.surface && !claims.relay
}

/**
 * The job whose setting places a chat turn on a computer. The person's chat
 * with their agent during one of their own calls follows Meetings ("Your
 * agent during a live meeting"), not the main agent's messages: the owner's
 * word, 2026-12-07. Every other turn: localConversationJob. One read of the
 * conversation, only for a turn that could be a call's chat. A call that
 * ended a little while ago still counts (LIVE_CALL_ENDED_GRACE_MS), so a turn
 * that started during it keeps its place.
 */
export async function localTurnJob(
  svc: SupabaseClient,
  claims: ChatTurnJobClaims & { conversationId: string; workspaceId: string; userId: string },
  now?: number,
): Promise<'main_messages' | 'main_scheduled' | 'meetings' | null> {
  const base = localConversationJob(claims)
  if (!mayBeLiveCallChat(claims)) return base
  const live = await isLiveCallConversation(svc, {
    conversationId: claims.conversationId,
    workspaceId: claims.workspaceId,
    userId: claims.userId,
    endedGraceMs: LIVE_CALL_ENDED_GRACE_MS,
    now,
  })
  return live ? 'meetings' : base
}

/**
 * How long one model call of a conversation turn may wait for the computer
 * (its `until`): the route's own pick-up and answer limits would let a turn
 * the person is watching sit for five minutes on one step.
 */
export const CHAT_LOCAL_CALL_MS = 4 * 60 * 1000

/**
 * A conversation turn's decision. A conversation can't wait (someone, or the
 * home thread, is waiting on the turn), so `wait` applies its `then` at once.
 * The person's own message is always answered: where its rule would skip, it
 * runs on our models instead and says so. A scheduled turn may be skipped.
 * Pure.
 */
export function decideConversationLocal(input: Omit<DecideLocalInput, 'canWait'>): LocalDecision {
  const decision = decideLocal({ ...input, canWait: false })
  if (decision.kind === 'skip' && input.jobKey === 'main_messages') {
    const why = decision.reason.replace(/, so this run was skipped$/, '')
    return { kind: 'ours', fellBackFrom: 'local', reason: `${why}; your own messages are always answered, so it ran on our models` }
  }
  return decision
}

/** routeLocalJob for a conversation turn (decideConversationLocal). One read of the computer; a failed read is the computer not being there. */
export async function routeConversationLocal(
  svc: SupabaseClient,
  args: { userId: string; resolved: ResolvedJob; now?: number },
): Promise<LocalDecision> {
  const deviceId = args.resolved.deviceId ?? ''
  const device = deviceId ? await readDeviceModel(svc, args.userId, deviceId, args.now, args.resolved.localModel ?? null).catch(() => null) : null
  return decideConversationLocal({
    jobKey: args.resolved.jobKey,
    deviceId,
    device,
    saved: args.resolved.ruleSource === 'setting' ? args.resolved.rule : null,
  })
}
