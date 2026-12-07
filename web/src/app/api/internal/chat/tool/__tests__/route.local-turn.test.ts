/**
 * POST /api/internal/chat/tool on a turn that runs on the model on the
 * person's computer (./local-turn.ts): the chat-native tools whose server-turn
 * paths are ungated are refused on such a turn, before anything runs, by the
 * same per-request mark every hold reads:
 *   - answer_guest (a send to a guest: a model we do not run never answers
 *     one, and a guest's ask never runs on the computer at all);
 *   - start_helper (a helper has the web);
 *   - message_local_agent and stop_local_agent (a coding agent's open
 *     question answered by a model we do not run).
 * Off the computer, a home turn's paths are unchanged. Made-up ids.
 */
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/chat/surface-run-guard', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/chat/surface-run-guard')>()),
  chatRunBindingRefusal: async () => null,
}))
const native = vi.hoisted(() => ({
  answerGuestAsk: vi.fn(async (..._a: unknown[]) => ({ success: true, sent: true })),
  startChatHelper: vi.fn(async (..._a: unknown[]) => ({ status: 'queued', run_id: 'run-1' })),
  messageLocalAgent: vi.fn(async (..._a: unknown[]) => ({ status: 'sent' })),
  stopLocalAgent: vi.fn(async (..._a: unknown[]) => ({ status: 'stopping' })),
}))
vi.mock('@/lib/guests/guest-asks', () => ({ answerGuestAsk: native.answerGuestAsk }))
vi.mock('@/lib/chat/start-helper', () => ({ startChatHelper: native.startChatHelper, stopChatHelper: vi.fn(), shadowHelperChoice: vi.fn() }))
vi.mock('@/lib/chat/local-agent-tools', () => ({
  listLocalAgents: vi.fn(),
  readLocalAgent: vi.fn(),
  startLocalAgent: vi.fn(),
  messageLocalAgent: native.messageLocalAgent,
  stopLocalAgent: native.stopLocalAgent,
}))
// The person's setting: their scheduled turns on a ready computer, unless a test says otherwise.
const local = vi.hoisted(() => ({ engine: 'local' as string }))
vi.mock('@/lib/ai/jobs/store', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/ai/jobs/store')>()),
  readJobSettings: async () => [{ jobKey: 'main_scheduled', engine: local.engine, deviceId: 'aa000000-0000-4000-8000-0000000000a1' }],
}))
vi.mock('@/lib/local-agent/local-model-calls', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/local-agent/local-model-calls')>()),
  readDeviceModel: async () => ({ deviceId: 'aa000000-0000-4000-8000-0000000000a1', name: 'Studio Mac', online: true, capable: true, modelLabel: 'qwen3:32b', networkServer: false }),
}))
vi.mock('@/lib/safety/action-review', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/safety/action-review')>()
  return { ...actual, gateRiskyCall: async (_r: unknown, run: () => Promise<unknown>) => ({ held: false, value: await run() }) }
})
vi.mock('@/lib/admin', () => ({
  getServiceClient: () => {
    const chain = (table: string) => {
      const c: Record<string, unknown> = {}
      for (const m of ['select', 'eq']) c[m] = () => c
      c.maybeSingle = async () => ({ data: table === 'workspace' ? { settings: null } : { agent_config: null }, error: null })
      return c
    }
    return { from: (table: string) => chain(table) }
  },
}))
vi.mock('@/lib/ai/tools', () => ({ createTools: () => ({}) }))
vi.mock('@/lib/mcp-client/adapter', () => ({ createExternalMcpTools: async () => ({ tools: {}, meta: new Map(), servers: [] }) }))

import { POST } from '@/app/api/internal/chat/tool/route'
import { mintChatRunToken, CHAT_RUN_SECRET_HEADER, CHAT_RUN_TOKEN_HEADER } from '@/lib/chat/chat-run-token'

const SECRET = 'test-chat-internal-secret-abcdefghij'
const ASK = '0b8f0c1e-4c1a-4f7e-9a51-1f0e2d3c4b5a'

const home = (reason: string) => mintChatRunToken({ conversationId: 'c', workspaceId: 'ws-1', userId: 'user-1', server: 'home_turn', homeTurnReason: reason as never })
const call = (token: string, toolName: string, input: unknown, extra: Record<string, unknown> = {}) =>
  POST(
    new Request('http://localhost/api/internal/chat/tool', {
      method: 'POST',
      headers: { 'content-type': 'application/json', [CHAT_RUN_SECRET_HEADER]: SECRET, [CHAT_RUN_TOKEN_HEADER]: token },
      body: JSON.stringify({ toolName, input, callId: 'call-1', turnId: 'turn-1', sessionId: 'sess-1', ...extra }),
    }),
  )

const INPUTS: Record<string, unknown> = {
  answer_guest: { ask_id: ASK, answer: 'Thursday at 3 works.' },
  start_helper: { task: 'Read the open deals and list the stalled ones.' },
  message_local_agent: { session_id: ASK, text: 'Yes, go ahead.' },
  stop_local_agent: { session_id: ASK },
}

beforeEach(() => {
  process.env.CHAT_INTERNAL_SECRET = SECRET
  local.engine = 'local'
  for (const fn of Object.values(native)) fn.mockClear()
})
afterEach(() => {
  delete process.env.CHAT_INTERNAL_SECRET
})

describe('a home turn on the person’s computer’s model', () => {
  for (const tool of ['answer_guest', 'start_helper', 'message_local_agent', 'stop_local_agent']) {
    it(`${tool}: refused before anything runs (the server read says local)`, async () => {
      const res = await call(home('event'), tool, INPUTS[tool])
      expect(res.status).toBe(403)
      expect((await res.json()).code).toBe('WITHHELD_ON_LOCAL_MODEL')
      for (const fn of Object.values(native)) expect(fn).not.toHaveBeenCalled()
    })
  }

  it('the agent’s own word is enough (its setting since moved off the computer)', async () => {
    local.engine = 'ours'
    const res = await call(home('event'), 'answer_guest', INPUTS.answer_guest, { localTurn: true })
    expect(res.status).toBe(403)
    expect(native.answerGuestAsk).not.toHaveBeenCalled()
  })
})

describe('off the computer, a home turn’s paths are unchanged', () => {
  beforeEach(() => {
    local.engine = 'ours'
  })

  it('a guest’s ask is answered (never a local turn, whatever the setting or the agent says)', async () => {
    local.engine = 'local'
    const res = await call(home('guest_ask'), 'answer_guest', INPUTS.answer_guest, { localTurn: true })
    expect(res.status).toBe(200)
    expect(native.answerGuestAsk).toHaveBeenCalledTimes(1)
  })

  it('a helper starts and a local agent is stopped on an acting home turn on our models', async () => {
    expect((await call(home('event'), 'start_helper', INPUTS.start_helper)).status).toBe(200)
    expect(native.startChatHelper).toHaveBeenCalledTimes(1)
    expect((await call(home('event'), 'stop_local_agent', INPUTS.stop_local_agent)).status).toBe(200)
    expect(native.stopLocalAgent).toHaveBeenCalledTimes(1)
  })
})
