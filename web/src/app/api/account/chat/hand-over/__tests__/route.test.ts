/**
 * The hand-over routes (src/lib/chat/app-message-hand-over.ts): the person's
 * message typed in the app's chat, written into their home thread and handed
 * to their own Claude Code as an `app_message` home turn. Covers the auth
 * (signed in, their own token, their own chat), the refusals, idempotency on
 * the message id, the autosave race (the row written first without the mark),
 * the status a chat polls, and Stop.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { memoryDb } from '@/test/memory-db'

const SECRET = 'test-chat-internal-secret-abcdefghij'

type Row = Record<string, unknown>
let tables: Record<string, Row[]>
// A Stop that raced another past its read: its insert meets the first one's dedupe key.
let homeTurnInsertConflict = false
const db = () => {
  const real = memoryDb(tables) as unknown as { from: (t: string) => Record<string, unknown> }
  if (!homeTurnInsertConflict) return real
  return {
    ...real,
    from: (t: string) => {
      const q = real.from(t)
      if (t !== 'home_turn') return q
      return { ...q, select: (q.select as (...a: unknown[]) => unknown).bind(q), insert: async () => ({ data: null, error: { code: '23505', message: 'duplicate key value violates unique constraint "home_turn_dedupe_key"' } }) }
    },
  }
}

vi.mock('@/lib/admin', () => ({ getServiceClient: () => db() }))
const requireWorkspaceMock = vi.fn()
vi.mock('@/lib/api-auth', () => ({ requireWorkspace: () => requireWorkspaceMock() }))
const jobSetting = vi.fn()
vi.mock('@/lib/ai/jobs/conversation-setting', () => ({ readConversationJobSetting: (...a: unknown[]) => jobSetting(...a) }))
const sent: unknown[] = []
vi.mock('@/lib/inngest/client', () => ({ inngest: { send: async (e: unknown) => (sent.push(e), { ids: ['x'] }) } }))
const ready = vi.fn(async () => true)
vi.mock('@/lib/chat/app-message-ready', () => ({ appMessageTurnsReady: () => ready() }))
const requestStop = vi.fn(async () => undefined)
vi.mock('@/lib/local-agent/store', () => ({ requestStop: (...a: unknown[]) => requestStop(...(a as [])) }))
// The chat's own write of the person's message, kept to what the hand-over relies on: one row per id.
const persistCalls: Array<Record<string, unknown>> = []
vi.mock('@/lib/chat/persist-eve-turn', () => ({
  persistEveTurn: async (_svc: unknown, claims: { conversationId: string; userId: string; workspaceId: string }, body: Record<string, unknown>) => {
    persistCalls.push(body)
    if (tables.chat_messages.some((r) => r.ui_message_id === body.messageId && r.conversation_id === claims.conversationId)) {
      return { written: false, conversationId: claims.conversationId }
    }
    tables.chat_messages.push({
      id: `row-${body.messageId}`,
      conversation_id: claims.conversationId,
      user_id: claims.userId,
      workspace_id: claims.workspaceId,
      ui_message_id: body.messageId,
      role: body.role,
      ui_message: { id: body.messageId, role: body.role, parts: body.parts, metadata: body.metadata ?? {} },
    })
    return { written: true, conversationId: claims.conversationId }
  },
}))

import { GET, POST } from '../route'
import { POST as STOP } from '../stop/route'
import { mintChatRunToken, CHAT_RUN_TOKEN_HEADER } from '@/lib/chat/chat-run-token'
import { appMessageRowState, handOverClaimsOk, handOverParts, APP_MESSAGE_MAX_CHARS } from '@/lib/chat/app-message-hand-over'
import type { NextRequest } from 'next/server'
import { NextRequest as RealNextRequest } from 'next/server'

const own = () => mintChatRunToken({ conversationId: 'home-1', workspaceId: 'ws-1', userId: 'user-1' })
const post = (token: string | null, body: unknown, path = '/api/account/chat/hand-over') =>
  new RealNextRequest(`http://localhost${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(token ? { [CHAT_RUN_TOKEN_HEADER]: token } : {}) },
    body: JSON.stringify(body),
  }) as unknown as NextRequest
const get = (token: string, messageId: string) =>
  new RealNextRequest(`http://localhost/api/account/chat/hand-over?messageId=${messageId}`, {
    headers: { [CHAT_RUN_TOKEN_HEADER]: token },
  }) as unknown as NextRequest
const text = (t: string) => [{ type: 'text', text: t }]

beforeEach(() => {
  process.env.CHAT_INTERNAL_SECRET = SECRET
  tables = {
    chat_conversations: [
      { id: 'home-1', user_id: 'user-1', workspace_id: 'ws-1', is_home: true },
      { id: 'other-1', user_id: 'user-1', workspace_id: 'ws-1', is_home: false },
    ],
    chat_messages: [],
    home_turn: [],
    local_agent_session: [],
  }
  sent.length = 0
  homeTurnInsertConflict = false
  persistCalls.length = 0
  requestStop.mockClear()
  ready.mockReset()
  ready.mockResolvedValue(true)
  jobSetting.mockReset()
  jobSetting.mockResolvedValue({ engine: 'claude_code' })
  requireWorkspaceMock.mockReset()
  requireWorkspaceMock.mockResolvedValue({ supabase: {}, user: { id: 'user-1' }, workspaceId: 'ws-1' })
})
afterEach(() => {
  delete process.env.CHAT_INTERNAL_SECRET
})

describe('POST /api/account/chat/hand-over: auth and refusals', () => {
  it('needs a signed-in person', async () => {
    requireWorkspaceMock.mockResolvedValue(new Response(null, { status: 401 }))
    expect((await POST(post(own(), { messageId: 'm1', parts: text('hi') }))).status).toBe(401)
    expect(sent).toHaveLength(0)
  })

  it('needs a valid run token', async () => {
    expect((await POST(post(null, { messageId: 'm1', parts: text('hi') }))).status).toBe(401)
    expect((await POST(post('nope', { messageId: 'm1', parts: text('hi') }))).status).toBe(401)
  })

  it('refuses another person’s token', async () => {
    const theirs = mintChatRunToken({ conversationId: 'home-1', workspaceId: 'ws-1', userId: 'user-2' })
    expect((await POST(post(theirs, { messageId: 'm1', parts: text('hi') }))).status).toBe(403)
    expect(tables.chat_messages).toHaveLength(0)
  })

  it('refuses a persona token (not the person’s own chat with their agent)', async () => {
    const persona = mintChatRunToken({ conversationId: 'home-1', workspaceId: 'ws-1', userId: 'user-1', agentId: 'agent-1' })
    expect((await POST(post(persona, { messageId: 'm1', parts: text('hi') }))).status).toBe(403)
  })

  it('refuses a conversation that is not the home thread: 409 NOT_MAIN_AGENT', async () => {
    const tok = mintChatRunToken({ conversationId: 'other-1', workspaceId: 'ws-1', userId: 'user-1' })
    const res = await POST(post(tok, { messageId: 'm1', parts: text('hi') }))
    expect(res.status).toBe(409)
    expect((await res.json()).code).toBe('NOT_MAIN_AGENT')
    expect(tables.chat_messages).toHaveLength(0)
    expect(sent).toHaveLength(0)
  })

  it('refuses when the main agent’s messages are not on Claude Code or Codex: 409 NOT_OWN_AGENT', async () => {
    jobSetting.mockResolvedValue({ engine: 'ours' })
    const res = await POST(post(own(), { messageId: 'm1', parts: text('hi') }))
    expect(res.status).toBe(409)
    expect((await res.json()).code).toBe('NOT_OWN_AGENT')
    expect(jobSetting).toHaveBeenCalledWith(expect.anything(), 'user-1', 'main_messages')
  })

  it('refuses an attachment (NOT_TEXT) and an empty message (EMPTY)', async () => {
    const file = await POST(post(own(), { messageId: 'm1', parts: [{ type: 'file', url: 'x', mediaType: 'image/png' }] }))
    expect(file.status).toBe(400)
    expect((await file.json()).code).toBe('NOT_TEXT')
    const empty = await POST(post(own(), { messageId: 'm1', parts: text('   ') }))
    expect(empty.status).toBe(400)
    expect((await empty.json()).code).toBe('EMPTY')
  })

  it('keeps what came with the message on its row, also when the chat’s own save wrote it first', async () => {
    const ctx = Buffer.from(JSON.stringify({ systemContext: { attachedNoteIds: ['n1'] } })).toString('base64url')
    const kept = () => tables.chat_messages.at(-1)?.ui_message as { metadata: Row }
    expect((await POST(post(own(), { messageId: 'm1', parts: text('hi'), ctx }))).status).toBe(200)
    expect(kept().metadata).toEqual({ handed_over: true, handed_context: { attachedNoteIds: ['n1'] } })
    tables.chat_messages.push({ id: 'row-m2', conversation_id: 'home-1', user_id: 'user-1', workspace_id: 'ws-1', ui_message_id: 'm2', role: 'user', ui_message: { id: 'm2', parts: text('hi'), metadata: { created: 1 } } })
    expect((await POST(post(own(), { messageId: 'm2', parts: text('hi'), ctx }))).status).toBe(200)
    expect(kept().metadata).toEqual({ created: 1, handed_over: true, handed_context: { attachedNoteIds: ['n1'] } })
    // More than a hand-over takes: refused, never dropped without a word.
    expect((await POST(post(own(), { messageId: 'm3', parts: text('hi'), ctx: 'x'.repeat(16_001) }))).status).toBe(400)
  })

  it('refuses a bad message id', async () => {
    expect((await POST(post(own(), { messageId: 'has space', parts: text('hi') }))).status).toBe(400)
  })
})

describe('POST /api/account/chat/hand-over: the write and the turn', () => {
  it('writes the message marked handed over and asks for an app_message turn', async () => {
    const res = await POST(post(own(), { messageId: 'm1', parts: text('what’s on today?') }))
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ ok: true, written: true })
    expect(tables.chat_messages).toHaveLength(1)
    expect(tables.chat_messages[0]).toMatchObject({ role: 'user', ui_message_id: 'm1', conversation_id: 'home-1' })
    expect((tables.chat_messages[0].ui_message as { metadata: Row }).metadata.handed_over).toBe(true)
    expect(persistCalls[0]).toMatchObject({ role: 'user', onSend: true, panelTitles: true })
    expect(sent).toEqual([
      {
        id: 'app-message:home-1:m1',
        name: 'home/app-message-turn.requested',
        data: { conversationId: 'home-1', userId: 'user-1', workspaceId: 'ws-1', workItemIds: [], reason: 'app_message' },
      },
    ])
  })

  it('hands the message over the same way when the job is on Codex', async () => {
    jobSetting.mockResolvedValue({ engine: 'codex' })
    const res = await POST(post(own(), { messageId: 'm1', parts: text('what’s on today?') }))
    expect(res.status).toBe(200)
    expect(sent).toHaveLength(1)
  })

  it('is idempotent on the message id: one row, the same event id', async () => {
    await POST(post(own(), { messageId: 'm1', parts: text('hi') }))
    const again = await POST(post(own(), { messageId: 'm1', parts: text('hi') }))
    expect(again.status).toBe(200)
    expect(await again.json()).toEqual({ ok: true, written: false })
    expect(tables.chat_messages).toHaveLength(1)
    // Inngest drops the second by its id.
    expect(sent.map((e) => (e as { id: string }).id)).toEqual(['app-message:home-1:m1', 'app-message:home-1:m1'])
  })

  it('marks a row the chat’s autosave wrote first', async () => {
    tables.chat_messages.push({
      id: 'row-m1', conversation_id: 'home-1', user_id: 'user-1', workspace_id: 'ws-1', ui_message_id: 'm1', role: 'user',
      ui_message: { id: 'm1', role: 'user', parts: text('hi'), metadata: { mentions: [] } },
    })
    expect((await POST(post(own(), { messageId: 'm1', parts: text('hi') }))).status).toBe(200)
    expect(tables.chat_messages).toHaveLength(1)
    expect((tables.chat_messages[0].ui_message as { metadata: Row }).metadata).toEqual({ mentions: [], handed_over: true })
    expect(sent).toHaveLength(1)
  })

  it('an assistant row under the id is a conflict, and no turn is asked for', async () => {
    tables.chat_messages.push({
      id: 'row-m1', conversation_id: 'home-1', user_id: 'user-1', workspace_id: 'ws-1', ui_message_id: 'm1', role: 'assistant',
      ui_message: { id: 'm1', role: 'assistant', parts: [], metadata: {} },
    })
    const res = await POST(post(own(), { messageId: 'm1', parts: text('hi') }))
    expect(res.status).toBe(409)
    expect((await res.json()).code).toBe('MESSAGE_CONFLICT')
    expect(sent).toHaveLength(0)
  })
})

describe('before migration 735 (the marker function absent)', () => {
  it('the hand-over is refused with APP_MESSAGE_TURNS_OFF, and nothing is written or sent', async () => {
    ready.mockResolvedValue(false)
    const res = await POST(post(own(), { messageId: 'm1', parts: text('hi') }))
    expect(res.status).toBe(409)
    expect((await res.json()).code).toBe('APP_MESSAGE_TURNS_OFF')
    expect(tables.chat_messages).toHaveLength(0)
    expect(sent).toHaveLength(0)
  })

  it('asked only once the job is on Claude Code (an ordinary refusal never pays for it)', async () => {
    jobSetting.mockResolvedValue({ engine: 'ours' })
    await POST(post(own(), { messageId: 'm1', parts: text('hi') }))
    expect(ready).not.toHaveBeenCalled()
  })

  it('Stop does nothing: no row is written', async () => {
    ready.mockResolvedValue(false)
    const res = await STOP(post(own(), { messageId: 'm1' }, '/api/account/chat/hand-over/stop'))
    expect(await res.json()).toEqual({ stopped: 'none' })
    expect(tables.home_turn).toHaveLength(0)
    expect(requestStop).not.toHaveBeenCalled()
  })
})

describe('GET /api/account/chat/hand-over: where the turn stands', () => {
  const turn = (row: Row) =>
    tables.home_turn.push({ conversation_id: 'home-1', user_id: 'user-1', reason: 'app_message', text_message_ids: ['m1'], created_at: '2026-12-06T10:00:00Z', ...row })

  it('queued with no row; working while claimed; answered once the reply is written', async () => {
    expect(await (await GET(get(own(), 'm1'))).json()).toEqual({ state: 'queued' })
    turn({ id: 't1', status: 'claimed', message_written: null, error: null })
    expect(await (await GET(get(own(), 'm1'))).json()).toEqual({ state: 'working' })
    tables.home_turn[0].status = 'done'
    tables.home_turn[0].message_written = true
    expect(await (await GET(get(own(), 'm1'))).json()).toEqual({ state: 'answered' })
  })

  it('reads only its own conversation’s rows', async () => {
    turn({ id: 't1', status: 'done', message_written: true, error: null, conversation_id: 'other-1' })
    expect(await (await GET(get(own(), 'm1'))).json()).toEqual({ state: 'queued' })
  })

  it('the row states', () => {
    expect(appMessageRowState({ id: 't', status: 'sent', message_written: null, error: null })).toEqual({ state: 'working' })
    expect(appMessageRowState({ id: 't', status: 'done', message_written: false, error: null })).toEqual({ state: 'quiet' })
    expect(appMessageRowState({ id: 't', status: 'done', message_written: false, error: 'eve down' })).toEqual({ state: 'failed', error: 'eve down' })
    expect(appMessageRowState({ id: 't', status: 'skipped', message_written: null, error: 'busy' })).toEqual({ state: 'failed', error: 'busy' })
  })
})

describe('POST /api/account/chat/hand-over/stop', () => {
  const stop = (messageId: string) => STOP(post(own(), { messageId }, '/api/account/chat/hand-over/stop'))

  it('before a turn takes it: a skipped row carries the message, so the turn finds nothing new', async () => {
    expect(await (await stop('m1')).json()).toEqual({ stopped: 'queued' })
    expect(tables.home_turn).toHaveLength(1)
    expect(tables.home_turn[0]).toMatchObject({ reason: 'app_message', status: 'skipped', error: 'stopped', text_message_ids: ['m1'] })
    expect(await (await GET(get(own(), 'm1'))).json()).toEqual({ state: 'failed', error: 'stopped' })
  })

  it('while Claude Code works on it: its session is asked to stop', async () => {
    tables.home_turn.push({ id: 't1', conversation_id: 'home-1', user_id: 'user-1', reason: 'app_message', text_message_ids: ['m1'], status: 'sent', created_at: '2026-12-06T10:00:00Z' })
    const { chatTurnSessionKey } = await import('@/lib/local-agent/chat-turn-key')
    tables.local_agent_session.push({ id: 'sess-1', user_id: 'user-1', idempotency_key: chatTurnSessionKey('main_messages', 'home-1', 't1') })
    expect(await (await stop('m1')).json()).toEqual({ stopped: 'session' })
    expect(requestStop).toHaveBeenCalledWith(expect.anything(), 'user-1', 'sess-1')
  })

  it('a turn on our models (no session) or one that ended: nothing to stop', async () => {
    tables.home_turn.push({ id: 't1', conversation_id: 'home-1', user_id: 'user-1', reason: 'app_message', text_message_ids: ['m1'], status: 'sent', created_at: '2026-12-06T10:00:00Z' })
    expect(await (await stop('m1')).json()).toEqual({ stopped: 'none' })
    tables.home_turn[0].status = 'done'
    expect(await (await stop('m1')).json()).toEqual({ stopped: 'none' })
    expect(requestStop).not.toHaveBeenCalled()
  })

  it('a second Stop that raced the first past its read: already stopped, never a 500', async () => {
    homeTurnInsertConflict = true
    const res = await stop('m1')
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ stopped: 'queued' })
  })

  it('refuses another person’s token', async () => {
    const theirs = mintChatRunToken({ conversationId: 'home-1', workspaceId: 'ws-1', userId: 'user-2' })
    expect((await STOP(post(theirs, { messageId: 'm1' }, '/api/account/chat/hand-over/stop'))).status).toBe(403)
    expect(tables.home_turn).toHaveLength(0)
  })
})

describe('the pure checks', () => {
  it('handOverClaimsOk refuses every token that is not the person’s own chat', () => {
    const base = { conversationId: 'c', workspaceId: 'w', userId: 'u', exp: Date.now() + 60_000 } as never
    expect(handOverClaimsOk(base)).toBe(true)
    for (const extra of [{ teammateId: 't' }, { guestId: 'g' }, { focusArea: 'f' }, { agentId: 'a' }, { skillId: 's' }, { surface: 'sms' }, { server: 'home_turn' }, { relay: true }]) {
      expect(handOverClaimsOk({ ...(base as object), ...extra } as never)).toBe(false)
    }
  })

  it('handOverParts: text only, not empty, bounded', () => {
    expect(handOverParts(text('hi'))).toMatchObject({ ok: true })
    expect(handOverParts([])).toEqual({ ok: false, refusal: 'empty' })
    expect(handOverParts('hi')).toEqual({ ok: false, refusal: 'empty' })
    expect(handOverParts([{ type: 'reasoning', text: 'x' }])).toEqual({ ok: false, refusal: 'not_text' })
    expect(handOverParts(text('x'.repeat(APP_MESSAGE_MAX_CHARS + 1)))).toEqual({ ok: false, refusal: 'not_text' })
  })
})
