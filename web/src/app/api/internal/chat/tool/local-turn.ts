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
 * from its own durable turn state, set by its code from the server's spec at
 * the turn's start, never by the model): that can only ADD holds, never
 * remove one.
 *
 * The cost for everyone else (every risky or withheld call of every chat
 * asks): the setting is read at most once per turn per process for a person
 * whose job is NOT set to a computer (NO_LOCAL_SETTING_TURNS), and the
 * computer's state only when it is. Caching that "no" cannot hold less than
 * reading it at every call: a turn's place is decided when it starts (the
 * spec), so a setting that changes to a computer mid-turn never moves the
 * turn there, and one that changes away from it is a "no" either way; the
 * agent's own word still holds the turn that did start there.
 *
 * A failed read falls back to the agent's word (held when it says local,
 * not otherwise) with a warning: failing closed here would hold every risky
 * call of EVERY person's chat, people with no setting at all, until the read
 * recovers.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import type { ChatRunTokenClaims } from '@/lib/chat/chat-run-token'
import { localConversationJob, localTurnJob, mayBeLiveCallChat } from '@/lib/ai/jobs/local-route'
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
  opts: { agentSaysLocal: boolean; now?: number; turn?: { sessionId?: unknown; turnId?: unknown } },
): Promise<boolean> {
  const jobKey = localConversationJob(claims)
  if (!jobKey) return false
  if (opts.agentSaysLocal) return true
  const now = opts.now ?? Date.now()
  const turnKey = localTurnKey(claims, jobKey, opts.turn)
  if (turnKey && noLocalSettingCached(turnKey, now)) return false
  try {
    // The job's own row decides the engine: the account's pick only ever
    // names a model of ours (conversation-setting.ts mainMessagesSetting).
    // The person's chat during one of their own calls follows Meetings (localTurnJob).
    // Either row set to a computer counts (local-model-caller.ts chatCaller):
    // more holds, never fewer.
    // The conversation is read only when Meetings is set to a computer.
    const callChat = mayBeLiveCallChat(claims)
    const rows = await readJobSettings(supabase, claims.userId, callChat ? [jobKey, 'meetings'] : [jobKey])
    const local = rows.filter((r) => r.engine === 'local' && !!r.deviceId)
    const own = local.find((r) => r.jobKey === jobKey)
    const meetings = callChat ? local.find((r) => r.jobKey === 'meetings') : undefined
    const candidates = [
      ...(own ? [own] : []),
      ...(meetings && (await localTurnJob(supabase, claims, now)) === 'meetings' ? [meetings] : []),
    ]
    if (candidates.length === 0) {
      if (turnKey) rememberNoLocalSetting(turnKey, now)
      return false
    }
    // Any of them ready is a turn that may be on a computer.
    for (const row of candidates) {
      const device = await readDeviceModel(supabase, claims.userId, row.deviceId as string, now, row.model ?? null)
      if (deviceReady(device)) return true
    }
    return false
  } catch (err) {
    // The agent's word decides (it said not local, or we would not be here).
    console.warn('[chat-tool] local-turn setting read failed; going by the agent’s word (not local):', err instanceof Error ? err.message : String(err))
    return false
  }
}

/** How long a turn's "no computer setting" is kept: longer than any chat turn runs. */
export const NO_LOCAL_SETTING_TTL_MS = 15 * 60 * 1000
/** At most this many turns are remembered (the oldest go first). */
const NO_LOCAL_SETTING_MAX = 5000
/** Turns (person, conversation, eve session and turn) whose job was read as not set to a computer. Process-local. */
const NO_LOCAL_SETTING_TURNS = new Map<string, number>()

/** The cache key of a call's turn, or null when the call names no turn (then every call reads). Pure. */
function localTurnKey(claims: ChatRunTokenClaims, jobKey: string, turn: { sessionId?: unknown; turnId?: unknown } | undefined): string | null {
  const sessionId = turn?.sessionId
  const turnId = turn?.turnId
  if (typeof sessionId !== 'string' || !sessionId || sessionId.length > 200) return null
  if (typeof turnId !== 'string' || !turnId || turnId.length > 200) return null
  return [claims.userId, claims.conversationId, jobKey, sessionId, turnId].join('|')
}

function noLocalSettingCached(key: string, now: number): boolean {
  const at = NO_LOCAL_SETTING_TURNS.get(key)
  if (at === undefined) return false
  if (now - at > NO_LOCAL_SETTING_TTL_MS) {
    NO_LOCAL_SETTING_TURNS.delete(key)
    return false
  }
  return true
}

function rememberNoLocalSetting(key: string, now: number): void {
  if (NO_LOCAL_SETTING_TURNS.size >= NO_LOCAL_SETTING_MAX) {
    const oldest = NO_LOCAL_SETTING_TURNS.keys().next().value
    if (oldest !== undefined) NO_LOCAL_SETTING_TURNS.delete(oldest)
  }
  NO_LOCAL_SETTING_TURNS.set(key, now)
}

/** Tests only: forget every remembered turn. */
export function __resetLocalTurnCache(): void {
  NO_LOCAL_SETTING_TURNS.clear()
}

/**
 * The refusal a chat-native tool gets on a local turn (start_helper,
 * answer_guest, message_local_agent, stop_local_agent): none of them can be
 * replayed from a card, and each would let a model we do not run reach
 * outside Native Intelligence (a helper's web, a guest's text, a coding
 * agent's open question).
 */
export function localTurnNativeRefusal(toolName: string) {
  return {
    error: `'${toolName}' isn't available while you run on the model on the person's computer. Nothing ran. Tell the person in one line what you would do, so they can do it or ask again.`,
    code: 'WITHHELD_ON_LOCAL_MODEL',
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
