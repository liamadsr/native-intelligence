/**
 * The person's message typed in the app's chat, handed to their own Claude
 * Code as a home turn (reason 'app_message', docs/plans/models-and-jobs.md)
 * instead of the browser's eve turn. The chat's mint says when
 * (`handOver`, api/account/chat/eve-session, ownAgentTakesAppMessages); the
 * transport then calls these through api/account/chat/hand-over:
 *
 *   - handOverAppMessage: writes the message into the home thread exactly as
 *     the browser's own write would (persistEveTurn, the same row; deduped on
 *     the message id), marked handed over (APP_MESSAGE_HANDED_KEY) with what
 *     came with it (HANDED_CONTEXT_KEY), and asks
 *     for the turn (src/lib/inngest/app-message-turn.ts). Idempotent: the
 *     same message id is one row and one event (Inngest dedupes the id), and
 *     the turn's plan carries a message once.
 *   - appMessageTurnStatus: where the turn that carries the message stands,
 *     from its home_turn row (queued until there is one). The chat clears its
 *     waiting state once it is answered (the reply is the turn's
 *     `home-turn:<row>` message, which the live conversation brings in) or
 *     ended without a reply (its failure line).
 *   - stopAppMessageTurn: the chat's Stop. A turn on Claude Code is asked to
 *     stop (its end is then the reply); one not yet planned is ended before it
 *     runs (a skipped row carrying the message). One running on our models
 *     isn't stopped here: its reply still arrives.
 *
 * Off until migration 735 is applied (app-message-ready.ts): the mint says
 * no, the hand-over is refused (`not_ready`) and Stop does nothing.
 *
 * Only the person's own home thread, on their own token (not a teammate's,
 * a guest's, a focused or a server's), with the job on Claude Code, and text
 * only (an attachment's turn stays in the browser).
 */
import { ownAgentUnavailableText, type OwnAgentUnavailable, type OwnAgentWhy } from './own-agent-turn'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { ChatRunTokenClaims } from './chat-run-token'
import type { EveMessagePart } from './eve-message-writer'
import { APP_MESSAGE_CTX_MAX_CHARS, APP_MESSAGE_MAX_BYTES, APP_MESSAGE_MAX_CHARS } from './hand-over-limits'
import { APP_MESSAGE_HANDED_KEY, APP_MESSAGE_TURN_REQUESTED_EVENT, HANDED_CONTEXT_KEY, type HomeTurnRequestedData } from './home-turn'
import { handedContextOf } from './handed-context'
import { homeTurnDedupeKey } from './home-turn-server'
import { persistEveTurn } from './persist-eve-turn'
import { appMessageTurnsReady } from './app-message-ready'
import { readConversationJobSetting } from '@/lib/ai/jobs/conversation-setting'
import { isOwnAgentEngine } from '@/lib/ai/jobs/catalog'
import { chatTurnSessionKey } from '@/lib/local-agent/chat-turn-key'

type Svc = SupabaseClient

/** Why a hand-over is refused (the route's 4xx). */
export type HandOverRefusal =
  /** Not the person's own main-agent conversation (their home thread, on their own token). */
  | 'not_main_agent'
  /** The main agent's messages aren't set to the person's own coding agent (Claude Code, Codex or GitHub Copilot). */
  | 'not_own_agent'
  /** A message with anything but text (an attachment): its turn stays in the browser. */
  | 'not_text'
  | 'empty'
  /** The id names a message of another kind already in the thread. */
  | 'conflict'
  /** The database doesn't take the turn yet (migration 735 not applied): the chat sends it on our models. */
  | 'not_ready'

export type HandOverResult = { ok: true; written: boolean } | { ok: false; refusal: HandOverRefusal }

export { APP_MESSAGE_MAX_CHARS }
const MESSAGE_ID = /^[A-Za-z0-9_-]{1,128}$/

/** True for a message id the chat makes (useChat's ids). Pure. */
export function isAppMessageId(id: unknown): id is string {
  return typeof id === 'string' && MESSAGE_ID.test(id)
}

/**
 * True for a token that is the person's own chat: no teammate, guest,
 * focus, persona, skill, surface, server or relay on it. Pure.
 */
