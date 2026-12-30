// @vitest-environment jsdom
/** The Mail page with its lanes on (lib/email/mail-lanes-flag.ts): the list or the open email, never both; a search and the other folders keep the plain list; a small card is untouched. */
import { act, createElement as h } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
vi.mock('@/lib/email/mail-lanes-flag', () => ({ mailLanesOn: () => true }))
vi.mock('@/lib/supabase/client', () => ({
  createClient: () => {
    const ch: Record<string, unknown> = {}
    ch.on = () => ch
    ch.subscribe = () => ch
    return { channel: () => ch, removeChannel: () => {} }
  },
}))
vi.mock('../email-thread-list', () => ({ EmailThreadList: ({ folder }: { folder: string }) => h('div', { 'data-list': folder }) }))
let close: () => void = () => {}
let done: (id: string) => void = () => {}
vi.mock('../email-thread-detail', () => ({
  EmailThreadDetail: (p: { threadId: string; onArchive?: (id: string) => void; onClose?: () => void; onBack?: () => void }) => {
    close = () => (p.onClose ?? p.onBack)?.()
    done = (id) => p.onArchive?.(id)
    return h('div', { 'data-detail': p.threadId })
  },
}))
vi.mock('@/hooks/use-entity-sync', () => ({ useEntityListSync: () => {} }))
vi.mock('@/components/agent-orb/agent-orb', () => ({ AgentOrb: () => null }))
vi.mock('@/lib/email/header-cache', async (real) => ({ ...(await real<object>()), fillHeaders: async () => {}, withCachedHeaders: (r: unknown) => r }))
const { EmailLayout } = await import('../email-layout')

let box: HTMLDivElement
let root: Root
const q = (s: string) => box.querySelector(s)
const settle = async () => {
  for (let i = 0; i < 6; i++) await act(async () => {})
}
beforeEach(() => {
  Element.prototype.scrollTo = (() => {}) as typeof Element.prototype.scrollTo
  const settings = { tidy: true, junk: true, followup_days: 3 }
  vi.stubGlobal('fetch', vi.fn(async (url: string) => ({
    ok: true,
    json: async () => (String(url).includes('/email/lanes')
      ? { lanes: [{ id: 'needs', name: 'Needs you', own: false, count: 1 }], threads: [{ id: 'i', provider_thread_id: 'dana', account_id: 'box', lane: 'needs', group: null, ask: 'Wants a call', subject: 'January', last_message_at: null, is_unread: false, folder: 'inbox' }, { id: 'j', provider_thread_id: 'owen', account_id: 'box', lane: 'needs', group: null, ask: null, subject: 'Invoice', last_message_at: null, is_unread: false, folder: 'inbox' }], more: false, unread_asks: 0, settings }
      : {}),
  })))
  box = document.createElement('div')
  document.body.append(box)
  root = createRoot(box)
})
afterEach(() => {
  act(() => root.unmount())
  box.remove()
  vi.unstubAllGlobals()
})
const mount = async (folder = 'inbox', fullScreen = true) => {
  await act(async () => root.render(h('div', { 'data-chat-card-fullscreen': 'c' }, h(EmailLayout, { card: { initial: { folder, search: '', accounts: null, threadId: null }, fullScreen, onStateChange: vi.fn(), id: 'c1', show: () => {} } as never }))))
  await settle()
}

it('shows the lanes, then the open email alone, and the lanes again as they were', async () => {
  await mount()
  expect(q('[data-mail-lanes]')).not.toBeNull()
  expect(q('[data-list]')).toBeNull()
  await act(async () => (q('[data-lane-row] .ml-row-press') as HTMLElement).click())
  await settle()
  expect(q('[data-detail="dana"]')).not.toBeNull()
  expect(q('[data-mail-lanes]')!.hasAttribute('hidden')).toBe(true)
  await act(async () => close())
  await settle()
  expect(q('[data-detail]')).toBeNull()
  expect(q('[data-mail-lanes]')!.hasAttribute('hidden')).toBe(false)
})

it('done with an email open opens the next one, and after the last the list is back', async () => {
  await mount()
  await act(async () => (q('[data-lane-row] .ml-row-press') as HTMLElement).click())
  await settle()
  await act(async () => done('dana'))
  await settle()
  expect(q('[data-detail="owen"]')).not.toBeNull()
  await act(async () => done('owen'))
  await settle()
  expect(q('[data-detail]')).toBeNull()
})

it('another folder is the plain list, and so is a small card', async () => {
  await mount('sent')
  expect(q('[data-mail-lanes]')).toBeNull()
  expect(q('[data-list="sent"]')).not.toBeNull()
  act(() => root.render(null))
  await mount('inbox', false)
  expect(q('[data-mail-lanes]')).toBeNull()
  expect(q('[data-list="inbox"]')).not.toBeNull()
})
