// @vitest-environment jsdom
/**
 * Settings' frame (../settings-shell.tsx): a left panel with seven groups, the one on
 * screen marked, the arrows, the search and its lit row, the narrow window's
 * list, and the pages that show only behind a switch.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createRoot, type Root } from 'react-dom/client'
import { act, createElement as h, useState } from 'react'

;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const meetings = vi.hoisted(() => ({ on: false }))
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }), usePathname: () => '/account/settings/profile' }))
vi.mock('@/hooks/use-meeting-agent-on', () => ({ useMeetingAgentOn: () => meetings.on }))
vi.mock('@/components/agent-orb/agent-orb', () => ({ AgentOrb: () => h('i', { 'data-orb': '' }) }))
vi.mock('@/lib/voice/assistant-name-store', () => ({ useAssistantName: () => ({ name: 'Robin', saved: true, loaded: true }) }))

import { SettingsShell } from '../settings-shell'
import { SettingsGroup, SettingsPage, SettingsRow } from '../settings-parts'
import { findSettings, placeOf, settingsAreas, shownAreas } from '../settings-areas'

let root: Root
let container: HTMLDivElement
const onClose = vi.fn()
const setWidth = (width: number) => {
  window.matchMedia = ((q: string) => ({ matches: width <= Number(/max-width: (\d+)px/.exec(q)?.[1] ?? 0), addEventListener: () => {}, removeEventListener: () => {} })) as never
}

function Frame({ start }: { start: string }) {
  const [at, setAt] = useState(start)
  return h(
    SettingsShell,
    { isOverlay: true, activeSubPath: at, onNavigate: (href: string) => setAt(href.replace(/^\/account\/settings\/?/, '')), onClose, children: h('div', { 'data-at': at }, h('button', { 'data-to-feedback': '', onClick: () => setAt('feedback') }),
      h(SettingsPage, { title: `Page ${at}` }, h(SettingsGroup, null, h(SettingsRow, { label: 'Theme' }), h(SettingsRow, { label: 'Style' })))) },
  )
}
const show = (start: string) => act(() => root.render(h(Frame, { start })))
const areas = () => [...container.querySelectorAll<HTMLElement>('[data-settings-area]')]
const current = () => container.querySelector('[data-settings-area][aria-current]')?.textContent
const at = () => container.querySelector('[data-at]')?.getAttribute('data-at')
const press = (el: Element | Window, key: string) => act(() => void el.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })))
const click = (el: Element | null) => act(() => (el as HTMLElement).click())
const type = (text: string) => {
  const input = container.querySelector<HTMLInputElement>('[role="combobox"]')!
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, text)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
  return input
}

beforeEach(() => {
  meetings.on = false
  onClose.mockClear()
  setWidth(1280)
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
})
afterEach(() => {
  act(() => root.unmount())
  container.remove()
})

describe('the groups', () => {
  it('are seven, in order, the agent under its own name with its orb', () => {
    show('')
    expect(areas().map((a) => a.textContent)).toEqual(['You', 'Robin', 'Connected apps', 'Talking and recording', 'Customers', 'Computers and devices', 'Workspace'])
    expect(areas()[1].querySelector('[data-orb]')).not.toBeNull()
    expect(container.querySelectorAll('[data-settings-panel] nav li')).toHaveLength(7)
    // Groups only: no page is in the panel.
    expect(container.querySelectorAll('[data-settings-panel] a')).toHaveLength(7)
  })

  it.each([['', 'You'], ['models', 'Robin'], ['connectors/gmail/email', 'Connected apps'], ['leads', 'Customers'], ['workspace', 'Workspace'], ['people', 'Workspace']])('marks the group %s is in', (path, label) => {
    show(path)
    expect(current()).toBe(label)
  })

  it('the arrows go from one to the next, and round', () => {
    show('')
    areas()[0].focus()
    press(areas()[0], 'ArrowDown')
    expect([at(), document.activeElement?.textContent]).toEqual(['agent', 'Robin'])
    press(areas()[1], 'ArrowUp')
    press(areas()[0], 'ArrowUp')
    expect(at()).toBe('organization')
  })

  it('Feedback is in none: the group it was opened from stays marked, and is the way back', () => {
    show('customers')
    act(() => container.querySelector<HTMLElement>('[data-to-feedback]')!.click())
    expect(at()).toBe('feedback')
    expect(current()).toBe('Customers')
    expect(container.querySelector('.st-back')?.textContent).toBe('Customers')
  })
})

describe('the way back', () => {
  it.each([['voice', 'Talking and recording'], ['connectors/slack', 'Connectors'], ['feedback', 'You']])('from %s goes to %s', (path, label) => {
    show(path)
    expect(container.querySelector('.st-back')?.textContent).toBe(label)
  })
})

describe('pages behind a switch', () => {
  const labels = (on: { meetings: boolean; local: boolean }) => shownAreas(settingsAreas('Robin'), on).flatMap((a) => a.pages.map((p) => p.label))
  it('Meetings only while the meeting assistant is on, Developer only on localhost, Availability never', () => {
    expect(labels({ meetings: false, local: false })).not.toContain('Meetings')
    expect(labels({ meetings: true, local: false })).toContain('Meetings')
    expect(labels({ meetings: true, local: false })).not.toContain('Developer')
    expect(labels({ meetings: false, local: true }).at(-1)).toBe('Developer')
    expect(labels({ meetings: true, local: true })).not.toContain('Availability')
  })
  it('a group with no page left is not shown', () => {
    const only = settingsAreas('Robin').map((a) => (a.id === 'agent' ? { ...a, pages: a.pages.filter((p) => p.meetingsOnly) } : a))
    expect(shownAreas(only, { meetings: false, local: false }).map((a) => a.id)).not.toContain('agent')
  })
  it('an unknown page is in no group', () => {
    expect(placeOf(settingsAreas('Robin'), 'nothing-here')).toBeNull()
  })
})

describe('find a setting', () => {
  const find = (q: string) => findSettings(settingsAreas('Robin'), q)
  it('finds pages, settings and other words for them', () => {
    expect(find('dark')[0]).toMatchObject({ label: 'Theme', where: 'You, Preferences', light: 'Theme' })
    expect(find('voice')[0]).toMatchObject({ label: 'Voice', where: 'Talking and recording' })
    expect(find('ni mcp')[0].label).toBe('Other AI apps')
    expect(find('autonomy')[0].label).toBe('What Robin can do')
    expect(find('   ')).toEqual([])
    expect(find('zzzz')).toEqual([])
  })

  it('arrows move, Enter opens the page with the setting lit', async () => {
    show('')
    const input = type('preferences')
    press(input, 'ArrowDown')
    press(input, 'ArrowUp')
    type('midnight')
    press(input, 'Enter')
    expect(at()).toBe('preferences')
    expect(container.querySelector('[data-settings-find]')).toBeNull()
    expect(container.querySelector('[data-lit]')?.textContent).toBe('Style')
  })

  it('Escape leaves the search and not Settings, and the page under it is kept', () => {
    show('voice')
    const page = container.querySelector('[data-at]')
    const escaped = vi.fn()
    document.addEventListener('keydown', escaped, true)
    press(type('dark'), 'Escape')
    expect(container.querySelector('[data-settings-find]')).toBeNull()
    expect(container.querySelector('[data-at]')).toBe(page)
    expect(escaped).not.toHaveBeenCalled()
    press(page!, 'Escape')
    expect(escaped).toHaveBeenCalledTimes(1)
    document.removeEventListener('keydown', escaped, true)
  })

  it('says when nothing matches', () => {
    show('')
    type('zzzz')
    expect(container.querySelector('[role="status"]')?.textContent).toContain('zzzz')
  })
})

describe('a smaller window', () => {
  it('under 1000px the panel keeps the groups, and the search opens in the middle', () => {
    setWidth(900)
    show('voice')
    expect(areas()).toHaveLength(7)
    expect(areas()[4].title).toBe('Customers')
    expect(container.querySelector('[role="combobox"]')).toBeNull()
    click(container.querySelector('[data-settings-panel] [aria-label="Find a setting"]'))
    expect(document.activeElement).toBe(container.querySelector('[data-settings-find] [role="combobox"]'))
    press(document.activeElement!, 'Escape')
    expect(container.querySelector('[data-settings-find]')).toBeNull()
  })
})

describe('a narrow window', () => {
  it('starts at a list of the groups, and has a way back to it', () => {
    setWidth(560)
    show('')
    expect(areas()).toHaveLength(0)
    const rows = [...container.querySelectorAll<HTMLElement>('[data-settings-list] .st-into')]
    expect(rows).toHaveLength(7)
    click(rows[4])
    expect(at()).toBe('customers')
    expect(container.querySelector('[data-settings-list]')).toBeNull()
    click(container.querySelector('.st-to-list'))
    expect(container.querySelector('[data-settings-list]')).not.toBeNull()
  })
  it('a page asked for opens at once', () => {
    setWidth(560)
    show('voice')
    expect(container.querySelector('[data-settings-list]')).toBeNull()
  })
})

it('Close closes', () => {
  show('')
  click(container.querySelector('[aria-label="Close settings"]'))
  expect(onClose).toHaveBeenCalledTimes(1)
})
