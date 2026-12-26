/** What came with a message handed to the person's own agent (handed-context.ts). */
import { describe, expect, it } from 'vitest'
import { memoryDb } from '@/test/memory-db'
import { contextChange, handedContextOf, readHandedContext } from '../handed-context'
import { encodeTurnContext } from '../eve/eve-chat-transport'

const row = (id: string, at: string, context?: unknown, over = {}) => ({
  conversation_id: 'c', user_id: 'u', role: 'user', ui_message_id: id, created_at: at, ui_message: { metadata: context ? { handed_context: context } : {} }, ...over,
})

describe('handedContextOf', () => {
  it('reads what the browser sends our own models', () => {
    const ctx = encodeTurnContext({ body: { systemContext: { attachedNoteIds: ['n1'] } } }, [], 'America/New_York')
    expect(handedContextOf(ctx)).toEqual({ attachedNoteIds: ['n1'], timeZone: 'America/New_York' })
  })
  it('nothing, or nonsense, is null', () => {
    for (const v of [undefined, '', 7, 'not base64 json', encodeTurnContext({}), Buffer.from('{"systemContext":["x"]}').toString('base64url')]) expect(handedContextOf(v)).toBeNull()
  })
})

describe('readHandedContext', () => {
  it('the newest of the turn’s own messages that has one, only the person’s', async () => {
    const db = memoryDb({ chat_messages: [row('m1', '1', { a: 1 }), row('m2', '2', { a: 2 }), row('m3', '3'), row('m4', '4', { a: 4 }), row('m5', '5', { a: 5 }, { user_id: 'other' })] })
    expect(await readHandedContext(db, { conversationId: 'c', userId: 'u' }, ['m1', 'm2', 'm3', 'm5'])).toEqual({ a: 2 })
    expect(await readHandedContext(db, { conversationId: 'c', userId: 'u' }, ['m3'])).toBeNull()
    expect(await readHandedContext(db, { conversationId: 'c', userId: 'u' }, [])).toBeNull()
  })
})

describe('contextChange', () => {
  it('says new, gone or same, whatever the order of the fields, the clock’s zone and the weather', () => {
    expect(contextChange(null, null)).toBe('same')
    expect(contextChange(null, { timeZone: 'UTC', surroundings: { t: 3 }, attachedNoteIds: [], contextSwitched: false })).toBe('same')
    expect(contextChange({ a: 1, b: { c: 1, d: 2 } }, { b: { d: 2, c: 1 }, a: 1, timeZone: 'UTC' })).toBe('same')
    expect(contextChange(null, { attachedNoteIds: ['n'] })).toBe('new')
    expect(contextChange({ attachedNoteIds: ['n'] }, { attachedNoteIds: ['m'] })).toBe('new')
    expect(contextChange({ attachedNoteIds: ['n'] }, { timeZone: 'UTC' })).toBe('gone')
  })
})
