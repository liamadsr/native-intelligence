/**
 * The chat-run token's `jobKey` claim (docs/plans/models-and-jobs.md): stamped
 * at mint by the one rule (src/lib/ai/jobs/keys.ts chatTurnJobOf), never a
 * reason to refuse a token (an old token without it, or one with an unknown
 * or malformed value, verifies the same, with the value dropped), and the job
 * the spec rebuild chose the model by (chatTurnJob) is the job the usage row
 * names (chatTurnJobFromClaims). The chat agent's twin verifier accepts the
 * same tokens. Made-up ids.
 */
import { createHmac } from 'node:crypto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/ai/auth', () => ({ logUsage: vi.fn(), checkOwnKeyBilling: vi.fn() }))

const { mintChatRunToken, verifyChatRunToken } = await import('../chat-run-token')
const { chatTurnJobFromClaims } = await import('../chat-usage-meter')
const { chatTurnJob } = await import('../chat-run-rebuild')
const { verifyChatRunClaims } = await import('../../../../agents/chat-agent/lib/auth')
type Claims = import('../chat-run-token').ChatRunTokenClaims

const SECRET = 'test-chat-internal-secret-job-key-0001'
const BASE = { conversationId: 'conv-1', workspaceId: 'ws-1', userId: 'user-1' }

/** A token signed by hand, with any payload (as an older or a malformed mint would be). */
function signRaw(payload: Record<string, unknown>): string {
  const b64 = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url')
  return `${b64}.${createHmac('sha256', SECRET).update(b64).digest('base64url')}`
}

beforeEach(() => {
  process.env.CHAT_INTERNAL_SECRET = SECRET
})
afterEach(() => {
  delete process.env.CHAT_INTERNAL_SECRET
})

// A teammate's chat (a bot's relay included) is not the person's main agent: no job is named.
const CASES: Array<[string, Omit<Claims, 'exp'>, string | null]> = [
  ['the person in the app', { ...BASE }, 'main_messages'],
  ['a text from the person', { ...BASE, server: 'channel_turn', surface: 'sms' }, 'main_messages'],
  ['a Slack message', { ...BASE, server: 'channel_turn', surface: 'slack' }, 'main_messages'],
  ['a check-in', { ...BASE, server: 'home_turn', homeTurnReason: 'check_in' }, 'main_scheduled'],
  ['a Dreamer report', { ...BASE, server: 'home_turn', homeTurnReason: 'dreamer' }, 'main_scheduled'],
  ['the digest', { ...BASE, server: 'home_turn', homeTurnReason: 'digest' }, 'main_scheduled'],
  ['an approval carried on', { ...BASE, server: 'home_turn', homeTurnReason: 'approval' }, 'main_messages'],
  ['idle compaction', { ...BASE, server: 'idle_compaction' }, 'main_scheduled'],
  ['a relay to a bot', { ...BASE, teammateId: 'bot-1', relay: 'relay-1' }, null],
  ['a teammate’s chat', { ...BASE, teammateId: 'bot-1' }, null],
  ['a phone call', { ...BASE, server: 'channel_turn', surface: 'call' }, 'phone_calls'],
  ['a device ask', { ...BASE, surface: 'device_ask' }, 'quick_asks'],
  ['a guest by text', { ...BASE, server: 'channel_turn', surface: 'sms', guestId: 'guest-1' }, 'quick_asks'],
]

describe('the jobKey claim', () => {
  it.each(CASES)('%s: stamped at mint, and the spec rebuild and the usage meter name the same job', (_name, claims, job) => {
    const verified = verifyChatRunToken(mintChatRunToken(claims))
    expect(verified?.jobKey).toBe(job ?? undefined)
    expect(chatTurnJob(verified!).jobKey).toBe(job)
    expect(chatTurnJobFromClaims(verified!)).toBe(job)
  })

  it('a minter may name the job; the readers follow it', () => {
    const verified = verifyChatRunToken(mintChatRunToken({ ...BASE, server: 'home_turn', homeTurnReason: 'digest', jobKey: 'main_messages' }))
    expect(verified?.jobKey).toBe('main_messages')
    expect(chatTurnJob(verified!).jobKey).toBe('main_messages')
    expect(chatTurnJobFromClaims(verified!)).toBe('main_messages')
  })

  it('a token minted before the claim verifies, and its readers derive the same job', () => {
    const old = signRaw({ ...BASE, server: 'home_turn', homeTurnReason: 'check_in', exp: Date.now() + 60_000 })
    const verified = verifyChatRunToken(old)
    expect(verified).not.toBeNull()
    expect(verified!.jobKey).toBeUndefined()
    expect(chatTurnJob(verified!).jobKey).toBe('main_scheduled')
    expect(chatTurnJobFromClaims(verified!)).toBe('main_scheduled')
  })

  it.each([['an unknown job', 'warp_drive'], ['a number', 42], ['an object', { key: 'dreamer' }], ['null', null]])(
    '%s is dropped, never a refusal of an otherwise valid token',
    (_name, value) => {
      const token = signRaw({ ...BASE, jobKey: value, exp: Date.now() + 60_000 })
      const verified = verifyChatRunToken(token)
      expect(verified).not.toBeNull()
      expect(verified!.conversationId).toBe('conv-1')
      expect('jobKey' in verified!).toBe(false)
      expect(chatTurnJob(verified!).jobKey).toBe('main_messages')
      expect(chatTurnJobFromClaims(verified!)).toBe('main_messages')
      // The chat agent's twin verifier accepts it too.
      expect(verifyChatRunClaims(token)).not.toBeNull()
    },
  )

  it("the chat agent's twin verifier accepts a token carrying the claim", () => {
    const token = mintChatRunToken({ ...BASE, server: 'home_turn', homeTurnReason: 'dreamer' })
    expect(verifyChatRunClaims(token)?.jobKey).toBe('main_scheduled')
  })
})
