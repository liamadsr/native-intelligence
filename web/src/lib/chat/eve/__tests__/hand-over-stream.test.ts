// @vitest-environment jsdom
/**
 * A message handed to the person's own Claude Code (hand-over-stream.ts,
 * src/lib/chat/app-message-hand-over.ts). Pinned here:
 *  - the transport's branch: a mint with `handOver` sends no eve turn and
 *    writes nothing itself (the route writes the message once);
 *  - the stream: it emits nothing while it waits (useChat stays `submitted`,
 *    the thinking state), closes once the reply is written (on Claude Code or
 *    on our models after a fallback) or the turn ends quiet, errors with the
 *    failure line on a failed turn, a refused POST or too long a wait, and
 *    Stop posts the stop and closes;
 *  - canHandOver: plain text the person typed, never over a running eve turn.
 */
import { decodeChatTurnContext } from '../../chat-spec-turn'
import { describe, it, expect, vi } from 'vitest'
import type { ChatTransport, UIMessage, UIMessageChunk } from 'ai'
import { EveChatTransport } from '../eve-chat-transport'
import { canHandOver, handOverStream, HAND_OVER_FAILED_COPY, HAND_OVER_ROUTE, HAND_OVER_STOP_ROUTE } from '../hand-over-stream'

type Call = { path: string; method: string; body?: unknown }

/** A fake app: the POST answers `post`, each status read the next of `states`. */
function app(states: Array<string | null>, post: Response = Response.json({ ok: true, written: true })) {
  const calls: Call[] = []
  const request = vi.fn(async (path: string, init: { method: 'GET' | 'POST'; body?: unknown }) => {
    calls.push({ path, method: init.method, body: init.body })
    if (init.method === 'POST' && path === HAND_OVER_ROUTE) return post
    if (init.method === 'POST' && path === HAND_OVER_STOP_ROUTE) return Response.json({ stopped: 'session' })
    const s = states.length > 1 ? states.shift()! : states[0]
    return s === null ? new Response(null, { status: 500 }) : Response.json(s === 'failed' ? { state: 'failed', error: 'x' } : { state: s })
  })
  return { calls, request }
}

const noWait = { pollMs: 1, sleep: async () => {} }

async function settle(stream: ReadableStream<UIMessageChunk>): Promise<{ chunks: UIMessageChunk[]; error: Error | null }> {
  const chunks: UIMessageChunk[] = []
  const reader = stream.getReader()
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) return { chunks, error: null }
      chunks.push(value)
    }
  } catch (err) {
    return { chunks, error: err as Error }
  }
}

const parts = [{ type: 'text' as const, text: 'what’s on today?' }]

