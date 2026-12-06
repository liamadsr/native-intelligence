import { describe, it, expect, vi, beforeEach } from 'vitest'

/**
 * localAwareModelEvents (lib/local-model.ts, models-and-jobs phase 4): a job
 * on a computer's model holds the Gateway guard at session and turn scope,
 * runs each step on the computer while it is there, moves to the session's
 * own model when it goes and the rule falls back, and fails the step with the
 * plain sentence when the rule doesn't.
 */
const stateStore = new Map<string, unknown>()
vi.mock('eve/context', () => ({
  defineState: <T,>(name: string, initial: () => T) => ({
    get: () => (stateStore.has(name) ? (stateStore.get(name) as T) : initial()),
    update: (fn: (prev: T) => T) => stateStore.set(name, fn(stateStore.has(name) ? (stateStore.get(name) as T) : initial())),
  }),
}))

import { localAwareModelEvents, localTurnSelection, validLocalModel, LOCAL_WINDOW_TOKENS, type LocalReadiness } from '../local-model'

const OWN = { model: 'deepseek/deepseek-v4-flash' }
const ctx = { session: { auth: {} as never } }

function setup(opts: { local: { window: number } | null; ready?: LocalReadiness[]; later?: boolean }) {
  const inner = {
    'session.started': vi.fn(async () => OWN),
    'turn.started': vi.fn(async () => OWN),
    'step.started': vi.fn(async () => OWN),
  }
  const ready = [...(opts.ready ?? [])]
  const fetchMock = vi.fn(async () => new Response('{}'))
  const m = {
    runToken: () => 'tok.sig',
    local: vi.fn(async () => opts.local),
    proxy: () => ({ baseURL: 'http://app.test/api/internal/local-model/v1', fetch: fetchMock as unknown as typeof fetch }),
    ready: vi.fn(async () => ready.shift() ?? 'local'),
    isLaterTurn: () => !!opts.later,
  }
  const events = localAwareModelEvents(inner, m) as unknown as Record<'session.started' | 'turn.started' | 'step.started', (event: unknown, c: unknown) => Promise<unknown>>
  return { events, inner, m }
}

beforeEach(() => stateStore.clear())

describe('localAwareModelEvents', () => {
  it('no computer model: every event is the inner one, untouched', async () => {
    const { events, m } = setup({ local: null })
    expect(await events['session.started']({}, ctx)).toBe(OWN)
    expect(await events['turn.started']({}, ctx)).toBe(OWN)
    expect(await events['step.started']({}, ctx)).toBe(OWN)
    expect(m.ready).not.toHaveBeenCalled()
  })

  it('a computer model: the session and turn hold the guard; each step runs the local chat model', async () => {
    const { events } = setup({ local: { window: 32_000 } })
    const guard = localTurnSelection({ window: 32_000 })
    expect(await events['session.started']({}, ctx)).toEqual(guard)
    expect(guard.modelOptions.providerOptions.gateway.only).toEqual(['local-model'])
    expect(await events['turn.started']({}, ctx)).toEqual(guard)
    const step = (await events['step.started']({}, ctx)) as unknown as { model: { provider: string; modelId: string }; modelContextWindowTokens: number }
    expect(step.model.provider).toBe('local-model.chat')
    expect(step.model.modelId).toBe('computer')
    expect(step.modelContextWindowTokens).toBe(32_000)
  })

  it('the computer goes and the rule falls back: this step and the rest run on the session’s own model', async () => {
    const { events, m } = setup({ local: { window: 32_000 }, ready: ['ours'] })
    await events['session.started']({}, ctx)
    expect(await events['step.started']({}, ctx)).toBe(OWN)
    expect(await events['step.started']({}, ctx)).toBe(OWN)
    expect(m.ready).toHaveBeenCalledTimes(1)
  })

  it('the computer goes and the rule does not fall back: the step fails with the sentence', async () => {
    const { events } = setup({ local: { window: 32_000 }, ready: [{ refused: 'Studio Mac isn’t connected, so this run stopped.' }] })
    await events['session.started']({}, ctx)
    await expect(events['step.started']({}, ctx)).rejects.toThrow('Studio Mac isn’t connected, so this run stopped.')
  })

  it('a later turn re-reads the spec: a run moved off the computer stays on its own model', async () => {
    const { events, m } = setup({ local: { window: 32_000 }, later: true })
    await events['session.started']({}, ctx)
    m.local.mockResolvedValueOnce(null)
    expect(await events['turn.started']({}, ctx)).toBe(OWN)
    expect(await events['step.started']({}, ctx)).toBe(OWN)
  })

  it('validLocalModel: shape-guards the spec value, defaulting an odd window', () => {
    expect(validLocalModel(null)).toBeNull()
    expect(validLocalModel([])).toBeNull()
    expect(validLocalModel({ window: 64_000 })).toEqual({ window: 64_000 })
    expect(validLocalModel({ window: 10 })).toEqual({ window: LOCAL_WINDOW_TOKENS })
  })
})
