import { beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * The chat usage meter on a turn that ran, wholly or partly, on the model on
 * the person's computer (docs/plans/models-and-jobs.md, "Built:
 * conversations on a local model"): the computer's steps are free (the
 * local-model route logs each call at no cost), so a turn wholly there bills
 * nothing here; a mixed turn bills only our steps and notes the local ones;
 * a turn that fell back to our models says so on the ledger. Made-up ids.
 */

const h = vi.hoisted(() => ({
  logUsage: vi.fn(async (..._a: unknown[]) => 'logged' as const),
  checkOwnKeyBilling: vi.fn(async (..._a: unknown[]) => 'skipped' as const),
}))
vi.mock('@/lib/ai/auth', () => ({ logUsage: h.logUsage, checkOwnKeyBilling: h.checkOwnKeyBilling }))

const { meterChatTurn, parseChatTurnUsageReport } = await import('../chat-usage-meter')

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
const payer = { userId: 'user-1', conversationId: 'conv-1', workspaceId: 'ws-1', via: 'token' as const, job: 'main_messages' as const }
const logged = () => h.logUsage.mock.calls[0][1] as { ledger: Record<string, unknown>; metadata?: Record<string, unknown> }

beforeEach(() => {
  h.logUsage.mockClear()
  h.checkOwnKeyBilling.mockClear()
})

describe('parseChatTurnUsageReport: local steps and a fallback', () => {
  it('kept when well formed, dropped when not', () => {
    expect(report({ localSteps: 3 }).localSteps).toBe(3)
    expect(report({ localSteps: -1 })).not.toHaveProperty('localSteps')
    expect(report({ fellBack: { from: 'local', reason: 'Ana’s Studio isn’t connected, so it ran on our models' } }).fellBack).toEqual({ from: 'local', reason: 'Ana’s Studio isn’t connected, so it ran on our models' })
    expect(report({ fellBack: { from: 'elsewhere', reason: 'x' } })).not.toHaveProperty('fellBack')
    expect(report({ fellBack: 'yes' })).not.toHaveProperty('fellBack')
  })
})

describe('meterChatTurn on the computer', () => {
  it('a turn wholly on the computer: nothing billed here', async () => {
    const out = await meterChatTurn(payer, report({ modelId: 'local-model/computer', localSteps: 2, steps: 0, generationIds: [] }))
    expect(out).toMatchObject({ billed: false })
    expect(h.logUsage).not.toHaveBeenCalled()
  })

  it('a mixed turn: only our steps billed, the computer’s noted', async () => {
    await meterChatTurn(payer, report({ localSteps: 2, fellBack: { from: 'local', reason: 'your computer wasn’t there when this turn needed it, so the rest of the turn ran on our models' } }))
    expect(h.logUsage).toHaveBeenCalledTimes(1)
    const row = logged()
    expect(row.ledger).toMatchObject({ jobKey: 'main_messages', engine: 'ours', fellBackFrom: 'local' })
    expect(JSON.stringify(row)).toContain('"local_steps":2')
    expect(JSON.stringify(row)).toContain('fell_back_reason')
  })

  it('a Claude Code setting that reached the chat: on ours, the ledger says from where', async () => {
    await meterChatTurn(payer, report({ fellBack: { from: 'claude_code', reason: 'this turn reached the chat instead of your own agent, so it ran on our models' } }))
    expect(logged().ledger).toMatchObject({ engine: 'ours', fellBackFrom: 'claude_code' })
  })

  it('a GitHub Copilot setting that reached the chat: the ledger says so too', async () => {
    await meterChatTurn(payer, report({ fellBack: { from: 'copilot', reason: 'this turn reached the chat instead of your own agent, so it ran on our models' } }))
    expect(logged().ledger).toMatchObject({ engine: 'ours', fellBackFrom: 'copilot' })
  })

  it('an ordinary turn carries neither', async () => {
    await meterChatTurn(payer, report())
    expect(logged().ledger).not.toHaveProperty('fellBackFrom')
    expect(JSON.stringify(logged())).not.toContain('local_steps')
  })
})