describe('handOverStream', () => {
  it('posts the message once, waits silently, and closes when the reply is written', async () => {
    const { calls, request } = app(['queued', 'working', 'working', 'answered'])
    const { chunks, error } = await settle(handOverStream({ request, messageId: 'm1', parts }, noWait))
    expect(error).toBeNull()
    expect(chunks).toEqual([])
    expect(calls.filter((c) => c.method === 'POST')).toEqual([{ path: HAND_OVER_ROUTE, method: 'POST', body: { messageId: 'm1', parts } }])
    expect(calls.filter((c) => c.method === 'GET')).toHaveLength(4)
    expect(calls[1].path).toBe(`${HAND_OVER_ROUTE}?messageId=m1`)
  })

  it('a turn that fell back to our models: the reply is still the turn’s message, so `answered` closes it the same way', async () => {
    const { request } = app(['working', 'answered'])
    expect((await settle(handOverStream({ request, messageId: 'm1', parts }, noWait))).error).toBeNull()
  })

  it('a turn that ended with nothing to say closes quietly', async () => {
    const { request } = app(['quiet'])
    expect((await settle(handOverStream({ request, messageId: 'm1', parts }, noWait))).error).toBeNull()
  })

  it('a failed turn errors with the chat’s failure line', async () => {
    const { request } = app(['working', 'failed'])
    expect((await settle(handOverStream({ request, messageId: 'm1', parts }, noWait))).error?.message).toBe(HAND_OVER_FAILED_COPY)
  })

  it('a refused hand-over errors with the route’s words and never polls', async () => {
    const { calls, request } = app(['answered'], Response.json({ error: 'Your agent’s messages aren’t set to your own coding agent.', code: 'NOT_OWN_AGENT' }, { status: 409 }))
    const { error } = await settle(handOverStream({ request, messageId: 'm1', parts }, noWait))
    expect(error?.message).toBe('Your agent’s messages aren’t set to your own coding agent.')
    expect(calls).toHaveLength(1)
  })

  it('status reads that keep failing give up with the failure line; one failure does not', async () => {
    const flaky = app([null, 'answered'])
    expect((await settle(handOverStream({ request: flaky.request, messageId: 'm1', parts }, noWait))).error).toBeNull()
    const down = app([null])
    expect((await settle(handOverStream({ request: down.request, messageId: 'm1', parts }, noWait))).error?.message).toBe(HAND_OVER_FAILED_COPY)
  })

  it('past the longest wait it errors (the reply still lands if it comes)', async () => {
    let t = 0
    const { request } = app(['working'])
    const { error } = await settle(handOverStream({ request, messageId: 'm1', parts }, { ...noWait, maxWaitMs: 10, now: () => (t += 4) }))
    expect(error?.message).toBe(HAND_OVER_FAILED_COPY)
  })

  it('Stop posts the stop and closes the stream', async () => {
    const controller = new AbortController()
    const { calls, request } = app(['working'])
    let polls = 0
    const sleep = async () => {
      if (++polls === 2) controller.abort()
    }
    const { error } = await settle(handOverStream({ request, messageId: 'm1', parts, abortSignal: controller.signal }, { pollMs: 1, sleep }))
    expect(error).toBeNull()
    await Promise.resolve()
    expect(calls.some((c) => c.path === HAND_OVER_STOP_ROUTE && c.method === 'POST' && (c.body as { messageId: string }).messageId === 'm1')).toBe(true)
  })
})

describe('the transport hands the message over when the mint says so', () => {
  const sendOpts = (text = 'hello', id = 'm1') =>
    ({
      chatId: 'chat-1',
      messages: [{ id, role: 'user', parts: [{ type: 'text', text }] }],
      trigger: 'submit-message',
      messageId: undefined,
      body: { conversationId: 'conv-1' },
    }) as unknown as Parameters<ChatTransport<UIMessage>['sendMessages']>[0]

  function transport(handOver: boolean, states: string[] = ['answered']) {
    const created = vi.fn(() => {
      throw new Error('no eve turn may be opened')
    })
    const persisted: unknown[] = []
    const ensured: string[] = []
    const requests: Array<{ path: string; method: string; body?: unknown; token: string }> = []
    const t = new EveChatTransport({
      getAccessToken: () => 'jwt',
      mintRunToken: async () => ({ token: 'tok-1', conversationId: 'conv-1', home: true, eveSessionId: null, ...(handOver ? { handOver: true } : {}) }),
      registerEveSession: async () => {},
      persistTurn: async ({ body }) => {
        persisted.push(body)
      },
      createClient: () => ({ sessions: { create: created, attach: created } }) as never,
      onConversationEnsured: (_chat, conv) => {
        ensured.push(conv)
      },
      handOverRequest: async (path, init) => {
        requests.push({ path, method: init.method, body: init.body, token: init.token })
        if (init.method === 'POST') return Response.json({ ok: true, written: true })
        return Response.json({ state: states.length > 1 ? states.shift() : states[0] })
      },
      handOverStreamDeps: noWait,
    })
    return { t, created, persisted, ensured, requests }
  }

  it('POSTs the message with the mint’s run token, opens no eve turn and writes nothing itself', async () => {
    const h = transport(true, ['working', 'answered'])
    const { chunks, error } = await settle(await h.t.sendMessages(sendOpts()))
    expect(error).toBeNull()
    expect(chunks).toEqual([])
    expect(h.created).not.toHaveBeenCalled()
    expect(h.persisted).toEqual([])
    expect(h.ensured).toEqual(['conv-1'])
    expect(h.requests[0]).toEqual({ path: HAND_OVER_ROUTE, method: 'POST', body: { messageId: 'm1', parts: [{ type: 'text', text: 'hello' }], ctx: expect.any(String) }, token: 'tok-1' })
  })

  it('sends what they had open or attached with it, as it does to our models', async () => {
    const h = transport(true)
    const opts = sendOpts()
    await settle(await h.t.sendMessages({ ...opts, body: { ...(opts.body as object), systemContext: { attachedNoteIds: ['n1'] } } } as never))
    const { ctx } = h.requests[0].body as { ctx: string }
    expect(decodeChatTurnContext(ctx).systemContext).toMatchObject({ attachedNoteIds: ['n1'] })
  })

  it('a message longer than a hand-over takes goes to our models, not nowhere', async () => {
    const h = transport(true)
    await settle(await h.t.sendMessages(sendOpts('x'.repeat(12_001))).catch(() => new ReadableStream<UIMessageChunk>({ start: (c) => c.close() })))
    expect(h.requests).toEqual([])
    expect(h.created).toHaveBeenCalled()
  })

  it('a second message is its own hand-over (its own turn, queued behind the first by the server)', async () => {
    const h = transport(true)
    await settle(await h.t.sendMessages(sendOpts('one', 'm1')))
    await settle(await h.t.sendMessages(sendOpts('two', 'm2')))
    const posts = h.requests.filter((r) => r.method === 'POST')
    expect(posts.map((p) => (p.body as { messageId: string }).messageId)).toEqual(['m1', 'm2'])
    expect(h.ensured).toEqual(['conv-1'])
    expect(h.created).not.toHaveBeenCalled()
  })

  it('without the mint’s say-so the eve path runs (here: the fake eve refuses)', async () => {
    const h = transport(false)
    await settle(await h.t.sendMessages(sendOpts()).catch(() => new ReadableStream<UIMessageChunk>({ start: (c) => c.close() })))
    expect(h.requests).toEqual([])
    expect(h.created).toHaveBeenCalled()
  })
})

