/**
 * A live turn on the person's own coding agent: its calls read as the events
 * our own live agent streams, and what an ended task means for the turn. A
 * turn that wrote nothing runs on our models; one that wrote is never run twice.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { MessageStreamEvent } from 'eve/client'
import type { OwnAgentTaskCall, OwnAgentTaskOutcome, RunOwnAgentTaskArgs } from '@/lib/local-agent/own-agent-task'

const h = vi.hoisted(() => ({
  run: vi.fn(),
  spec: vi.fn(async (..._a: unknown[]): Promise<unknown> => ({ systemPrompt: 'The copilot’s rules', ceilingTools: [] })),
}))
vi.mock('@/lib/local-agent/own-agent-task', () => ({ runOwnAgentTask: h.run }))
vi.mock('../live-agent-spec', () => ({ rebuildLiveAgentSpec: h.spec }))

import { createOwnAgentTurnEvents, howToDoLiveTurn, ownAgentLiveOutcome, runLiveTurnOnOwnAgent } from '../own-agent-live-turn'

const call = (toolName: string, isError?: true): OwnAgentTaskCall => ({ callId: `c-${toolName}`, toolName, input: { q: 1 }, output: { ok: true }, ...(isError ? { isError } : {}) })
const lost = (over: Partial<Extract<OwnAgentTaskOutcome, { kind: 'lost' }>> = {}): OwnAgentTaskOutcome => ({ kind: 'lost', reason: 'it stopped', began: true, calls: [], ...over })
const done = (calls: OwnAgentTaskCall[] = []): OwnAgentTaskOutcome => ({ kind: 'done', answer: null, text: 'Noted.', calls, sessionId: 's' })

beforeEach(() => {
  h.run.mockReset()
  h.spec.mockResolvedValue({ systemPrompt: 'The copilot’s rules', ceilingTools: [] })
})

describe('ownAgentLiveOutcome', () => {
  it('finished: completed', () => {
    expect(ownAgentLiveOutcome(done(), 'tick', false)).toEqual({ outcome: 'completed' })
  })
  it('the client went away: aborted, not run again', () => {
    expect(ownAgentLiveOutcome(lost(), 'record', true)).toEqual({ outcome: 'aborted' })
  })
  it('a live window out of time after it began is over, as on our models', () => {
    expect(ownAgentLiveOutcome(lost({ timedOut: true }), 'tick', false)).toEqual({ outcome: 'ceiling', budgetHit: 'deadline' })
  })
  it('wrote nothing: our models; never handed over at all: not a fallback', () => {
    expect(ownAgentLiveOutcome(lost({ calls: [call('find')] }), 'tick', false)).toEqual({ fallback: 'it stopped', never: false })
    expect(ownAgentLiveOutcome(lost({ timedOut: true }), 'batch', false)).toEqual({ fallback: 'it stopped', never: false })
    expect(ownAgentLiveOutcome(lost({ began: false, notReady: true }), 'tick', false)).toEqual({ fallback: 'it stopped', never: true })
  })
  it('wrote something and failed: failed, never run twice; a pass cut after its summary has its record', () => {
    expect(ownAgentLiveOutcome(lost({ calls: [call('propose_change')] }), 'tick', false)).toEqual({ outcome: 'failed' })
    expect(ownAgentLiveOutcome(lost({ timedOut: true, calls: [call('write_summary')] }), 'batch', false)).toEqual({ outcome: 'ceiling', budgetHit: 'deadline' })
    expect(ownAgentLiveOutcome(lost({ timedOut: true, calls: [call('write_summary', true)] }), 'batch', false)).toEqual({ outcome: 'failed' })
  })
})

describe('createOwnAgentTurnEvents', () => {
  it('one step per call, then the closing words, with no tokens claimed', () => {
    const events: MessageStreamEvent[] = []
    const stream = createOwnAgentTurnEvents((e) => events.push(e), () => 0)
    stream.call(call('say_to_user'))
    stream.call(call('propose_change', true))
    stream.finish('Noted.')
    expect(stream.steps()).toBe(3)
    expect(events.map((e) => e.type)).toEqual(['actions.requested', 'action.result', 'step.completed', 'actions.requested', 'action.result', 'step.completed', 'message.completed', 'step.completed'])
    expect(events[4]).toMatchObject({ data: { status: 'failed', result: { toolName: 'propose_change', isError: true } } })
    expect(events[7]).toMatchObject({ data: { finishReason: 'stop', usage: { inputTokens: 0, outputTokens: 0 } } })
  })
})

describe('runLiveTurnOnOwnAgent', () => {
  const args = (over: Partial<Parameters<typeof runLiveTurnOnOwnAgent>[1]> = {}) => ({
    target: { engine: 'claude_code' as const, deviceId: 'mac', model: 'opus', effort: null },
    claims: { userId: 'u', workspaceId: 'w' } as never,
    kind: 'tick' as const,
    message: 'What was said',
    onEvent: () => {},
    ...over,
  })

  it('hands over the same prompt and message under the turn’s own claims, and reads its calls as they come', async () => {
    h.run.mockImplementation(async (_svc: unknown, a: RunOwnAgentTaskArgs) => {
      a.onCall?.(call('say_to_user'))
      return done([call('say_to_user')])
    })
    const seen: string[] = []
    const a = args({ onEvent: (e) => seen.push(e.type) })
    const out = await runLiveTurnOnOwnAgent({} as never, a)
    expect(h.run.mock.calls[0][1]).toMatchObject({
      jobKey: 'meetings', kind: 'live_tick', answerSchema: null, live: a.claims,
      brief: { instructions: 'The copilot’s rules', task: 'What was said', how_to_answer: howToDoLiveTurn('tick') },
    })
    expect(out).toMatchObject({ kind: 'read', turn: { outcome: 'completed', stepsCompleted: 2, terminal: true } })
    expect(seen.at(-2)).toBe('message.completed')
  })

  it('a turn that can’t be read is ours, as is one that was lost having written nothing', async () => {
    h.spec.mockResolvedValueOnce(null)
    expect(await runLiveTurnOnOwnAgent({} as never, args())).toMatchObject({ kind: 'fallback', never: true })
    expect(h.run).not.toHaveBeenCalled()
    h.run.mockResolvedValue(lost({ began: false }))
    expect(await runLiveTurnOnOwnAgent({} as never, args())).toEqual({ kind: 'fallback', reason: 'it stopped', never: false })
  })
})
