/**
 * The job keys and the job of a chat turn, with no imports but types: the
 * chat-run token (src/lib/chat/chat-run-token.ts) stamps and checks its
 * `jobKey` claim with these, and it is imported by far more than the model
 * lists the catalog reads. catalog.ts re-exports every name here, so callers
 * keep importing from the catalog.
 */
import type { HomeTurnReason } from '@/lib/chat/home-turn'

export const JOB_KEYS = [
  'main_messages',
  'main_scheduled',
  'meetings',
  'quick_asks',
  'dreamer',
  'helpers',
  'briefings',
  'memory',
  'recording_notes',
  'drafts',
  'knowledge',
  'document_reading',
  'skills',
  'cloud_coding',
  'computer_coding',
  'phone_calls',
  'draft_review',
  'code_review',
  'coding_precheck',
  'customer_calls',
  'evals',
  'plan_research',
] as const
export type JobKey = (typeof JOB_KEYS)[number]

const KEYS: ReadonlySet<string> = new Set(JOB_KEYS)

export function isJobKey(v: unknown): v is JobKey {
  return typeof v === 'string' && KEYS.has(v)
}

/**
 * The job of a home-thread turn, by why the server speaks (home-turn.ts
 * HOME_TURN_REASONS). The person's own words arriving by another channel
 * (text, Slack, team chat), and the agent carrying on after the person
 * approved a held call, are their messages; a phone call is its own job;
 * everything the server starts on its own is a scheduled turn.
 */
export const HOME_TURN_REASON_JOB: Record<HomeTurnReason, JobKey> = {
  text: 'main_messages',
  slack: 'main_messages',
  team_chat: 'main_messages',
  approval: 'main_messages',
  app_message: 'main_messages',
  call: 'phone_calls',
  helper_report: 'main_scheduled',
  event: 'main_scheduled',
  digest: 'main_scheduled',
  guest_ask: 'main_scheduled',
  agent_ask: 'main_scheduled',
  agent_answer: 'main_scheduled',
  check_in: 'main_scheduled',
  dreamer: 'main_scheduled',
}

/**
 * The job of a main-chat turn by its kind (model-route.ts TurnKind): the
 * person's own message (in the app or from a channel) is 'main_messages', a
 * server-written or relayed turn 'main_scheduled', a device ask 'quick_asks'.
 */
export function mainChatTurnJob(kind: 'person' | 'server' | 'relay' | 'device' | 'channel'): JobKey {
  if (kind === 'device') return 'quick_asks'
  if (kind === 'server' || kind === 'relay') return 'main_scheduled'
  return 'main_messages'
}

/** What a chat-run token says about its turn (a subset of ChatRunTokenClaims, loosely typed for every reader). */
export interface ChatTurnJobClaims {
  surface?: string | null
  server?: string | null
  relay?: string | null
  homeTurnReason?: string | null
  guestId?: string | null
  /** A teammate's chat (the teammate's agent, not the person's): no job of the catalog. */
  teammateId?: string | null
}

/**
 * The job of a chat turn from its token's routing facts: THE one rule, used
 * to stamp the token's `jobKey` claim at mint (chat-run-token.ts), by the
 * spec rebuild to pick the setting that chooses the model (chat-run-rebuild.ts
 * chatTurnJob), and by the usage meter for a token minted before the claim
 * (chat-usage-meter.ts chatTurnJobFromClaims). So the job a usage row names
 * is the job whose setting chose its model.
 *   - a device ask, and a guest's turn (the people you let message your
 *     agent): quick asks;
 *   - a phone call's turn: phone calls;
 *   - a home turn: by its reason (HOME_TURN_REASON_JOB);
 *   - a person's message from a channel or the app: main_messages;
 *   - any other server-written turn (idle compaction) or a relayed one:
 *     main_scheduled;
 *   - a teammate's chat: NO job (null). It runs the teammate's own model
 *     (MAIN_MODEL, Auto), no setting of the person's applies to it, and no
 *     job's rule describes it, so its usage rows name no job rather than
 *     the wrong one.
 * Pure.
 */
export function chatTurnJobOf(claims: ChatTurnJobClaims): JobKey | null {
  if (claims.teammateId) return null
  if (claims.surface === 'device_ask') return mainChatTurnJob('device')
  if (claims.guestId) return 'quick_asks'
  if (claims.surface === 'call') return HOME_TURN_REASON_JOB.call
  if (claims.server === 'home_turn' && claims.homeTurnReason && claims.homeTurnReason in HOME_TURN_REASON_JOB) {
    return HOME_TURN_REASON_JOB[claims.homeTurnReason as HomeTurnReason]
  }
  if (claims.server === 'channel_turn') return mainChatTurnJob('channel')
  if (claims.server) return mainChatTurnJob('server')
  if (claims.relay) return mainChatTurnJob('relay')
  if (claims.surface) return mainChatTurnJob('channel')
  return mainChatTurnJob('person')
}
