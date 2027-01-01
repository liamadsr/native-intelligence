/**
 * POST /api/account/chat/take-back, over an in-memory chat_messages with the
 * real writers. Pinned:
 *   - the contract: 200 and the mark (the rest of the row kept), again 200 and
 *     the same mark; 400, 404 and 409 ANSWERED;
 *   - its unfinished reply is marked with it, and a reply that lands later
 *     (the client's, the chat-agent's own copy, either side of the mark) never
 *     shows, never names the chat and never reaches the knowledge job;
 *   - a later write of the message keeps the mark;
 *   - the next turn's sections say it, for the day, and for this person alone.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { NextRequest } from 'next/server'
import { buildRequest, readJson } from '@/test/integration'
import { makeFakeSupabase, type FakeSupabase } from '@/lib/work/__tests__/fake-supabase'

const hoisted = vi.hoisted(() => ({ requireWorkspace: vi.fn(), send: vi.fn(async (..._a: unknown[]) => ({})) }))
vi.mock('@/lib/api-auth', () => ({ requireWorkspace: hoisted.requireWorkspace }))
vi.mock('@/lib/inngest/client', () => ({ inngest: { send: hoisted.send } }))

import { persistEveMessage } from '@/lib/chat/eve-message-writer'
import { persistEveTurn } from '@/lib/chat/persist-eve-turn'
import { persistReplyBackup } from '@/lib/chat/reply-backup'
import { isTakenBack } from '@/lib/chat/taken-back'
import { buildTakenBackSections } from '@/lib/chat/taken-back-server'
import { DEFAULT_CONVERSATION_TITLE } from '@/lib/chat/chat-title'
import { POST } from '../route'

const WS = 'a1000000-0000-4000-8000-000000000001'
const USER = 'b1000000-0000-4000-8000-000000000001'
const CONV = 'c1000000-0000-4000-8000-000000000001'
const OTHER_CONV = 'c1000000-0000-4000-8000-000000000002'
const claims = { conversationId: CONV, workspaceId: WS, userId: USER, exp: Date.now() + 60_000 }

let fake: FakeSupabase
type Ui = { id: string; parts: unknown[]; metadata?: Record<string, unknown> }
const text = (t: string) => [{ type: 'text', text: t }]
const ui = (id: string) => fake.rows('chat_messages').find((r) => r.ui_message_id === id)?.ui_message as Ui | undefined
const shown = () => fake.rows('chat_messages').filter((r) => !isTakenBack(r.ui_message)).map((r) => r.ui_message_id)
let minute = 0
const row = (id: string, role: 'user' | 'assistant', parts: unknown[], metadata: Record<string, unknown> = {}, conversation = CONV) => ({
  id: `row-${id}`,
  conversation_id: conversation,
  user_id: USER,
  workspace_id: WS,
  role,
  created_at: new Date(Date.now() - 3_600_000 + minute++ * 1000).toISOString(),
  ui_message: { id, role, parts, metadata: { eve_written: true, ...metadata } },
  ui_message_id: id,
})
const add = (...rows: ReturnType<typeof row>[]) => fake.seed('chat_messages', rows)
const take = (messageId: string, conversationId = CONV) =>
  POST(buildRequest({ url: 'https://nativeintelligence.dev/api/account/chat/take-back', body: { conversationId, messageId } }) as unknown as NextRequest)
const expectAnswered = async (res: Response) => {
  expect(res.status).toBe(409)
  expect(await readJson(res)).toMatchObject({ code: 'ANSWERED' })
}

beforeEach(() => {
  vi.clearAllMocks()
  minute = 0
  vi.spyOn(console, 'error').mockImplementation(() => {})
  fake = makeFakeSupabase({ project: true })
  fake.seed('chat_conversations', [
    { id: CONV, user_id: USER, workspace_id: WS, title: 'Call Dana' },
    { id: OTHER_CONV, user_id: 'someone-else', workspace_id: WS, title: 'x' },
  ])
  add(row('u0', 'user', text('Hello')), row('a0', 'assistant', text('Hi')), row('u1', 'user', text('Call Dana'), { createdAt: 'then' }))
  hoisted.requireWorkspace.mockResolvedValue({ supabase: fake, user: { id: USER }, workspaceId: WS })
})

describe('the contract', () => {
  it('marks the message, keeps the rest of it, and is the same the second time', async () => {
    const res = await take('u1')
    expect(res.status).toBe(200)
    expect(await readJson(res)).toEqual({ takenBack: true })
    const at = ui('u1')!.metadata!.takenBack as string
    expect(new Date(at).toISOString()).toBe(at)
    expect(ui('u1')).toMatchObject({ parts: text('Call Dana'), metadata: { eve_written: true, createdAt: 'then' } })
    expect((await take('u1')).status).toBe(200)
    expect(ui('u1')!.metadata!.takenBack).toBe(at)
    expect(shown()).toEqual(['u0', 'a0'])
    // The chat was named after those words: the next message names it.
    expect(fake.rows('chat_conversations')[0].title).toBe(DEFAULT_CONVERSATION_TITLE)
  })

  it('401 passes through; 400 for bad input and for the agent’s message; 404 when not theirs or not saved yet', async () => {
    expect((await take('not an id')).status).toBe(400)
    expect((await take('u1', 'nope')).status).toBe(400)
    expect((await take('a0')).status).toBe(400)
    expect((await take('u9')).status).toBe(404)
    add(row('x1', 'user', text('Theirs'), {}, OTHER_CONV))
    expect((await take('x1', OTHER_CONV)).status).toBe(404)
    expect(ui('x1')!.metadata).not.toHaveProperty('takenBack')
    hoisted.requireWorkspace.mockResolvedValueOnce(new Response(null, { status: 401 }))
    expect((await take('u1')).status).toBe(401)
  })

  it('409 once the agent said something or started a step that changes something', async () => {
    add(row('a1', 'assistant', text('On it')))
    await expectAnswered(await take('u1'))
    fake.rows('chat_messages').find((r) => r.id === 'row-a1')!.ui_message = { id: 'a1', role: 'assistant', parts: [{ type: 'dynamic-tool', toolName: 'create_action', state: 'input-available' }] }
    await expectAnswered(await take('u1'))
    expect(ui('u1')!.metadata).not.toHaveProperty('takenBack')
  })

  it('409 for an older message, one from another channel, and one handed to their own coding agent', async () => {
    await expectAnswered(await take('u0'))
    add(row('u2', 'user', text('Later')))
    await expectAnswered(await take('u1'))
    // Once the later one is taken back, this is the newest again.
    expect((await take('u2')).status).toBe(200)
    expect((await take('u1')).status).toBe(200)
    add(row('sms-in:1', 'user', text('By text'), { kind: 'channel_message', channel: 'sms' }))
    await expectAnswered(await take('sms-in:1'))
    add(row('u3', 'user', text('Fix the form'), { handed_over: true }))
    await expectAnswered(await take('u3'))
  })

  it('takes its unfinished reply with it, and leaves a message the server wrote', async () => {
    add(
      row('a1', 'assistant', [{ type: 'reasoning', text: 'Hm' }, { type: 'dynamic-tool', toolName: 'list_actions', state: 'output-available' }], { eve_provisional: true }),
      row('home-turn:1', 'assistant', text('Your list is ready'), { kind: 'home_turn' }),
    )
    expect((await take('u1')).status).toBe(200)
    expect(shown()).toEqual(['u0', 'a0', 'home-turn:1'])
  })
})

describe('writes that land later', () => {
  const turn = (over: Record<string, unknown> = {}) =>
    persistEveTurn(fake as never, claims, { messageId: 'a1', parts: text('Calling'), role: 'assistant', userMessage: { messageId: 'u1', parts: text('Call Dana') }, ...over } as never)
  const backup = (over: Record<string, unknown> = {}) =>
    persistReplyBackup(fake as never, claims, {
      replyId: 'a1',
      sessionId: 's',
      turnId: 't1',
      outcome: 'cancelled',
      opening: 'Call Dana',
      events: [{ type: 'message.appended', data: { messageDelta: 'Calling' } }, { type: 'message.completed' }],
      ...over,
    } as never)

  it('the client’s own reply is not written, and the message keeps its mark', async () => {
    await take('u1')
    expect(await turn()).toMatchObject({ written: false, reason: 'taken_back' })
    expect(ui('a1')).toBeUndefined()
    expect(isTakenBack(ui('u1'))).toBe(true)
    expect(hoisted.send).not.toHaveBeenCalled()
    expect(fake.rows('chat_conversations')[0].title).toBe(DEFAULT_CONVERSATION_TITLE)
  })

  it('the chat-agent’s copy is not written, even after the next message was sent', async () => {
    await take('u1')
    expect(await backup()).toMatchObject({ written: false, reason: 'taken_back' })
    // An older chat-agent sends no opening: the stopped turn is the newest message's.
    expect(await backup({ opening: null })).toMatchObject({ written: false, reason: 'taken_back' })
    add(row('u2', 'user', text('Call Eli')))
    expect(await backup()).toMatchObject({ written: false, reason: 'taken_back' })
    // The next message's own reply is written.
    expect(await backup({ opening: 'Call Eli', outcome: 'completed', replyId: 'a2' })).toMatchObject({ written: true })
    expect(shown()).toEqual(['u0', 'a0', 'u2', 'a2'])
  })

  it('a final copy never replaces a marked stub', async () => {
    add(row('a1', 'assistant', [], { eve_provisional: true }))
    await take('u1')
    await persistEveMessage(fake as never, { conversationId: CONV, userId: USER, workspaceId: WS, parts: text('Calling'), messageId: 'a1' })
    expect(ui('a1')!.parts).toEqual([])
    expect(isTakenBack(ui('a1'))).toBe(true)
  })

  it.each([['the client', () => turn()], ['the chat-agent', () => backup()]])('an Undo between the look and the write of %s still hides the reply', async (_who, write) => {
    const from = fake.from
    fake.from = (table) => {
      const api = from(table)
      const upsert = api.upsert as (row: { role: string }, o: unknown) => unknown
      api.upsert = (r: { role: string }, o: unknown) => {
        const message = ui('u1')!
        // The Undo marked the message and found no reply yet.
        if (r.role === 'assistant') message.metadata = { ...message.metadata, takenBack: '2027-01-01T10:00:00.000Z' }
        return upsert(r, o)
      }
      return api
    }
    expect(await write()).toMatchObject({ written: false })
    expect(ui('a1')!.parts).toEqual(text('Calling'))
    expect(isTakenBack(ui('a1'))).toBe(true)
    expect(hoisted.send).not.toHaveBeenCalled()
  })

  it('the reply to a message that stands is written as before', async () => {
    expect(await turn()).toMatchObject({ written: true })
    expect(shown()).toContain('a1')
  })
})

describe('what the agent is told', () => {
  it('one stable section per message taken back in the last day, in this conversation', async () => {
    const scope = { conversationId: CONV, userId: USER, workspaceId: WS }
    expect(await buildTakenBackSections(fake as never, scope)).toEqual([])
    await take('u1')
    const sections = await buildTakenBackSections(fake as never, scope)
    expect(sections).toEqual([{ key: expect.stringMatching(/^taken-back-[0-9a-f]{12}$/), markdown: expect.stringContaining('"Call Dana"') }])
    expect(await buildTakenBackSections(fake as never, scope)).toEqual(sections)
    expect(await buildTakenBackSections(fake as never, { ...scope, userId: 'someone-else' })).toEqual([])
    expect(await buildTakenBackSections(fake as never, scope, Date.now() + 25 * 3_600_000)).toEqual([])
  })
})
