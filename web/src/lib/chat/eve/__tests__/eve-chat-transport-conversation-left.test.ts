/**
 * An open window keeps a live handle on the thread's eve session. When an
 * answer is written off our models (the main agent on the person's own Claude
 * Code, own-agent-turn.ts), the server releases the thread's session; the
 * next mint then names none (or a fresh one a server turn made), and the
 * window drops its handle and re-mints with the history primer, so the
 * session it sends into knows what Claude Code said.
 */
import { describe, expect, it } from 'vitest'
import { conversationLeftHandle } from '../eve-chat-transport'

const live = { registered: true, eveSessionId: 'sess-home', turn: { settled: true }, pendingSteer: undefined }

describe('conversationLeftHandle', () => {
  it('the thread’s session was released (the mint names none): the handle is dropped', () => {
    expect(conversationLeftHandle(live, { eveSessionId: null, home: true })).toBe(true)
  })
  it('a server turn already made a fresh session: the handle is dropped', () => {
    expect(conversationLeftHandle(live, { eveSessionId: 'sess-new', home: true })).toBe(true)
  })
  it('the row still names the handle’s session: kept', () => {
    expect(conversationLeftHandle(live, { eveSessionId: 'sess-home', home: true })).toBe(false)
  })
  it('an older mint answer that says nothing about the session: kept', () => {
    expect(conversationLeftHandle(live, { home: true })).toBe(false)
  })
  it('only the home thread: another conversation’s handle is never dropped this way', () => {
    expect(conversationLeftHandle(live, { eveSessionId: null })).toBe(false)
    expect(conversationLeftHandle(live, { eveSessionId: 'sess-new', home: false })).toBe(false)
  })
  it('never drops a handle mid-turn, with a steer pending, or not yet registered', () => {
    expect(conversationLeftHandle({ ...live, turn: { settled: false } }, { eveSessionId: null, home: true })).toBe(false)
    expect(conversationLeftHandle({ ...live, pendingSteer: { text: 'also' } }, { eveSessionId: null, home: true })).toBe(false)
    expect(conversationLeftHandle({ ...live, registered: false }, { eveSessionId: null, home: true })).toBe(false)
    expect(conversationLeftHandle({ ...live, eveSessionId: null }, { eveSessionId: 'sess-new', home: true })).toBe(false)
  })
})
