/**
 * The tool route on a turn that runs on the model on the person's computer
 * (local-turn.ts; docs/plans/models-and-jobs.md, "Built: conversations on a
 * local model"): whether the turn is on the computer is read server-side
 * from the person's current setting and the computer's state (the agent's
 * word can only add holds); EVERY risky call is held as the person's card,
 * enforced whatever the reviewer's mode; a home turn holds even what it would
 * otherwise run on its own; a failed read goes by the agent's word (held
 * when it says local), and a "not set to a computer" is read once per turn.
 * Made-up ids.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({
  rows: [] as Array<Record<string, unknown>>,
  device: null as null | Record<string, unknown>,
  throwRead: false,
  reads: 0,
  gated: [] as Array<Record<string, unknown>>,
  /** Whether the conversation is one of the person's own calls (the gate's answer). */
  liveCall: false,
  /** Computers that are off. */
  off: [] as string[],
}))
vi.mock('@/lib/live-agent/live-turn-gate', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/live-agent/live-turn-gate')>()),
  isLiveCallConversation: async () => state.liveCall,
}))
vi.mock('@/lib/ai/jobs/store', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/ai/jobs/store')>()),
  readJobSettings: async () => {
    state.reads++
    if (state.throwRead) throw new Error('down')
    return state.rows
  },
}))
vi.mock('@/lib/local-agent/local-model-calls', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/local-agent/local-model-calls')>()),
  readDeviceModel: async (_s: unknown, _u: unknown, deviceId: string) => (state.off.includes(deviceId) ? { ...state.device, online: false } : state.device),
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
  __resetLocalTurnCache,
  chatTurnOnLocalModel,
  localTurnNativeRefusal,
  NO_LOCAL_SETTING_TTL_MS,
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
  state.reads = 0
  state.gated = []
  state.liveCall = false
  state.off = []
  __resetLocalTurnCache()
})