export function handOverClaimsOk(claims: ChatRunTokenClaims): boolean {
  const c = claims as ChatRunTokenClaims & Record<string, unknown>
  return !c.teammateId && !c.guestId && !c.focusArea && !c.agentId && !c.skillId && !c.surface && !c.server && !c.relay
}

/** The message's text parts, or why they can't be handed over. Pure. */
export function handOverParts(parts: unknown): { ok: true; parts: EveMessagePart[] } | { ok: false; refusal: 'not_text' | 'empty' } {
  if (!Array.isArray(parts)) return { ok: false, refusal: 'empty' }
  const out: EveMessagePart[] = []
  const texts: string[] = []
  for (const p of parts as Array<{ type?: unknown; text?: unknown }>) {
    if (!p || typeof p !== 'object' || p.type !== 'text' || typeof p.text !== 'string') return { ok: false, refusal: 'not_text' }
    texts.push(p.text)
    out.push({ type: 'text', text: p.text } as EveMessagePart)
  }
  const chars = texts.reduce((n, t) => n + t.length, 0)
  if (chars === 0 || texts.every((t) => !t.trim())) return { ok: false, refusal: 'empty' }
  if (chars > APP_MESSAGE_MAX_CHARS || new TextEncoder().encode(texts.join('')).length > APP_MESSAGE_MAX_BYTES) return { ok: false, refusal: 'not_text' }
  return { ok: true, parts: out }
}

/** True when the token's conversation is its person's home thread in its workspace. */
async function isOwnHomeThread(svc: Svc, claims: ChatRunTokenClaims): Promise<boolean> {
  const { data, error } = await svc
    .from('chat_conversations')
    .select('id, is_home')
    .eq('id', claims.conversationId)
    .eq('user_id', claims.userId)
    .eq('workspace_id', claims.workspaceId)
    .maybeSingle<{ id: string; is_home: boolean | null }>()
  if (error) throw new Error(`hand-over: conversation read failed: ${error.message}`)
  return data?.is_home === true
}

/** The turn's request: ids only (the plan reads the words back). */
export function appMessageTurnEvent(claims: Pick<ChatRunTokenClaims, 'conversationId' | 'userId' | 'workspaceId'>, messageId: string) {
  const data: HomeTurnRequestedData = { conversationId: claims.conversationId, userId: claims.userId, workspaceId: claims.workspaceId, workItemIds: [], reason: 'app_message' }
  return { id: `app-message:${claims.conversationId}:${messageId}`, name: APP_MESSAGE_TURN_REQUESTED_EVENT, data }
}

type SendEvent = (event: ReturnType<typeof appMessageTurnEvent>) => Promise<unknown>

async function sendWithInngest(event: ReturnType<typeof appMessageTurnEvent>): Promise<unknown> {
  const { inngest } = await import('@/lib/inngest/client')
  return inngest.send(event)
}

/**
 * The row of this message, marked handed over. The browser's autosave may
 * have written it first (the same id, no mark): the mark is added then, so the
 * turn's plan finds it. Another kind of message under the id is a conflict.
 */
async function markHandedOver(svc: Svc, claims: ChatRunTokenClaims, messageId: string, mark: Record<string, unknown>): Promise<'ok' | 'conflict'> {
  const { data, error } = await svc
    .from('chat_messages')
    .select('id, role, ui_message')
    .eq('conversation_id', claims.conversationId)
    .eq('user_id', claims.userId)
    .eq('ui_message_id', messageId)
    .maybeSingle<{ id: string; role: string; ui_message: { metadata?: Record<string, unknown> } & Record<string, unknown> }>()
  if (error) throw new Error(`hand-over: message read failed: ${error.message}`)
  if (!data) throw new Error('hand-over: message not written')
  if (data.role !== 'user') return 'conflict'
  const metadata = data.ui_message?.metadata ?? {}
  if (metadata[APP_MESSAGE_HANDED_KEY] === true) return 'ok'
  const { error: updateError } = await svc
    .from('chat_messages')
    .update({ ui_message: { ...data.ui_message, metadata: { ...metadata, ...mark } } })
    .eq('id', data.id)
    .eq('user_id', claims.userId)
  if (updateError) throw new Error(`hand-over: mark failed: ${updateError.message}`)
  return 'ok'
}

/**
 * Write the person's message and ask for its turn (see the header). Throws
 * on a failed read or write (the route's 500; the chat shows its failure
 * line, and a retry with the same id is safe).
 */