describe('canHandOver', () => {
  const base = { handOver: true, lastUser: { parts: [{ type: 'text' }] }, files: 0, replyNotes: 0, teammate: false, eveTurnRunning: false }
  it('plain text the person typed, with the mint’s say-so', () => {
    expect(canHandOver(base)).toBe(true)
  })
  it('never without the mint’s say-so, over a running eve turn, for a teammate, persona or skill', () => {
    expect(canHandOver({ ...base, handOver: undefined })).toBe(false)
    // Longer than a hand-over takes: by its characters, its bytes, or what comes with it.
    expect(canHandOver({ ...base, lastUser: { parts: [{ type: 'text', text: 'x'.repeat(12_001) }] } })).toBe(false)
    expect(canHandOver({ ...base, lastUser: { parts: [{ type: 'text', text: '漢'.repeat(6_000) }] } })).toBe(false)
    expect(canHandOver({ ...base, ctx: 'x'.repeat(16_001) })).toBe(false)
    expect(canHandOver({ ...base, eveTurnRunning: true })).toBe(false)
    expect(canHandOver({ ...base, teammate: true })).toBe(false)
    expect(canHandOver({ ...base, agentId: 'a' })).toBe(false)
    expect(canHandOver({ ...base, skillId: 's' })).toBe(false)
  })
  it('never with a file, a reply note, a non-text part, a reply or a reaction', () => {
    expect(canHandOver({ ...base, files: 1 })).toBe(false)
    expect(canHandOver({ ...base, replyNotes: 1 })).toBe(false)
    expect(canHandOver({ ...base, lastUser: { parts: [{ type: 'text' }, { type: 'file' }] } })).toBe(false)
    expect(canHandOver({ ...base, lastUser: { parts: [] } })).toBe(false)
    expect(canHandOver({ ...base, lastUser: { parts: [{ type: 'text' }], metadata: { replyTo: 'x' } } })).toBe(false)
    expect(canHandOver({ ...base, lastUser: { parts: [{ type: 'text' }], metadata: { reaction: '👍' } } })).toBe(false)
  })
})
