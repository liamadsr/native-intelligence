// @vitest-environment jsdom
import { setMainFilled } from '@/app/account/(dashboard)/side-panels/side-panel-store'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { applyAppLayout, getAppLayout, getChatSize, leaveFullChat, setChatSize, APP_LAYOUT_STORAGE_KEY, CHAT_HIDDEN_STORAGE_KEY, DEFAULT_APP_LAYOUT } from '../app-layout'
import { applyBackground, getStoredBackgroundId } from '../app-background'
import { frontCard, holdFrontCard, showChat } from '@/components/chat-cards/front-card'

vi.mock('@/lib/media-query', () => ({ mediaMatches: () => true, subscribeMedia: () => () => {} }))

function openPage() {
  const page = { close: vi.fn() }
  const release = holdFrontCard({ id: 'tasks', spec: { kind: 'page', title: 'Tasks' } as never, close: page.close })
  return { ...page, release }
}

describe('the app layout', () => {
  beforeEach(() => {
    window.localStorage.clear()
    applyAppLayout('floating')
  })

  it('stores either pick, so nothing stored is nobody’s choice', () => {
    expect(DEFAULT_APP_LAYOUT).toBe('wide')
    expect(window.localStorage.getItem(APP_LAYOUT_STORAGE_KEY)).toBe('floating')
    applyAppLayout('wide')
    expect(getAppLayout()).toBe('wide')
    expect(window.localStorage.getItem(APP_LAYOUT_STORAGE_KEY)).toBe('wide')
  })

  it('keeps a background per layout: the sky floating, plain full width until picked', () => {
    expect(getStoredBackgroundId()).toBe('sky')
    applyAppLayout('wide')
    expect(getStoredBackgroundId()).toBe('none')
    applyBackground('sky')
    expect(getStoredBackgroundId()).toBe('sky')
    applyBackground('none')
    applyAppLayout('floating')
    expect(getStoredBackgroundId()).toBe('sky')
  })

  it('full width keeps the background picked before it was the default, until it has one of its own', () => {
    applyBackground('custom')
    applyAppLayout('wide')
    expect(getStoredBackgroundId()).toBe('custom')
    applyBackground('none')
    expect(getStoredBackgroundId()).toBe('none')
    applyAppLayout('floating')
    expect(getStoredBackgroundId()).toBe('custom')
  })

  it('goes back from full to the side', () => {
    applyAppLayout('wide')
    setChatSize('full')
    leaveFullChat()
    expect(getChatSize()).toBe('side')
  })

  it('floating, a message puts the page away', () => {
    const page = openPage()
    showChat()
    expect(page.close).toHaveBeenCalled()
    page.release()
  })

  it('full width, a message keeps the page beside the chat', () => {
    applyAppLayout('wide')
    const page = openPage()
    showChat()
    expect(page.close).not.toHaveBeenCalled()
    expect(frontCard()?.id).toBe('tasks')
    expect(getChatSize()).toBe('side')
    page.release()
  })

  it('keeps the chat hidden on this device until it is shown', () => {
    applyAppLayout('wide')
    setChatSize('hidden')
    expect(window.localStorage.getItem(CHAT_HIDDEN_STORAGE_KEY)).toBe('1')
    // The window opened again, and a page opened in it.
    document.documentElement.removeAttribute('data-chat-size')
    applyAppLayout('wide')
    const page = openPage()
    expect(getChatSize()).toBe('hidden')
    page.release()
    setChatSize('side')
    expect(window.localStorage.getItem(CHAT_HIDDEN_STORAGE_KEY)).toBeNull()
  })

  it('full screen is never remembered', () => {
    applyAppLayout('wide')
    setChatSize('full')
    expect(window.localStorage.getItem(CHAT_HIDDEN_STORAGE_KEY)).toBeNull()
    applyAppLayout('wide')
    expect(getChatSize()).toBe('side')
  })

  it('a message brings the hidden chat back beside the page', () => {
    applyAppLayout('wide')
    setChatSize('hidden')
    const page = openPage()
    setMainFilled(true)
    showChat()
    setMainFilled(false)
    expect(getChatSize()).toBe('side')
    expect(page.close).not.toHaveBeenCalled()
    page.release()
  })

  it('a page opened while the chat is full screen comes on screen', () => {
    applyAppLayout('wide')
    setChatSize('full')
    const page = openPage()
    expect(getChatSize()).toBe('side')
    page.release()
  })
})
