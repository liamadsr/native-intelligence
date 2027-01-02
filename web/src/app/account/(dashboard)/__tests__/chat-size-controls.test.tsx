// @vitest-environment jsdom
/** The header of the wide layout's right column: its tabs, the views' buttons and the one that hides it (../chat-size-controls.tsx). */
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { holdFrontCard, showChat } from '@/components/chat-cards/front-card'
import { applyAppLayout, getChatSize } from '@/lib/app-layout'
import { ChatSizeControls } from '../chat-size-controls'
import { __resetHomeSideForTests } from '../page-panel/home-side'
import { publishChatFeed, resetChatFeed } from '../side-panels/chat-feed'
import { STUDIO_TAB_PANEL_ID } from '../side-panels/side-panels'
import { closeStudioTab, getSidePanelState, openStudioTab, resetSidePanelStore, setMainFilled, setPanelChatKind, setSideColumn, shownView } from '../side-panels/side-panel-store'

vi.mock('@/lib/media-query', async (real) => ({ ...(await real<object>()), mediaMatches: () => true, subscribeMedia: () => () => {} }))
const inbox = vi.hoisted(() => ({ unread: false, forYou: 0 }))
vi.mock('../chat/for-you-column', async (real) => ({
  ...(await real<object>()),
  useForYouEntries: () => Array.from({ length: inbox.forYou }, (_, i) => ({ kind: 'review', row: { id: `w${i}` } })),
  useForYouDoubles: () => null,
}))
vi.mock('@/lib/bots/for-you-column', async (real) => ({ ...(await real<object>()), uniqueColumnEntries: (e: unknown[]) => e }))
vi.mock('@/components/inbox/inbox-store', async (real) => ({ ...(await real<object>()), useInboxUnread: () => inbox.unread }))
vi.mock('@/app/account/notification-context', () => ({ useNotifications: () => ({ notifications: [] }) }))

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const labels = () => [...document.querySelectorAll('button')].map((b) => b.getAttribute('aria-label') ?? b.textContent)
async function press(name: string) {
  await act(async () => {
    document.querySelectorAll('button')[labels().indexOf(name)].click()
  })
}
const tabs = () => [...document.querySelectorAll('[role="tab"]')].map((t) => `${t.getAttribute('aria-label') ?? t.textContent}${t.getAttribute('aria-selected') === 'true' ? '*' : ''}`)
const tools = () => [...document.querySelectorAll('[data-side-tools] button')].map((b) => b.getAttribute('aria-label'))
const focused = () => document.activeElement?.getAttribute('aria-label') ?? document.activeElement?.textContent
const reply = (busy: boolean, id: string) => act(async () => publishChatFeed({ plan: null, quick: null, conversationId: 'c', busy, reply: id }))

