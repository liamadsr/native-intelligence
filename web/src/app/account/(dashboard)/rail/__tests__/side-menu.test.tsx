// @vitest-environment jsdom
/**
 * The wide layout's side menu (../app-rail.tsx with ../../page-panel): a
 * section opens and closes by its own row and by nothing else, its list
 * mounted all along; what the keys do; which row is the current page; what is
 * kept on the device. Its motion is CSS (styles/app-layout-wide.css) and is
 * checked in a browser. Fixtures are made up.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createRoot, type Root } from 'react-dom/client'
import { act } from 'react'
import { getEdition } from '@/lib/editions/manifest'
import { OPEN_CARD_EVENT, type OpenCardRequest } from '@/lib/chat-cards/open-card'
import { closeFrontCards, holdFrontCard } from '@/components/chat-cards/front-card'
import { __resetTeamChatCardsForTests } from '@/components/chat-cards/team-chat-card-controls'
import { __resetMailCardsForTests, publishMailCard } from '@/components/chat-cards/mail-card-controls'
import { __resetRailPrefsForTests } from '@/lib/rail-prefs-store'
import { resetInflightGets } from '@/lib/email/inflight-get'
import { __resetSelectedPlaceForTests, selectedPlace } from '../selected-place'
import { GROUP_LAST_PAGE_KEY, __resetPageGroupsForTests } from '../page-groups'
import { OPEN_SECTIONS_KEY, isSectionOpen, __resetOpenSectionsForTests } from '../open-sections'
import { resetSidePanelStore } from '../../side-panels/side-panel-store'
import { beginPersistedTabStateWipe } from '../../main-chat/state-wipe'

;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const workspace = vi.hoisted(() => ({ id: 'ws-1' }))
vi.mock('@/lib/supabase/client', () => {
  const channel = { on: () => channel, subscribe: () => channel }
  return { createClient: () => ({ channel: () => channel, removeChannel: () => {} }) }
})
vi.mock('@/components/account-filter-dropdown', () => ({ useConnectedAccounts: () => [] }))
vi.mock('@/lib/labels/use-scoped-labels', () => ({ useScopedLabels: () => ({ labels: [], grouped: [], loading: false }) }))
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }), usePathname: () => '/account' }))
vi.mock('@/app/account/workspace-switcher', () => ({
  useWorkspaceEdition: () => getEdition('full'),
  useIsWorkspaceGuest: () => false,
  useWorkspaceId: () => workspace.id,
  WorkspaceSwitcher: () => null,
}))

import { AppRail } from '../app-rail'
import { PagePanelHost } from '../../page-panel/page-panel'

const CHANNELS = {
  channels: [
    { id: 'c-general', kind: 'channel', name: 'general', team_id: null, dm_member_id: null, unread: 3, mentions: 0, notify: 'all', last_message_at: '2026-12-01T10:00:00Z' },
    { id: 'dm-rosa', kind: 'dm', name: null, team_id: null, dm_member_id: 'm-rosa', unread: 1, mentions: 1, notify: 'all', last_message_at: '2026-12-01T09:00:00Z' },
  ],
  threads: [{ root_id: 'r1', channel_id: 'c-general', unread: 2, mentions: 0 }],
  memberId: 'm-me',
  support: null,
}
const answers = (url: string): unknown =>
  url.includes('/team-chat/channels') ? CHANNELS
  : url.includes('/workspace/members') ? { members: [{ id: 'm-rosa', display_name: 'Rosa Lind' }] }
  : url.includes('/email/counts') ? { inbox_unread: 5 }
  : {}

let container: HTMLDivElement
let root: Root
let asked: OpenCardRequest[] = []

/** The main chat's part: the card asked for comes in front, the same page the same card. */
const chat = (e: Event) => {
  const request = (e as CustomEvent<OpenCardRequest>).detail
  asked.push(request)
  closeFrontCards()
  const id = `card-${JSON.stringify(request.spec)}`
  const release = holdFrontCard({ id, spec: request.spec, close: () => release() })
}

