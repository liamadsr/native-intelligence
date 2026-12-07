/**
 * A chat turn on the model on the person's computer, as the tool route sees
 * it (docs/plans/models-and-jobs.md, "Built: conversations on a local
 * model"). The computer's model answers here with no reviewer of ours in its
 * loop, so on such a turn:
 *   - a withheld tool (off-server-tools.ts withheldOnLocalChat: the web, the
 *     board's status changes that fire webhooks, Google's URL inspection,
 *     the browser's navigation) is refused, though it was never offered;
 *   - EVERY risky call (any class riskClassOf gives) is held as the person's
 *     approval card, whatever the reviewer's mode: in the chat they are
 *     typing in, or, on a home turn, in the home thread with a ping. A home
 *     turn already holds all but a few calls (homeTurnRunsOnItsOwn: deletes
 *     of Native Intelligence's own items, a read-shaped call of a connected
 *     app, the person's own calendar); on the computer's model those are held
 *     too.
 *
 * Whether the turn is on the computer is learnt here, server-side, never
 * from the model: the person's CURRENT setting for the turn's job is read
 * again, and the computer must be ready (a turn on a computer that is gone
 * runs on our models). The agent also says so with the call (`localTurn`,
 * from its own durable turn state): that can only ADD holds, never remove
 * one. A failed read holds: holding too much is safe, holding too little is
 * the bug.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import type { ChatRunTokenClaims } from '@/lib/chat/chat-run-token'
import { localConversationJob } from '@/lib/ai/jobs/local-route'
import { readJobSettings } from '@/lib/ai/jobs/store'
import { deviceReady, readDeviceModel } from '@/lib/local-agent/local-model-calls'
import { withheldOnLocalChat } from '@/lib/local-agent/off-server-tools'
import { gateRiskyCall, homeTurnRunsOnItsOwn, riskClassOf, type GateRequest } from '@/lib/safety/action-review'
import { CHAT_NATIVE_REVIEWED, type ToolDispatchContext } from '@/lib/chat/chat-tool-dispatch'

/** Whether a call could be held or refused on a local turn, so the setting is worth reading. Pure. */
export function mayNeedLocalHold(toolName: string, input: unknown): boolean {
  return withheldOnLocalChat(toolName) || CHAT_NATIVE_REVIEWED.has(toolName) || toolName.startsWith('mcp__') || riskClassOf(toolName, input) !== null
}

/**
 * Whether this call's turn runs on the person's computer's model (see the
 * file header). Never throws.
 */
export async function chatTurnOnLocalModel(
  supabase: SupabaseClient,
  claims: ChatRunTokenClaims,
  opts: { agentSaysLocal: boolean; now?: number },
): Promise<boolean> {
  const jobKey = localConversationJob(claims)
  if (!jobKey) return false
  if (opts.agentSaysLocal) return true
  try {
    // The job's own row decides the engine: the account's pick only ever
    // names a model of ours (conversation-setting.ts mainMessagesSetting).
    const rows = await readJobSettings(supabase, claims.userId, [jobKey])
    const row = rows.find((r) => r.jobKey === jobKey)
    if (!row || row.engine !== 'local' || !row.deviceId) return false
    const device = await readDeviceModel(supabase, claims.userId, row.deviceId, opts.now)
    return deviceReady(device)
  } catch {
    return true
  }
}

/** What the model reads, and the card's reason, when a call on the computer's model is held in the chat. */
export const LOCAL_TURN_HOLD = {
  reason: 'local_model',
  message:
    "Nothing ran: you are running on the model on the person's computer, so this waits for their approval, and they now have a card for it right under your message. " +
    'Tell them in one line that it is waiting for their OK. Do not call it again.',
  cardWhy: 'your agent was running on the model on your computer, which never acts outside Native Intelligence on its own',
} as const

/** The same on a home turn: the card waits in the home thread, and the person is pinged (reachPerson). */
export const LOCAL_HOME_TURN_HOLD = {
  reason: 'local_model',
  message:
    "Nothing ran yet: you are running on the model on the person's computer, so this waits for their yes as a card in their home thread, and they are pinged about it. " +
    'Do not call it again; carry on with the rest, and say in one line what is waiting for their OK.',
  cardWhy: 'your agent was working on its own on the model on your computer, so this waits for your yes',
} as const

/**
 * A home turn's gate on the computer's model: what a home turn would let run
 * on its own (homeTurnRunsOnItsOwn) is held as a card too. The hold is made
 * through the text turn's path (alwaysHold), which makes the person's card
 * only for a person caller, so the request is presented as the person's for
 * that one step (the card is theirs to approve; homeTurn keeps it in the home
 * thread with the ping). Everything else is the home turn's own gate.
 */
export function localHomeTurnGate<T>(request: GateRequest, run: () => Promise<T>) {
  // A chat-native tool (held as a refusal, never a card) is refused outright:
  // the reviewer would only log it on a home turn under the default mode.
  if (request.sideEffect && request.holdAs === 'refusal') return gateRiskyCall({ ...request, alwaysHold: LOCAL_HOME_TURN_HOLD, mustEnforce: true }, run)
  if (request.sideEffect && request.homeTurn === true && request.holdAs !== 'refusal' && homeTurnRunsOnItsOwn(request)) {
    return gateRiskyCall({ ...request, caller: 'person', alwaysHold: LOCAL_HOME_TURN_HOLD, mustEnforce: true }, run)
  }
  return gateRiskyCall(request, run)
}

/**
 * A dispatch context with a local turn's holds (see the file header). A text
 * turn keeps its own hold (it already holds every risky call), a home turn
 * gets localHomeTurnGate, and any other turn the local hold, enforced
 * whatever the reviewer's mode.
 */
export function withLocalTurnHolds(ctx: ToolDispatchContext, claims: ChatRunTokenClaims): ToolDispatchContext {
  if (claims.server === 'home_turn') return { ...ctx, gate: localHomeTurnGate }
  if (ctx.reviewOverride?.alwaysHold) return { ...ctx, reviewOverride: { ...ctx.reviewOverride, mustEnforce: true } }
  return { ...ctx, reviewOverride: { ...ctx.reviewOverride, alwaysHold: LOCAL_TURN_HOLD, mustEnforce: true } }
}

/** The refusal a withheld tool gets on a local turn. */
export function withheldOnLocalTurnBody(toolName: string) {
  return {
    error: `'${toolName}' isn't available while you run on the model on the person's computer: it would reach outside Native Intelligence with no one holding it. Work without it, or tell the person.`,
    code: 'WITHHELD_ON_LOCAL_MODEL',
  }
}