describe('the right column’s header', () => {
  let release: () => void
  let root: Root
  let host: HTMLElement
  beforeEach(async () => {
    window.localStorage.clear()
    __resetHomeSideForTests()
    inbox.unread = false
    inbox.forYou = 0
    applyAppLayout('wide')
    resetSidePanelStore()
    resetChatFeed()
    setSideColumn(true)
    setMainFilled(true)
    release = holdFrontCard({ id: 'tasks', spec: { kind: 'page', title: 'Tasks' } as never, close: vi.fn() })
    host = document.body.appendChild(document.createElement('div'))
    root = createRoot(host)
    await act(async () => root.render(<ChatSizeControls />))
  })
  afterEach(async () => {
    await act(async () => root.unmount())
    host.remove()
    release()
    applyAppLayout('floating')
  })

  it('beside a page: Chat, Recent, Incoming; on Home only the last two', async () => {
    expect(tabs()).toEqual(['Chat*', 'Recent', 'Incoming'])
    expect(tools()).toEqual(['Full screen chat', 'Properties', 'Hide panel'])
    await press('Incoming')
    expect(tabs()).toEqual(['Chat', 'Recent', 'Incoming*'])
    expect(tools()).toEqual(['Properties', 'Hide panel'])
    await act(async () => setMainFilled(false))
    expect(tabs()).toEqual(['Recent*', 'Incoming'])
  })

  it('the arrows go round the tabs, and take the focus along', async () => {
    const key = (k: string) => act(async () => void document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true })))
    document.querySelector<HTMLElement>('[role="tab"]')!.focus()
    await key('ArrowRight')
    expect([tabs()[1], focused()]).toEqual(['Recent*', 'Recent'])
    await key('ArrowLeft')
    await key('ArrowLeft')
    expect([tabs()[2], focused()]).toEqual(['Incoming*', 'Incoming'])
  })

  it('the properties take the column over: no tab is chosen, and off, the tab is back', async () => {
    await press('Recent')
    await press('Properties')
    expect(shownView(getSidePanelState())).toBe('panel')
    expect(tabs()).toEqual(['Chat', 'Recent', 'Incoming'])
    await press('Properties')
    expect(tabs()[1]).toBe('Recent*')
    await press('Properties')
    await press('Chat')
    expect([tabs()[0], shownView(getSidePanelState())]).toEqual(['Chat*', null])
  })

  it('hides for the same button that shows it, always last, with the focus still on it', async () => {
    const button = document.querySelector<HTMLElement>('[aria-label="Hide panel"]')!
    button.focus()
    await press('Hide panel')
    expect(getChatSize()).toBe('hidden')
    expect(tabs()).toEqual([])
    expect(tools().at(-1)).toBe('Show panel')
    expect(focused()).toBe('Show panel')
    await press('Show panel')
    expect(tabs()[0]).toBe('Chat*')
  })

  it('full screen and back, each press handing the focus to the button that undoes it', async () => {
    await press('Full screen chat')
    expect(focused()).toBe('Minimize chat')
    await press('Minimize chat')
    expect(getChatSize()).toBe('side')
    expect(focused()).toBe('Full screen chat')
  })

  it('Studio’s tab is last while Studio has something to show, and the arrows reach it', async () => {
    await act(async () => openStudioTab())
    expect(tabs()).toEqual(['Chat', 'Recent', 'Incoming', 'Studio*'])
    const studio = document.querySelector<HTMLElement>('[data-side-tab="studio"]')!
    expect(studio.getAttribute('aria-controls')).toBe(STUDIO_TAB_PANEL_ID)
    studio.focus()
    await act(async () => void studio.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true })))
    expect(tabs()).toEqual(['Chat*', 'Recent', 'Incoming', 'Studio'])
    await act(async () => closeStudioTab())
    expect(tabs()).toEqual(['Chat*', 'Recent', 'Incoming'])
  })

  it('a reply that comes while Studio’s tab shows gives Chat its blue dot, and the column stays', async () => {
    await reply(false, 'one')
    await act(async () => openStudioTab())
    await reply(true, 'one')
    await reply(false, 'two')
    expect(tabs()).toEqual(['Chat, new reply', 'Recent', 'Incoming', 'Studio*'])
    await press('Chat, new reply')
    expect(tabs()).toEqual(['Chat*', 'Recent', 'Incoming', 'Studio'])
  })

  it('a message brings the Chat tab', async () => {
    await press('Recent')
    await act(async () => showChat())
    expect(tabs()[0]).toBe('Chat*')
  })

  it('Incoming says when something in it is unread', async () => {
    inbox.unread = true
    await press('Recent')
    expect(tabs()[2]).toBe('Incoming, unread messages')
    expect(document.querySelectorAll('[data-side-tab-dot="blue"]')).toHaveLength(1)
  })

  it('Incoming counts what is for you, in place of the dot, and no button does', async () => {
    const count = () => document.querySelector('[data-side-tab="inbox"] [data-side-tab-count]')?.textContent
    inbox.unread = true
    inbox.forYou = 3
    await press('Recent')
    expect([tabs()[2], count()]).toEqual(['Incoming, 3 for you, unread messages', '3'])
    expect(document.querySelector('[data-side-tab-dot], [data-for-you-panel-toggle]')).toBeNull()
    inbox.unread = false
    inbox.forYou = 12
    await press('Chat')
    expect([tabs()[2], count()]).toEqual(['Incoming, 12 for you', '9+'])
    // The chat on Code: still there.
    await act(async () => setPanelChatKind('code'))
    expect(count()).toBe('9+')
  })

  it('hidden, a dot on the button says something waits, and its name what; it opens on the tab it had', async () => {
    const dot = () => document.querySelector('[data-side-column-dot]')
    await press('Recent')
    inbox.forYou = 3
    expect(dot()).toBeNull()
    await press('Hide panel')
    expect(tools().at(-1)).toBe('Show panel, 3 for you')
    expect(dot()).not.toBeNull()
    await press('Show panel, 3 for you')
    expect(dot()).toBeNull()
    expect(tabs()[1]).toBe('Recent*')
    inbox.forYou = 0
    await press('Hide panel')
    expect([tools().at(-1), dot()]).toEqual(['Show panel', null])
  })

  it('a reply that ends while another tab shows marks Chat, until it is looked at', async () => {
    await reply(false, 'one')
    await reply(true, 'two')
    await press('Recent')
    expect(tabs()[0]).toBe('Chat')
    await reply(false, 'two')
    expect(tabs()[0]).toBe('Chat, new reply')
    await press('Chat, new reply')
    expect(tabs()[0]).toBe('Chat*')
    await press('Recent')
    expect(tabs()[0]).toBe('Chat')
    // One that came with no reply running (the agent's own word).
    await reply(false, 'three')
    expect(tabs()[0]).toBe('Chat, new reply')
  })
})
