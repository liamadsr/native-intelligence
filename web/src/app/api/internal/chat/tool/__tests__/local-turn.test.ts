/**
 * The tool route on a turn that runs on the model on the person's computer
 * (local-turn.ts; docs/plans/models-and-jobs.md, "Built: conversations on a
 * local model"): whether the turn is on the computer is read server-side
 * from the person's current setting and the computer's state (the agent's
 * word can only add holds); EVERY risky call is held as the person's card,
 * enforced whatever the reviewer's mode; a home turn holds even what it would
 * otherwise run on its own; a failed read holds. Made-up ids.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({
  rows: [] as Array<Record<string, unknown>>,
  device: null as null | Record<string, unknown>,
  throwRead: false,
  gated: [] as Array<Record<string, unknown>>,
}))
vi.mock('@/lib/ai/jobs/store', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/ai/jobs/store')>()),
  readJobSettings: async () => {
    if (state.throwRead) throw new Error('down')
    return state.rows
  },
}))
vi.mock('@/lib/local-agent/local-model-calls', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/local-agent/local-model-calls')>()),
  readDeviceModel: async () => state.device,
}))
vi.mock('@/lib/safety/action-review', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/lib/safety/action-review')>()
  return {
    ...real,
    gateRiskyCall: async (request: Record<string, unknown>, run: () => Promise<unknown>) => {
      state.gated.push(request)
      return run()
    },
  }
})

import type { ChatRunTokenClaims } from '@/lib/chat/chat-run-token'
import type { ToolDispatchContext } from '@/lib/chat/chat-tool-dispatch'
import type { GateRequest } from '@/lib/safety/action-review'
import {
  chatTurnOnLocalModel,
  LOCAL_HOME_TURN_HOLD,
  LOCAL_TURN_HOLD,
  localHomeTurnGate,
  mayNeedLocalHold,
  withheldOnLocalTurnBody,
  withLocalTurnHolds,
} from '../local-turn'

const MAC = 'aa000000-0000-4000-8000-0000000000a1'
const svc = {} as never
const claims = (over: Partial<ChatRunTokenClaims> = {}): ChatRunTokenClaims => ({ conversationId: 'conv-1', workspaceId: 'ws-1', userId: 'user-1', exp: Date.now() + 60_000, ...over })
const READY = { deviceId: MAC, name: 'Ana’s Studio', online: true, capable: true, modelLabel: 'qwen3:32b', networkServer: false }

beforeEach(() => {
  state.rows = [{ jobKey: 'main_messages', engine: 'local', deviceId: MAC }]
  state.device = { ...READY }
  state.throwRead = false
  state.gated = []
})

describe('chatTurnOnLocalModel', () => {
  it('the person’s own turn, set to a ready computer: on the computer', async () => {
    expect(await chatTurnOnLocalModel(svc, claims(), { agentSaysLocal: false })).toBe(true)
  })

  it('not when the setting is ours, or the computer is gone (the turn ran on our models)', async () => {
    state.device = { ...READY, online: false }
    expect(await chatTurnOnLocalModel(svc, claims(), { agentSaysLocal: false })).toBe(false)
    state.device = { ...READY }
    state.rows = [{ jobKey: 'main_messages', engine: 'ours', deviceId: null }]
    expect(await chatTurnOnLocalModel(svc, claims(), { agentSaysLocal: false })).toBe(false)
  })

  it('the agent’s word only adds: it makes a turn local, never the other way', async () => {
    state.rows = [{ jobKey: 'main_messages', engine: 'ours', deviceId: null }]
    expect(await chatTurnOnLocalModel(svc, claims(), { agentSaysLocal: true })).toBe(true)
  })

  it('a failed read holds', async () => {
    state.throwRead = true
    expect(await chatTurnOnLocalModel(svc, claims(), { agentSaysLocal: false })).toBe(true)
  })

  it('never a turn that is not the person’s own (a teammate’s chat, a guest, a device ask)', async () => {
    for (const over of [{ teammateId: 'bot-1' }, { guestId: 'g-1' }, { surface: 'device_ask' }]) {
      expect(await chatTurnOnLocalModel(svc, claims(over as never), { agentSaysLocal: true }), JSON.stringify(over)).toBe(false)
    }
  })
})

describe('mayNeedLocalHold', () => {
  it('a read is not worth a settings read; a write, an external call or a withheld tool is', () => {
    expect(mayNeedLocalHold('list_actions', {})).toBe(false)
    expect(mayNeedLocalHold('open_browser', {})).toBe(true)
    expect(mayNeedLocalHold('mcp__linear__create_issue', {})).toBe(true)
    expect(mayNeedLocalHold('delete_action', { id: 'a' })).toBe(true)
  })
})

describe('withLocalTurnHolds', () => {
  const base = { reviewOverride: undefined } as unknown as ToolDispatchContext

  it('a chat turn: every risky call held as the person’s card, enforced', () => {
    const ctx = withLocalTurnHolds(base, claims())
    expect(ctx.reviewOverride).toMatchObject({ alwaysHold: LOCAL_TURN_HOLD, mustEnforce: true })
    expect(ctx.gate).toBeUndefined()
  })

  it('a text turn keeps its own hold, now enforced', () => {
    const own = { reason: 'text', message: 'm', cardWhy: 'w' }
    const ctx = withLocalTurnHolds({ reviewOverride: { alwaysHold: own } } as unknown as ToolDispatchContext, claims({ surface: 'text' } as never))
    expect(ctx.reviewOverride).toMatchObject({ alwaysHold: own, mustEnforce: true })
  })

  it('a home turn gets the home gate', () => {
    const ctx = withLocalTurnHolds(base, claims({ server: 'home_turn', homeTurnReason: 'digest' } as never))
    expect(ctx.gate).toBe(localHomeTurnGate)
  })
})

describe('localHomeTurnGate', () => {
  const run = async () => 'ran'
  const request = (over: Partial<GateRequest>): GateRequest => ({ toolName: 'delete_action', input: { id: 'a' }, sideEffect: 'delete', homeTurn: true, caller: 'home_turn', ...over }) as unknown as GateRequest

  it('what a home turn runs on its own (a delete of its own items) is held as the person’s card', async () => {
    await localHomeTurnGate(request({}), run)
    expect(state.gated[0]).toMatchObject({ caller: 'person', alwaysHold: LOCAL_HOME_TURN_HOLD, mustEnforce: true, homeTurn: true })
  })

  it('a chat-native refusal is enforced', async () => {
    await localHomeTurnGate(request({ toolName: 'remember', holdAs: 'refusal' } as never), run)
    expect(state.gated[0]).toMatchObject({ alwaysHold: LOCAL_HOME_TURN_HOLD, mustEnforce: true })
  })

  it('anything else goes through the home turn’s own gate untouched', async () => {
    const r = request({ toolName: 'send_email', input: { to: 'kim@example.com' }, sideEffect: 'external-write' } as never)
    await localHomeTurnGate(r, run)
    expect(state.gated[0]).toBe(r)
  })
})

describe('withheldOnLocalTurnBody', () => {
  it('names the tool and a code the agent can act on', () => {
    expect(withheldOnLocalTurnBody('open_browser')).toMatchObject({ code: 'WITHHELD_ON_LOCAL_MODEL', error: expect.stringContaining('open_browser') })
  })
})
