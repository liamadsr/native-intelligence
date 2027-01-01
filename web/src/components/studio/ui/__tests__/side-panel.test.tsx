// @vitest-environment jsdom
/**
 * Studio's own side panel (../SidePanel.tsx; Liam, 2027-01-01: "it should have its own studio side panel. It shouldn't
 * just hover over the chat"). It is part of Studio's page: where it stands follows the page's width, never the window's.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import * as React from 'react'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { panelPlace, SidePanel, usePanelPlace } from '../SidePanel'

;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true

let root: Root | null = null, host: HTMLElement | null = null
afterEach(() => { act(() => root?.unmount()); host?.remove(); root = null; host = null; vi.unstubAllGlobals() })
const render = (ui: React.ReactElement) => { host ??= document.body.appendChild(document.createElement('div')); root ??= createRoot(host); act(() => root!.render(ui)) }

describe('where the panel stands', () => {
  it('is beside the page from 720 wide, under it when smaller, and over it at a phone’s width', () => {
    expect(panelPlace(1100)).toBe('beside')
    expect(panelPlace(720)).toBe('beside')
    expect(panelPlace(719)).toBe('under')
    expect(panelPlace(480)).toBe('under')
    expect(panelPlace(479)).toBe('over')
  })

  it('follows the page as it is resized, and a page not laid out changes nothing', () => {
    let width = 900, tell = () => {}
    vi.stubGlobal('ResizeObserver', class { constructor(cb: () => void) { tell = cb } observe() {} disconnect() {} })
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(() => ({ width }) as DOMRect)
    function Page() { const [ref, place] = usePanelPlace(); return <div ref={ref} data-place={place} /> }
    render(<Page />)
    const place = () => host!.querySelector<HTMLElement>('[data-place]')!.dataset.place
    expect(place()).toBe('beside')
    width = 600; act(() => tell()); expect(place()).toBe('under')
    width = 0; act(() => tell()); expect(place()).toBe('under')
    width = 1000; act(() => tell()); expect(place()).toBe('beside')
    vi.restoreAllMocks()
  })
})

describe('the panel', () => {
  it('names what is picked, steps to its neighbours, and closes with its button', () => {
    const onClose = vi.fn(), next = vi.fn()
    render(<SidePanel title="Scene 5" detail="0:14 to 0:17" steps={{ noun: 'scene', previous: null, next }} onClose={onClose}><p>Words</p></SidePanel>)
    const panel = host!.querySelector<HTMLElement>('aside[data-studio-side-panel]')!
    expect(panel.getAttribute('aria-label')).toBe('Scene 5')
    expect(panel.querySelector('h2')!.textContent).toBe('Scene 5')
    expect(panel.textContent).toContain('0:14 to 0:17')
    expect(panel.querySelector<HTMLButtonElement>('[aria-label="Previous scene"]')!.disabled).toBe(true)
    act(() => panel.querySelector<HTMLButtonElement>('[aria-label="Next scene"]')!.click())
    expect(next).toHaveBeenCalledOnce()
    act(() => panel.querySelector<HTMLButtonElement>('[aria-label="Close"]')!.click())
    expect(onClose).toHaveBeenCalledOnce()
  })

  it('closes with Escape from inside it, unless something in it used the key', () => {
    const onClose = vi.fn()
    render(<SidePanel title="Details" onClose={onClose}><input aria-label="Name" /><input aria-label="Uses Escape" onKeyDown={e => { if (e.key === 'Escape') e.preventDefault() }} /></SidePanel>)
    const escape = (label: string) => act(() => { host!.querySelector(`[aria-label="${label}"]`)!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })) })
    escape('Uses Escape'); expect(onClose).not.toHaveBeenCalled()
    escape('Name'); expect(onClose).toHaveBeenCalledOnce()
  })
})
