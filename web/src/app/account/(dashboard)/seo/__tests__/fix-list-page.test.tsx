/**
 * The Site audit page as a person uses it: the real screens, the app's own
 * routes behind them, and a made-up website in a throwaway repository
 * (src/lib/seo/fixes/__tests__/world.ts).
 */
import '@/test/server-dom'
import { audit, begin, check, kinds, live, open, w } from '@/lib/seo/fixes/__tests__/bench'
import { appRoute } from '@/lib/seo/fixes/__tests__/app-fetch'
import { ORIGIN } from '@/lib/seo/fixes/__tests__/git-site'
import { MATE } from '@/lib/seo/fixes/__tests__/world'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as React from 'react'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'

const hoisted = vi.hoisted(() => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }), openCard: vi.fn() }))
vi.mock('@/lib/toast', () => ({ toast: hoisted.toast }))
vi.mock('@/lib/chat-cards/open-card', () => ({ openCard: hoisted.openCard }))
vi.mock('thinking-orbs', () => ({ ThinkingOrb: () => null }))
vi.mock('@/components/agent-orb/agent-orb', () => ({ AgentOrb: ({ state }: { state: string }) => <i data-orb={state} /> }))

import { SiteAuditPage } from '../site-audit-view'

;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true

let root: Root
let box: HTMLElement

function Page({ start }: { start: string | null }) {
  const [at, setAt] = React.useState(start)
  const [tab, setTab] = React.useState('fixes')
  return <SiteAuditPage auditId={at} tab={tab} onTab={setTab} onOpenAudit={(a) => setAt(a.id)} onCloseAudit={() => { setAt(null); setTab('fixes') }} />
}

const tick = async (ms = 60) => {
  await act(async () => {
    const until = performance.now() + ms
    while (performance.now() < until) await new Promise<void>((r) => setImmediate(r))
  })
}
/** Until `seen` is true of the page. */
const until = async (seen: () => unknown) => {
  for (let i = 0; i < 60; i++) {
    if (seen()) return
    await tick(40)
  }
  throw new Error(`not seen; the page says:\n${document.body.textContent}`)
}
const text = () => document.body.textContent ?? ''
const heading = () => box.querySelector('h1')?.textContent
const buttons = (name: string) => [...document.body.querySelectorAll<HTMLButtonElement>('button')].filter((b) => (b.textContent?.trim() || b.getAttribute('aria-label')) === name)
const press = async (name: string, n = 0) => {
  const b = buttons(name)[n]
  if (!b) throw new Error(`no “${name}” on:\n${text()}`)
  expect(b.disabled, name).toBe(false)
  await act(async () => b.click())
  await tick()
}
const type = async (el: HTMLTextAreaElement | HTMLInputElement, words: string) => {
  await act(async () => {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value')!.set!.call(el, words)
    el.dispatchEvent(new Event('input', { bubbles: true }))
  })
}
async function show(at: string | null = audit) {
  root = createRoot(box)
  await act(async () => root.render(<Page start={at} />))
  await until(() => heading())
}
/** The background runs, and the page reads the list again. */
async function background() {
  await act(async () => w.settle())
  await tick(200)
}

beforeEach(() => {
  hoisted.toast.error.mockClear()
  hoisted.openCard.mockClear()
  window.localStorage.clear()
  box = document.body.appendChild(document.createElement('div'))
})
/** The page's requests go to the routes; what the routes ask of GitHub goes to the throwaway repository. */
const stubbed = () =>
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input)
    const path = url.replace(window.location.origin, '')
    const own = path.startsWith('/') ? await appRoute(init?.method ?? 'GET', path, init?.body as string | undefined) : null
    return own ?? w.site.github(url, init)
  })
const openPage = async (mode?: Parameters<typeof open>[0]) => {
  await open(mode)
  stubbed()
}
afterEach(() => {
  act(() => root?.unmount())
  box.remove()
  document.body.replaceChildren()
})

