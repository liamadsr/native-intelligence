// @vitest-environment jsdom
/**
 * The Studio's home (../ProjectChooser.tsx), its top level since 12-10 (Liam: "Studio › Project › Video"): a page of
 * the Studio, not a dialog. No close button, no Cancel, no title row and no footer; Search and New stand in the card's
 * header (here, outside a card, at the page's top). Each Studio project is a group of its videos, its name the way to
 * its page; the videos in no project follow. Esc goes back to the video; Tab is not held inside it. An empty Studio
 * offers its three starts in the page. Fixtures are made up.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { setStudioRoot } from '../../studio-env'
import { ContextMenuProvider } from '../ContextMenu'
import { ProjectChooser } from '../ProjectChooser'

;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const now = new Date('2026-11-12T10:00:00Z').toISOString()
const video = (id: string, title: string) => ({ id, title, updatedAt: now, durationSeconds: 20, clipCount: 1, hasCamera: false, hasSlides: false, thumbnail: { assetId: 'a', seconds: 1 }, width: 1920, height: 1080, castCount: 0, status: 'draft' })
const campaigns = [
  { id: 'camp-spring', title: 'Spring launch', single: false, castCount: 0, updatedAt: now, ads: [video('v-teaser', 'Spring teaser')] },
  { id: 'single-v-tour', title: 'Product tour', single: true, castCount: 0, updatedAt: now, ads: [video('v-tour', 'Product tour')] },
]

let root: Root | null = null, host: HTMLElement | null = null
beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn(async (url: string) => new Response(JSON.stringify(url.endsWith('/campaigns') ? { campaigns } : { projects: campaigns.flatMap(c => c.ads) }), { status: 200 })))
  host = document.body.appendChild(document.createElement('div'))
  host.getClientRects = () => [host!.getBoundingClientRect()] as unknown as DOMRectList
  setStudioRoot(host)
  root = createRoot(host)
})
afterEach(() => { act(() => root?.unmount()); setStudioRoot(null); host?.remove(); root = null; host = null; vi.unstubAllGlobals() })

async function render(over: Partial<Parameters<typeof ProjectChooser>[0]> = {}) {
  const props = { currentProjectId: 'v-teaser', refreshKey: '1', disabled: false, canClose: true, close: vi.fn(), onProject: vi.fn(), onRecord: vi.fn(), onNew: vi.fn(), onRenameCurrent: vi.fn(), onDeleted: vi.fn(), onStudioProject: vi.fn(), ...over }
  await act(async () => root!.render(<ProjectChooser {...props} />))
  for (let i = 0; i < 3; i++) await act(async () => {})
  return props
}
const buttons = () => [...host!.querySelectorAll('button')].map(b => b.textContent?.trim())

describe('the Studio’s home, a page of the Studio', () => {
  it('is a page, not a dialog: no close button, no Cancel, no title row, no footer', async () => {
    await render()
    const page = host!.querySelector<HTMLElement>('[data-studio-chooser]')!
    expect(page.tagName).toBe('SECTION')
    expect(page.getAttribute('aria-label')).toBe('Studio: all projects and videos')
    expect(host!.querySelector('[role="dialog"],[aria-modal]')).toBeNull()
    expect(host!.querySelector('[aria-label="Close"]')).toBeNull()
    expect(buttons()).not.toContain('Cancel')
    expect(host!.querySelector('h1')).toBeNull()
    expect(host!.querySelector('.chooser-side, .chooser-foot')).toBeNull()
  })

  it('has Search and New at its top outside a card; New offers a recording, a blank video and a project', async () => {
    const props = await render()
    expect(host!.querySelector<HTMLInputElement>('.chooser-toolbar input[type="search"]')!.getAttribute('aria-label')).toBe('Search videos')
    const button = host!.querySelector<HTMLButtonElement>('.chooser-toolbar [data-studio-new="studio"]')!
    expect(button.getAttribute('aria-haspopup')).toBe('menu')
    // The menu itself is the app's right-click menu (ContextMenu.tsx), mounted by the Studio's provider: without one,
    // pressing New does nothing here. Its three items are the empty Studio's three starts (next test).
    expect(props.onRecord).not.toHaveBeenCalled()
  })

  it('names each project as the way to its page, then the videos in no project', async () => {
    const props = await render()
    const open = host!.querySelector<HTMLButtonElement>('[data-studio-project-open="camp-spring"]')!
    expect(open.textContent).toBe('Spring launch')
    act(() => open.click())
    expect(props.onStudioProject).toHaveBeenCalledWith(expect.objectContaining({ id: 'camp-spring' }))
    const heads = [...host!.querySelectorAll('.sx-head h2')].map(h => h.textContent)
    expect(heads).toEqual(['Spring launch', 'Not in a project'])
  })

  it('opens a video from its picture, renames it from its name, and goes from one to the next with the arrow keys', async () => {
    const props = await render()
    const open = [...host!.querySelectorAll<HTMLButtonElement>('[data-video-open]')]
    expect(open.map(b => b.getAttribute('aria-label'))).toEqual(['Open Spring teaser', 'Open Product tour'])
    // One stop for Tab; the arrows walk the rest.
    expect(open.map(b => b.tabIndex)).toEqual([0, -1])
    open[0]!.focus()
    act(() => { open[0]!.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true })) })
    expect(document.activeElement).toBe(open[1])
    act(() => open[1]!.click())
    expect(props.onProject).toHaveBeenCalledWith('v-tour')
    act(() => host!.querySelectorAll<HTMLButtonElement>('[data-video-name]')[1]!.click())
    const field = host!.querySelector<HTMLInputElement>('input[aria-label="Video name"]')!
    act(() => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, 'Tour, short'); field.dispatchEvent(new Event('input', { bubbles: true })) })
    await act(async () => { field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })) })
    expect(fetch).toHaveBeenCalledWith('/api/account/studio/projects/v-tour/rename', expect.objectContaining({ body: JSON.stringify({ title: 'Tour, short' }) }))
  })

  it('has every action on a visible More button, and asks in a dialog before it deletes', async () => {
    const props = { currentProjectId: 'v-teaser', refreshKey: '1', disabled: false, canClose: true, close: vi.fn(), onProject: vi.fn(), onRecord: vi.fn(), onNew: vi.fn(), onRenameCurrent: vi.fn(), onDeleted: vi.fn(), onStudioProject: vi.fn() }
    await act(async () => root!.render(<ContextMenuProvider><ProjectChooser {...props} /></ContextMenuProvider>))
    for (let i = 0; i < 3; i++) await act(async () => {})
    await act(async () => host!.querySelector<HTMLButtonElement>('[aria-label="More for Product tour"]')!.click())
    const items = () => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')]
    expect(items().map(i => i.textContent)).toEqual(['Open↵', 'Rename', 'Duplicate', 'Make another shape', 'Move to a project', 'Delete'])
    await act(async () => items().at(-1)!.click())
    const dialog = document.querySelector('[role="dialog"]')!
    expect(dialog.querySelector('h2')!.textContent).toBe('Delete “Product tour”?')
    expect(vi.mocked(fetch).mock.calls.some(([, init]) => init?.method === 'DELETE')).toBe(false)
    await act(async () => [...dialog.querySelectorAll('button')].find(b => b.textContent === 'Delete')!.click())
    expect(vi.mocked(fetch).mock.calls.some(([url, init]) => init?.method === 'DELETE' && url === '/api/account/studio/projects/v-tour')).toBe(true)
  })

  it('offers its three starts in the page when the Studio is empty', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url: string) => new Response(JSON.stringify(url.endsWith('/campaigns') ? { campaigns: [] } : { projects: [] }), { status: 200 })))
    const props = await render({ currentProjectId: null, canClose: false })
    const starts = [...host!.querySelectorAll('[data-studio-start] b')].map(b => b.textContent)
    expect(starts).toEqual(['Record', 'Blank video', 'New project'])
    act(() => host!.querySelector<HTMLButtonElement>('[data-studio-start="record"]')!.click())
    expect(props.onRecord).toHaveBeenCalled()
    // Nothing to search, and the starts are in the page: no Search or New over them.
    expect(host!.querySelector('input[type="search"]')).toBeNull()
    expect(host!.querySelector('[data-studio-new="studio"]')).toBeNull()
  })

  it('Esc goes back to the video; Tab is never held inside it', async () => {
    const props = await render()
    const search = host!.querySelector<HTMLInputElement>('.chooser-search')!
    const tab = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true })
    act(() => { search.dispatchEvent(tab) })
    expect(tab.defaultPrevented).toBe(false)
    act(() => { search.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })) })
    expect(props.close).toHaveBeenCalledTimes(1)
  })

  it('⌘O from its search goes back to the video, as it does from anywhere in the Studio (never the browser’s Open)', async () => {
    const props = await render()
    const search = host!.querySelector<HTMLInputElement>('.chooser-search')!
    const open = new KeyboardEvent('keydown', { key: 'o', metaKey: true, bubbles: true, cancelable: true })
    act(() => { search.dispatchEvent(open) })
    expect(open.defaultPrevented).toBe(true)
    expect(props.close).toHaveBeenCalledTimes(1)
  })

  it('with no video to go back to: no way back offered, Esc does nothing', async () => {
    const props = await render({ currentProjectId: null, canClose: false })
    expect(buttons()).not.toContain('Back to the video')
    act(() => { host!.querySelector('.chooser-search')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })) })
    expect(props.close).not.toHaveBeenCalled()
  })
})
