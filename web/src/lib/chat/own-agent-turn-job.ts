/** Which job a home turn is, for the person's own coding agent (own-agent-turn.ts). A leaf: the turn's planner asks too. */
import { HOME_TURN_REASON_JOB } from '@/lib/ai/jobs/keys'
import { THIRD_PARTY_HOME_TURN_REASONS } from '@/lib/ai/jobs/local-route'
import type { ChatTurnJob } from '@/lib/local-agent/chat-turn-key'
import type { HomeTurnRequestedData } from './home-turn'

/**
 * The job of a home turn that the person's own agent may answer, or null. Not a turn
 * that carries the person's yes on a card (`approval`: the approved call ran
 * on our server, and eve's turn that held it goes on there), not a call, not
 * a guest's turn (their agent is the owner's, on our models), not a turn
 * that carries another person's words. Pure.
 */
export function ownAgentJobOfTurn(data: Pick<HomeTurnRequestedData, 'reason' | 'guestId'>): ChatTurnJob | null {
  if (data.guestId || data.reason === 'approval' || data.reason === 'call') return null
  // Another person's words (a guest's ask, another person's agent asking or
  // answering) never drive the owner's own agent and never go to their
  // computer: those turns stay on our models (local-route.ts
  // THIRD_PARTY_HOME_TURN_REASONS), where a guest's ask is also answered.
  if (THIRD_PARTY_HOME_TURN_REASONS.has(data.reason)) return null
  // The person's message typed in the app (735): always theirs to answer, whatever the reason table says.
  if (data.reason === 'app_message') return 'main_messages'
  const job = (HOME_TURN_REASON_JOB as Record<string, string>)[data.reason]
  return job === 'main_messages' || job === 'main_scheduled' ? job : null
}
