/**
 * The reactions store (use-message-reactions.ts), one reaction per bubble. Pinned:
 *   • a reaction shows at once, and the server's time stands once it answers;
 *   • a reply not saved yet (404) is tried again, then the reaction stays;
 *     one that fails for good is put back, with "Try again in a moment";
 *   • the conversation's read: a message it lists shows its reaction, one it
 *     doesn't shows none, and a click made meanwhile stands;
 *   • one store per conversation for the tab's life.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'

const toast = vi.hoisted(() => vi.fn())
vi.mock('@/lib/toast', () => ({ toast }))

import { REPLY_FOLD_RULE } from '@/lib/chat/message-bubbles'
import { FIVE_BULLETS } from '@/lib/chat/__tests__/long-reply-samples'
import { REACTION_RETRY_MS, messageReactionsStoreFor, shownReaction } from '../use-message-reactions'

let n = 0
const conversation = () => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`
const AT = '2026-10-20T10:00:00.000Z'
const msg = (id: string, text = 'Done.') => ({ id, role: 'assistant', parts: [{ type: 'text', text }] })
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })

describe('messageReactionsStoreFor', () => {
  const fetchMock = vi.fn()
  beforeEach(() => {
    fetchMock.mockReset()
    toast.mockReset()
    vi.stubGlobal('fetch', fetchMock)
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('is one store per conversation, and none without one', () => {
    const id = conversation()
    expect(messageReactionsStoreFor(id)).toBe(messageReactionsStoreFor(id))
    expect(messageReactionsStoreFor(null)).toBeNull()
  })

  it('shows a reaction at once; the server’s time stands once it answers', async () => {
    fetchMock.mockResolvedValue(json({ reaction: { emoji: '👍', at: AT } }))
    const store = messageReactionsStoreFor(conversation())!
    const onChange = vi.fn()
    store.subscribe('m1', onChange)
    const done = store.react('m1', 0, '👍')
    expect(store.get(msg('m1'), 0)?.emoji).toBe('👍')
    await done
    expect(store.get(msg('m1'), 0)).toEqual({ emoji: '👍', at: AT })
    expect(onChange).toHaveBeenCalled()
  })

  it('a reply not saved yet is tried again, and the reaction stays', async () => {
    vi.useFakeTimers()
    fetchMock.mockResolvedValueOnce(json({ error: 'Message not found' }, 404)).mockResolvedValueOnce(json({ reaction: { emoji: '🎉', at: AT } }))
    const store = messageReactionsStoreFor(conversation())!
    const done = store.react('m1', 0, '🎉')
    await vi.advanceTimersByTimeAsync(REACTION_RETRY_MS[0] + 10)
    await done
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(store.get(msg('m1'), 0)).toEqual({ emoji: '🎉', at: AT })
    expect(toast).not.toHaveBeenCalled()
  })

  it('one that fails for good is put back, and says so', async () => {
    fetchMock.mockResolvedValue(json({ error: 'nope' }, 500))
    const store = messageReactionsStoreFor(conversation())!
    await store.react('m1', 0, '👍')
    expect(store.get(msg('m1'), 0)).toBeUndefined()
    expect(toast).toHaveBeenCalledWith('Try again in a moment')
  })

  it('the conversation’s read: listed messages show theirs, the rest none; a click made meanwhile stands', async () => {
    let answer!: (r: Response) => void
    fetchMock.mockImplementationOnce(() => new Promise<Response>((resolve) => (answer = resolve)))
    fetchMock.mockResolvedValue(json({ reaction: { emoji: '🚀', at: AT } }))
    const store = messageReactionsStoreFor(conversation())!
    const loading = store.load()
    expect(store.get(msg('m1'), 0)).toBeUndefined()
    await store.react('m3', 0, '🚀')
    answer(json({ reactions: { m1: { '0': { emoji: '❤️', at: AT }, '1': { emoji: '🎉', at: AT } }, m3: { '0': { emoji: '👎', at: AT } } } }))
    await loading
    // Each bubble its own.
    const m1 = { id: 'm1', role: 'assistant', parts: [{ type: 'text', text: 'Looking.' }, { type: 'tool-find' }, { type: 'text', text: 'Done.' }] }
    expect(store.get(m1, 0)).toEqual({ emoji: '❤️', at: AT })
    expect(store.get(m1, 1)).toEqual({ emoji: '🎉', at: AT })
    expect(store.get(m1, 2)).toBeNull()
    expect(store.get(msg('m2'), 0)).toBeNull()
    expect(store.get(msg('m3'), 0)?.emoji).toBe('🚀')
    // The metadata is what shows before the read, never after it.
    expect(shownReaction(store, { ...msg('m2'), metadata: { reactions: { '0': { emoji: '👍', at: AT } } } }, 0)).toBeNull()
  })

  it('saves the fold rule its place was counted by, and finds an older one by its words', async () => {
    fetchMock.mockResolvedValueOnce(json({ reactions: { old: { '1': { emoji: '👍', at: AT } }, now: { '1': { emoji: '🎉', at: AT, rule: REPLY_FOLD_RULE } } } }))
    fetchMock.mockResolvedValue(json({ reaction: { emoji: '👀', at: AT } }))
    const store = messageReactionsStoreFor(conversation())!
    await store.load()
    // It used to fold: its question was bubble 1. It is one bubble now.
    const old = msg('old', FIVE_BULLETS)
    expect(store.get(old, 0)).toEqual({ emoji: '👍', at: AT })
    expect(store.get(old, 0)).toBe(store.get(old, 0))
    expect(store.get(old, 1)).toBeNull()
    expect(store.get(msg('now', FIVE_BULLETS), 0)).toBeNull()
    await store.react('old', 0, '👀')
    expect(JSON.parse(fetchMock.mock.calls[1][1].body)).toMatchObject({ messageId: 'old', bubble: 0, emoji: '👀', rule: REPLY_FOLD_RULE })
    // Taken off, the old one doesn't come back.
    fetchMock.mockResolvedValue(json({ reaction: null }))
    await store.react('old', 0, null)
    expect(store.get(old, 0)).toBeNull()
  })
})
