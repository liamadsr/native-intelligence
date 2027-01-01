/**
 * What came with a message the app handed to the person's own coding agent
 * (app-message-hand-over.ts): what they had open, selected, mentioned or
 * replied to, as the browser sends it to our own models with each message
 * (the spec route's `ctx`, chat-spec-turn.ts). The message's row keeps it, and
 * the turn's brief and an open session's next message read it back
 * (own-agent-turn-brief.ts), so "this" means the same thing there.
 *
 * Client-supplied, as on the spec route: every field is parsed and checked
 * where a section is built from it, never here.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import type { ChatSystemContext } from '@/lib/ai/chat-system-prompt'
import { decodeChatTurnContext } from './chat-spec-turn'
import { HANDED_CONTEXT_KEY } from './home-turn'

type Context = Record<string, unknown>

/** The context in the hand-over's `ctx`, or null when it says nothing. The caller bounds its length. */
export function handedContextOf(ctx: unknown): Context | null {
  if (typeof ctx !== 'string' || !ctx) return null
  const c = decodeChatTurnContext(ctx).systemContext as unknown
  return c && typeof c === 'object' && !Array.isArray(c) && Object.keys(c).length > 0 ? (c as Context) : null
}

/** The context of the newest of these messages that has one, or null. A failed read throws. */
export async function readHandedContext(
  svc: SupabaseClient,
  ids: { conversationId: string; userId: string },
  messageIds: readonly string[],
): Promise<ChatSystemContext | null> {
  if (messageIds.length === 0) return null
  const { data, error } = await svc
    .from('chat_messages')
    .select('ui_message_id, ui_message, created_at')
    .eq('conversation_id', ids.conversationId)
    .eq('user_id', ids.userId)
    .eq('role', 'user')
    .in('ui_message_id', [...messageIds])
    .order('created_at', { ascending: false })
  if (error) throw new Error(`handed context read failed: ${error.message}`)
  for (const row of (data ?? []) as Array<{ ui_message?: { metadata?: Context } | null }>) {
    const c = row.ui_message?.metadata?.[HANDED_CONTEXT_KEY]
    if (c && typeof c === 'object' && !Array.isArray(c)) return c as ChatSystemContext
  }
  return null
}

/** What every message says, wherever the person is: never by itself a reason to tell an open session.
 * `surroundings`: the weather a message carried until 2026-12-30, still on the saved ones this compares with. */
const AMBIENT: ReadonlySet<string> = new Set(['timeZone', 'surroundings', 'isDesktopClient', 'assistantName'])

const said = (c: unknown): string => {
  const sorted = (v: unknown): unknown =>
    Array.isArray(v) ? v.map(sorted) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, x]) => [k, sorted(x)])) : v
  const own = Object.fromEntries(Object.entries((c ?? {}) as Context).filter(([k, v]) => !AMBIENT.has(k) && v != null && v !== false && v !== '' && !(Array.isArray(v) && v.length === 0)))
  return JSON.stringify(sorted(own))
}

/** How what is open or attached differs from the last message: `gone` when nothing is now. Pure. */
export function contextChange(last: unknown, next: unknown): 'same' | 'new' | 'gone' {
  const [a, b] = [said(last), said(next)]
  return a === b ? 'same' : b === '{}' ? 'gone' : 'new'
}
