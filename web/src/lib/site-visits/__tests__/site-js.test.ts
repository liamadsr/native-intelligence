// @vitest-environment jsdom
/** The line itself (public/site.js) in a page: what it says, when, and what it leaves in the browser. */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const CODE = readFileSync(join(process.cwd(), 'public/site.js'), 'utf8')
type Said = Record<string, unknown>
const settle = () => vi.advanceTimersByTimeAsync(0)
let said: Said[] = []
let beacons: Said[] = []
let answer: Record<string, unknown> = { v: 'the-visit.pass' }
let hidden = false
// What one page's line listens to goes with it: the next test is another page.
let undo: Array<() => void> = []

async function load(path = '/', over: { referrer?: string } = {}) {
  window.history.replaceState(null, '', path)
  Object.defineProperty(document, 'referrer', { configurable: true, get: () => over.referrer ?? '' })
  document.head.innerHTML = '<script data-key="k123" src="https://app.example/site.js"></script><title>Weddings | Fernhill Studio</title>'
  delete (window as unknown as Record<string, unknown>).__niSite
  for (const target of [document, window] as EventTarget[]) {
    const add = target.addEventListener.bind(target)
    vi.spyOn(target, 'addEventListener').mockImplementation(((type: string, fn: EventListener, o?: boolean) => {
      add(type, fn, o)
      undo.push(() => target.removeEventListener(type, fn, o))
    }) as never)
  }
  new Function(CODE)()
  window.dispatchEvent(new Event('load'))
  // It starts once the page has loaded and is idle.
  await vi.advanceTimersByTimeAsync(400)
}
beforeEach(() => {
  vi.useFakeTimers()
  said = []
  beacons = []
  answer = { v: 'the-visit.pass' }
  hidden = false
  document.body.innerHTML = ''
  localStorage.clear()
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener: () => {} }))
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden })
  Object.defineProperty(navigator, 'sendBeacon', { configurable: true, value: (_: string, text: string) => (beacons.push(JSON.parse(text)), true) })
  vi.stubGlobal('fetch', vi.fn(async (url: string, o?: { body?: string }) => {
    if (!String(url).includes('/api/site-visit/')) return new Response('{}', { status: 404 })
    said.push(JSON.parse(o!.body!))
    return new Response(JSON.stringify(answer), { status: 200 })
  }))
})
afterEach(() => {
  undo.forEach((f) => f())
  undo = []
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})
const show = (v: boolean) => {
  hidden = !v
  document.dispatchEvent(new Event('visibilitychange'))
}

describe('the visitors’ part of the line', () => {
  it('says the page, who sent them and nothing else of the address; stores nothing', async () => {
    await load('/weddings?utm_source=ig&email=sam@example.com#top', { referrer: 'https://l.instagram.com/path?token=1' })
    expect(said).toHaveLength(1)
    expect(said[0]).toMatchObject({ p: '/weddings', t: 'Weddings | Fernhill Studio', s: 0, n: 1, r: 'l.instagram.com', u: ['ig', '', ''] })
    expect(JSON.stringify(said)).not.toMatch(/sam@|token|#top/)
    expect([localStorage.length, sessionStorage.length, document.cookie]).toEqual([0, 0, ''])
  })
  it('counts only the time it is on the screen, and says it when they leave', async () => {
    await load()
    await vi.advanceTimersByTimeAsync(10_000)
    show(false)
    expect(beacons.at(-1)).toMatchObject({ s: 10, v: 'the-visit.pass' })
    await vi.advanceTimersByTimeAsync(300_000)
    show(true)
    await settle()
    expect(said.at(-1)!.s).toBe(10)
    expect(said.filter((s) => s.n === 1)).toHaveLength(1)
  })
  it('a tab come back to after half an hour is another visit', async () => {
    await load()
    show(false)
    await vi.advanceTimersByTimeAsync(31 * 60_000)
    show(true)
    await settle()
    expect(said.at(-1)).toMatchObject({ n: 1 })
    expect(said.at(-1)!.v).toBeUndefined()
  })
  it('a page that changes without loading is the next page of the same visit', async () => {
    await load()
    window.history.pushState(null, '', '/delivery')
    await vi.advanceTimersByTimeAsync(1000)
    expect(said.at(-1)).toMatchObject({ p: '/delivery', n: 1, v: 'the-visit.pass', r: location.host })
  })
  it('the owner’s own device says nothing, from the moment they open it from the app', async () => {
    await load('/#ni-own')
    expect(said).toEqual([])
    expect(location.hash).toBe('')
    await load('/weddings')
    expect(said).toEqual([])
  })
  it('stops for good when told to', async () => {
    answer = { stop: 1 }
    await load()
    await vi.advanceTimersByTimeAsync(120_000)
    show(false)
    expect(said).toHaveLength(1)
    expect(beacons).toEqual([])
  })
  it('a tap on the phone number, and a form that isn’t a search or a sign-in; never what is in it', async () => {
    document.body.innerHTML = '<a href="tel:+15550100"><b id="tel">Call</b></a><form id="ask"><input type="email" value="sam@example.com"><textarea>My words</textarea></form><form id="find"><input type="search"></form><form id="in"><input type="email"><input type="password"></form>'
    await load()
    document.getElementById('tel')!.click()
    for (const id of ['find', 'in', 'ask']) document.getElementById(id)!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
    await settle()
    // Once, however often they tap.
    document.getElementById('tel')!.click()
    await settle()
    expect(said.flatMap((s) => s.a ?? [])).toEqual(['called', 'form'])
    expect(JSON.stringify(said)).not.toMatch(/sam@|My words|555/)
  })
  it('a form that sends to us carries its visit; another’s doesn’t', async () => {
    document.body.innerHTML = '<form id="ours" action="https://app.example/in/abc"><textarea></textarea></form><form id="theirs" action="https://forms.example/in/abc"><textarea></textarea></form>'
    await load()
    for (const id of ['ours', 'theirs', 'ours']) document.getElementById(id)!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
    expect([...document.querySelectorAll<HTMLInputElement>('#ours [name=_visit]')].map((i) => i.value)).toEqual(['the-visit.pass'])
    expect(document.querySelector('#theirs [name=_visit]')).toBeNull()
    // Ours is counted where it arrives, and not twice.
    expect(said.filter((s) => s.a === 'form')).toHaveLength(1)
  })
  it('a server that doesn’t answer breaks nothing on the page', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('down') }))
    await expect(load()).resolves.toBeUndefined()
    await vi.advanceTimersByTimeAsync(60_000)
  })
  it('a computer that slept with the page open: no time of anybody’s, and after half an hour another visit', async () => {
    await load()
    await vi.advanceTimersByTimeAsync(10_000)
    vi.setSystemTime(Date.now() + 10 * 60_000)
    await vi.advanceTimersByTimeAsync(1_000)
    show(false)
    expect(beacons.at(-1)!.s).toBeLessThanOrEqual(12)
    show(true)
    await vi.advanceTimersByTimeAsync(1_000)
    vi.setSystemTime(Date.now() + 8 * 3_600_000)
    await vi.advanceTimersByTimeAsync(1_000)
    expect(said.at(-1)).toMatchObject({ n: 1, s: 0 })
    expect(said.at(-1)!.v).toBeUndefined()
  })
})