describe('the fix list on the page', () => {
  it('says what there is to do, fixes all of it in one yes, and undoes it', async () => {
    await openPage()
    await show()
    await until(() => buttons('Fix these 4').length)
    expect(heading()).toBe('5 things to fix, and I can do 4')
    expect(box.querySelectorAll('[data-seo-fix-start]')).toHaveLength(4)
    await press('Fix these 4')
    await until(() => heading()?.startsWith('Getting 4 fixes ready'))
    await background()
    await until(() => heading() === '4 fixes are ready for you to look at')
    expect(text()).toContain('Nothing is online yet. Leave out any you don’t want.')
    expect(live('weddings.html')).not.toContain('<title>')
    await press('Put 4 fixes online')
    await until(() => heading() === 'Putting 4 fixes online')
    await background()
    await until(() => heading() === '4 fixes are online, and all 4 worked')
    expect(live('weddings.html')).toContain('<title>')
    await press('Undo all 4')
    expect(document.querySelector('[role="alertdialog"], [role="dialog"]')!.textContent).toContain('Undo these fixes?')
    await press('Undo')
    await until(() => heading() === 'Taking 4 fixes off')
    await background()
    await until(() => text().includes('I took the 4 fixes off your website'))
    expect(live('weddings.html')).not.toContain('<title>')
    expect(buttons('Put them back')).toHaveLength(1)
    expect(hoisted.toast.error).not.toHaveBeenCalled()
  })

  it('a row opens with where it is and what would be done; its words can be changed before the yes', async () => {
    await openPage()
    await show()
    await until(() => box.querySelector('[data-seo-row="missing-title"]'))
    const opener = box.querySelector<HTMLButtonElement>('[data-seo-row="missing-title"] .sa-open')!
    expect(opener.getAttribute('aria-expanded')).toBe('false')
    await act(async () => opener.click())
    expect(opener.getAttribute('aria-expanded')).toBe('true')
    expect(document.getElementById(opener.getAttribute('aria-controls')!)!.textContent).toContain('What I’d do')
    await act(async () => box.querySelector<HTMLButtonElement>('[data-seo-fix-start="missing-title"]')!.click())
    await tick()
    await background()
    await until(() => buttons('Change it').length)
    await press('Change it')
    await type(box.querySelector('textarea')!, 'Weddings by Fernhill')
    await press('Use these words')
    await background()
    await press('Done')
    expect(text()).toContain('These are your words.')
    await press('Put it online')
    await background()
    expect(live('weddings.html')).toContain('<title>Weddings by Fernhill</title>')
  })

  it('the website changed meanwhile: says so, and puts only the others online', async () => {
    await openPage()
    await show()
    await until(() => buttons('Fix these 4').length)
    await press('Fix these 4')
    await background()
    await until(() => buttons('Put 4 fixes online').length)
    w.site.commit('main', 'Jane edits weddings', { 'weddings.html': live('weddings.html').replace('arches and tables.</p>', 'arches and cakes.</p>') })
    w.site.deploy()
    await press('Put 4 fixes online')
    await until(() => heading() === 'Your website changed after I got these ready')
    expect(hoisted.toast.error).not.toHaveBeenCalled()
    await press('Put the other 3 online')
    await until(() => heading() === 'Putting 3 fixes online')
    await background()
    await until(() => heading() === '3 fixes are online, and all 3 worked')
    expect(live('weddings.html')).toContain('arches and cakes.')
    expect(live('weddings.html')).not.toContain('<title>')
  })

  it('the host stops the new version: what happened, and trying again', async () => {
    await openPage()
    await show()
    await until(() => buttons('Fix these 4').length)
    await press('Fix these 4')
    await background()
    await until(() => buttons('Put 4 fixes online').length)
    w.site.build = 'failure'
    await press('Put 4 fixes online')
    await background()
    await until(() => heading() === 'I couldn’t put the 4 fixes online')
    expect(text()).toContain('Vercel stopped the new version while it was building it. Your 4 fixes are still here.')
    w.site.build = 'success'
    await press('Try again')
    await background()
    await until(() => heading() === '4 fixes are online, and all 4 worked')
  })

  it('a colleague sees everything and has nothing to press', async () => {
    await openPage()
    w.who = { ...w.who, userId: MATE }
    await show()
    await until(() => text().includes('Whoever connected the website can have these fixed'))
    expect(box.querySelector('[data-seo-fix-start], [data-seo-fix-all]')).toBeNull()
  })

  it('not connected: the steps, a title to copy, and a way to connect', async () => {
    await openPage('none')
    await show()
    await until(() => text().includes('Connect your website and I can fix 4 of these'))
    expect(box.querySelector('[data-seo-fix-start]')).toBeNull()
    await press('Connect your website')
    expect(hoisted.openCard).toHaveBeenCalledWith({ kind: 'website', title: 'Website' }, { from: 'seo' })
    await act(async () => box.querySelector<HTMLButtonElement>('[data-seo-row="missing-title"] .sa-open')!.click())
    expect(text()).toContain('How to fix it')
    expect(text()).toContain('Wedding Flowers | Fernhill Flowers')
    await press('I did it, look again')
    await until(() => text().includes('and it’s the same.'))
  })
})