/** Past the frame a page waits for (lib/chat-cards/page-steps.ts), and what it reads. */
const flush = async () => {
  await act(async () => new Promise((r) => setTimeout(r, 30)))
  for (let i = 0; i < 4; i++) await act(async () => {})
}

beforeEach(async () => {
  localStorage.clear()
  workspace.id = 'ws-1'
  __resetRailPrefsForTests()
  __resetSelectedPlaceForTests()
  __resetPageGroupsForTests()
  __resetOpenSectionsForTests()
  __resetTeamChatCardsForTests()
  __resetMailCardsForTests()
  resetInflightGets()
  resetSidePanelStore()
  asked = []
  vi.stubGlobal('fetch', vi.fn(async (url: unknown) => new Response(JSON.stringify(answers(String(url))), { status: 200 })))
  document.documentElement.setAttribute('data-app-layout', 'wide')
  window.addEventListener(OPEN_CARD_EVENT, chat)
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
})
afterEach(async () => {
  await act(async () => {
    closeFrontCards()
    root.unmount()
  })
  container.remove()
  window.removeEventListener(OPEN_CARD_EVENT, chat)
  document.documentElement.removeAttribute('data-app-layout')
  vi.unstubAllGlobals()
})

async function show() {
  await act(async () =>
    root.render(
      <>
        <AppRail />
        <PagePanelHost mode="room" />
      </>,
    ),
  )
  await flush()
}
const name = (id: string) => container.querySelector<HTMLButtonElement>(`[data-app-rail-item="${id}"]`)!
const list = (id: string) => document.getElementById(`ni-section-${id}`)!
const isOpen = (id: string) => {
  const open = name(id).getAttribute('aria-expanded') === 'true'
  // The row, its list and the tab order always agree.
  expect(list(id).closest('[data-nav-fold]')!.hasAttribute('inert')).toBe(!open)
  return open
}
const openOnes = () => [...container.querySelectorAll<HTMLElement>('[data-app-rail-page][aria-expanded]')].filter((el) => isOpen(el.dataset.appRailItem!)).map((el) => el.dataset.appRailItem)
const press = async (el: HTMLElement) => {
  act(() => {
    el.dispatchEvent(new Event('pointerdown', { bubbles: true }))
    el.click()
  })
  await flush()
}
const key = async (k: string) => {
  act(() => void document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true })))
  await flush()
}
/** What is said to be the current page: a closed list says nothing. */
const current = () => [...container.querySelectorAll('[aria-current]')].filter((el) => !el.closest('[inert]')).map((el) => [el.getAttribute('aria-current'), el.getAttribute('title') ?? (el as HTMLElement).dataset.appRailItem])

