/**
 * Is the owner asking for a website by text (or from Slack or team chat)?
 *
 * A message typed in the app travels with its turn, and "website" in it hands
 * the agent the website tools at once. A texted one doesn't: the server starts
 * that turn, with no copy of the words. So their newest messages in the
 * conversation are read here. Several, because "I need a website" is often
 * followed by the answers to what the agent asked back.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import type { ChatRunTokenClaims } from '@/lib/chat/chat-run-token'
import { mentionsWebsite } from '@/lib/ai/tool-discovery'

const NEWEST = 6

/** False for any other kind of turn, and a guest's. Never throws: a failed read is a no (search_tools still finds the tools). */
export async function asksForWebsite(supabase: SupabaseClient, claims: Pick<ChatRunTokenClaims, 'conversationId' | 'userId' | 'server' | 'guestId'>): Promise<boolean> {
  if (claims.server !== 'channel_turn' || claims.guestId !== undefined) return false
  try {
    const { data } = await supabase
      .from('chat_messages')
      .select('ui_message')
      .eq('conversation_id', claims.conversationId)
      .eq('user_id', claims.userId)
      .eq('role', 'user')
      .order('created_at', { ascending: false })
      .limit(NEWEST)
    return ((data ?? []) as Array<{ ui_message: { parts?: Array<{ text?: unknown }> } | null }>).some((row) => (row.ui_message?.parts ?? []).some((part) => mentionsWebsite(part?.text)))
  } catch {
    return false
  }
}
