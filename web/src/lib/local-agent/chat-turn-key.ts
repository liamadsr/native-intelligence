/**
 * The key of a background session that answers one main-agent turn on the
 * person's own Claude Code (store.ts createChatTurnSession). Its own small
 * module, no imports: the Mac body's checks (agent-access.ts) read it without
 * loading the store.
 *
 * The session names no conversation on its row (conversation_id stays null):
 * a chat's own jobs (its local_agents tool, the job list under a
 * conversation) read that column, and this is not a job of the chat's. The
 * key carries the subject instead, so a retried hand-over finds the one
 * session of its turn.
 */

/** The two main-agent jobs a turn on the person's Claude Code answers. */
export type ChatTurnJob = 'main_messages' | 'main_scheduled'

export const CHAT_TURN_KEY_PREFIX = 'own-agent-turn:'

const JOB_CODE: Record<ChatTurnJob, string> = { main_messages: 'm', main_scheduled: 's' }
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** own-agent-turn:<m|s>:<conversation>:<home_turn row>. Pure. */
export function chatTurnSessionKey(job: ChatTurnJob, conversationId: string, turnId: string): string {
  return `${CHAT_TURN_KEY_PREFIX}${JOB_CODE[job]}:${conversationId}:${turnId}`
}

/** The subject a chat turn's key names, or null for any other key. Pure. */
export function chatTurnOfKey(key: string | null | undefined): { job: ChatTurnJob; conversationId: string; turnId: string } | null {
  if (typeof key !== 'string' || !key.startsWith(CHAT_TURN_KEY_PREFIX)) return null
  const [code, conversationId, turnId, ...rest] = key.slice(CHAT_TURN_KEY_PREFIX.length).split(':')
  if (rest.length > 0 || !UUID.test(conversationId ?? '') || !UUID.test(turnId ?? '')) return null
  const job = code === 'm' ? 'main_messages' : code === 's' ? 'main_scheduled' : null
  return job ? { job, conversationId, turnId } : null
}
