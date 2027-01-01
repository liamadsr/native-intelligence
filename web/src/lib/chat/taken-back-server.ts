/**
 * The server side of a message taken back (./taken-back.ts): marking its row
 * and its reply's, keeping a late write from bringing either back, and the
 * sections that tell the agent.
 *
 * ── Two writers, one order ──────────────────────────────────────────────────
 * The reply of a stopped turn can land after the Undo: the chat-agent's own
 * copy (reply-backup.ts) and the client's (persist-eve-turn.ts). The Undo marks
 * the message first and then looks for replies to mark; a reply's writer
 * inserts its row first and then looks at the message again
 * (persistEveMessage). Whichever is later sees the other, so the reply ends up
 * marked. A writer that already finds the message marked writes nothing.
 */
import { createHash } from 'node:crypto'
import type { SupabaseClient } from '@supabase/supabase-js'
import { getToolSideEffect } from '@/lib/ai/tool-registry'
import { EVE_PROVISIONAL_METADATA_KEY } from './eve-message-writer'
import { answersTakenBack, isAnswer, isTakenBack, TAKEN_BACK_METADATA_KEY, TAKEN_BACK_PATH, takenBackSection, wordsOf, type ReplyTo } from './taken-back'

/** The chat-agent's own tools that change nothing (agents/chat-agent/tools): the registry doesn't list them. */
const NATIVE_READS: ReadonlySet<string> = new Set(['search_tools', 'load_skill', 'update_plan', 'read_file', 'web_search', 'web_fetch'])

/** True for a tool known to only read. One nobody knows (a connected app's, a helper) counts as changing something. */
export function toolOnlyReads(toolName: string): boolean {
  return NATIVE_READS.has(toolName) || getToolSideEffect(toolName) === 'read'
}

interface MessageRow {
  id: string
  role: string
  ui_message: ({ metadata?: unknown } & Record<string, unknown>) | null
}

/** The most rows after a message the Undo looks at. */
const AFTER_MAX = 200
/** How many of the person's newest messages a late reply is matched against. */
const NEWEST_MAX = 10
/** How many times a mark reads the row again when it changed under it. */
const ATTEMPTS = 3

/** A reply of a turn: not a message the server wrote into the thread by itself (those carry a `kind`, or are a call's). */
function isTurnReply(row: MessageRow): boolean {
  const metadata = (row.ui_message?.metadata ?? {}) as Record<string, unknown>
  return row.role === 'assistant' && typeof metadata.kind !== 'string' && metadata.live_capture !== true
}

/** The rows after a message up to the person's next one: its replies, and whether there is a next one. Throws on a failed read. */
export async function readAfter(
  supabase: SupabaseClient,
  message: { id: string; conversationId: string; createdAt: string },
): Promise<{ replies: MessageRow[]; newerMessage: boolean }> {
  const { data, error } = await supabase
    .from('chat_messages')
    .select('id, role, ui_message')
    .eq('conversation_id', message.conversationId)
    .gte('created_at', message.createdAt)
    .order('created_at', { ascending: true })
    .limit(AFTER_MAX)
  if (error) throw new Error(`take back: messages read failed: ${error.message}`)
  const rows = ((data ?? []) as MessageRow[]).filter((r) => r.id !== message.id && !isTakenBack(r.ui_message))
  const next = rows.findIndex((r) => r.role === 'user')
  return { replies: (next < 0 ? rows : rows.slice(0, next)).filter(isTurnReply), newerMessage: next >= 0 }
}

/** Whether any of these replies answers (isAnswer, by the tool registry). */
export function answered(replies: readonly MessageRow[]): boolean {
  return replies.some((r) => isAnswer(r.ui_message, toolOnlyReads))
}

/**
 * Mark one row taken back, keeping the rest of it; the first mark stands.
 * Fenced on what it read, as a reaction's write is: a row that was marked or
 * stopped being provisional since is read again. Throws when it can't.
 */
export async function markTakenBack(supabase: SupabaseClient, rowId: string, at: string): Promise<void> {
  for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
    const { data, error } = await supabase.from('chat_messages').select('id, role, ui_message').eq('id', rowId).maybeSingle()
    if (error) throw new Error(`take back: message read failed: ${error.message}`)
    const ui = (data as MessageRow | null)?.ui_message
    if (!ui || isTakenBack(ui)) return
    const metadata = (ui.metadata && typeof ui.metadata === 'object' ? ui.metadata : {}) as Record<string, unknown>
    const provisionalPath = `ui_message->metadata->>${EVE_PROVISIONAL_METADATA_KEY}`
    const update = supabase
      .from('chat_messages')
      .update({ ui_message: { ...ui, metadata: { ...metadata, [TAKEN_BACK_METADATA_KEY]: at } } })
      .eq('id', rowId)
      .is(TAKEN_BACK_PATH, null)
    const fenced = metadata[EVE_PROVISIONAL_METADATA_KEY] === true ? update.eq(provisionalPath, 'true') : update.is(provisionalPath, null)
    const { data: written, error: writeError } = await fenced.select('id')
    if (writeError) throw new Error(`take back: mark failed: ${writeError.message}`)
    if (Array.isArray(written) && written.length > 0) return
  }
  throw new Error('take back: the message kept changing')
}

