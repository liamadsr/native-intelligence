/**
 * POST /api/account/chat/take-back: Undo, right after the person sent their
 * agent a message. The client stops the turn itself (eve's cancel) and then
 * asks for this, which takes the message out of the chat everywhere: its row
 * is marked (`ui_message.metadata.takenBack`, an ISO time), never deleted, and
 * so is the unfinished reply it may have got. Every reader of the thread skips
 * a marked row, and the agent is told on its next turn
 * (src/lib/chat/taken-back.ts).
 *
 *   POST { conversationId, messageId }   messageId: chat_messages.ui_message_id
 *        → 200 { takenBack: true }, also when it already was.
 *          400 bad input, or a message that isn't the person's own.
 *          404 NOT_FOUND when the conversation isn't the caller's, or the
 *          message isn't saved yet (the client retries).
 *          409 ANSWERED when it can't be taken back any more: the agent
 *          answered it (words, or a step that changes something: isAnswer),
 *          the person wrote again since, or it came from another channel or
 *          went to their own coding agent, whose turn the client's cancel
 *          doesn't stop.
 *
 * Auth and ownership as the sibling reactions route: requireWorkspace, and
 * every read and write on that RLS client, the conversation checked first.
 */
import { NextResponse, type NextRequest } from 'next/server'
import type { SupabaseClient } from '@supabase/supabase-js'
import { z } from 'zod'
import { requireWorkspace } from '@/lib/api-auth'
import { badRequest, conflict, notFound, serverError } from '@/lib/api-errors'
import { isChannelMessageRow } from '@/lib/chat/channel-turn'
import { DEFAULT_CONVERSATION_TITLE, fallbackChatTitle } from '@/lib/chat/chat-title'
import { APP_MESSAGE_HANDED_KEY } from '@/lib/chat/home-turn'
import { takenBackAt, wordsOf } from '@/lib/chat/taken-back'
import { answered, markTakenBack, readAfter } from '@/lib/chat/taken-back-server'

export const dynamic = 'force-dynamic'

/** A UIMessage id: what chat_messages.ui_message_id holds (the reactions route's rule). */
const MESSAGE_ID_RE = /^[A-Za-z0-9_\-:.]{1,200}$/

const BodySchema = z.object({
  conversationId: z.string().uuid('conversationId must be a uuid'),
  messageId: z.string().regex(MESSAGE_ID_RE, 'messageId is not a message id'),
})

const answeredConflict = () => conflict('This message can’t be taken back any more', undefined, 'ANSWERED')

/** A chat named after the message's words goes back to unnamed, so the next message names it. Best-effort. */
async function unname(supabase: SupabaseClient, conversationId: string, uiMessage: unknown): Promise<void> {
  const title = fallbackChatTitle(wordsOf(uiMessage))
  if (!title) return
  const { error } = await supabase.from('chat_conversations').update({ title: DEFAULT_CONVERSATION_TITLE }).eq('id', conversationId).eq('title', title)
  if (error) console.warn('[take-back] the chat kept its name:', error.message)
}

export async function POST(request: NextRequest) {
  const auth = await requireWorkspace()
  if (auth instanceof Response) return auth
  const { supabase, user, workspaceId } = auth

  let raw: unknown
  try {
    raw = await request.json()
  } catch {
    return badRequest('Invalid JSON')
  }
  const parsed = BodySchema.safeParse(raw)
  if (!parsed.success) return badRequest(parsed.error.issues[0]?.message ?? 'Bad request')
  const { conversationId, messageId } = parsed.data

  const { data: conversation, error: conversationError } = await supabase
    .from('chat_conversations')
    .select('id')
    .eq('id', conversationId)
    .eq('user_id', user.id)
    .eq('workspace_id', workspaceId)
    .maybeSingle()
  if (conversationError) return serverError()
  if (!conversation) return notFound('Conversation not found')

  const { data, error } = await supabase
    .from('chat_messages')
    .select('id, role, ui_message, created_at')
    .eq('conversation_id', conversationId)
    .eq('ui_message_id', messageId)
    .maybeSingle()
  if (error) return serverError()
  const row = data as { id: string; role: string; ui_message: { metadata?: Record<string, unknown> } | null; created_at: string } | null
  if (!row?.ui_message) return notFound('Message not found')
  if (row.role !== 'user') return badRequest('Only your own message can be taken back')

  const message = { id: row.id, conversationId, createdAt: row.created_at }
  const before = takenBackAt(row.ui_message)
  const at = before ?? new Date().toISOString()
  try {
    if (!before) {
      if (isChannelMessageRow(row.ui_message) || row.ui_message.metadata?.[APP_MESSAGE_HANDED_KEY] === true) return answeredConflict()
      const { replies, newerMessage } = await readAfter(supabase, message)
      if (newerMessage || answered(replies)) return answeredConflict()
      await markTakenBack(supabase, row.id, at)
      await unname(supabase, conversationId, row.ui_message)
    }
    // The message first, then its replies, read again: one written meanwhile
    // is marked here or by its writer (taken-back-server.ts). A repeated
    // request does this part too, for one that stopped halfway.
    const { replies } = await readAfter(supabase, message)
    for (const reply of replies) await markTakenBack(supabase, reply.id, at)
  } catch (err) {
    console.error('[take-back]', err instanceof Error ? err.message : err)
    return serverError('Could not take the message back')
  }
  return NextResponse.json({ takenBack: true })
}
