/**
 * The Site audit page's small words: counts, when, a page's answer, and the
 * start dialog's page presets held to the route's bounds.
 */
import { describe, expect, it } from 'vitest'
import { pagePresets } from '../start-audit'
import { count, pageStatus, pathOf, relativeWhen } from '../ui-helpers'

describe('counts', () => {
  it('are plural-aware', () => {
    expect(count(1, 'page')).toBe('1 page')
    expect(count(1204, 'page')).toBe('1,204 pages')
  })

  it('say when, relative to now', () => {
    const now = new Date('2026-11-12T12:00:00Z')
    expect(relativeWhen('2026-11-12T11:59:40Z', now)).toBe('just now')
    expect(relativeWhen('2026-11-12T11:59:00Z', now)).toBe('1 minute ago')
    expect(relativeWhen('2026-11-12T09:00:00Z', now)).toBe('3 hours ago')
    expect(relativeWhen('2026-11-11T11:00:00Z', now)).toBe('yesterday')
    expect(relativeWhen('2026-11-09T12:00:00Z', now)).toBe('3 days ago')
    expect(relativeWhen(null, now)).toBe('')
  })
})

describe('a crawled page', () => {
  it('shows its answer: the code, or what stood in the way', () => {
    expect(pageStatus({ status_code: 200, fetch_class: 'ok' })).toEqual({ text: '200', tone: 'ok' })
    expect(pageStatus({ status_code: 301, fetch_class: 'ok' })).toEqual({ text: '301', tone: 'redirect' })
    expect(pageStatus({ status_code: 404, fetch_class: 'ok' })).toEqual({ text: '404', tone: 'error' })
    expect(pageStatus({ status_code: 403, fetch_class: 'blocked' })).toEqual({ text: 'Blocked', tone: 'error' })
    expect(pageStatus({ status_code: 429, fetch_class: 'rate_limited' })).toEqual({ text: 'Rate limited', tone: 'error' })
    expect(pageStatus({ status_code: null, fetch_class: 'error' })).toEqual({ text: 'Failed', tone: 'error' })
  })

  it('is shown by its path', () => {
    expect(pathOf('https://fernhillstudio.example/')).toBe('/')
    expect(pathOf('https://fernhillstudio.example/shop?tag=linen')).toBe('/shop?tag=linen')
    expect(pathOf('not a url')).toBe('not a url')
  })
})

describe('the start dialog’s page presets', () => {
  it('are held to the route’s bounds, the default among them', () => {
    expect(pagePresets({ min_pages: 10, default_pages: 100, max_pages: 1000 })).toEqual([50, 100, 250, 500, 1000])
    expect(pagePresets({ min_pages: 10, default_pages: 100, max_pages: 300 })).toEqual([50, 100, 250])
    expect(pagePresets({ min_pages: 10, default_pages: 150, max_pages: 300 })).toEqual([50, 100, 150, 250])
  })
})
