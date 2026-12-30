// @vitest-environment jsdom
/**
 * The agent's window (agent-orb/agent-window.tsx), opened from its orb or its
 * settings icon (agent-editor.tsx, one window hosted once). Its tabs: Phone (as
 * Settings › Phone shows it), Slack (as its connector page shows it), People
 * (who can talk to the agent, and how) and Look (a color, a hat, and its name).
 * All but Look save as they go, so they have no footer. One fixed height, so it
 * keeps its size. A name half typed survives a look at another tab; Save keeps it on the account (the
 * profile PATCH), Cancel keeps nothing. openAgentEditor can open straight onto
 * a tab. The routes are stubbed.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'

vi.mock('@/hooks/use-watched', () => ({ useWatched: (active: boolean) => active }))

const { AgentEditButton, AgentOrbButton, AgentEditorHost, openAgentEditor, __resetAgentEditorForTests } = await import('../agent-editor')
const { __resetOrbLookForTests } = await import('@/lib/agent-orb/orb-look-store')
const { __resetAssistantNameForTests, getAssistantName } = await import('@/lib/voice/assistant-name-store')

;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true

let linkedPhone: { number: string; masked: string; verifiedAt: string; optedOut: boolean } | null = null
let slackLink: { slackUserName: string } | null = null
const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
  if (url === '/api/account/profile' && init?.method === 'PATCH') return new Response('{"success":true}', { status: 200 })
  if (url === '/api/account/phone') {
    return new Response(JSON.stringify({ phone: linkedPhone, niNumber: '+1 555 000 0000', available: true }), { status: 200 })
  }
  if (url === '/api/account/integrations/slack') {
    return new Response(
      JSON.stringify({ configured: true, appId: 'A1', canInstall: true, canLink: true, installations: [{ teamId: 'T1', teamName: 'Acme', teamDomain: 'acme', myLink: slackLink }] }),
      { status: 200 },
    )
  }
  return new Response('{}', { status: 404 })
})

let root: Root
let host: HTMLElement
beforeEach(() => {
  window.localStorage.clear()
  __resetAgentEditorForTests()
  __resetAssistantNameForTests()
  __resetOrbLookForTests()
  fetchMock.mockClear()
  linkedPhone = null
  slackLink = null
  vi.stubGlobal('fetch', fetchMock)
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
})
afterEach(() => {
  act(() => root.unmount())
  host.remove()
  vi.unstubAllGlobals()
})

const q = <T extends Element = HTMLElement>(sel: string) => document.body.querySelector<T>(sel)
const dialog = () => q('[data-agent-window]')
const tab = (id: string) => q<HTMLButtonElement>(`[data-agent-panel-tab="${id}"]`)!
const click = (el: HTMLElement) => act(async () => el.click())
async function until(ready: () => boolean) {
  for (let i = 0; i < 500 && !ready(); i++) await act(async () => void (await new Promise((r) => setTimeout(r, 10))))
  expect(ready()).toBe(true)
}

async function mount() {
  await act(async () =>
    root.render(
      <>
        <AgentOrbButton name="Joseph" state="resting" active size={56} />
        <AgentEditButton name="Joseph" />
        <AgentEditorHost />
      </>,
    ),
  )
  await until(() => !!q('[data-agent-open] canvas'))
}

describe('the agent panel’s tabs', { timeout: 15_000 }, () => {
  it('Phone, Slack, People and Look, in that order; the orb opens on Look', async () => {
    await mount()
    await click(q<HTMLButtonElement>('[data-agent-open]')!)
    await until(() => !!dialog())
    const ids = [...document.body.querySelectorAll('[data-agent-panel-tab]')].map((el) => el.getAttribute('data-agent-panel-tab'))
    expect(ids).toEqual(['phone', 'slack', 'people', 'look'])
    expect(tab('look').getAttribute('aria-selected')).toBe('true')
    // Nothing of the other tabs' is read until one is shown.
    expect(fetchMock).not.toHaveBeenCalledWith('/api/account/phone')
    expect(fetchMock).not.toHaveBeenCalledWith('/api/account/integrations/slack')
  })

  it('Phone and Slack each set up one way in, with no footer', async () => {
    await mount()
    await click(q<HTMLButtonElement>('[data-agent-open]')!)
    await until(() => !!dialog())

    await click(tab('phone'))
    await until(() => !!q('[data-sms-consent]'))
    expect(q('[data-communication="phone"]')!.textContent).toContain('Text Joseph')
    expect(q('[data-communication="slack"]')).toBeNull()
    expect(q('[data-agent-save]')).toBeNull()

    await click(tab('slack'))
    await until(() => !!q('[data-slack-step="setup"]'))
    expect(q('[data-communication="slack"]')!.textContent).toContain('Message Joseph in Slack')
    expect(q('[data-agent-panel="phone"]')!.hidden).toBe(true)
  })

  it('People: only other people, never you (your phone and Slack are on their own tabs)', async () => {
    linkedPhone = { number: '+1 555 123 4567', masked: '•••4567', verifiedAt: '2026-10-01', optedOut: false }
    slackLink = { slackUserName: 'liam' }
    await mount()
    await act(async () => openAgentEditor(null, 'people'))
    await until(() => !!q('[data-people-others]'))
    expect(q('[data-people-others]')!.textContent).toContain('No one else can talk to Joseph')
    expect(q('[data-people-person]')).toBeNull()
    expect(q('[data-communication="people"]')!.textContent).not.toContain('+1 555 123 4567')
  })

  it('one fixed height for the dialog, every tab filling the rest of it, so it keeps its size', async () => {
    await mount()
    await click(q<HTMLButtonElement>('[data-agent-open]')!)
    await until(() => !!dialog())
    expect(dialog()!.className).toContain('h-[560px]')
    for (const id of ['phone', 'slack', 'people', 'look']) {
      await click(tab(id))
      const body = q('[data-agent-panel-body]')!
      expect(body.className).toContain('flex-1')
      // The shown tab fills it and scrolls inside it; the others are hidden in it.
      const panels = [...body.querySelectorAll<HTMLElement>(':scope > [role="tabpanel"]')]
      expect(panels.map((p) => p.getAttribute('data-agent-panel'))).toEqual(['phone', 'slack', 'people', 'look'])
      expect(panels.filter((p) => !p.hidden).map((p) => p.getAttribute('data-agent-panel'))).toEqual([id])
    }
  })

  it('arrow keys move between the tabs, round', async () => {
    await mount()
    await click(q<HTMLButtonElement>('[data-agent-open]')!)
    await until(() => !!dialog())
    tab('look').focus()
    await act(async () => void tab('look').dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true })))
    expect(tab('phone').getAttribute('aria-selected')).toBe('true')
    expect(document.activeElement).toBe(tab('phone'))
    tab('phone').focus()
    await act(async () => void tab('phone').dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true })))
    await act(async () => void tab('look').dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true })))
    expect(tab('people').getAttribute('aria-selected')).toBe('true')
  })

  it('openAgentEditor can open straight onto a tab, and its close closes it', async () => {
    await mount()
    await act(async () => openAgentEditor(null, 'slack'))
    await until(() => !!q('[data-communication="slack"]'))
    expect(tab('slack').getAttribute('aria-selected')).toBe('true')
    const close = [...dialog()!.querySelectorAll('button')].find((b) => b.textContent === 'Close')!
    await click(close)
    await until(() => !dialog())
  })

  /** Open on Look, and its name field. */
  async function openName() {
    await mount()
    await click(q('[data-agent-open]')!)
    await until(() => !!dialog())
    return q<HTMLInputElement>('[data-agent-name]')!
  }
  const type = (field: HTMLInputElement, value: string) =>
    act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, value)
      field.dispatchEvent(new Event('input', { bubbles: true }))
    })
  const enter = (field: HTMLInputElement, init: KeyboardEventInit = {}) =>
    act(async () => void field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, ...init })))
  const button = (text: string) => [...dialog()!.querySelectorAll('button')].find((b) => b.textContent === text)!
  const patched = () => fetchMock.mock.calls.filter(([, init]) => init?.method === 'PATCH').map(([, init]) => JSON.parse(String(init!.body)))

  it('Name: the orb, and the name under it, typed over and saved; one that can’t be is said so, and nothing is saved', async () => {
    const name = await openName()
    expect(name.value).toBe('Joseph')
    expect(q('[data-agent-window] [data-agent-orb]')!.getAttribute('data-agent-orb')).toBe('resting')
    const save = q<HTMLButtonElement>('[data-agent-save]')!
    expect(save.disabled).toBe(true)
    // Room past the limit: a long name is explained, not cut short.
    expect(name.maxLength).toBe(40)
    await type(name, 'R2 D2')
    await click(save)
    expect(name.getAttribute('aria-invalid')).toBe('true')
    expect(dialog()!.textContent).toContain('Use letters')
    expect(patched()).toEqual([])
    await type(name, 'Ada')
    expect(name.hasAttribute('aria-invalid')).toBe(false)
    // Enter saves, but not while a word is still being composed.
    await enter(name, { isComposing: true })
    expect(dialog()).not.toBeNull()
    await enter(name)
    await until(() => !dialog())
    expect(getAssistantName()).toBe('Ada')
    expect(patched()).toEqual([{ assistant_name: 'Ada' }])
  })

  const pressed = (group: string) => [...document.body.querySelectorAll(`[aria-label="${group}"] [aria-pressed="true"]`)].map((b) => b.getAttribute('aria-label') ?? b.textContent)

  it('Look: 15 colors, then a beret or a beanie and its color; Save keeps it all in one go', async () => {
    await openName()
    const save = q<HTMLButtonElement>('[data-agent-save]')!
    expect(document.body.querySelectorAll('[data-look-panel="color"] button')).toHaveLength(15)
    expect(pressed('Color')).toEqual(['White'])
    await click(button('Violet'))
    expect(pressed('Color')).toEqual(['Violet'])
    await click(button('Hat'))
    expect([...document.body.querySelectorAll('[aria-label="Hat"] button')].map((b) => b.textContent)).toEqual(['None', 'Beret', 'Beanie'])
    // No hat, no hat color.
    expect(q<HTMLFieldSetElement>('fieldset')!.disabled).toBe(true)
    await click(button('Beret'))
    expect(q<HTMLFieldSetElement>('fieldset')!.disabled).toBe(false)
    await click(q('[aria-label="Teal"]')!)
    expect(patched()).toEqual([])
    await click(save)
    await until(() => !dialog())
    expect(patched()).toEqual([{ agent_orb: { color: 'violet', hat: 'beret', wear: 'teal' } }])
    expect(JSON.parse(localStorage.getItem('ni:agent-orb')!)).toEqual({ color: 'violet', hat: 'beret', wear: 'teal' })
  })

  it('Start over is white with no hat; a look that could not be saved says so and stays open', async () => {
    localStorage.setItem('ni:agent-orb', JSON.stringify({ color: 'coral', hat: 'beanie', wear: 'gold' }))
    await openName()
    expect(pressed('Color')).toEqual(['Coral'])
    await click(button('Start over'))
    expect(pressed('Color')).toEqual(['White'])
    fetchMock.mockImplementationOnce(async () => new Response('{}', { status: 500 }))
    await click(q('[data-agent-save]')!)
    await until(() => !!dialog()!.textContent?.includes('Couldn’t save the look'))
    expect(JSON.parse(localStorage.getItem('ni:agent-orb')!).color).toBe('coral')
  })

  it('a name half typed survives a look at another tab; Cancel keeps nothing', async () => {
    const name = await openName()
    await type(name, 'Ada')
    await click(tab('phone'))
    await click(tab('look'))
    expect(name.value).toBe('Ada')
    await click(button('Cancel'))
    expect(dialog()).toBeNull()
    expect(getAssistantName()).toBe('Joseph')
    await click(q('[data-agent-open]')!)
    await until(() => !!dialog())
    expect(q<HTMLInputElement>('[data-agent-name]')!.value).toBe('Joseph')
  })

  it('closing puts the focus back on what opened it: the orb, or the settings icon, which opens on Phone', async () => {
    await openName()
    const orb = q('[data-agent-open]')!
    expect(orb.getAttribute('aria-label')).toBe('Change Joseph’s look or name')
    expect(orb.getAttribute('aria-haspopup')).toBe('dialog')
    expect(orb.getAttribute('aria-expanded')).toBe('true')
    await click(button('Cancel'))
    // Radix hands the focus back a tick after the dialog unmounts.
    await until(() => document.activeElement === orb)
    expect(orb.getAttribute('aria-expanded')).toBe('false')
    const gear = q('[data-agent-edit]')!
    await click(gear)
    await until(() => !!dialog())
    expect(tab('phone').getAttribute('aria-selected')).toBe('true')
    await click(button('Close'))
    await until(() => document.activeElement === gear)
  })

  it('the panel going away closes it: it doesn’t come back open by itself', async () => {
    await openName()
    await act(async () => root.render(null))
    await mount()
    await act(async () => void (await new Promise((r) => setTimeout(r, 20))))
    expect(dialog()).toBeNull()
    expect(q('[data-agent-open]')!.getAttribute('aria-expanded')).toBe('false')
  })
})
