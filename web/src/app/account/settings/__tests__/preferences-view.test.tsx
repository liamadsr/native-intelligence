// @vitest-environment jsdom
/**
 * Settings › Preferences (../preferences-view.tsx): the row names the settings
 * search lights, and the Theme picker, which says "Follows your device" for
 * the system's theme outside the desktop app.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createRoot, type Root } from 'react-dom/client'
import { act, createElement as h } from 'react'

;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true

vi.mock('thinking-orbs', () => ({ ThinkingOrb: () => null }))

import { PreferencesView } from '../preferences-view'

let container: HTMLDivElement
let root: Root

beforeEach(() => {
  localStorage.clear()
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
})
afterEach(() => {
  act(() => root.unmount())
  container.remove()
  localStorage.clear()
  document.documentElement.classList.remove('dark')
})

describe('PreferencesView', () => {
  it('names its rows as the search finds them; no desktop group in a browser', async () => {
    await act(async () => root.render(h(PreferencesView)))
    expect(container.querySelector('h1')?.textContent).toBe('Preferences')
    expect([...container.querySelectorAll('.st-l')].map((l) => l.textContent)).toEqual(['Theme', 'Style', 'Layout', 'Background', 'Sound effects'])
    expect([...container.querySelectorAll('h2')].map((l) => l.textContent)).toEqual(['How it looks', 'Sounds'])
  })

  it('the theme follows the device until one is picked', async () => {
    await act(async () => root.render(h(PreferencesView)))
    const trigger = container.querySelector<HTMLButtonElement>('button[aria-haspopup="listbox"]')!
    expect(trigger.querySelector('[data-select-value]')?.textContent).toBe('Follows your device')
    await act(async () => trigger.click())
    await act(async () => document.querySelector<HTMLButtonElement>('[role="option"][data-value="dark"]')!.click())
    expect(localStorage.getItem('theme')).toBe('dark')
    expect(document.documentElement.classList.contains('dark')).toBe(true)
    expect(trigger.querySelector('[data-select-value]')?.textContent).toBe('Dark')
  })
})
