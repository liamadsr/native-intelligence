// @vitest-environment jsdom
/** A choice in the "Why it's here" menu: off the list at once and kept off by a crossing read, said with Undo, put back when it didn't save. */
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ThreadIncoming } from '@/lib/email/important'

const toasts = vi.hoisted(() => ({ error: [] as string[], success: [] as Array<{ msg: string; undo?: () => void }> }))
vi.mock('@/lib/toast', () => ({
  toast: Object.assign(vi.fn(), {
    error: (msg: string) => toasts.error.push(msg),
    success: (msg: string, opts?: { action?: { onClick: () => void } }) => toasts.success.push({ msg, undo: opts?.action?.onClick }),
  }),
}))
const { __resetInboxStoreForTests, DONE_STORAGE_KEY, inboxState, loadInbox, useInbox } = await import('@/components/inbox/inbox-store')
const { changeIncoming } = await import('../incoming-change')

const alert: ThreadIncoming = { reason: 'security', kind: 'account_or_security', sender: { email: 'alerts@harborline.example', name: 'Harborline Bank' }, rule: null }
const item = (n: number) => ({ key: `mail:t${n}`, source: 'mail', category: 'mail', at: '2026-12-28T10:00:00Z', title: 'x', body: null, unread: true, count: 1, notificationIds: [], actor: null, type: 'mail_important', why: 'security', open: { kind: 'mail', threadIndexId: `t${n}`, providerThreadId: `pt${n}`, accountId: 'acct' } })
const keys = () => inboxState().data!.items.map((i) => i.key)
const settle = () => new Promise((r) => setTimeout(r, 0))

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
let listed: unknown[]
let answer: () => Promise<Response>
let posts: Array<Record<string, unknown>>
let stop: () => void

beforeEach(async () => {
  __resetInboxStoreForTests()
  toasts.error.length = toasts.success.length = 0
  listed = [item(1), item(2)]
  posts = []
  answer = async () => new Response(JSON.stringify({ before: { newest: 'm1' } }))
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    if (!String(url).endsWith('/incoming')) return new Response(JSON.stringify({ items: listed, held: [], mail: [] }))
    posts.push(JSON.parse(String(init!.body)))
    return answer()
  }))
  // Something on screen reads the list, so a change made elsewhere is read again.
  const root = createRoot(document.createElement('div'))
  await act(async () => root.render(createElement(() => (useInbox(true), null))))
  stop = () => act(() => root.unmount())
})
afterEach(() => {
  stop()
  vi.unstubAllGlobals()
})

const change = (action: 'take_out' | 'show' | 'never' | 'always', onChange?: (i: ThreadIncoming) => void) =>
  changeIncoming({ threadId: 'pt1', accountId: 'acct', incoming: alert, action, onChange })

describe('changeIncoming', () => {
  it('goes at once, stays gone through a read that crosses the write, and Undo brings it back', async () => {
    let save = () => {}
    answer = () => new Promise((r) => (save = () => r(new Response(JSON.stringify({ before: { newest: 'm1' } })))))
    const done = change('take_out')
    expect(keys()).toEqual(['mail:t2'])
    await loadInbox()
    expect(keys()).toEqual(['mail:t2'])
    listed = [item(2)]
    save()
    await done
    await settle()
    expect(keys()).toEqual(['mail:t2'])
    expect(toasts.success[0].msg).toBe('Now only in Mail')
    answer = async () => new Response(JSON.stringify({ ok: true }))
    listed = [item(1), item(2)]
    toasts.success[0].undo!()
    await settle()
    await settle()
    expect(posts).toEqual([{ account: 'acct', action: 'take_out' }, { account: 'acct', undo: { newest: 'm1' } }])
    expect(keys()).toEqual(['mail:t1', 'mail:t2'])
  })

  it('a read that started before the write and lands after it doesn’t put the row back', async () => {
    let late = () => {}
    const real = globalThis.fetch
    vi.stubGlobal('fetch', vi.fn((url: string, init?: RequestInit) => {
      if (String(url).endsWith('/incoming')) return real(url, init)
      const body = JSON.stringify({ items: listed, held: [], mail: [] })
      return new Promise<Response>((r) => { late = () => r(new Response(body)) })
    }))
    const early = loadInbox()
    const landEarly = late
    await change('take_out')
    landEarly()
    await early
    expect(keys()).toEqual(['mail:t2'])
  })

  it('show: an earlier Done on this device no longer hides it', async () => {
    window.localStorage.setItem(DONE_STORAGE_KEY, JSON.stringify({ 'mail:t1': { at: '2026-12-28T10:00:00Z', since: Date.now(), thread: 'acct:pt1' } }))
    await loadInbox()
    expect(keys()).toEqual(['mail:t2'])
    await change('show')
    await settle()
    expect(keys()).toEqual(['mail:t1', 'mail:t2'])
  })

  it('never: names the sender and the kind', async () => {
    await change('never')
    expect(posts[0]).toEqual({ account: 'acct', action: 'never', rule: { sender: 'alerts@harborline.example', kind: 'account_or_security' } })
    expect(toasts.success[0].msg).toBe('Security alerts from Harborline Bank: only in Mail from now on')
  })

  it('one that didn’t save comes back, with the label as it was', async () => {
    answer = async () => new Response('{}', { status: 500 })
    const seen: Array<string | null> = []
    await change('take_out', (i) => seen.push(i.reason))
    await settle()
    expect(seen).toEqual([null, 'security'])
    expect(keys()).toEqual(['mail:t1', 'mail:t2'])
    expect(toasts.error).toHaveLength(1)
    expect(toasts.success).toEqual([])
  })
})