export async function handOverAppMessage(
  svc: Svc,
  claims: ChatRunTokenClaims,
  input: { messageId: string; parts: unknown; /** What came with it, as the spec route takes it (handed-context.ts). */ ctx?: unknown },
  deps: { send?: SendEvent; persist?: typeof persistEveTurn; jobSetting?: typeof readConversationJobSetting; ready?: (svc: Svc) => Promise<boolean> } = {},
): Promise<HandOverResult> {
  if (!handOverClaimsOk(claims) || !isAppMessageId(input.messageId)) return { ok: false, refusal: 'not_main_agent' }
  const parts = handOverParts(input.parts)
  if (!parts.ok) return { ok: false, refusal: parts.refusal }
  if (typeof input.ctx === 'string' && input.ctx.length > APP_MESSAGE_CTX_MAX_CHARS) return { ok: false, refusal: 'not_text' }
  const context = handedContextOf(input.ctx)
  const mark = { [APP_MESSAGE_HANDED_KEY]: true, ...(context ? { [HANDED_CONTEXT_KEY]: context } : {}) }
  if (!(await isOwnHomeThread(svc, claims))) return { ok: false, refusal: 'not_main_agent' }
  const setting = await (deps.jobSetting ?? readConversationJobSetting)(svc, claims.userId, 'main_messages')
  if (!setting || !isOwnAgentEngine(setting.engine)) return { ok: false, refusal: 'not_own_agent' }
  // Nothing is written before the database takes the turn (735): its row would be refused.
  if (!(await (deps.ready ?? appMessageTurnsReady)(svc))) return { ok: false, refusal: 'not_ready' }

  // The browser's own write of the person's message (transport persistUserMessageNow), plus the mark.
  const written = await (deps.persist ?? persistEveTurn)(svc, claims, {
    messageId: input.messageId,
    role: 'user',
    parts: parts.parts,
    metadata: mark,
    onSend: true,
    panelTitles: true,
  })
  // A duplicate (written before, by this call or the chat's own save) is no reason: the mark below covers it.
  if (!written.written && written.reason) throw new Error(`hand-over: message not written (${written.reason})`)
  if ((await markHandedOver(svc, claims, input.messageId, mark)) === 'conflict') return { ok: false, refusal: 'conflict' }
  await (deps.send ?? sendWithInngest)(appMessageTurnEvent(claims, input.messageId))
  return { ok: true, written: written.written }
}

/** Where the turn carrying a handed-over message stands. */
export type AppMessageTurnState =
  /** No turn has taken it yet (the event waits, or another home turn holds the thread). */
  | { state: 'queued' }
  | { state: 'working' }
  /** Its reply is written (the live conversation shows it). */
  | { state: 'answered' }
  /** Done with nothing to say. */
  | { state: 'quiet' }
  | { state: 'failed'; error: string | null }
  /**
   * A free account whose computer can't take it now: the message is kept, and
   * a turn takes it when the computer can (app-message-turn.ts). `not_ready`:
   * something has to be done first, `text` says what.
   */
  | { state: 'held'; why: OwnAgentWhy; computer: string; problem?: string; text: string }

const HELD = /^own_agent_held:(asleep|busy|not_ready):([^\n]*)$/

/** What a held turn's row says (its `error`), read back by appMessageRowState. Pure. */
export function heldTurnError(un: OwnAgentUnavailable): string {
  return `own_agent_held:${un.why}:${JSON.stringify([un.computer.slice(0, 60), ...(un.problem ? [un.problem.slice(0, 110)] : [])])}`
}

function heldState(error: string | null): Extract<AppMessageTurnState, { state: 'held' }> | null {
  const m = HELD.exec(error ?? '')
  if (!m) return null
  const why = m[1] as OwnAgentWhy
  let said: unknown = null
  try {
    said = JSON.parse(m[2])
  } catch {
    // Cut short in the row: the words below still say what happened.
  }
  const [computer, problem] = Array.isArray(said) ? (said as string[]) : []
  const at = { why, computer: computer || 'Your Mac', ...(problem ? { problem } : {}) }
  return { state: 'held', why, computer: at.computer, ...(problem ? { problem } : {}), text: ownAgentUnavailableText(at) }
}

interface CarryingRow {
  id: string
  status: string
  message_written: boolean | null
  error: string | null
}

