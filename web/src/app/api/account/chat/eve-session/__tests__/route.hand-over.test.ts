/**
 * POST /api/account/chat/eve-session — the mint's `handOver` (the person's
 * message typed in the app handed to their own Claude Code, reason
 * 'app_message'). Pins: answered only for the person's own home thread with
 * no persona, skill or focus, when ownAgentTakesAppMessages says yes (the
 * job on Claude Code, the computer ready); never for a side chat, a focused
 * chat or a teammate's; and a readiness check that fails is no, never a
 * failed mint.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('@/lib/chat/idle-compaction-signal', () => ({ signalChatSessionActivity: vi.fn() }))
import { makeFakeSupabase, type FakeSupabase } from '@/lib/work/__tests__/fake-supabase'

const state: { db: FakeSupabase | null } = { db: null }
vi.mock('@/lib/api-auth', () => ({
  requireWorkspace: async () => ({ supabase: state.db, user: { id: 'user-1' }, workspaceId: 'ws-1' }),
}))
vi.mock('@/lib/chat/chat-run-token', () => ({ mintChatRunToken: () => 'signed.token', internalSecret: () => 'test-secret' }))
vi.mock('@/lib/ai/auth', () => ({ checkUsageLimits: async () => undefined }))
vi.mock('@/lib/chat/chat-run-credential', () => ({ sealRunCredential: () => 'sealed' }))
vi.mock('@/lib/chat/conversation-history', () => ({ renderConversationPrimer: async () => null, renderHomePrimer: async () => null }))
vi.mock('@/lib/admin', () => ({ getServiceClient: () => ({ service: true }) }))
const takes = vi.fn(async (_reader: unknown, _ids: unknown, _deps: { service: () => Promise<unknown> }): Promise<boolean> => true)
vi.mock('@/lib/chat/own-agent-turn', () => ({ ownAgentTakesAppMessages: (r: unknown, ids: unknown, deps: { service: () => Promise<unknown> }) => takes(r, ids, deps) }))

import { POST } from '../route'
import type { NextRequest } from 'next/server'

const req = (body: Record<string, unknown>) =>
  new Request('http://localhost/api/account/chat/eve-session', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  }) as unknown as NextRequest

beforeEach(() => {
  vi.clearAllMocks()
  const db = makeFakeSupabase({ project: true })
  db.seed('chat_conversations', [
    { id: 'home-mine', user_id: 'user-1', workspace_id: 'ws-1', eve_session_id: null, agent_teammate_id: null, focus_area: null, is_home: true },
    { id: 'conv-plain', user_id: 'user-1', workspace_id: 'ws-1', eve_session_id: null, agent_teammate_id: null, focus_area: null, is_home: null },
    { id: 'conv-focused', user_id: 'user-1', workspace_id: 'ws-1', eve_session_id: null, agent_teammate_id: null, focus_area: 'mail', is_home: null },
  ])
  db.seed('recipe', [{ id: 'skill-1', category: 'skill' }])
  state.db = db
})

describe('the mint’s handOver', () => {
  it('says so for the person’s own home thread when their Claude Code takes their messages', async () => {
    const body = await (await POST(req({ action: 'mint', home: true }))).json()
    expect(body).toMatchObject({ conversationId: 'home-mine', home: true, handOver: true })
    // The setting is read as the caller; the computer with the service client.
    const [reader, ids, deps] = takes.mock.calls[0]
    expect(reader).toBe(state.db)
    expect(ids).toEqual({ userId: 'user-1', workspaceId: 'ws-1' })
    expect(await deps.service()).toEqual({ service: true })
    // The ordinary mint naming the home thread too.
    expect(await (await POST(req({ action: 'mint', conversationId: 'home-mine' }))).json()).toMatchObject({ home: true, handOver: true })
  })

  it('not when the job isn’t on Claude Code or the computer isn’t ready', async () => {
    takes.mockResolvedValueOnce(false)
    expect(await (await POST(req({ action: 'mint', home: true }))).json()).not.toHaveProperty('handOver')
  })

  it('a readiness check that throws is no, never a failed mint', async () => {
    takes.mockRejectedValueOnce(new Error('db down'))
    const res = await POST(req({ action: 'mint', home: true }))
    expect(res.status).toBe(200)
    expect(await res.json()).not.toHaveProperty('handOver')
  })

  it('never for a side chat, a focused chat or a turn with a skill (and nothing is read for them)', async () => {
    for (const body of [
      { action: 'mint', conversationId: 'conv-plain' },
      { action: 'mint', conversationId: 'conv-focused' },
      { action: 'mint', home: true, skillId: 'skill-1' },
    ]) {
      const answered = await (await POST(req(body))).json()
      expect(answered).not.toHaveProperty('handOver')
    }
    expect(takes).not.toHaveBeenCalled()
  })
})