describe('the side menu', () => {
  it('starts with every section closed, its list drawn all the same', async () => {
    await show()
    expect(openOnes()).toEqual([])
    expect(list('drive').querySelectorAll('[data-page-group-row]').length).toBeGreaterThan(3)
    expect(list('mail').querySelector('[data-mail-row]')).not.toBeNull()
    expect(asked).toEqual([])
  })

  it('a press on a closed section opens it and goes to its page; on an open one it is put away, the page staying', async () => {
    await show()
    await press(name('drive'))
    expect(openOnes()).toEqual(['drive'])
    expect(selectedPlace()).toBe('drive')
    expect(asked).toHaveLength(1)
    await press(name('drive'))
    expect(openOnes()).toEqual([])
    expect(selectedPlace()).toBe('drive')
    // Open it again on one of its own pages: nothing to go to.
    await press(name('drive'))
    expect(openOnes()).toEqual(['drive'])
    expect(asked).toHaveLength(1)
  })

  it('goes to the page last used in the section', async () => {
    localStorage.setItem(GROUP_LAST_PAGE_KEY, JSON.stringify({ contacts: 'deals' }))
    await show()
    await press(name('contacts'))
    expect(current()).toEqual([['page', 'Deals']])
  })

  it('has the list open before the page is asked for', async () => {
    await show()
    let openThen: boolean | null = null
    const look = () => (openThen = isSectionOpen('mail'))
    window.addEventListener(OPEN_CARD_EVENT, look, { capture: true })
    await press(name('mail'))
    window.removeEventListener(OPEN_CARD_EVENT, look, { capture: true })
    expect(openThen).toBe(true)
  })

  it('nothing else opens or closes one: another section, Home, a page opened from elsewhere', async () => {
    await show()
    await press(name('drive'))
    await press(name('mail'))
    expect(openOnes()).toEqual(['drive', 'mail'])
    await press(name('home'))
    expect(selectedPlace()).toBe('home')
    expect(openOnes()).toEqual(['drive', 'mail'])
    await act(async () => {
      const spec = (await import('@/lib/chat-cards/page-menu')).CARD_PAGES.find((p) => p.slug === 'deals')!.spec(new Date())
      window.dispatchEvent(new CustomEvent(OPEN_CARD_EVENT, { detail: { spec, from: 'search' } }))
    })
    await flush()
    expect(selectedPlace()).toBe('contacts')
    expect(openOnes()).toEqual(['drive', 'mail'])
  })

  it('says the current page on its own row, or on its section’s while that is closed; never in another list', async () => {
    await show()
    await press(name('drive'))
    await press(name('mail'))
    expect(current()).toEqual([['page', 'Inbox']])
    await press(name('mail'))
    expect(current()).toEqual([['page', 'mail']])
    expect(name('mail').hasAttribute('data-current')).toBe(true)
    expect(name('drive').hasAttribute('data-current')).toBe(false)
  })

  it('names what it controls, and keeps Show and Hide out of the words read out', async () => {
    await show()
    const mail = name('mail')
    expect(mail.getAttribute('aria-controls')).toBe('ni-section-mail')
    expect(list('mail').getAttribute('role')).toBe('group')
    expect(list('mail').getAttribute('aria-label')).toBe('Mail')
    expect(mail.querySelector('[data-nav-word]')!.getAttribute('aria-hidden')).toBe('true')
    expect(mail.textContent).toBe('Mail')
    // A page with no list of its own just opens.
    expect(name('reviews').hasAttribute('aria-expanded')).toBe(false)
    expect(name('reviews').querySelector('[data-nav-word]')).toBeNull()
  })

  it('Right opens without leaving the page, then goes in; Left comes back, then puts it away', async () => {
    await show()
    name('drive').focus()
    await key('ArrowRight')
    expect(openOnes()).toEqual(['drive'])
    expect(asked).toEqual([])
    expect(document.activeElement).toBe(name('drive'))
    await key('ArrowRight')
    expect(document.activeElement).toBe(list('drive').querySelector('[data-page-group-row]'))
    await key('ArrowLeft')
    expect(document.activeElement).toBe(name('drive'))
    expect(openOnes()).toEqual(['drive'])
    await key('ArrowLeft')
    expect(openOnes()).toEqual([])
  })

  it('keeps the focus on the name pressed with a key, until it leaves it', async () => {
    await show()
    name('drive').focus()
    await press(name('drive'))
    expect(name('drive').hasAttribute('data-keep-focus')).toBe(true)
    act(() => name('mail').focus())
    expect(name('drive').hasAttribute('data-keep-focus')).toBe(false)
  })

  it('a row pressed in an open section opens its page first, then moves it there', async () => {
    await show()
    name('mail').focus()
    await key('ArrowRight')
    await press(list('mail').querySelector<HTMLElement>('[data-mail-row="folder:drafts"]')!)
    expect(selectedPlace()).toBe('mail')
    const moved: string[] = []
    const say = (cardId: string) =>
      act(() => publishMailCard({ cardId, folder: 'inbox', accounts: null, labelId: null, counts: {}, setFolder: (f) => moved.push(f), setAccounts: () => {}, setLabel: () => {}, show: () => moved.push('show') }))
    // Another Mail card says something first: not the one it opened.
    say('card-other')
    await flush()
    expect(moved).toEqual([])
    say(`card-${JSON.stringify(asked[0].spec)}`)
    await flush()
    expect(moved).toEqual(['drafts'])
  })

  it('a conversation pressed from another page opens Team chat on it', async () => {
    await show()
    name('team-chat').focus()
    await key('ArrowRight')
    await press(list('team-chat').querySelector<HTMLElement>('[data-team-chat-panel-row="dm-rosa"]')!)
    expect(asked).toHaveLength(1)
    expect(asked[0]).toMatchObject({ spec: { kind: 'team_chat' }, seed: { at: { type: 'team_chat_channel', id: 'dm-rosa' } } })
    expect(selectedPlace()).toBe('team-chat')
  })

  it('counts Mail and Team chat while neither page is open', async () => {
    await show()
    expect(list('mail').querySelector('[data-mail-count]')!.textContent).toBe('5, 5 unread')
    const row = (id: string) => list('team-chat').querySelector(`[data-team-chat-panel-row="${id}"]`)!
    // Its own three, and two in a thread.
    expect(row('c-general').querySelector('[data-team-chat-count]')!.textContent).toBe('5, 5 unread')
    expect(row('dm-rosa').textContent).toBe('RLRosa Lind@1')
  })

  it('keeps what is open on the device, beside the page last used', async () => {
    await show()
    await press(name('drive'))
    await press(name('calendar'))
    expect(JSON.parse(localStorage.getItem(OPEN_SECTIONS_KEY)!)).toEqual(['drive', 'calendar'])
    await act(async () => root.unmount())
    __resetOpenSectionsForTests()
    root = createRoot(container)
    await show()
    expect(openOnes()).toEqual(['drive', 'calendar'])
  })

  it.each(['{', '"drive"', '[1,null]'])('takes something unreadable as all closed: %s', async (saved) => {
    localStorage.setItem(OPEN_SECTIONS_KEY, saved)
    await show()
    expect(openOnes()).toEqual([])
  })

  it('a row pressed is forgotten once its page is left before it came', async () => {
    await show()
    name('mail').focus()
    await key('ArrowRight')
    await press(list('mail').querySelector<HTMLElement>('[data-mail-row="folder:drafts"]')!)
    await press(name('home'))
    act(() => closeFrontCards())
    await flush()
    await press(name('mail'))
    await press(name('mail'))
    const moved: string[] = []
    act(() => publishMailCard({ cardId: `card-${JSON.stringify(asked.at(-1)!.spec)}`, folder: 'inbox', accounts: null, labelId: null, counts: {}, setFolder: (f) => moved.push(f), setAccounts: () => {}, setLabel: () => {}, show: () => {} }))
    await flush()
    expect(selectedPlace()).toBe('mail')
    expect(moved).toEqual([])
  })

  it('counts another workspace’s mail afresh', async () => {
    await show()
    expect(list('mail').querySelector('[data-mail-count]')!.textContent).toBe('5, 5 unread')
    let answer = (_: Response) => {}
    vi.stubGlobal('fetch', vi.fn(async (url: unknown) => (String(url).includes('/email/counts') ? new Promise<Response>((r) => (answer = r)) : new Response('{}', { status: 200 }))))
    resetInflightGets()
    workspace.id = 'ws-2'
    await show()
    expect(list('mail').querySelector('[data-mail-count]')).toBeNull()
    await act(async () => answer(new Response(JSON.stringify({ inbox_unread: 1 }), { status: 200 })))
    await flush()
    expect(list('mail').querySelector('[data-mail-count]')!.textContent).toBe('1, 1 unread')
  })

  // Last: a wipe holds for the rest of the page's life.
  it('signing out clears both, and nothing is written after it', async () => {
    await show()
    await press(name('drive'))
    act(() => beginPersistedTabStateWipe())
    expect(localStorage.getItem(OPEN_SECTIONS_KEY)).toBeNull()
    expect(localStorage.getItem(GROUP_LAST_PAGE_KEY)).toBeNull()
    expect(openOnes()).toEqual([])
    await press(name('mail'))
    expect(localStorage.getItem(OPEN_SECTIONS_KEY)).toBeNull()
  })
})
