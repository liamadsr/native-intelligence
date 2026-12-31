import { describe, expect, it } from 'vitest'
import { localModelOfSpec } from '../chat-model'
import { LOCAL_DISCOVERED_TOOLS, localDiscovered, validFellBack } from '../local-turn'
import { buildTurnUsageReport, emptyTurnUsage, foldTurnUsageEvent, isLocalModelStep, type TurnUsageAcc } from '../turn-usage'
import type { ChatSpec } from '../spec-client'

/**
 * The chat agent's side of a turn on the model on the person's computer
 * (docs/plans/models-and-jobs.md, "Built: conversations on a local model"):
 * only the main agent's turn, only when the spec says so; the fallback
 * record shape-guarded; a local step's discovered tools kept to the newest
 * few; the computer's steps counted apart from our billed ones.
 */

const spec = (over: Record<string, unknown>) => ({ model: 'anthropic/claude-haiku-5.5', ...over }) as unknown as ChatSpec

describe('localModelOfSpec', () => {
  it('the main agent on a spec set to the computer: its window', () => {
    expect(localModelOfSpec('main', spec({ jobEngine: 'local', computerModel: { window: 32_000 } }))).toEqual({ window: 32_000 })
  })
  it('never a helper, a spec on ours, or no spec', () => {
    expect(localModelOfSpec('helper', spec({ jobEngine: 'local', computerModel: { window: 32_000 } }))).toBeNull()
    expect(localModelOfSpec('main', spec({ jobEngine: 'ours', computerModel: { window: 32_000 } }))).toBeNull()
    expect(localModelOfSpec('main', spec({ jobEngine: 'local' }))).toBeNull()
    expect(localModelOfSpec('main', null)).toBeNull()
  })
})

describe('validFellBack', () => {
  it('keeps a known engine and a trimmed reason; drops anything else', () => {
    expect(validFellBack({ from: 'local', reason: '  gone  ' })).toEqual({ from: 'local', reason: 'gone' })
    expect(validFellBack({ from: 'claude_code', reason: 'x'.repeat(400) })!.reason).toHaveLength(300)
    expect(validFellBack({ from: 'codex', reason: 'Its app is too old.' })).toEqual({ from: 'codex', reason: 'Its app is too old.' })
    expect(validFellBack({ from: 'copilot', reason: 'Its app is too old.' })).toEqual({ from: 'copilot', reason: 'Its app is too old.' })
    expect(validFellBack({ from: 'github-copilot', reason: 'x' })).toBeNull()
    expect(validFellBack({ from: 'cursor', reason: 'x' })).toBeNull()
    expect(validFellBack('local')).toBeNull()
    expect(validFellBack(null)).toBeNull()
  })
})

describe('localDiscovered', () => {
  it('a local step keeps the newest few discovered tools; ours keeps all', () => {
    const names = ['a', 'b', 'c', 'd', 'e']
    expect(localDiscovered(names, true)).toEqual(names.slice(-LOCAL_DISCOVERED_TOOLS))
    expect(localDiscovered(names, false)).toEqual(names)
  })
})

describe('turn usage with steps on the computer', () => {
  const T = 'turn_1'
  const ev = (type: string, data: Record<string, unknown>, sec = 0) => ({ type, data: { sequence: 1, turnId: T, ...data }, meta: { id: `evt_${type}_${sec}_${data.stepIndex ?? ''}`, at: `2026-12-06T10:00:0${sec}.000Z` } })
  const fold = (events: unknown[]) => events.reduce<TurnUsageAcc>((a, e) => foldTurnUsageEvent(a, e), emptyTurnUsage())

  it('names a local step', () => {
    expect(isLocalModelStep('local-model/computer')).toBe(true)
    expect(isLocalModelStep('gateway/local-model/computer')).toBe(true)
    expect(isLocalModelStep('anthropic/claude-haiku-5.5')).toBe(false)
  })

  it('a local step is counted apart; only our step’s tokens are reported for billing', () => {
    const acc = fold([
      ev('turn.started', {}, 0),
      ev('step.started', { modelId: 'local-model/computer', stepIndex: 0 }, 1),
      ev('step.completed', { finishReason: 'tool-calls', stepIndex: 0, usage: { inputTokens: 9_000, outputTokens: 900 } }, 2),
      ev('step.started', { modelId: 'anthropic/claude-haiku-5.5', stepIndex: 1 }, 3),
      ev('step.completed', { finishReason: 'stop', stepIndex: 1, usage: { inputTokens: 100, outputTokens: 10 }, providerMetadata: { gateway: { generationId: 'gen_1' } } }, 4),
    ])
    const report = buildTurnUsageReport(acc, { sessionId: 's', turnId: T, outcome: 'completed', endedAt: '2026-12-06T10:00:05.000Z' })!
    expect(report.localSteps).toBe(1)
    expect(report.inputTokens).toBe(100)
    expect(report.outputTokens).toBe(10)
    expect(report.modelId).toBe('anthropic/claude-haiku-5.5')
  })
})