/**
 * Whether the reply about to be written belongs to a message that was taken
 * back. A failed read answers no: a reply is never lost to it.
 */
export async function replyIsTakenBack(supabase: SupabaseClient, conversationId: string, to: ReplyTo): Promise<boolean> {
  try {
    const theirs = supabase.from('chat_messages').select('ui_message').eq('conversation_id', conversationId).eq('role', 'user')
    if ('messageId' in to) {
      const { data, error } = await theirs.eq('ui_message_id', to.messageId).maybeSingle()
      if (error) throw new Error(error.message)
      return isTakenBack((data as { ui_message?: unknown } | null)?.ui_message)
    }
    const { data, error } = await theirs.order('created_at', { ascending: false }).limit(NEWEST_MAX)
    if (error) throw new Error(error.message)
    return answersTakenBack(((data ?? []) as Array<{ ui_message: unknown }>).map((r) => r.ui_message), to)
  } catch (err) {
    console.warn('[taken-back] reply check skipped:', err instanceof Error ? err.message : err)
    return false
  }
}

/** Mark the reply just written under `messageId` (persistEveMessage, when its message was taken back meanwhile). Never throws. */
export async function markReplyTakenBack(supabase: SupabaseClient, conversationId: string, messageId: string): Promise<void> {
  try {
    const { data, error } = await supabase.from('chat_messages').select('id').eq('conversation_id', conversationId).eq('ui_message_id', messageId).maybeSingle()
    if (error) throw new Error(error.message)
    const id = (data as { id?: unknown } | null)?.id
    if (typeof id === 'string') await markTakenBack(supabase, id, new Date().toISOString())
  } catch (err) {
    console.error('[taken-back] late reply not marked:', err instanceof Error ? err.message : err)
  }
}

/** The person's messages taken back in this conversation, newest first. Throws on a failed read. */
async function readTakenBack(supabase: SupabaseClient, scope: Scope, limit: number, sinceIso?: string): Promise<unknown[]> {
  let read = supabase
    .from('chat_messages')
    .select('ui_message')
    .eq('conversation_id', scope.conversationId)
    .eq('user_id', scope.userId)
    .eq('workspace_id', scope.workspaceId)
    .eq('role', 'user')
    .not(TAKEN_BACK_PATH, 'is', null)
  if (sinceIso) read = read.gt('created_at', sinceIso)
  const { data, error } = await read.order('created_at', { ascending: false }).limit(limit)
  if (error) throw new Error(`taken back messages read failed: ${error.message}`)
  return ((data ?? []) as Array<{ ui_message: unknown }>).map((r) => r.ui_message)
}

interface Scope {
  conversationId: string
  userId: string
  workspaceId: string
}

/** The words of the conversation's messages taken back, oldest first (withoutTakenBackWords). Throws on a failed read. */
export async function takenBackWords(supabase: SupabaseClient, scope: Scope): Promise<string[]> {
  return (await readTakenBack(supabase, scope, 50)).map(wordsOf).reverse()
}

/** The most sections one turn carries (the newest), and how far back a message still gets one. */
export const TAKEN_BACK_SECTIONS_MAX = 5
export const TAKEN_BACK_SECTIONS_WINDOW_MS = 24 * 60 * 60 * 1000

/**
 * A turn's sections for the messages taken back in the last day, oldest first.
 * Each keeps its key and its words, so the chat-agent sends it on the next
 * turn, whichever client starts that, and not again. Throws on a failed read.
 */
export async function buildTakenBackSections(supabase: SupabaseClient, scope: Scope, now: number = Date.now()): Promise<Array<{ key: string; markdown: string }>> {
  const messages = await readTakenBack(supabase, scope, TAKEN_BACK_SECTIONS_MAX, new Date(now - TAKEN_BACK_SECTIONS_WINDOW_MS).toISOString())
  return messages.reverse().map((ui) => {
    const ref = createHash('sha256').update(String((ui as { id?: unknown }).id)).digest('hex').slice(0, 12)
    return takenBackSection(ref, ui)
  })
}
