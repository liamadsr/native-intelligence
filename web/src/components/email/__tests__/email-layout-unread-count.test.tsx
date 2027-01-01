// @vitest-environment jsdom
/**
 * The number beside Inbox keeps up with the list it stands next to: it asks
 * about the same mailboxes, is read again with each press of Unread, and
 * follows mail read, marked unread or archived in another app.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createRoot, type Root } from 'react-dom/client'
import { act, createElement as h, type ReactNode } from 'react'

;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const live: Record<string, (p: { new: unknown }) => void> = {}
vi.mock('@/lib/supabase/client', () => ({
  createClient: () => {
    const ch: Record<string, unknown> = {}
    ch.on = (_kind: string, filter: { event: string }, handler: (p: { new: unknown }) => void) => {
      live[filter.event] = handler
      return ch
    }
    ch.subscribe = () => ch
    return { channel: () => ch, removeChannel: () => {} }
  },
}))

interface ListProps {
  folder: string
  search?: string
  accountIds?: string[] | null
  extraParams?: Record<string, string>
  onThreadSelect: (t: unknown) => void
  onThreadsLoaded?: (t: unknown[]) => void
  onTotal?: (n: number) => void
}
/** The latest props of each mounted list: the card's passes onTotal, the page's does not. */
const lists: { page?: ListProps; card?: ListProps } = {}
vi.mock('../email-thread-list', () => ({
  EmailThreadList: (props: ListProps) => {
    lists[props.onTotal ? 'card' : 'page'] = props
    return h('div', { 'data-list': props.folder })
  },
}))
vi.mock('../email-thread-detail', () => ({ EmailThreadDetail: ({ threadId }: { threadId: string }) => h('div', { 'data-detail': threadId }) }))
vi.mock('@/components/account-filter-dropdown', () => ({ AccountFilterDropdown: () => null }))
vi.mock('@/components/views/view-toolbar', () => ({ ViewToolbar: () => null }))
vi.mock('@/components/views/expandable-search', () => ({ ExpandableSearch: () => null }))
vi.mock('@/components/ui/select', () => ({
  Select: ({ children }: { children: ReactNode }) => h('div', null, children),
  SelectContent: ({ children }: { children: ReactNode }) => h('div', { 'data-folder-menu': '' }, children),
  SelectItem: ({ children, value }: { children: ReactNode; value: string }) => h('div', { 'data-folder-item': value }, children),
  SelectTrigger: ({ children }: { children: ReactNode }) => h('div', { 'data-folder-trigger': '' }, children),
}))
vi.mock('@/components/ui/resizable', () => ({
  ResizablePanelGroup: ({ children }: { children: ReactNode }) => h('div', { 'data-two-panes': '' }, children),
  ResizablePanel: ({ children }: { children: ReactNode }) => h('div', null, children),
  ResizableHandle: () => null,
}))
vi.mock('@/components/views/hooks/use-view', () => ({
  useViewResults: () => ({ data: [], loading: false, hasMore: false, loadMore: () => {}, refetch: () => {} }),
  useView: () => ({ views: [], activeViewId: null, activeView: null, setActiveViewId: () => {}, createView: () => {}, updateView: () => {}, deleteView: () => {}, duplicateView: () => {} }),
  useViewConfig: () => ({ config: { filters: [] }, updateConfig: () => {}, isDirty: false, overrides: null, saveOverrides: () => {}, discardOverrides: () => {} }),
}))
vi.mock('@/hooks/use-entity-sync', () => ({ useEntityListSync: () => {} }))
// The page is in the focused window.
vi.mock('@/components/views/unified-view-layout', () => ({ useIsWindowFocused: () => true }))

const { EmailLayout } = await import('../email-layout')
const { CardHeaderSlotsProvider } = await import('@/components/chat-cards/card-header-slot')

let container: HTMLDivElement
let cardHeader: HTMLDivElement
let root: Root
let unread = 1
let asked: string[] = []
beforeEach(() => {
  vi.useFakeTimers()
  unread = 1
  asked = []
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    if (!String(url).includes('/email/counts')) return { ok: true, json: async () => ({}) }
    asked.push(String(url))
    return { ok: true, json: async () => ({ inbox_unread: unread }) }
  }))
  container = document.createElement('div')
  cardHeader = document.createElement('div')
  document.body.append(cardHeader, container)
  root = createRoot(container)
})
afterEach(() => {
  act(() => root.unmount())
  container.remove()
  cardHeader.remove()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

const settle = (ms = 0) => act(async () => { await vi.advanceTimersByTimeAsync(ms) })
async function open(initial: { accounts?: string[]; unread?: boolean; folder?: string } = {}) {
  await act(async () => {
    root.render(h(CardHeaderSlotsProvider, { value: { left: null, right: cardHeader } },
      h('div', { 'data-chat-card': 'c1' }, h(EmailLayout, { card: { initial: { folder: 'inbox', search: '', accounts: null, threadId: null, ...initial }, fullScreen: true } }))))
  })
  await settle()
}
const number = () => container.querySelector('[data-folder-item="inbox"]')?.textContent?.match(/\d+/)?.[0] ?? '0'
const pressUnread = () => act(async () => (cardHeader.querySelector('[data-unread-toggle]') as HTMLElement).click())
const thread = (id: string, over: Record<string, unknown> = {}) => ({ id, provider_thread_id: id, folder: 'inbox', is_unread: true, account_id: 'acct-work', ...over })
const change = (row: Record<string, unknown>) => act(async () => live.UPDATE({ new: row }))

describe('Inbox’s number beside the list', () => {
  it('asks about the mailboxes the list shows', async () => {
    await open({ accounts: ['acct-work'] })
    expect(asked).toEqual(['/api/account/email/counts?readable=1&accountIds=acct-work'])
    expect(lists.card).toMatchObject({ accountIds: ['acct-work'], extraParams: { readable: '1' } })
  })

  it('a stale number is put right by pressing Unread', async () => {
    await open()
    expect(number()).toBe('1')
    unread = 0
    await settle(300)
    await pressUnread()
    await settle()
    expect(number()).toBe('0')
  })

  it('mail read in another app takes the number down, once for a burst', async () => {
    await open()
    unread = 0
    asked = []
    await change(thread('t1', { is_unread: false }))
    await change(thread('t2', { is_unread: false }))
    await settle(1000)
    expect(asked).toHaveLength(1)
    expect(number()).toBe('0')
  })

  it('with Unread on, mail marked unread elsewhere is listed too; mail only read stays until the next look', async () => {
    await open({ unread: true })
    act(() => lists.card?.onThreadsLoaded?.([thread('t1')]))
    const before = (lists.card as unknown as { refreshKey: number }).refreshKey
    await change(thread('t1', { is_unread: false }))
    await settle(1000)
    expect((lists.card as unknown as { refreshKey: number }).refreshKey).toBe(before)
    await change(thread('t2'))
    await settle(1000)
    expect((lists.card as unknown as { refreshKey: number }).refreshKey).toBe(before + 1)
    // Archived elsewhere: it leaves the list as it leaves the number.
    await change(thread('t1', { folder: 'archive' }))
    await settle(1000)
    expect((lists.card as unknown as { refreshKey: number }).refreshKey).toBe(before + 2)
  })

  it('opening unread mail from another folder leaves the Inbox’s number alone', async () => {
    await open()
    act(() => lists.card?.onThreadSelect(thread('s1', { folder: 'spam' })))
    expect(number()).toBe('1')
    act(() => lists.card?.onThreadSelect(thread('t1')))
    expect(number()).toBe('0')
  })
})
