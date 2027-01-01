/**
 * `get_job_brief` for a main-agent turn on the person's own Claude Code
 * (own-agent-turn.ts): what the main agent would have had on our models,
 * plus how to answer here.
 *
 *   - `instructions`: the main agent's standing instructions
 *     (agents/chat-agent/instructions.md, the file eve gives our models),
 *     then its own system prompt for the turn (rebuildChatSpec with the home
 *     turn's principal, as its eve send would have carried: a channel turn's
 *     `channel_turn` with its channel, a scheduled turn's `home_turn` with its
 *     reason), told that the person's own agent answers (`ownAgent`), and what
 *     the person has told us about themselves (our models' memory slot);
 *   - `context`: the sections our models get before each message (the clock,
 *     the Now file, the log, what they had open or attached:
 *     handed-context.ts), in the frame the standing instructions explain;
 *   - `conversation`: the thread so far, bounded (the home primer when it
 *     fits in HOME_TURN_PRIMER_MAX_CHARS, else the ordinary 40-message one),
 *     the same history a fresh session on our models is primed with; it may
 *     end with the person's new message;
 *   - `message`: the turn's update (the session's request, written at the
 *     hand-over: the person's channel message in its frame, or what came in
 *     for a scheduled turn);
 *   - `how_to_answer`: the finish summary is the reply; questions only in
 *     it; a scheduled turn's [quiet].
 *
 * A session that stays open answers the next message with no brief: what it
 * gets instead is chatTurnFollowUp's text, below.
 *
 * Read with the service client, scoped to the session's own person and
 * workspace and the turn the session's key names.
 */
import { randomBytes } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { ChatTurnBackgroundBody } from '@/lib/local-agent/agent-access'
import { chatTurnHowToAnswer } from '@/lib/local-agent/background-tools'
import { LOCAL_AGENT_MESSAGE_MAX_BYTES } from '@/lib/local-agent/store'
import { workerLabel } from '@/lib/environments/types'
import type { ChatPromptSection } from '@/lib/ai/chat-system-prompt'
import { contextChange, readHandedContext } from './handed-context'
import { renderConversationPrimer, renderHomePrimer, renderMessagesSince } from './conversation-history'
import type { ChatSpecTurnContext } from './chat-run-rebuild'
import { HOME_TURN_REASONS, homeTurnMessageId, type HomeTurnReason, type HomeTurnRequestedData } from './home-turn'
import { HOME_TURN_PRIMER_MAX_CHARS, homeTurnClaims } from './home-turn-server'

type Claims = ReturnType<typeof homeTurnClaims>
type Rebuild = (claims: Claims, turn: ChatSpecTurnContext, ownAgent: { label: string }) => Promise<{ systemPrompt: string; turnContext?: ChatPromptSection[] }>

const rebuildSpec: Rebuild = async (claims, turn, ownAgent) => (await import('./chat-run-rebuild')).rebuildChatSpec(claims, turn, { ownAgent })

/**
 * The standing instructions eve gives our models, from the file the agent is
 * built from (the server runs from `web/`, its sources beside it). Read once;
 * '' when it can't be: the turn is still answered, by the prompt alone.
 */
let standing: Promise<string> | null = null
export function standingInstructions(): Promise<string> {
  standing ??= readFile(join(process.cwd(), 'agents', 'chat-agent', 'instructions.md'), 'utf8').then(
    (text) => text.trim(),
    (err) => {
      console.warn('[own-agent-turn] the standing instructions could not be read:', err instanceof Error ? err.message : err)
      standing = null
      return ''
    },
  )
  return standing
}

/** Sections in the frame the standing instructions explain: only its own id ends it. '' for none. Pure but for the id. */
export function renderSections(sections: readonly ChatPromptSection[], id = randomBytes(6).toString('hex')): string {
  if (sections.length === 0) return ''
  return [`<turn-context id="${id}">`, ...sections.map((s) => `<section key="${s.key}">\n${s.markdown}\n</section>`), `</turn-context id="${id}">`].join('\n')
}

