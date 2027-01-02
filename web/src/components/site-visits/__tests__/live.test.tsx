// @vitest-environment jsdom
/** What the Visitors screens ask for, and when they stop; and what they ask before deleting. Made-up people. */
import * as React from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { VisitorsView, VisitView } from '@/lib/site-visits/types'
import { VisitorsMain, type VisitsNav } from '../main'
import { CountedRules, VisitPage } from '../more'
import { whenIn } from '../parts'
import { HowTheyGotHere } from '../strip'
import { useRead } from '../use-visits'

vi.mock('@/lib/toast', () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }) }))
;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const NOW = Date.parse('2027-01-08T15:00:00Z')
const nav: VisitsNav = { go: vi.fn(), openVisit: vi.fn(), openSource: vi.fn(), toWebsite: vi.fn() }
const view = (over: Partial<VisitorsView> = {}): VisitorsView => ({ on: true, canChange: true, agent: 'Joseph', state: 'on', website: 'https://fernhill.example', zone: 'America/New_York', since: '2026-10-01T12:00:00Z', stoppedAt: null, keepDays: 365, seenAt: '2027-01-05T15:00:00Z', gone: null, full: false, github: true, privacyUrl: null, google: null, now: { people: 0, waiting: 0 }, touchedRows: [], counted: null, year: null, ...over })
const step = (at: string, title: string, kind: 'came' | 'page' = 'page') => ({ at, kind, title, line: null, seconds: kind === 'page' ? 40 : null, open: false })
const visit: VisitView = { id: 'v1', name: 'Maya Torres', who: 'Maya Torres', reading: null, lastAt: '2027-01-04T15:05:00Z', source: 'google', pages: 1, seconds: 40, near: 'Hudson', using: 'A Mac', contactId: 'c1', lead: false, threadId: 't1', until: null, zone: 'America/New_York', canDelete: true, own: [step('2027-01-04T15:00:00Z', 'Came from Google', 'came'), step('2027-01-04T15:00:00Z', 'Weddings')], before: null, days: [{ day: '2027-01-06', steps: [step('2027-01-06T15:00:00Z', 'Came from Instagram', 'came'), step('2027-01-06T15:00:00Z', 'Delivery')] }, { day: '2027-01-04', steps: [] }] }

let root: Root
let box: HTMLElement
let answer: () => { status: number; body: unknown }
const fetched = vi.fn(async () => { const a = answer(); return new Response(JSON.stringify(a.body), { status: a.status }) })
const draw = (el: React.ReactElement) => React.act(async () => root.render(el))
const wait = (ms: number) => React.act(async () => void (await vi.advanceTimersByTimeAsync(ms)))
const press = (name: RegExp) => React.act(async () => [...document.querySelectorAll<HTMLElement>('button')].find((b) => name.test(b.textContent ?? ''))!.click())
beforeEach(() => {
  vi.useFakeTimers({ now: NOW, toFake: ['Date', 'setInterval', 'clearInterval'] })
  vi.stubGlobal('fetch', fetched)
  fetched.mockClear()
  box = document.body.appendChild(document.createElement('div'))
  root = createRoot(box)
})
afterEach(async () => {
  await React.act(async () => root.unmount())
  box.remove()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('reading', () => {
  const Read = ({ open }: { open: boolean }) => <p>{JSON.stringify(useRead<{ n: number }>('/x', open).data)}</p>
  it('goes on while it is in front, and what isn’t there is asked for once', async () => {
    answer = () => ({ status: 200, body: { n: 1 } })
    await draw(<Read open />)
    await wait(12_500)
    expect(fetched.mock.calls.length).toBe(4)
    answer = () => ({ status: 404, body: { error: 'Not found' } })
    await wait(4_000)
    expect(box.textContent).toBe('null')
    await wait(60_000)
    expect(fetched.mock.calls.length).toBe(5)
  })
  it('a failure keeps what was read, and coming back to the front reads at once', async () => {
    answer = () => ({ status: 200, body: { n: 1 } })
    await draw(<Read open={false} />)
    answer = () => ({ status: 500, body: {} })
    await draw(<Read open />)
    expect(fetched.mock.calls.length).toBe(2)
    expect(box.textContent).toContain('1')
  })
})

describe('how they got here', () => {
  it('is the chat’s own visit, and a finished chat’s is read once', async () => {
    answer = () => ({ status: 200, body: visit })
    await draw(<HowTheyGotHere chat="t1" name="Maya" live={false} />)
    expect(box.textContent).toMatch(/Google search.*10:00 AM.*Weddings/)
    expect(box.textContent).not.toMatch(/Delivery|Instagram/)
    await wait(60_000)
    expect(fetched.mock.calls.length).toBe(1)
  })
})

describe('a visit that can’t be shown', () => {
  it('is gone only when the server says so', async () => {
    await draw(<VisitPage v={null} missing={false} failed onRetry={vi.fn()} />)
    expect(box.textContent).toContain('Try again')
    await draw(<VisitPage v={null} missing failed onRetry={vi.fn()} />)
    expect(box.textContent).toContain('isn’t here any more')
  })
})

describe('keeping visits for less time', () => {
  it('asks first, because it deletes; longer doesn’t', async () => {
    const act = vi.fn(async () => null)
    await draw(<CountedRules v={view({ keepDays: 90 })} act={act} busy={null} nav={nav} changing={false} />)
    const open = async () => {
      const button = [...document.querySelectorAll<HTMLElement>('button')].find((b) => b.getAttribute('aria-label') === 'Keep each visit for: 90 days')!
      await React.act(async () => void button.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })))
    }
    const choose = (name: string) => React.act(async () => [...document.querySelectorAll<HTMLElement>('[role=menuitemradio]')].find((b) => b.textContent === name)!.click())
    await open()
    await choose('30 days')
    expect(act).not.toHaveBeenCalled()
    expect(document.body.textContent).toContain('can’t be brought back')
    await press(/^Delete the older ones$/)
    expect(act).toHaveBeenCalledWith({ do: 'keep', days: 30 })
    await open()
    await choose('A year')
    expect(act).toHaveBeenLastCalledWith({ do: 'keep', days: 365 })
  })
})

describe('the line that is gone', () => {
  const gone = { since: '2026-11-15T21:10:00Z', usual: 14, chat: true }
  const main = (over: Partial<React.ComponentProps<typeof VisitorsMain>>) => <VisitorsMain v={view({ gone })} failed={false} range="month" act={vi.fn()} busy={null} nav={nav} onRetry={vi.fn()} onLater={vi.fn()} {...over} />
  it('is asked about once: not beside a change that waits, nor after not now', async () => {
    await draw(main({}))
    expect(box.textContent).toContain('since November 15, 2026, at 4:10 PM')
    await draw(main({ changing: true }))
    expect(box.textContent).not.toContain('Put it back')
    await draw(main({ later: true }))
    expect(box.textContent).not.toContain('Put it back')
  })
  it('names the weekday only within the week', () => {
    expect(whenIn('2027-01-03T21:10:00Z', 'America/New_York')).toBe('Sunday at 4:10 PM')
    expect(whenIn('2027-01-01T21:10:00Z', 'America/New_York')).toBe('January 1 at 4:10 PM')
  })
})