describe('chatTurnOnLocalModel', () => {
  it('the person’s chat during one of their own calls: Meetings set to a ready computer is on the computer', async () => {
    state.rows = [{ jobKey: 'meetings', engine: 'local', deviceId: MAC }]
    expect(await chatTurnOnLocalModel(svc, claims(), { agentSaysLocal: false })).toBe(false)
    state.liveCall = true
    expect(await chatTurnOnLocalModel(svc, claims(), { agentSaysLocal: false })).toBe(true)
    // Either row counts there: more holds, never fewer.
    state.rows = [{ jobKey: 'main_messages', engine: 'local', deviceId: MAC }]
    expect(await chatTurnOnLocalModel(svc, claims(), { agentSaysLocal: false })).toBe(true)
    state.rows = [{ jobKey: 'meetings', engine: 'ours', deviceId: null }]
    expect(await chatTurnOnLocalModel(svc, claims(), { agentSaysLocal: false })).toBe(false)
  })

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

  it('a failed read goes by the agent’s word: not held when it says not local (every chat would hold otherwise), held when it says local', async () => {
    state.throwRead = true
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    expect(await chatTurnOnLocalModel(svc, claims(), { agentSaysLocal: false })).toBe(false)
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('local-turn setting read failed'), 'down')
    expect(await chatTurnOnLocalModel(svc, claims(), { agentSaysLocal: true })).toBe(true)
    warn.mockRestore()
  })

  it('a failed read is never remembered: the next call of the turn reads again', async () => {
    const turn = { sessionId: 'sess-1', turnId: 'turn-1' }
    state.throwRead = true
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    await chatTurnOnLocalModel(svc, claims(), { agentSaysLocal: false, turn })
    state.throwRead = false
    expect(await chatTurnOnLocalModel(svc, claims(), { agentSaysLocal: false, turn })).toBe(true)
    expect(state.reads).toBe(2)
    vi.mocked(console.warn).mockRestore()
  })

  it('a person with no setting: one read per turn, however many risky calls it makes', async () => {
    state.rows = []
    const turn = { sessionId: 'sess-1', turnId: 'turn-1' }
    for (let i = 0; i < 5; i++) expect(await chatTurnOnLocalModel(svc, claims(), { agentSaysLocal: false, turn })).toBe(false)
    expect(state.reads).toBe(1)
    // A new turn reads again; so does a call that names no turn.
    await chatTurnOnLocalModel(svc, claims(), { agentSaysLocal: false, turn: { sessionId: 'sess-1', turnId: 'turn-2' } })
    await chatTurnOnLocalModel(svc, claims(), { agentSaysLocal: false })
    expect(state.reads).toBe(3)
    // Past the time a turn lasts, it reads again.
    await chatTurnOnLocalModel(svc, claims(), { agentSaysLocal: false, turn, now: Date.now() + NO_LOCAL_SETTING_TTL_MS + 1000 })
    expect(state.reads).toBe(4)
  })

  it('a turn set to a computer is never cached: the computer is checked at every call', async () => {
    const turn = { sessionId: 'sess-1', turnId: 'turn-1' }
    expect(await chatTurnOnLocalModel(svc, claims(), { agentSaysLocal: false, turn })).toBe(true)
    state.device = { ...READY, online: false }
    expect(await chatTurnOnLocalModel(svc, claims(), { agentSaysLocal: false, turn })).toBe(false)
    state.device = { ...READY }
    expect(await chatTurnOnLocalModel(svc, claims(), { agentSaysLocal: false, turn })).toBe(true)
    expect(state.reads).toBe(3)
  })

  it('the agent’s word still holds a turn whose "no" was remembered', async () => {
    state.rows = []
    const turn = { sessionId: 'sess-1', turnId: 'turn-1' }
    await chatTurnOnLocalModel(svc, claims(), { agentSaysLocal: false, turn })
    expect(await chatTurnOnLocalModel(svc, claims(), { agentSaysLocal: true, turn })).toBe(true)
  })

  it('never a home turn that carries another person’s words (a guest’s ask, another agent asking or answering)', async () => {
    for (const reason of ['guest_ask', 'agent_answer']) {
      expect(await chatTurnOnLocalModel(svc, claims({ server: 'home_turn', homeTurnReason: reason } as never), { agentSaysLocal: true }), reason).toBe(false)
    }
    state.rows = [{ jobKey: 'main_scheduled', engine: 'local', deviceId: MAC }]
    expect(await chatTurnOnLocalModel(svc, claims({ server: 'home_turn', homeTurnReason: 'digest' } as never), { agentSaysLocal: false })).toBe(true)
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

describe('localTurnNativeRefusal', () => {
  it('names the tool, says nothing ran, and carries the withheld code', () => {
    expect(localTurnNativeRefusal('answer_guest')).toMatchObject({ code: 'WITHHELD_ON_LOCAL_MODEL', error: expect.stringMatching(/answer_guest.*Nothing ran/) })
  })
})

describe('mayNeedLocalHold: the chat-native tools a local turn refuses are always asked about', () => {
  it('start_helper, answer_guest, message_local_agent and stop_local_agent', () => {
    for (const name of ['start_helper', 'answer_guest', 'message_local_agent', 'stop_local_agent']) expect(mayNeedLocalHold(name, {}), name).toBe(true)
  })
})

describe('withheldOnLocalTurnBody', () => {
  it('names the tool and a code the agent can act on', () => {
    expect(withheldOnLocalTurnBody('open_browser')).toMatchObject({ code: 'WITHHELD_ON_LOCAL_MODEL', error: expect.stringContaining('open_browser') })
  })
})

describe('chatTurnOnLocalModel — two computers', () => {
  it('a call’s chat with Meetings on a computer that is off and the conversation’s own job on one that is ready: still held', async () => {
    const OTHER = 'bb000000-0000-4000-8000-0000000000b2'
    state.liveCall = true
    state.off = [OTHER]
    state.rows = [
      { jobKey: 'meetings', engine: 'local', deviceId: OTHER },
      { jobKey: 'main_messages', engine: 'local', deviceId: MAC },
    ]
    expect(await chatTurnOnLocalModel(svc, claims(), { agentSaysLocal: false })).toBe(true)
  })
})
