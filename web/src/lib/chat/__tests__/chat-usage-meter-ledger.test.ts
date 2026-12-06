import { beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * The chat usage meter's ledger (src/lib/chat/chat-usage-meter.ts): a turn's
 * job from its verified token, who paid from the Gateway's billing of its
 * steps, and the own-key check. Made-up ids.
 */

const h = vi.hoisted(() => ({
  logUsage: vi.fn(async (..._a: unknown[]) => 'logged' as const),
  checkOwnKeyBilling: vi.fn(async (..._a: unknown[]) => 'skipped' as const),
}))
vi.mock('@/lib/ai/auth', () => ({ logUsage: h.logUsage, checkOwnKeyBilling: h.checkOwnKeyBilling }))

const { chatTurnJobFromClaims, meterChatTurn, parseChatTurnUsageReport } = await import('../chat-usage-meter')

const report = (over: Record<string, unknown> = {}) => {
  const parsed = parseChatTurnUsageReport({
    sessionId: 'sess-1',
    turnId: 'turn_0',
    outcome: 'completed',
    modelId: 'anthropic/claude-haiku-4.5',
    inputTokens: 100,
    outputTokens: 10,
    steps: 2,
    generationIds: ['gen_1'],
    compaction: null,
    ...over,
  })
  if (!parsed.ok) throw new Error(parsed.error)
  return parsed.report
}
const payer = { userId: 'user-1', conversationId: 'conv-1', workspaceId: 'ws-1', via: 'token' as const }
const ledgerOf = () => (h.logUsage.mock.calls[0][1] as { ledger: Record<string, unknown> }).ledger

beforeEach(() => {
  h.logUsage.mockClear()
  h.checkOwnKeyBilling.mockClear()
})

describe('chatTurnJobFromClaims', () => {
  it('maps why the turn ran to its job', () => {
    expect(chatTurnJobFromClaims({})).toBe('main_messages')
    expect(chatTurnJobFromClaims({ surface: 'slack', server: 'channel_turn' })).toBe('main_messages')
    expect(chatTurnJobFromClaims({ surface: 'call', server: 'channel_turn' })).toBe('phone_calls')
    expect(chatTurnJobFromClaims({ server: 'home_turn', homeTurnReason: 'digest' })).toBe('main_scheduled')
    expect(chatTurnJobFromClaims({ server: 'home_turn', homeTurnReason: 'approval' })).toBe('main_messages')
    expect(chatTurnJobFromClaims({ server: 'home_turn' })).toBe('main_scheduled')
    expect(chatTurnJobFromClaims({ relay: 'relay-1' })).toBe('main_scheduled')
    expect(chatTurnJobFromClaims({ server: 'idle_compaction' })).toBe('main_scheduled')
  })

  it('a teammate’s chat (a bot’s relay included) names no job: it is not the person’s main agent', () => {
    expect(chatTurnJobFromClaims({ teammateId: 'bot-1' })).toBeNull()
    expect(chatTurnJobFromClaims({ teammateId: 'bot-1', relay: 'relay-1' })).toBeNull()
  })

  it('an explicit job claim wins; an unknown one is ignored', () => {
    expect(chatTurnJobFromClaims({ jobKey: 'dreamer', server: 'home_turn', homeTurnReason: 'dreamer' })).toBe('dreamer')
    expect(chatTurnJobFromClaims({ jobKey: 'not_a_job' })).toBe('main_messages')
  })
})

describe('parseChatTurnUsageReport: gatewayBilling', () => {
  it('kept when well formed, dropped (never refused) when not', () => {
    expect(report({ gatewayBilling: { billed: 0, zero: 2, unreported: 0 } }).gatewayBilling).toEqual({ billed: 0, zero: 2, unreported: 0 })
    expect(report({ gatewayBilling: { billed: -1, zero: 2, unreported: 0 } })).not.toHaveProperty('gatewayBilling')
    expect(report({ gatewayBilling: 'lots' })).not.toHaveProperty('gatewayBilling')
    expect(report()).not.toHaveProperty('gatewayBilling')
  })
})

describe('meterChatTurn: the ledger', () => {
  it('a turn on our key: own_key, its job from the payer, the check notes the vendor', async () => {
    await meterChatTurn({ ...payer, job: 'main_scheduled' }, report({ gatewayBilling: { billed: 0, zero: 2, unreported: 0 } }))
    expect(ledgerOf()).toEqual({ jobKey: 'main_scheduled', engine: 'ours', place: 'server', payer: 'own_key' })
    expect(h.checkOwnKeyBilling).toHaveBeenCalledWith({ model: 'anthropic/claude-haiku-4.5', payer: 'own_key', generationIds: ['gen_1'], source: 'chat' })
  })

  it('a turn billed to the Gateway: credits, and the check runs', async () => {
    await meterChatTurn({ ...payer, job: 'main_messages' }, report({ costUsd: 0.01, gatewayBilling: { billed: 2, zero: 0, unreported: 0 } }))
    expect(ledgerOf()).toMatchObject({ jobKey: 'main_messages', payer: 'credits' })
    expect(h.checkOwnKeyBilling).toHaveBeenCalledWith(expect.objectContaining({ payer: 'credits' }))
  })

  it('a turn with no token claims (no job known): no job, never the main agent by default', async () => {
    await meterChatTurn(payer, report())
    expect(ledgerOf()).toMatchObject({ jobKey: null })
  })

  it('an older agent (no billing counts): no payer', async () => {
    await meterChatTurn(payer, report())
    expect(ledgerOf()).toMatchObject({ payer: null })
  })

  it('a quick helper’s turn is a helper’s work', async () => {
    await meterChatTurn(payer, report({ helperOf: 'sess-parent' }))
    expect(ledgerOf()).toMatchObject({ jobKey: 'helpers' })
  })

  it('a turn on the person’s ChatGPT plan: the plan pays, no Gateway check', async () => {
    await meterChatTurn(payer, report({ modelId: 'chatgpt-plan/gpt-6-luna' }))
    expect(ledgerOf()).toMatchObject({ engine: 'chatgpt_plan', payer: 'chatgpt_plan' })
    expect(h.checkOwnKeyBilling).not.toHaveBeenCalled()
  })
})
