// @vitest-environment jsdom
/**
 * What is picked in Studio, as one more tab of the app's right column (../StudioTab.tsx; the design's StudioPanel).
 * Where there is no such column (a phone, the Floating layout) it stands over Studio's page.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as React from 'react'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { applyAppLayout } from '@/lib/app-layout'
import { setNavSlot } from '@/app/account/(dashboard)/page-panel/nav-slots'
import { getSidePanelState, resetSidePanelStore, selectSideTab, setMainFilled, setSideColumn } from '@/app/account/(dashboard)/side-panels/side-panel-store'
import { StudioTab } from '../StudioTab'
import { setStudioRoot, studioHears } from '../../studio-env'

vi.mock('@/lib/media-query', async (real) => ({ ...(await real<object>()), mediaMatches: () => true, subscribeMedia: () => () => {} }))
;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true

let root: Root | null = null, host: HTMLElement, slot: HTMLElement
const render = (ui: React.ReactElement | null) => act(() => root!.render(ui))
beforeEach(() => {
  window.localStorage.clear()
  resetSidePanelStore()
  host = document.body.appendChild(document.createElement('div'))
  slot = document.body.appendChild(document.createElement('div'))
  root = createRoot(host)
})
afterEach(() => {
  act(() => root?.unmount())
  act(() => setNavSlot('studio', null))
  host.remove(); slot.remove()
  applyAppLayout('floating')
  vi.restoreAllMocks()
})
/** The wide layout with Studio in front: the column and its place for Studio. */
function column() {
  applyAppLayout('wide')
  setSideColumn(true)
  setMainFilled(true)
  setNavSlot('studio', slot)
}
const tab = () => getSidePanelState().pageTab

describe('beside a page, in the app’s right column', () => {
  it('is drawn in the column, never in Studio’s page, and goes with what was picked', () => {
    column()
    render(<StudioTab front pick="scene:1" title="Scene 5" onClose={() => {}}><p>Words</p></StudioTab>)
    expect(slot.textContent).toContain('Words')
    expect(host.textContent).toBe('')
    expect([getSidePanelState().studioTab, tab()]).toEqual([true, 'studio'])
    render(null)
    expect([getSidePanelState().studioTab, tab()]).toEqual([false, 'chat'])
  })

  it('a new pick goes to it; the same one changing its words leaves the person on Chat, with what is typed kept', () => {
    column()
    const at = (pick: string, title: string) => render(<StudioTab front pick={pick} title={title} onClose={() => {}}><input aria-label="Name" /></StudioTab>)
    at('scene:1', 'Scene 1')
    const field = slot.querySelector('input')!
    field.value = 'half typed'
    act(() => selectSideTab('chat'))
    at('scene:1', 'Scene 1, renamed')
    expect(tab()).toBe('chat')
    expect(slot.querySelector('input')).toBe(field)
    expect(field.value).toBe('half typed')
    at('scene:2', 'Scene 2')
    expect(tab()).toBe('studio')
  })

  it('another page in front takes it away', () => {
    column()
    render(<StudioTab front pick="a" title="Details" onClose={() => {}}><p>Words</p></StudioTab>)
    render(<StudioTab front={false} pick="a" title="Details" onClose={() => {}}><p>Words</p></StudioTab>)
    expect(getSidePanelState().studioTab).toBe(false)
    expect(document.body.textContent).not.toContain('Words')
  })

  it('Studio hears the keys typed in it, as in its own page', () => {
    column()
    setStudioRoot(host)
    vi.spyOn(HTMLElement.prototype, 'getClientRects').mockReturnValue([{}] as unknown as DOMRectList)
    render(<StudioTab front pick="a" title="Details" onClose={() => {}}><input aria-label="Name" /></StudioTab>)
    const heard = (from: Element) => { let answer = false; const ask = (e: Event) => { answer = studioHears(e) }; window.addEventListener('keydown', ask); from.dispatchEvent(new KeyboardEvent('keydown', { key: 's', metaKey: true, bubbles: true })); window.removeEventListener('keydown', ask); return answer }
    expect(heard(slot.querySelector('input')!)).toBe(true)
    const chat = document.body.appendChild(document.createElement('textarea'))
    expect(heard(chat)).toBe(false)
    chat.remove()
  })
})

describe('what it shows', () => {
  it('without the column stands over Studio’s page', () => {
    render(<StudioTab front pick="a" title="Details" onClose={() => {}}><p>Words</p></StudioTab>)
    expect(host.querySelector('[data-studio-tab="over"]')!.textContent).toContain('Words')
  })

  it('names what is picked, steps to its neighbours, and closes with its button', () => {
    column()
    const onClose = vi.fn(), next = vi.fn()
    render(<StudioTab front pick="a" title="Scene 5" detail="0:14 to 0:17" steps={{ noun: 'scene', previous: null, next }} onClose={onClose}><p>Words</p></StudioTab>)
    expect(slot.querySelector('h2')!.textContent).toBe('Scene 5')
    expect(slot.textContent).toContain('0:14 to 0:17')
    expect(slot.querySelector<HTMLButtonElement>('[aria-label="Previous scene"]')!.disabled).toBe(true)
    act(() => slot.querySelector<HTMLButtonElement>('[aria-label="Next scene"]')!.click())
    expect(next).toHaveBeenCalledOnce()
    act(() => slot.querySelector<HTMLButtonElement>('[aria-label="Close"]')!.click())
    expect(onClose).toHaveBeenCalledOnce()
  })

  it('closes with Escape from inside it, unless something in it used the key', () => {
    column()
    const onClose = vi.fn()
    render(<StudioTab front pick="a" title="Details" onClose={onClose}><input aria-label="Name" /><input aria-label="Uses Escape" onKeyDown={e => { if (e.key === 'Escape') e.preventDefault() }} /></StudioTab>)
    const escape = (label: string) => act(() => { slot.querySelector(`[aria-label="${label}"]`)!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })) })
    escape('Uses Escape'); expect(onClose).not.toHaveBeenCalled()
    escape('Name'); expect(onClose).toHaveBeenCalledOnce()
  })
})