describe('the other tabs', () => {
  it('who can read it: each name with words, and letting the blocked ones in', async () => {
    await openPage()
    await show()
    await until(() => box.querySelector('[role="tab"]'))
    await press('Who can read it')
    expect(heading()).toMatch(/^2 of \d+ search tools can’t read your site$/)
    expect(box.querySelector('[data-seo-reader="ChatGPT search"]')!.textContent).toContain('OAI-SearchBot, turned away by robots.txt')
    expect(box.querySelector('[role="switch"]')!.getAttribute('aria-checked')).toBe('false')
    await press('Let ChatGPT and Claude in')
    await background()
    await until(() => buttons('Put it online').length)
    await press('See the lines I’d take out')
    expect(box.querySelector('pre')!.textContent).toContain('-User-agent: OAI-SearchBot')
  })

  it('questions: only the person’s words go in', async () => {
    await openPage()
    await show()
    await until(() => box.querySelector('[role="tab"]'))
    await act(async () => box.querySelector<HTMLButtonElement>('[data-seo-tab="questions"]')!.click())
    await tick()
    expect(heading()).toBe('1 question has no answer on your site')
    expect(box.querySelector<HTMLButtonElement>('[data-seo-add-answers]')!.disabled).toBe(true)
    await type(box.querySelector('textarea')!, 'Not on Sundays.')
    await press('Add 1 answer')
    expect(hoisted.toast).toHaveBeenCalledWith('I’ll use these when customers ask me, too.')
    await background()
    await until(() => buttons('Put it online').length)
    expect(text()).toContain('These are your words, as you wrote them.')
    await press('Put it online')
    await background()
    await until(() => heading() === 'Your answer is online')
    expect(live('index.html')).toContain('Not on Sundays.')
  })

  it('tabs move with the arrow keys, one tab stop, each tied to the panel', async () => {
    await openPage()
    await show()
    await until(() => box.querySelector('[role="tab"]'))
    const tabs = () => [...box.querySelectorAll<HTMLButtonElement>('[role="tab"]')]
    expect(tabs().map((t) => t.tabIndex)).toEqual([0, -1, -1, -1])
    await act(async () => tabs()[0].dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true })))
    expect(tabs()[1].getAttribute('aria-selected')).toBe('true')
    expect(document.activeElement).toBe(tabs()[1])
    expect(box.querySelector('[role="tabpanel"]')!.getAttribute('aria-labelledby')).toBe(tabs()[1].id)
  })
})

describe('checks', () => {
  it('the first one: the address is filled in, and its page opens while it reads', async () => {
    begin()
    stubbed()
    await show(null)
    await until(() => box.querySelector('[data-seo-first-run]'))
    expect(box.querySelector<HTMLInputElement>('[data-seo-start-url]')!.value).toContain(new URL(ORIGIN).host)
    await act(async () => box.querySelector<HTMLButtonElement>('[data-seo-start]')!.click())
    await until(() => heading()?.startsWith('Reading '))
    expect(box.querySelectorAll('.sa-steps li')).toHaveLength(3)
  })

  it('the list of checks says what each had to fix', async () => {
    begin()
    await check()
    stubbed()
    await show(null)
    await until(() => box.querySelector('[data-seo-audit-row]'))
    expect(box.querySelector('[data-seo-audit-row]')!.textContent).toMatch(new RegExp(`${kinds(await w.list(audit)).length} to fix$`))
  })
})
