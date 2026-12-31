// @vitest-environment jsdom
/**
 * Inbox's panel beside the rail (../inbox-panel.tsx; Liam, 11-23, Inbox
 * "Like Home"; docs/plans/hub-panels.md): registered for `inbox`, a hub's
 * panel (it wears HUB_PLACE_ATTR), its filter and the inbox's one list (the
 * store the card reads too), its keys, and what it opens just that item:
 * the Inbox card brought in front for a conversation or a mail thread, the
 * row lit, J / K flipping it. Fixtures are made up.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createRoot, type Root } from 'react-dom/client'
import { act, useSyncExternalStore } from 'react'

;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true

vi.mock('@/lib/toast', () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }) }))
vi.mock('@/components/desktop-titlebar', () => ({ useHasTrafficLights: () => false, useIsDesktop: () => false }))
vi.mock('@/app/account/(dashboard)/views/team-chat-view', () => ({ TeamChatView: () => null }))
const mailCard = vi.hoisted(() => ({ current: null as { onArchive?: (threadId: string) => void; onTakeOut?: (threadId: string, accountId: string | null) => () => void } | null }))
vi.mock('@/components/email/email-layout', () => ({
  EmailLayout: ({ card }: { card: { onArchive?: (threadId: string) => void; onTakeOut?: (threadId: string, accountId: string | null) => () => void } }) => {
    mailCard.current = card
    return null
  },
}))
const forYou = vi.hoisted(() => ({ entries: [] as unknown[] }))
vi.mock('../../chat/for-you-column', async () => {
  const { forYouDoubles, NO_DOUBLES } = await import('@/lib/inbox/for-you-doubles')
  let last: { of: unknown[]; is: unknown } | null = null
  return {
    useForYouEntries: () => forYou.entries,
    useForYouDoubles: (on: boolean) => {
      if (!on) return NO_DOUBLES
      if (last?.of !== forYou.entries) last = { of: forYou.entries, is: forYouDoubles(forYou.entries as never) }
      return last.is
    },
  }
})
const SHARED = vi.hoisted(() => ({ work: { rows: [] }, attention: { items: [] }, counts: new Map() }))
vi.mock('@/components/work/agent-work-provider', () => ({ useOptionalAgentWorkShared: () => SHARED, useOptionalAgentWork: () => null }))
// The group's own tests are its (components/attention): here, what it is given.
vi.mock('@/components/attention/for-you-group', () => ({
  ForYouGroup: ({ entries, all }: { entries: Array<{ id: string }>; all?: boolean }) => <div data-group={all ? 'all' : 'top'}>{entries.map((e) => e.id).join()}</div>,
  GroupHeading: ({ children }: { children: string }) => <h3 data-incoming-heading="">{children}</h3>,
}))
vi.mock('../../side-panels/side-panels', async () => {
  const store = await import('../../side-panels/side-panel-store')
  return {
    PANEL_TOP: '6px',
    SLIDE_CLASS: 'transition-[translate,visibility]',
    SLIDE_STYLE: {},
    useComposerReserve: () => 0,
    useSidePanelState: () => useSyncExternalStore(store.subscribeSidePanels, store.getSidePanelState, store.getServerSidePanelState),
  }
})

import { PAGE_PANELS } from '../page-panel'
import { InboxPanel } from '../inbox-panel'
import { HOME_SIDE_KEY, __resetHomeSideForTests, homeSide, setHomeSide } from '../home-side'
import { HUB_PLACE_ATTR } from '../../rail/selected-place'
import { __resetInboxStoreForTests, inboxState, setInboxFilter } from '@/components/inbox/inbox-store'
import { OPEN_CARD_EVENT } from '@/lib/chat-cards/open-card'

const at = new Date().toISOString()
const item = (key: string, over: Record<string, unknown> = {}) => ({
  key,
  source: 'notification',
  category: 'messages',
  at,
  title: `Item ${key}`,
  body: null,
  unread: true,
  count: 1,
  notificationIds: [`n-${key}`],
  actor: null,
  open: { kind: 'team_chat', channelId: 'ch1', messageId: `m-${key}`, threadRootId: null },
  type: 'team_chat_message',
  ...over,
})
const MAIL = item('mail:t1', { source: 'mail', category: 'mail', title: 'Fern Example', open: { kind: 'mail', threadIndexId: 't1', providerThreadId: 'pt1', accountId: null }, notificationIds: [], type: 'mail' })
const DATA = { items: [item('a'), item('b'), MAIL], held: [], mail: [] }

let container: HTMLDivElement
let root: Root
let fetchMock: ReturnType<typeof vi.fn>
const opened: unknown[] = []
const onOpen = (e: Event) => opened.push((e as CustomEvent).detail)

beforeEach(() => {
  forYou.entries = []
  __resetInboxStoreForTests()
  __resetHomeSideForTests()
  window.localStorage.clear()
  opened.length = 0
  window.addEventListener(OPEN_CARD_EVENT, onOpen)
  // Each route's own answer: the list, a done's count of notifications archived (inbox-store.ts reads it), a hold's ok.
  fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    const u = String(url)
    if (u.includes('/notifications')) return new Response(JSON.stringify({ updated: (JSON.parse(String(init?.body ?? '{}')).ids ?? []).length }), { status: 200 })
    return new Response(JSON.stringify(u.includes('/hold') ? { ok: true } : DATA), { status: 200 })
  })
  vi.stubGlobal('fetch', fetchMock)
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
})
afterEach(() => {
  act(() => root.unmount())
  container.remove()
  window.removeEventListener(OPEN_CARD_EVENT, onOpen)
  vi.unstubAllGlobals()
})

async function render(front: unknown = null) {
  const onContent = vi.fn()
  await act(async () => root.render(<InboxPanel active mode="room" front={front as never} onContent={onContent} />))
  await act(async () => {})
  return onContent
}
const panel = () => container.querySelector<HTMLElement>('[data-page-panel="home"]')!
const rows = () => Array.from(container.querySelectorAll<HTMLElement>('[data-inbox-row]'))
const key = async (target: HTMLElement, k: string) => {
  const ev = new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true })
  await act(async () => void target.dispatchEvent(ev))
  return ev
}

describe('Inbox’s panel', () => {
  it('is Home’s Inbox side (Liam, 11-24), a hub’s panel: its filter and the one list, something to show from its first commit', async () => {
    expect((PAGE_PANELS as Record<string, unknown>).inbox).toBeUndefined()
    const onContent = await render()
    expect(onContent).toHaveBeenCalledWith('home', true)
    expect(panel().getAttribute(HUB_PLACE_ATTR)).toBe('home')
    expect(panel().getAttribute('aria-label')).toBe('Incoming')
    // One filter, Recent's kind (Liam, 11-24): a button, no row of pills.
    expect(container.querySelector('[data-inbox-filter]')).not.toBeNull()
    expect(container.querySelector('[role="tablist"]')).toBeNull()
    expect(rows().map((r) => r.getAttribute('data-inbox-row'))).toEqual(['a', 'b', 'mail:t1'])
    // The filter narrows the one list.
    act(() => setInboxFilter({ status: 'all', kinds: ['mail'] }))
    expect(rows().map((r) => r.getAttribute('data-inbox-row'))).toEqual(['mail:t1'])
  })

  it('in the wide layout’s column its filters are a row of words, Read and Held for later last; an empty one says so', async () => {
    await act(async () => root.render(<InboxPanel active line mode="room" front={null} onContent={() => {}} />))
    await act(async () => {})
    const pills = () => [...container.querySelectorAll<HTMLButtonElement>('[data-filter-option]')]
    const pressed = () => pills().filter((p) => p.getAttribute('aria-pressed') === 'true').map((p) => p.dataset.filterOption)
    const press = (k: string) => act(() => pills().find((p) => p.dataset.filterOption === k)!.click())
    expect(container.querySelector('[data-inbox-filter]')).toBeNull()
    const order = pills().map((p) => p.dataset.filterOption)
    expect(order.slice(0, 3)).toEqual(['all', 'for-you', 'unread'])
    expect(order.slice(-2)).toEqual(['read', 'held'])
    expect(order).toContain('mail')
    expect(pressed()).toEqual(['all'])
    press('mail')
    expect(pressed()).toEqual(['mail'])
    expect(rows().map((r) => r.getAttribute('data-inbox-row'))).toEqual(['mail:t1'])
    press('held')
    expect(pressed()).toEqual(['mail', 'held'])
    const none = container.querySelector<HTMLElement>('[data-filter-empty]')!
    expect(none.textContent).toContain('“Mail” and “Held for later”')
    act(() => none.querySelector('button')!.click())
    expect(pressed()).toEqual(['all'])
  })

  it('in the wide layout’s column For you stands on top, with All and Unread; a filter of its own; nothing twice', async () => {
    const needs = item('w', { category: 'agents', type: 'work_needs_you', row: { target_type: 'work_item', target_id: 'w1' }, open: { kind: 'none' } })
    fetchMock.mockImplementation(async () => new Response(JSON.stringify({ ...DATA, items: [...DATA.items, needs] }), { status: 200 }))
    forYou.entries = [
      { kind: 'review', id: 'w1', at, row: { id: 'w1' }, source: {} },
      { kind: 'draft', id: 'd1', at, draft: { provider_thread_id: 'pt1' }, source: {} },
    ]
    const show = async () => act(async () => root.render(<InboxPanel active line mode="room" front={null} onContent={() => {}} />))
    await show()
    await act(async () => {})
    const group = () => container.querySelector<HTMLElement>('[data-group]')
    const press = (k: string) => act(() => container.querySelector<HTMLButtonElement>(`[data-filter-option="${k}"]`)!.click())
    const keys = () => rows().map((r) => r.getAttribute('data-inbox-row'))
    expect([group()?.dataset.group, group()?.textContent]).toEqual(['top', 'w1,d1'])
    expect(container.querySelector('[data-incoming-heading]')?.textContent).toBe('Everything else')
    // The work's notice and the drafted thread are in For you.
    expect(keys()).toEqual(['a', 'b'])
    press('unread')
    expect(group()?.dataset.group).toBe('top')
    press('messages')
    expect(group()).toBeNull()
    press('all')
    press('for-you')
    expect([group()?.dataset.group, rows().length]).toEqual(['all', 0])
    // Settled: what still needs the person is back by itself; the filter says it has nothing.
    forYou.entries = []
    await show()
    expect(container.querySelector('[data-for-you-empty]')?.textContent).toContain('Nothing for you right now.')
    press('all')
    expect(group()).toBeNull()
    expect(container.querySelector('[data-incoming-heading]')).toBeNull()
    expect(keys()).toEqual(['a', 'b', 'mail:t1', 'w'])
  })

  it('S goes to Home’s Recent side (home-side.ts), kept on this device; off its side it draws nothing', async () => {
    setHomeSide('inbox')
    await render()
    const list = container.querySelector<HTMLElement>('[data-inbox-list="panel"]')!
    expect((await key(list, 's')).defaultPrevented).toBe(true)
    expect(homeSide()).toBe('recent')
    expect(window.localStorage.getItem(HOME_SIDE_KEY)).toBe('recent')
    await act(async () => root.render(<InboxPanel active mode="room" front={null} onContent={() => {}} shown={false} />))
    expect(container.querySelector('[data-page-panel]')).toBeNull()
  })

  it('opens a mail thread just beside it: the Inbox card brought in front, never the Mail page; the row lit', async () => {
    await render()
    await act(async () => rows()[2].click())
    expect(inboxState().openKey).toBe('mail:t1')
    expect(rows()[2].getAttribute('aria-current')).toBe('true')
    // The Inbox page's card, not a mail card.
    expect(opened).toHaveLength(1)
    expect((opened[0] as { spec: { kind: string }; flip?: boolean }).spec.kind).toBe('inbox')
    expect((opened[0] as { flip?: boolean }).flip).toBe(true)
  })

  it('with the Inbox card in front already, opens in its pane and asks for no card', async () => {
    const { CARD_PAGES } = await import('@/lib/chat-cards/page-menu')
    await render({ id: 'in1', spec: CARD_PAGES.find((p) => p.slug === 'inbox')!.spec(new Date()), close: () => {} })
    await act(async () => rows()[0].click())
    expect(inboxState().openKey).toBe('a')
    expect(opened).toHaveLength(0)
  })

  it('flips with J / K while an item is open, and E / H act on the row', async () => {
    await render({ id: 'in1', spec: { kind: 'inbox', title: 'Inbox' }, close: () => {} })
    const list = container.querySelector<HTMLElement>('[data-inbox-list="panel"]')!
    // Nothing open: J only moves.
    expect((await key(list, 'j')).defaultPrevented).toBe(true)
    expect(inboxState().cursor).toBe(1)
    expect(inboxState().openKey).toBeNull()
    await key(list, 'Enter')
    expect(inboxState().openKey).toBe('b')
    // Open: J flips to the next, K back.
    await key(list, 'j')
    expect(inboxState().openKey).toBe('mail:t1')
    await key(list, 'k')
    expect(inboxState().openKey).toBe('b')
    // E: done (the item's notifications), off the list.
    await key(list, 'e')
    const posts = fetchMock.mock.calls.filter(([, init]) => (init as RequestInit | undefined)?.method === 'POST').map(([url, init]) => [url, JSON.parse(String((init as RequestInit).body))])
    expect(posts).toContainEqual(['/api/account/inbox/notifications', { action: 'done', ids: ['n-b'] }])
    expect(rows().map((r) => r.getAttribute('data-inbox-row'))).not.toContain('b')
    // H: hold until tomorrow.
    await key(list, 'h')
    const holds = fetchMock.mock.calls.filter(([url]) => url === '/api/account/inbox/hold')
    expect(holds).toHaveLength(1)
  })

  describe('Done on the open item opens the next one (Liam, 12-28: "it goes to a blank screen. It should go to the next one")', () => {
    const FRONT = { id: 'in1', spec: { kind: 'inbox', title: 'Inbox' }, close: () => {} }
    const mail = (n: number) => item(`mail:t${n}`, { source: 'mail', category: 'mail', open: { kind: 'mail', threadIndexId: `t${n}`, providerThreadId: `pt${n}`, accountId: null }, notificationIds: [], type: 'mail' })
    // A meeting's reminder: it opens a card of its own, not beside the list.
    const reminder = item('r', { category: 'other', type: 'reminder', open: { kind: 'none' } })
    const list = () => container.querySelector<HTMLElement>('[data-inbox-list="panel"]')!
    const row = (k: string) => container.querySelector<HTMLElement>(`[data-inbox-row="${k}"]`)!
    const check = (k: string) => act(async () => row(k).querySelector<HTMLButtonElement>('[data-inbox-done]')!.click())
    const show = async (items: unknown[], front: unknown = FRONT) => {
      fetchMock.mockImplementation(async (url: string) =>
        String(url).includes('/triage') ? new Response(JSON.stringify({ threads: [{ status: 'changed' }] }), { status: 200 }) : new Response(JSON.stringify({ items, held: [], mail: [], updated: 1 }), { status: 200 }),
      )
      await render(front)
    }

    it('one after another with its check, the row lit and the focus in the list; the last one leaves nothing open', async () => {
      await show([mail(1), mail(2), mail(3)])
      await act(async () => row('mail:t1').click())
      await check('mail:t1')
      expect(inboxState().openKey).toBe('mail:t2')
      expect(row('mail:t2').getAttribute('aria-current')).toBe('true')
      expect(document.activeElement).toBe(list())
      await check('mail:t2')
      expect(inboxState().openKey).toBe('mail:t3')
      await check('mail:t3')
      expect(inboxState().openKey).toBeNull()
      expect(rows()).toHaveLength(0)
    })

    it('one after another with E', async () => {
      await show([mail(1), mail(2), mail(3)])
      await act(async () => row('mail:t2').click())
      await key(list(), 'e')
      expect([inboxState().openKey, inboxState().cursor]).toEqual(['mail:t3', 1])
      // The last row: the one above it.
      await key(list(), 'e')
      expect([inboxState().openKey, inboxState().cursor]).toEqual(['mail:t1', 0])
    })

    it('passes over what opens a card of its own, which stays in the list', async () => {
      await show([mail(1), reminder, mail(2)])
      await act(async () => row('mail:t1').click())
      await key(list(), 'e')
      expect([inboxState().openKey, inboxState().cursor]).toEqual(['mail:t2', 1])
      await key(list(), 'e')
      expect(inboxState().openKey).toBeNull()
      expect(rows().map((r) => r.getAttribute('data-inbox-row'))).toEqual(['r'])
    })

    it('stays within the filter', async () => {
      await show([mail(1), item('a'), mail(2)])
      act(() => setInboxFilter({ status: 'all', kinds: ['mail'] }))
      await act(async () => row('mail:t1').click())
      await check('mail:t1')
      expect(inboxState().openKey).toBe('mail:t2')
    })

    it('another row done leaves the open one open', async () => {
      await show([mail(1), mail(2), mail(3)])
      await act(async () => row('mail:t2').click())
      await check('mail:t1')
      expect(inboxState().openKey).toBe('mail:t2')
    })

    it('H holds the open one for later and opens the next', async () => {
      await show([mail(1), mail(2)])
      await act(async () => row('mail:t1').click())
      await key(list(), 'h')
      expect(fetchMock.mock.calls.filter(([url]) => url === '/api/account/inbox/hold')).toHaveLength(1)
      expect(inboxState().openKey).toBe('mail:t2')
    })

    const threadOf = (key: string): string => {
      const open = inboxState().data!.items.find((i) => i.key === key)!.open
      return open.kind === 'mail' ? open.providerThreadId : ''
    }

    it('the open email’s own Archive is Done: archived once, with the next one opened', async () => {
      await show([mail(1), mail(2)])
      const { InboxView } = await import('@/components/inbox/inbox-view')
      await act(async () => root.render(<InboxView />))
      await act(async () => row('mail:t1').click())
      await act(async () => mailCard.current!.onArchive!(threadOf('mail:t1')))
      const posts = fetchMock.mock.calls.filter(([, init]) => (init as RequestInit | undefined)?.method === 'POST').map(([url]) => url)
      expect(posts).toEqual(['/api/account/email/threads/triage'])
      expect(inboxState().openKey).toBe('mail:t2')
    })

    it('taking the open email out of Incoming archives nothing, and opens the next one', async () => {
      await show([mail(1), mail(2)])
      const { InboxView } = await import('@/components/inbox/inbox-view')
      await act(async () => root.render(<InboxView />))
      await act(async () => row('mail:t1').click())
      const open = inboxState().data!.items[0].open
      await act(async () => void mailCard.current!.onTakeOut!(open.kind === 'mail' ? open.providerThreadId : '', null))
      expect(fetchMock.mock.calls.filter(([, init]) => (init as RequestInit | undefined)?.method === 'POST')).toEqual([])
      expect(inboxState().openKey).toBe('mail:t2')
      expect(inboxState().data!.items.map((i) => i.key)).toEqual(['mail:t2'])
    })

    it('Archive from an unsubscribe message, once the person moved on: that email alone goes, and the open one stays', async () => {
      await show([mail(1), mail(2)])
      const { InboxView } = await import('@/components/inbox/inbox-view')
      await act(async () => root.render(<InboxView />))
      await act(async () => row('mail:t1').click())
      const first = threadOf('mail:t1')
      await act(async () => row('mail:t2').click())
      await act(async () => mailCard.current!.onArchive!(first))
      const posts = fetchMock.mock.calls.filter(([, init]) => (init as RequestInit | undefined)?.method === 'POST')
      expect(posts.map(([url]) => url)).toEqual(['/api/account/email/threads/triage'])
      expect(JSON.parse(String((posts[0][1] as RequestInit).body)).thread_ids).toEqual([first])
      expect(inboxState().openKey).toBe('mail:t2')
      expect(inboxState().data!.items.map((i) => i.key)).toEqual(['mail:t2'])
    })

    it('with another page in front, opens (and reads) nothing unseen', async () => {
      await show([mail(1), item('a')], { id: 'c1', spec: { kind: 'calendar', title: 'Calendar' }, close: () => {} })
      await act(async () => row('mail:t1').click())
      await check('mail:t1')
      expect(inboxState().openKey).toBeNull()
      expect(inboxState().data!.items[0].unread).toBe(true)
    })
  })
})
