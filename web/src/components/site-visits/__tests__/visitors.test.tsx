/** The Visitors page in each of its states, as it is first drawn. Made-up numbers. */
import * as React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import type { Counted, VisitorsView } from '@/lib/site-visits/types'
import { scaleOf } from '../chart'
import { dayBars, googleSpan, missedWords, ownUrl, VisitorsMain, type VisitsNav } from '../main'

vi.mock('@/lib/toast', () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }) }))

const days = Array.from({ length: 30 }, (_, i) => ({ day: new Date(Date.UTC(2026, 11, 7 + i)).toISOString().slice(0, 10), visits: i % 5, missed: false }))
const counted: Counted = { visits: 60, people: 52, touched: 4, typical: 100, how: { form: 3, called: 1 }, leftOut: 7, days, sources: [{ key: 'google', people: 30, touched: 3 }], pages: [{ path: '/', title: 'Front page', people: 40, touched: 2, typical: 61 }], first: [], places: [{ name: 'Hudson', people: 20 }], devices: { phone: 40, computer: 12 }, earlier: { people: 40, touched: 6 } }
const view = (over: Partial<VisitorsView> = {}): VisitorsView => ({ on: true, canChange: true, agent: 'Joseph', state: 'on', website: 'https://fernhill.example', zone: 'America/New_York', since: '2026-10-01T12:00:00Z', stoppedAt: null, keepDays: 90, seenAt: '2027-01-05T15:00:00Z', gone: null, full: false, github: false, privacyUrl: null, google: null, now: { people: 2, waiting: 1 }, touchedRows: [], counted, year: null, ...over })
const nav: VisitsNav = { go: vi.fn(), openVisit: vi.fn(), openSource: vi.fn(), toWebsite: vi.fn() }
const text = (v: VisitorsView | null, range: 'month' | 'year' = 'month') => renderToStaticMarkup(<VisitorsMain v={v} failed={!v} range={range} act={vi.fn()} busy={null} nav={nav} onRetry={vi.fn()} onLater={vi.fn()} />).replace(/<[^>]+>/g, ' ').replace(/&#x27;/g, '’').replace(/\s+/g, ' ')

describe('each state', () => {
  it('the numbers, and what they are beside', () => {
    const t = text(view())
    for (const w of ['52 people came', '12 more than', '4 got in touch', '2 fewer than', '1 min 40 sec', 'Google search', 'Hudson', 'Front page']) expect(t, w).toContain(w)
  })
  it('nothing is set beside days that weren’t all counted', () => {
    expect(text(view({ counted: { ...counted, earlier: null } }))).not.toMatch(/more than the|fewer than the/)
  })
  it('a year counts visits and not people, and says which months are Google’s', () => {
    const t = text(view({ counted: null, google: 'on', year: { visits: 900, touched: 20, typical: 90, since: '2026-11', months: [{ month: '2026-10', visits: 300, google: true }, { month: '2026-11', visits: 300, google: false }, { month: '2026-12', visits: 300, google: false }], stoodOut: [] } }), 'year')
    expect(t).toContain('900 visits')
    expect(t).toContain('October came from Google Analytics')
  })
  it('a member is shown no button they can’t use', () => {
    const html = (canChange: boolean, state: VisitorsView['state']) => renderToStaticMarkup(<VisitorsMain v={view({ canChange, state, counted: null })} failed={false} range="month" act={vi.fn()} busy={null} nav={nav} onRetry={vi.fn()} onLater={vi.fn()} />)
    for (const state of ['no_website', 'no_line', 'ask', 'later', 'stopped'] as const) {
      expect(html(true, state), state).toContain('<button')
      expect(html(false, state), state).not.toContain('<button')
    }
  })
  it('says it when today is too busy, when the line is gone and when counting is stopped', () => {
    expect(text(view({ full: true }))).toContain('unusually busy')
    expect(text(view({ gone: { since: '2027-01-02T15:00:00Z', usual: 14, chat: true } }))).toMatch(/your website/i)
    expect(text(view({ state: 'stopped' }))).toContain('Counting is stopped')
  })
  it('a read that failed can be tried again', () => expect(text(null)).toMatch(/again/i))
})

describe('the chart', () => {
  it('has round numbers that hold the largest', () => {
    expect([1, 4, 5, 23, 81, 385].map((n) => scaleOf(n)[3])).toEqual([4, 4, 8, 40, 200, 400])
    for (const n of [1, 7, 99, 12345]) expect(scaleOf(n)[3]).toBeGreaterThanOrEqual(n)
  })
  it('says each day aloud, today so far, and a day that wasn’t counted', () => {
    const bars = dayBars([{ day: '2027-01-04', visits: 1, missed: false }, { day: '2027-01-05', visits: 0, missed: true }, { day: '2027-01-06', visits: 3, missed: false }], '2027-01-06')
    expect(bars.map((b) => b.words)).toEqual(['Monday, January 4: 1 visit', 'Tuesday, January 5: not counted', 'Wednesday, January 6: 3 visits so far'])
    expect(missedWords([{ day: '2027-01-05', visits: 0, missed: true }, { day: '2027-01-06', visits: 0, missed: true }], '2026-12-01')).toBe('Not counted on January 5 and 6.')
    expect(missedWords([{ day: '2026-11-05', visits: 0, missed: true }], '2026-12-01')).toBeNull()
  })
  it('names the months that are Google’s', () => expect(googleSpan([{ month: '2026-09', visits: 1, google: true }, { month: '2026-10', visits: 1, google: true }])).toBe('September to October came from Google Analytics'))
})

it('the owner’s own device is marked by the address it opens', () => expect(ownUrl('https://fernhill.example/a#b')).toBe('https://fernhill.example/a#ni-own'))
