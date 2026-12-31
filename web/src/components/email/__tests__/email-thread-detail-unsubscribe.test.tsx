// @vitest-environment jsdom
/**
 * Unsubscribe on an open mailing list email (page "Unsubscribe" in the master
 * design file). The REAL pane and flow are mounted; fetch and the pop-up
 * messages are stubbed. Made-up senders only.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createRoot, type Root } from 'react-dom/client'
import { act, createElement as h } from 'react'

;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true

interface Said {
  kind: string
  title: string
  opts: { id?: string; description?: string; action?: { label: string; onClick: () => void }; onDismiss?: () => void }
}
const said = vi.hoisted(() => [] as unknown[]) as Said[]
vi.mock('@/lib/toast', () => {
  const say = (kind: string) => (title: string, opts = {}) => void said.push({ kind, title, opts } as never)
  return { toast: { loading: say('loading'), success: say('success'), error: say('error'), info: say('info'), warning: say('warning') } }
})
vi.mock('next/dynamic', () => ({ default: () => () => null }))
vi.mock('@/components/read-aloud/listen-target', () => ({ ListenTarget: () => null }))
vi.mock('@/lib/labels/use-scoped-labels', () => ({ useScopedLabels: () => ({ labels: [], grouped: [], loading: false }) }))
const opened = vi.hoisted(() => [] as string[])
vi.mock('@/lib/open-external', async (actual) => ({ ...(await actual<object>()), openExternalUrl: async (url: string) => void opened.push(url) }))
const fixes = vi.hoisted(() => [] as unknown[])
vi.mock('@/lib/integrations/connector-fix', () => ({ openConnectorFix: (fix: unknown) => void fixes.push(fix) }))

import { EmailThreadDetail } from '../email-thread-detail'
import { __resetUnsubscribeForTests } from '@/lib/email/unsubscribe-flow'
import { unsubscribeSender } from '@/lib/email/unsubscribe-offer'

const KEY = 'a'.repeat(32)
const offer = (over: Record<string, unknown> = {}) => ({
  kind: 'one_click', key: KEY, host: 'deskhouse.example', sender: { name: 'Deskhouse', email: 'news@deskhouse.example' }, done: null, ...over,
})
const threadWith = (over: Record<string, unknown> = {}) => ({
  threadId: 'thr-1', accountId: 'acct-1', indexId: null, subject: 'Your January member perks', drafts: [], contact: null,
  metadata: { needs_reply: false, auto_classified: 'newsletter', linked_capture_id: null },
  trust: null,
  unsubscribe: offer(),
  messages: [{
    id: 'm-1', threadId: 'thr-1', from: { name: 'Deskhouse', email: 'news@deskhouse.example' }, to: [{ name: null, email: 'me@fernhill.example' }], cc: [],
    subject: 'Your January member perks', date: '2026-12-28T15:00:00Z', bodyHtml: null, bodyText: 'Free coffee.', isUnread: false, isStarred: false, isDraft: false, hasAttachments: false, attachments: [],
  }],
  ...over,
})
const respond = (status: number, body: unknown) => ({ ok: status < 300, status, json: async () => body, clone() { return this } }) as unknown as Response

let container: HTMLDivElement
let root: Root
let thread: Record<string, unknown>
let answer: () => Response | Promise<Response>
let posts: Array<{ url: string; body: unknown }>
const updates: unknown[] = []
const onClose = vi.fn()

const settle = () => act(async () => void (await vi.advanceTimersByTimeAsync(1)))
async function render(props: Record<string, unknown> = {}) {
  await act(async () => root.render(h(EmailThreadDetail, { threadId: 'thr-1', onThreadUpdate: (u: unknown) => updates.push(u), onClose, ...props } as never)))
  await settle()
}
const place = () => container.querySelector<HTMLElement>('[data-unsubscribe]')
const button = () => place()?.querySelector('button') ?? null
const tap = () => act(async () => button()!.click())
const wait = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)))
const last = () => said[said.length - 1]
const press = () => act(async () => last().opts.action!.onClick())
const sent = () => posts.filter((p) => p.url.endsWith('/unsubscribe'))
const archived = () => posts.filter((p) => p.url.endsWith('/archive')).map((p) => p.url)

beforeEach(() => {
  vi.useFakeTimers()
  said.length = opened.length = fixes.length = updates.length = 0
  posts = []
  onClose.mockClear()
  __resetUnsubscribeForTests()
  thread = threadWith()
  answer = () => respond(200, { ok: true, way: 'one_click', at: '2026-12-28T17:00:00Z' })
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    if (init?.method === 'POST') posts.push({ url, body: init.body ? JSON.parse(String(init.body)) : null })
    if (url.endsWith('/unsubscribe')) return answer()
    if (url.endsWith('/labels')) return respond(200, { labels: [] })
    return respond(200, thread)
  }))
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
})
afterEach(async () => {
  await act(async () => root.unmount())
  container.remove()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe('Unsubscribe on an open email', () => {
  it('waits five seconds, asks the route once with the key and the mailbox, and never archives', async () => {
    await render()
    expect(button()?.textContent).toBe('Unsubscribe')
    expect(button()?.title).toBe('Stop emails from Deskhouse')
    await tap()
    expect(button()?.textContent).toBe('Unsubscribing…')
    expect(button()?.getAttribute('aria-disabled')).toBe('true')
    expect(last()).toMatchObject({ kind: 'loading', title: 'Unsubscribing from Deskhouse…', opts: { action: { label: 'Undo' } } })
    await tap()
    await wait(4900)
    expect(sent()).toEqual([])
    await wait(200)
    expect(sent()).toEqual([{ url: '/api/account/email/threads/thr-1/unsubscribe', body: { key: KEY, account: 'acct-1' } }])
    expect(button()).toBeNull()
    expect(place()?.textContent).toBe('Unsubscribed')
    expect(place()?.querySelector('[title]')?.getAttribute('title')).toBe('December 28. Mail already on its way can still arrive for a few days.')
    expect(last()).toMatchObject({ kind: 'success', title: 'Unsubscribed from Deskhouse', opts: { action: { label: 'Archive' } } })
    expect(archived()).toEqual([])
    expect(updates).toEqual([])
    expect(onClose).not.toHaveBeenCalled()
  })

  it('Undo inside five seconds sends nothing and gives the button back', async () => {
    await render()
    await tap()
    await wait(3000)
    await press()
    await wait(10_000)
    expect(sent()).toEqual([])
    expect(button()?.textContent).toBe('Unsubscribe')
  })

  it('closing the message is not Undo, and the working message does not come back', async () => {
    await render()
    await tap()
    last().opts.onDismiss!()
    await wait(5100)
    expect(sent()).toHaveLength(1)
    expect(said.map((s) => s.kind)).toEqual(['loading', 'success'])
  })

  it('goes on after the email is closed', async () => {
    await render()
    await tap()
    await act(async () => root.render(null))
    await wait(5100)
    expect(sent()).toHaveLength(1)
    expect(last().title).toBe('Unsubscribed from Deskhouse')
  })

  it("the message's Archive does what Archive on the email does", async () => {
    await render()
    await tap()
    await wait(5100)
    await press()
    expect(archived()).toEqual(['/api/account/email/threads/thr-1/archive'])
    expect(updates).toEqual([{ type: 'remove', threadId: 'thr-1' }])
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('Archive pressed after moving to another email archives the first and leaves the other open', async () => {
    await render()
    await tap()
    await wait(5100)
    thread = threadWith({ threadId: 'thr-2', unsubscribe: null })
    await render({ threadId: 'thr-2' })
    await press()
    expect(archived()).toEqual(['/api/account/email/threads/thr-1/archive'])
    expect(updates).toEqual([{ type: 'remove', threadId: 'thr-1' }])
    expect(onClose).not.toHaveBeenCalled()
  })

  it("Incoming's Archive is told which email", async () => {
    const onArchive = vi.fn()
    await render({ onArchive })
    await tap()
    await wait(5100)
    await press()
    expect(onArchive).toHaveBeenCalledWith('thr-1')
    expect(archived()).toEqual([])
  })

  it('by email: its own words', async () => {
    thread = threadWith({ unsubscribe: offer({ kind: 'mailto' }) })
    answer = () => respond(200, { ok: true, way: 'mailto', at: '2026-12-28T17:00:00Z' })
    await render()
    await tap()
    expect(last().title).toBe('Sending an unsubscribe email…')
    await wait(5100)
    expect(last().title).toBe('Unsubscribe email sent')
    expect(place()?.textContent).toBe('Unsubscribe sent')
  })

  it("only on the sender's page: opens it at once, asks nothing, and the button stays", async () => {
    thread = threadWith({ unsubscribe: offer({ kind: 'link', url: 'https://deskhouse.example/preferences' }) })
    await render()
    expect(button()?.title).toBe('Opens deskhouse.example')
    await tap()
    expect(opened).toEqual(['https://deskhouse.example/preferences'])
    expect(last()).toMatchObject({ kind: 'info', title: 'Finish on Deskhouse’s page' })
    await wait(6000)
    expect(sent()).toEqual([])
    expect(button()?.textContent).toBe('Unsubscribe')
  })

  it.each([
    ['no answer', { reason: 'no_answer' }, 'error', 'You may still be on the list', 'Deskhouse’s unsubscribe link didn’t answer.', 'Try again'],
    ['permission', { reason: 'permission', provider: 'microsoft', mailbox: 'me@fernhill.example' }, 'error', 'The unsubscribe email wasn’t sent', 'Outlook needs your permission first, for me@fernhill.example.', 'Update access'],
    ['changed', { reason: 'changed', offer: { kind: 'mailto', key: 'b'.repeat(32), host: 'deskhouse.example' } }, 'warning', 'Nothing was sent yet', 'Deskhouse sent a newer email with a different way to unsubscribe.', 'Unsubscribe'],
  ])('%s: says why, and the button is back', async (_name, body, kind, title, description, action) => {
    answer = () => respond(200, { ok: false, ...body })
    await render()
    await tap()
    await wait(5100)
    expect(last()).toMatchObject({ kind, title, opts: { description, action: { label: action } } })
    expect(button()?.textContent).toBe('Unsubscribe')
  })

  it('a dropped connection says so, and Try again asks again', async () => {
    answer = () => Promise.reject(new TypeError('Failed to fetch'))
    await render()
    await tap()
    await wait(5100)
    expect(last()).toMatchObject({ kind: 'error', opts: { description: 'The connection dropped before we heard back.' } })
    await press()
    await wait(5100)
    expect(sent()).toHaveLength(2)
  })

  it('after a change, the message\'s Unsubscribe uses the new way', async () => {
    answer = () => respond(200, { ok: false, reason: 'changed', offer: { kind: 'mailto', key: 'b'.repeat(32), host: 'deskhouse.example' } })
    await render()
    await tap()
    await wait(5100)
    await press()
    expect(last().title).toBe('Sending an unsubscribe email…')
    await wait(5100)
    expect(sent().map((p) => (p.body as { key: string }).key)).toEqual([KEY, 'b'.repeat(32)])
  })

  it('Update access opens the mailbox that was refused', async () => {
    answer = () => respond(200, { ok: false, reason: 'permission', provider: 'microsoft', mailbox: 'me@fernhill.example' })
    await render()
    await tap()
    await wait(5100)
    await press()
    expect(fixes).toEqual([{ key: 'microsoft:email', account: 'me@fernhill.example' }])
  })

  it('already unsubscribed: no button', async () => {
    thread = threadWith({ unsubscribe: offer({ done: { way: 'one_click', at: '2026-12-20T17:00:00Z' } }) })
    await render()
    expect(button()).toBeNull()
    expect(place()?.textContent).toBe('Unsubscribed')
  })

  it('no way offered: nothing; phishing: the Suspicious mark and no button; a marked injection keeps it', async () => {
    thread = threadWith({ unsubscribe: null })
    await render()
    expect(place()).toBeNull()
    thread = threadWith({ threadId: 'thr-2', unsubscribe: null, trust: 'suspicious' })
    await render({ threadId: 'thr-2' })
    expect(container.querySelector('[data-testid="suspicious-chip"]')).not.toBeNull()
    expect(place()).toBeNull()
    thread = threadWith({ threadId: 'thr-3', trust: 'injection' })
    await render({ threadId: 'thr-3' })
    expect(container.querySelector('[data-testid="suspicious-chip"]')).not.toBeNull()
    expect(button()).not.toBeNull()
  })

  it('the "…" menu has the same row under Delete', async () => {
    await render()
    await act(async () => container.querySelector<HTMLButtonElement>('[data-thread-more]')!.click())
    const row = () => document.querySelector<HTMLButtonElement>('[data-unsubscribe-menu]')!
    expect(row().previousElementSibling?.textContent).toBe('Delete')
    await act(async () => row().click())
    expect(row().textContent).toBe('Unsubscribing…')
    await wait(5100)
    expect(row().textContent).toBe('Unsubscribed')
  })
})

describe('unsubscribeSender', () => {
  it('is the shown name cut at 40 letters, else the address', () => {
    expect(unsubscribeSender({ name: ' ', email: 'news@deskhouse.example' })).toBe('news@deskhouse.example')
    expect(unsubscribeSender({ name: 'x'.repeat(41), email: 'a@b.example' })).toBe(`${'x'.repeat(40)}…`)
  })
})