export async function chatTurnBrief(
  svc: SupabaseClient,
  body: ChatTurnBackgroundBody,
  deps: { rebuild?: Rebuild; standing?: () => Promise<string>; about?: (svc: SupabaseClient, userId: string) => Promise<string> } = {},
): Promise<Record<string, unknown> | null> {
  const s = body.session
  const { data, error } = await svc
    .from('home_turn')
    .select('reason, text_message_ids')
    .eq('id', s.turnId)
    .eq('conversation_id', s.conversationId)
    .eq('user_id', s.userId)
    .eq('workspace_id', s.workspaceId)
    .maybeSingle()
  if (error) throw new Error(`chat turn brief: ${error.message}`)
  const row = data as { reason?: string; text_message_ids?: unknown } | null
  const reason = row?.reason
  if (!reason || !(HOME_TURN_REASONS as readonly string[]).includes(reason)) return null
  const turn: HomeTurnRequestedData = { conversationId: s.conversationId, userId: s.userId, workspaceId: s.workspaceId, workItemIds: [], reason: reason as HomeTurnReason }
  const ids = { conversationId: s.conversationId, userId: s.userId, workspaceId: s.workspaceId }
  const about = deps.about ?? (async (db, userId) => (await import('@/lib/memory/about-the-person')).aboutThePersonSection(db, userId))
  // What came with the message: a failed read leaves it out, never the brief.
  const systemContext = reason === 'app_message' ? await readHandedContext(svc, ids, textIds(row?.text_message_ids)).catch(() => null) : null
  const [spec, home, standingText, aboutText] = await Promise.all([
    (deps.rebuild ?? rebuildSpec)(homeTurnClaims(turn), systemContext ? { systemContext } : {}, { label: `${workerLabel(s.worker)} on ${s.deviceName}` }),
    renderHomePrimer(svc, ids).catch(() => null),
    (deps.standing ?? standingInstructions)(),
    about(svc, s.userId),
  ])
  const conversation =
    home && home.length <= HOME_TURN_PRIMER_MAX_CHARS ? home : await renderConversationPrimer(svc, ids).then((p) => (p && p.length <= HOME_TURN_PRIMER_MAX_CHARS ? p : null)).catch(() => null)
  return {
    instructions: [standingText, spec.systemPrompt, aboutText].filter(Boolean).join('\n\n'),
    context: renderSections(spec.turnContext ?? []),
    conversation: conversation ?? '',
    message: s.request,
    how_to_answer: chatTurnHowToAnswer(s.job),
  }
}

const textIds = (v: unknown): string[] => (Array.isArray(v) ? v.filter((id): id is string => typeof id === 'string') : [])

/**
 * The sections a message's own context fills (TURN_CONTEXT_KEYS): the ones an
 * open session is told again when what is open or attached changed. The rest
 * (the Now file, the log, the workspace's) it had at its start and can read
 * with its tools.
 */
const MESSAGE_SECTIONS: ReadonlySet<string> = new Set([
  'view', 'cards', 'projects', 'attachments', 'context-switch', 'editor-selection', 'uploads', 'live', 'call', 'suggestions', 'connections', 'reactions', 'about',
  'project-briefs', 'mentions-people', 'mentions-companies', 'mentions-records', 'prospecting', 'email-thread', 'voice',
])

/**
 * The computer's app ends an idle session's process after ten minutes and
 * brings the session back for the next message (desktop mod.rs
 * `idle_park_after`). A process that was brought back asks once for a
 * `finish` when a turn ends without one (driver.ts), so past about this long
 * the agent is asked for it at the start.
 */
export const FOLLOW_UP_PARKED_AFTER_MS = 9 * 60_000

/**
 * The next message of a conversation, as the agent's open session gets it
 * (own-agent-turn.ts continueOpenSession): the turn's update, the time (the
 * session's instructions say when it began), what else was said in the
 * thread since its last answer, and what they have open or attached now when
 * that changed.
 *
 * How it answers: with its last message, no `finish` to call, which is one
 * request to its model instead of two (device.ts lastTurnWords reads it); or,
 * `parked`, with `finish` as in a new session. Either way the words are the
 * reply's: a process that was brought back sooner than expected asks for the
 * finish after the answer, and gets the same words. Pure.
 */