/** The newest app_message turn of the token's conversation that carries this message, or null. */
async function carryingRow(svc: Svc, claims: ChatRunTokenClaims, messageId: string): Promise<CarryingRow | null> {
  const { data, error } = await svc
    .from('home_turn')
    .select('id, status, message_written, error')
    .eq('conversation_id', claims.conversationId)
    .eq('user_id', claims.userId)
    .eq('reason', 'app_message')
    .contains('text_message_ids', [messageId])
    .order('created_at', { ascending: false })
    .limit(1)
  if (error) throw new Error(`hand-over: turn read failed: ${error.message}`)
  return ((data ?? []) as CarryingRow[])[0] ?? null
}

/** A row's state for the chat. Pure. */
export function appMessageRowState(row: CarryingRow | null): AppMessageTurnState {
  if (!row) return { state: 'queued' }
  if (row.status === 'claimed' || row.status === 'sent') return { state: 'working' }
  if (row.status === 'done') {
    if (row.message_written) return { state: 'answered' }
    return row.error ? { state: 'failed', error: row.error } : { state: 'quiet' }
  }
  return heldState(row.error) ?? { state: 'failed', error: row.error }
}

export async function appMessageTurnStatus(svc: Svc, claims: ChatRunTokenClaims, messageId: string): Promise<AppMessageTurnState> {
  return appMessageRowState(await carryingRow(svc, claims, messageId))
}

/**
 * The chat's Stop (see the header). `session`: Claude Code was asked to stop;
 * `queued`: the message won't be taken; `none`: nothing to stop here (it
 * ended, or runs on our models). Throws on a failed read.
 */
export async function stopAppMessageTurn(
  svc: Svc,
  claims: ChatRunTokenClaims,
  messageId: string,
  deps: { requestStop?: (svc: Svc, userId: string, sessionId: string) => Promise<unknown>; ready?: (svc: Svc) => Promise<boolean> } = {},
): Promise<{ stopped: 'session' | 'queued' | 'none' }> {
  // Before 735 no hand-over turn exists, and its stop row would be refused: nothing to stop.
  if (!(await (deps.ready ?? appMessageTurnsReady)(svc))) return { stopped: 'none' }
  const row = await carryingRow(svc, claims, messageId)
  if (!row) {
    // Ended before it runs: a skipped row carries it, so the turn's plan finds nothing new.
    const { error } = await svc.from('home_turn').insert({
      conversation_id: claims.conversationId,
      user_id: claims.userId,
      workspace_id: claims.workspaceId,
      reason: 'app_message',
      work_item_ids: [],
      report_message_ids: [],
      text_message_ids: [messageId],
      dedupe_key: `${homeTurnDedupeKey('app_message', [messageId])}:stopped`,
      status: 'skipped',
      eve_session_id: null,
      error: 'stopped',
    })
    // A second Stop (a double click, a retried request) that raced this one
    // past the read meets the first one's row on its dedupe key: already stopped.
    if (error && (error as { code?: string }).code !== '23505') throw new Error(`hand-over: stop failed: ${error.message}`)
    return { stopped: 'queued' }
  }
  if (heldState(row.error) && row.status === 'failed') {
    // It waits for the computer: taken off the wait, so no later turn answers it.
    const { error } = await svc.from('home_turn').update({ status: 'skipped', error: 'stopped', updated_at: new Date().toISOString() }).eq('id', row.id).eq('status', 'failed')
    if (error) throw new Error(`hand-over: stop failed: ${error.message}`)
    return { stopped: 'queued' }
  }
  if (row.status !== 'claimed' && row.status !== 'sent') return { stopped: 'none' }
  const { data, error } = await svc
    .from('local_agent_session')
    .select('id')
    .eq('user_id', claims.userId)
    .eq('idempotency_key', chatTurnSessionKey('main_messages', claims.conversationId, row.id))
    .maybeSingle<{ id: string }>()
  if (error) throw new Error(`hand-over: session read failed: ${error.message}`)
  if (!data) return { stopped: 'none' }
  const stop = deps.requestStop ?? (async (s: Svc, userId: string, sessionId: string) => (await import('@/lib/local-agent/store')).requestStop(s, userId, sessionId))
  await stop(svc, claims.userId, data.id)
  return { stopped: 'session' }
}
