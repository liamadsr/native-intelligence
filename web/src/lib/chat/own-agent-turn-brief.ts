/**
 * `get_job_brief` for a main-agent turn on the person's own Claude Code
 * (own-agent-turn.ts): what the main agent would have had on our models,
 * plus how to answer here.
 *
 *   - `instructions`: the main agent's own system prompt for the turn
 *     (rebuildChatSpec with the home turn's principal, as its eve send would
 *     have carried: a channel turn's `channel_turn` with its channel, a
 *     scheduled turn's `home_turn` with its reason); the person's pick of
 *     model isn't read (`callerModel`): Claude Code runs on its own;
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
 * Read with the service client, scoped to the session's own person and
 * workspace and the turn the session's key names.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import type { ChatTurnBackgroundBody } from '@/lib/local-agent/agent-access'
import { chatTurnHowToAnswer } from '@/lib/local-agent/background-tools'
import { renderConversationPrimer, renderHomePrimer } from './conversation-history'
import { HOME_TURN_REASONS, type HomeTurnReason, type HomeTurnRequestedData } from './home-turn'
import { HOME_TURN_PRIMER_MAX_CHARS, homeTurnClaims } from './home-turn-server'

export async function chatTurnBrief(
  svc: SupabaseClient,
  body: ChatTurnBackgroundBody,
  deps: { rebuild?: (claims: ReturnType<typeof homeTurnClaims>) => Promise<{ systemPrompt: string }> } = {},
): Promise<Record<string, unknown> | null> {
  const s = body.session
  const { data, error } = await svc
    .from('home_turn')
    .select('reason')
    .eq('id', s.turnId)
    .eq('conversation_id', s.conversationId)
    .eq('user_id', s.userId)
    .eq('workspace_id', s.workspaceId)
    .maybeSingle()
  if (error) throw new Error(`chat turn brief: ${error.message}`)
  const reason = (data as { reason?: string } | null)?.reason
  if (!reason || !(HOME_TURN_REASONS as readonly string[]).includes(reason)) return null
  const turn: HomeTurnRequestedData = { conversationId: s.conversationId, userId: s.userId, workspaceId: s.workspaceId, workItemIds: [], reason: reason as HomeTurnReason }
  const rebuild =
    deps.rebuild ??
    (async (claims: ReturnType<typeof homeTurnClaims>) => {
      const { rebuildChatSpec } = await import('./chat-run-rebuild')
      return rebuildChatSpec(claims, {}, { callerModel: true })
    })
  const ids = { conversationId: s.conversationId, userId: s.userId, workspaceId: s.workspaceId }
  const [spec, home] = await Promise.all([rebuild(homeTurnClaims(turn)), renderHomePrimer(svc, ids).catch(() => null)])
  const conversation =
    home && home.length <= HOME_TURN_PRIMER_MAX_CHARS ? home : await renderConversationPrimer(svc, ids).then((p) => (p && p.length <= HOME_TURN_PRIMER_MAX_CHARS ? p : null)).catch(() => null)
  return {
    instructions: spec.systemPrompt,
    conversation: conversation ?? '',
    message: s.request,
    how_to_answer: chatTurnHowToAnswer(s.job),
  }
}