export function followUpText(args: { update: string; since?: string | null; context?: string | null; now?: number; parked?: boolean }): string {
  return [
    'The next message in the same conversation. You have its instructions and history from get_job_brief and everything said here since, and the same rules hold: don’t call get_job_brief again, unless you can no longer see those instructions.',
    `It is now ${new Date(args.now ?? Date.now()).toISOString().slice(0, 16)}Z.`,
    ...(args.since ? [args.since] : []),
    ...(args.context ? [args.context] : []),
    args.update,
    args.parked
      ? 'Answer it as their main agent, by calling finish: its summary is your reply, posted to the person exactly as you write it (at most 8,000 characters). Then end your turn.'
      : 'Answer it as their main agent. Your last message is your reply: it is posted to the person exactly as you write it (at most 8,000 characters), so write only the reply there and end your turn. You don’t need to call finish. If you are asked for it all the same, its summary must be that same reply, word for word.',
  ].join('\n\n')
}

/**
 * {@link followUpText} for the session that answered `lastTurnId`, or null
 * when a new session should take the turn instead: that turn wasn't an in-app
 * message, or its reply isn't in the thread (the agent would remember an
 * answer the person never got), or more happened since than a message holds.
 */
export async function chatTurnFollowUp(
  svc: SupabaseClient,
  args: { conversationId: string; userId: string; workspaceId: string; lastTurnId: string; /** The new turn's own messages. */ carried: readonly string[]; update: string; now?: number; parked?: boolean; /** "Codex on Studio Mac". */ label: string },
  deps: { rebuild?: Rebuild } = {},
): Promise<string | null> {
  const { data, error } = await svc
    .from('home_turn')
    .select('reason, status, message_written, text_message_ids, created_at')
    .eq('id', args.lastTurnId)
    .eq('conversation_id', args.conversationId)
    .eq('user_id', args.userId)
    .eq('workspace_id', args.workspaceId)
    .maybeSingle()
  if (error) throw new Error(`last turn read failed: ${error.message}`)
  const last = data as { reason?: string; status?: string; message_written?: boolean | null; text_message_ids?: unknown; created_at?: string } | null
  if (!last?.created_at || last.reason !== 'app_message' || last.status !== 'done' || last.message_written !== true) return null
  const told = new Set([homeTurnMessageId(args.lastTurnId), ...args.carried, ...textIds(last.text_message_ids)])
  const since = await renderMessagesSince(svc, { conversationId: args.conversationId, workspaceId: args.workspaceId, after: last.created_at, exclude: told })
  if (since === 'too_many') return null
  const context = await followUpContext(svc, args, textIds(last.text_message_ids), deps.rebuild ?? rebuildSpec)
  const text = followUpText({ update: args.update, since, context, now: args.now, parked: args.parked })
  return new TextEncoder().encode(text).length <= LOCAL_AGENT_MESSAGE_MAX_BYTES ? text : null
}

/** What an open session is told of what is open or attached now: null when that is as it was at the last message. */
async function followUpContext(
  svc: SupabaseClient,
  args: { conversationId: string; userId: string; workspaceId: string; carried: readonly string[]; label: string },
  lastIds: readonly string[],
  rebuild: Rebuild,
): Promise<string | null> {
  const [last, next] = await Promise.all([readHandedContext(svc, args, lastIds), readHandedContext(svc, args, args.carried)])
  const change = contextChange(last, next)
  if (change === 'same') return null
  if (change === 'gone' || !next) return 'Nothing is open or attached with this message.'
  const claims = homeTurnClaims({ conversationId: args.conversationId, userId: args.userId, workspaceId: args.workspaceId, workItemIds: [], reason: 'app_message' })
  const spec = await rebuild(claims, { systemContext: next }, { label: args.label })
  const sections = (spec.turnContext ?? []).filter((s) => MESSAGE_SECTIONS.has(s.key))
  return sections.length > 0 ? `What they have open or attached with this message, in place of what came before:\n${renderSections(sections)}` : null
}
