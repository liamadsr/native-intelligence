import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({ free: true, rows: [] as unknown[], save: vi.fn(), send: vi.fn(), email: vi.fn(), devices: [] as unknown[], setting: null as unknown }))
vi.mock('@/lib/billing/free-account.server', () => ({ onFreeAccount: async () => h.free }))
vi.mock('@/lib/ai/jobs/save-setting', () => ({ saveJobSetting: h.save }))
vi.mock('@/lib/ai/jobs/store', () => ({ readUsagePlan: async () => 'free_account' }))
vi.mock('@/lib/ai/jobs/conversation-setting', () => ({ readConversationJobSetting: async () => h.setting }))
vi.mock('@/lib/local-agent/own-agent-devices', () => ({ readOwnAgentDevices: async () => h.devices }))
vi.mock('@/lib/inngest/client', () => ({ inngest: { send: h.send } }))
vi.mock('@/lib/email', () => ({ sendEmail: h.email }))

import { emailSetupLink, readAgentSetup, retryHeldMessage, setUpAgentJobs } from '../server'

const svc = () => {
  const q: Record<string, unknown> = {}
  for (const m of ['select', 'eq', 'order']) q[m] = () => q
  q.limit = async () => ({ data: h.rows, error: null })
  return { from: () => q } as never
}
const held = (error = 'own_agent_held:asleep:["Alex’s MacBook"]') => ({ id: 't1', conversation_id: 'c1', status: 'failed', message_written: false, error, text_message_ids: ['m1'] })
const user = { id: 'u1', email: 'alex@fernhill.example', user_metadata: { full_name: 'Alex Rivera' } }

beforeEach(() => {
  Object.assign(h, { free: true, rows: [], devices: [], setting: null })
  h.save.mockResolvedValue({ ok: true, stored: null })
  h.email.mockResolvedValue({ data: { id: 'e' }, error: null })
})
afterEach(() => vi.clearAllMocks())

describe('readAgentSetup', () => {
  it('is nothing for anyone but a free account', async () => {
    h.free = false
    expect(await readAgentSetup(svc(), user, 'w1')).toMatchObject({ free: false, computer: null, held: null })
  })
  it('says a message waits, and for which Mac', async () => {
    h.rows = [held()]
    expect(await readAgentSetup(svc(), user, 'w1')).toMatchObject({ free: true, firstName: 'Alex', step: 'app', held: { why: 'asleep', computer: 'Alex’s MacBook' } })
  })
})

describe('setUpAgentJobs', () => {
  it('sets all nine to Claude Code on that Mac, the chat last, none falling back to ours', async () => {
    expect(await setUpAgentJobs(svc(), 'u1', 'd1')).toEqual({ ok: true })
    expect(h.save).toHaveBeenCalledTimes(9)
    expect(h.save.mock.calls[8][2].key).toBe('main_messages')
    for (const c of h.save.mock.calls) {
      expect(c[3]).toMatchObject({ engine: 'claude_code', deviceId: 'd1' })
      expect([c[3].ifUnavailable, c[3].waitThen]).not.toContain('fallback')
    }
  })
  it('stops at a refusal, before the chat is set', async () => {
    h.save.mockResolvedValueOnce({ ok: false, status: 400, message: 'not yet', code: 'AGENT_NOT_ALLOWED' })
    expect(await setUpAgentJobs(svc(), 'u1', 'd1')).toMatchObject({ ok: false, code: 'AGENT_NOT_ALLOWED' })
    expect(h.save).toHaveBeenCalledTimes(1)
  })
  it('leaves a paying account’s jobs alone', async () => {
    h.free = false
    expect(await setUpAgentJobs(svc(), 'u1', 'd1')).toMatchObject({ ok: false, status: 409 })
    expect(h.save).not.toHaveBeenCalled()
  })
})

describe('retryHeldMessage', () => {
  it('asks for the turn again under an id of its own', async () => {
    h.rows = [held()]
    expect(await retryHeldMessage(svc(), 'u1', 'w1')).toBe(true)
    expect(h.send.mock.calls[0][0]).toMatchObject({ id: expect.stringMatching(/^app-message:c1:m1:again:/), data: { conversationId: 'c1', reason: 'app_message' } })
  })
  it('does nothing when no message waits', async () => {
    h.rows = [{ ...held(), status: 'done', message_written: true, error: null }]
    expect(await retryHeldMessage(svc(), 'u1', 'w1')).toBe(false)
    expect(h.send).not.toHaveBeenCalled()
  })
})

it('emails the link to the setup page', async () => {
  expect(await emailSetupLink('alex@fernhill.example')).toBe(true)
  expect(h.email.mock.calls[0][0]).toMatchObject({ to: 'alex@fernhill.example', text: expect.stringContaining('/account/setup-agent') })
})
