// @vitest-environment jsdom
/**
 * SEO's Site audit in its card: what the card itself has to get right. The
 * list of checks and how each ended, one check as the card's place with its
 * tab, its breadcrumb and menu in the card's header, stopping, deleting, and
 * one check at a time. The fix list's own behaviour is tested over the real
 * routes in app/account/(dashboard)/seo/__tests__/fix-list-page.test.tsx.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as React from 'react'
import { act } from 'react'
import { makeStore, mountRoot } from './page-card-harness'
import { seoHeaderHosts } from './seo-header-hosts'
import { stubAppFetch } from '@/test/app-fetch-stub'

const hoisted = vi.hoisted(() => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }) }))
vi.mock('@/lib/toast', () => ({ toast: hoisted.toast }))
vi.mock('thinking-orbs', () => ({ ThinkingOrb: () => React.createElement('span', { 'data-thinking-orb': '' }) }))

import SeoAuditCard from '../pages/seo-audit-card'
import type { PageCardSpec } from '@/lib/chat-cards/pages'
import type { ChatCardStore } from '../card-store'
import type { SiteAuditDetail, SiteAuditPageRow, SiteAuditView } from '@/lib/seo/audit/view'
import type { FixListView } from '@/lib/seo/fixes/types'

const spec: PageCardSpec = { kind: 'seo_audit', title: 'Site audit' }
const LIMITS = { min_pages: 10, default_pages: 100, max_pages: 1000 }
const A1 = '11111111-1111-4111-8111-111111111111'
const A2 = '22222222-2222-4222-8222-222222222222'
const A3 = '33333333-3333-4333-8333-333333333333'

const audit = (id: string, extra: Partial<SiteAuditView> = {}): SiteAuditView => ({
  id,
  start_url: 'https://fernhillstudio.example/',
  host: 'fernhillstudio.example',
  status: 'completed',
  phase: 'done',
  max_pages: 100,
  pages_crawled: 42,
  pages_queued: 42,
  counts: { critical: 2, warning: 0, info: 5 },
  to_fix: 5,
  error: null,
  started_by: 'user-me',
  created_at: '2026-11-12T10:00:00Z',
  started_at: '2026-11-12T10:00:00Z',
  completed_at: '2026-11-12T10:03:00Z',
  ...extra,
})
const DONE = audit(A1)
const RUNNING = audit(A2, { host: 'shop.fernhillstudio.example', status: 'running', phase: 'crawl', pages_crawled: 17, pages_queued: 60, counts: { critical: 0, warning: 0, info: 0 }, completed_at: null })
const FAILED = audit(A3, { host: 'old.fernhillstudio.example', status: 'failed', phase: 'discovery', pages_crawled: 0, pages_queued: 0, counts: { critical: 0, warning: 0, info: 0 }, error: 'The site did not answer.' })

const DETAIL: SiteAuditDetail = { audit: DONE, issues: [] }
const LIST: FixListView = {
  mode: 'none',
  host: 'fernhillstudio.example',
  place: null,
  canChange: false,
  pages: { read: 42, gone: 0, hidden: 0 },
  rows: [],
  couldFix: 0,
  work: null,
  busy: null,
  fixed: [],
  byHand: [],
  readers: null,
  questions: [],
  ignored: [],
  cut: null,
}
const PAGES: SiteAuditPageRow[] = [
  { id: 'p1', url: 'https://fernhillstudio.example/', status_code: 200, fetch_class: 'ok', redirect_url: null, title: 'Fernhill Studio', meta_description: null, canonical_url: null, h1_count: 1, word_count: 812, images_total: 4, images_missing_alt: 0, internal_link_count: 24, external_link_count: 3, has_structured_data: true, is_indexable: true, crawl_depth: 0, in_sitemap: true, response_time_ms: 210 },
  { id: 'p2', url: 'https://fernhillstudio.example/old-shop', status_code: 404, fetch_class: 'ok', redirect_url: null, title: null, meta_description: null, canonical_url: null, h1_count: 0, word_count: 0, images_total: 0, images_missing_alt: 0, internal_link_count: 0, external_link_count: 0, has_structured_data: false, is_indexable: true, crawl_depth: null, in_sitemap: false, response_time_ms: 90 },
  { id: 'p3', url: 'https://fernhillstudio.example/members', status_code: 403, fetch_class: 'blocked', redirect_url: null, title: null, meta_description: null, canonical_url: null, h1_count: 0, word_count: 0, images_total: 0, images_missing_alt: 0, internal_link_count: 0, external_link_count: 0, has_structured_data: false, is_indexable: true, crawl_depth: 2, in_sitemap: true, response_time_ms: 40 },
]

let routes: Record<string, unknown>
let posts: Array<{ path: string; body: unknown }>
let postAnswer: (path: string, body: unknown) => { status: number; body: unknown }
let fetchMock: ReturnType<typeof stubAppFetch>
let mount: ReturnType<typeof mountRoot>
let store: ChatCardStore

beforeEach(() => {
  // A card's place is kept per device (card-storage.ts): each test starts on the index.
  window.localStorage.clear()
  hoisted.toast.mockClear()
  hoisted.toast.error.mockClear()
  posts = []
  routes = {
    '/api/account/seo/audits': { audits: [RUNNING, DONE, FAILED], default_url: 'https://fernhillstudio.example', limits: LIMITS },
    [`/api/account/seo/audits/${A1}`]: DETAIL,
    [`/api/account/seo/audits/${A3}`]: { audit: FAILED, issues: [] },
    [`/api/account/seo/audits/${A1}/fixes`]: { list: LIST },
    [`/api/account/seo/audits/${A1}/pages`]: { pages: PAGES, next_offset: null },
  }
  postAnswer = () => ({ status: 201, body: { audit: audit('44444444-4444-4444-8444-444444444444', { status: 'queued', phase: 'discovery' }) } })
  fetchMock = stubAppFetch(routes)
  const get = fetchMock.getMockImplementation()!
  fetchMock.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
    if (init?.method === 'POST' || init?.method === 'DELETE') {
      const path = String(input)
      const body = init.body ? JSON.parse(String(init.body)) : null
      posts.push({ path, body })
      const answer = postAnswer(path, body)
      return new Response(JSON.stringify(answer.body), { status: answer.status, headers: { 'Content-Type': 'application/json' } })
    }
    return get(input, init)
  })
  mount = mountRoot()
  store = makeStore('seo-1', spec)
})
afterEach(() => {
  mount.unmount()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

const settle = async (ms = 0) => {
  await act(async () => {
    await new Promise((r) => setTimeout(r, ms))
  })
}
const q = <T extends Element = HTMLElement>(sel: string) => document.body.querySelector<T>(sel)
const all = (sel: string) => Array.from(document.body.querySelectorAll<HTMLElement>(sel))
const click = async (sel: string) => {
  await act(async () => q(sel)!.click())
  await settle()
  await settle()
}
const asked = () => fetchMock.mock.calls.map(([input]) => String(input))

async function render() {
  await mount.render(React.createElement(SeoAuditCard, { toolCallId: 'seo-1', spec, store, fullScreen: true }))
  await settle()
}

const open = (a: SiteAuditView) => store.update('seo-1', { at: { type: 'seo_audit', id: a.id, label: a.host } })

describe('SeoAuditCard: your checks', () => {
  it('the first run starts one from the address it knows, and opens it as the card’s place', async () => {
    routes['/api/account/seo/audits'] = { audits: [], default_url: 'https://fernhillstudio.example', limits: LIMITS }
    await render()
    expect(q('[data-seo-first-run]')!.textContent).toContain('See what keeps people from finding you')
    // Nothing to start twice: the form is right there.
    expect(q('[data-seo-new-audit]')).toBeNull()
    await click('[data-seo-start]')
    expect(posts).toEqual([{ path: '/api/account/seo/audits', body: { url: 'https://fernhillstudio.example', max_pages: 100 } }])
    expect(store.state('seo-1').at).toMatchObject({ type: 'seo_audit', id: '44444444-4444-4444-8444-444444444444', label: 'fernhillstudio.example' })
  })

  it('says a wrong address beside the field, never in a toast', async () => {
    routes['/api/account/seo/audits'] = { audits: [], default_url: null, limits: LIMITS }
    postAnswer = () => ({ status: 400, body: { error: 'That isn’t a public website.', code: 'BAD_REQUEST', details: { code: 'NOT_PUBLIC' } } })
    await render()
    const input = q<HTMLInputElement>('[data-seo-start-url]')!
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 'localhost:3000')
      input.dispatchEvent(new Event('input', { bubbles: true }))
    })
    await click('[data-seo-start]')
    expect(q('[data-seo-start-error]')!.textContent).toBe('That isn’t a public website.')
    expect(hoisted.toast.error).not.toHaveBeenCalled()
    expect(store.state('seo-1').at ?? null).toBeNull()
  })

  it('a row per check: what there was to fix, or how it ended', async () => {
    const old = audit('55555555-5555-4555-8555-555555555555', { to_fix: null })
    const good = audit('66666666-6666-4666-8666-666666666666', { to_fix: 0 })
    routes['/api/account/seo/audits'] = { audits: [RUNNING, DONE, FAILED, { ...DONE, id: '77777777-7777-4777-8777-777777777777', status: 'canceled' }, old, good], default_url: null, limits: LIMITS }
    await render()
    // `old` is from before the fix list: it counts its findings.
    expect(all('[data-seo-audit-row]').map((r) => r.lastElementChild!.textContent)).toEqual(['Reading it now', '5 to fix', 'Couldn’t be read', 'You stopped it', '2 findings', 'Nothing to fix'])
    const button = q<HTMLButtonElement>('[data-seo-new-audit]')!
    expect(button.disabled).toBe(true)
    expect(button.title).toContain('shop.fernhillstudio.example')
  })

  it('a failed read: a line and a way to try again', async () => {
    delete routes['/api/account/seo/audits']
    await render()
    expect(q('[data-seo-error]')!.textContent).toContain('I couldn’t load your checks.')
    routes['/api/account/seo/audits'] = { audits: [DONE], default_url: null, limits: LIMITS }
    await click('[data-seo-error] button')
    expect(all('[data-seo-audit-row]')).toHaveLength(1)
  })

  it('a start while one runs opens the running check instead', async () => {
    routes['/api/account/seo/audits'] = { audits: [DONE], default_url: 'https://fernhillstudio.example', limits: LIMITS }
    routes[`/api/account/seo/audits/${A2}`] = { audit: RUNNING, issues: [] }
    postAnswer = () => ({ status: 409, body: { error: 'An audit is already running.', code: 'AUDIT_ALREADY_RUNNING', details: { audit: RUNNING } } })
    await render()
    await click('[data-seo-new-audit]')
    expect(q('[data-seo-start-dialog]')).not.toBeNull()
    await click('[data-seo-start-dialog] [data-seo-start]')
    expect(store.state('seo-1').at).toMatchObject({ type: 'seo_audit', id: A2 })
  })
})

describe('SeoAuditCard: one check', () => {
  it('opens as the card’s place, and its tab is the card’s', async () => {
    await render()
    await click(`[data-seo-audit-row="${A1}"] button`)
    expect(store.state('seo-1').at).toMatchObject({ type: 'seo_audit', id: A1, label: 'fernhillstudio.example' })
    expect(document.body.textContent).toContain('Nothing to fix')
    await click('[data-seo-tab="pages"]')
    expect(store.state('seo-1').tab).toBe('pages')
    expect(asked()).toContain(`/api/account/seo/audits/${A1}/pages`)
    expect(all('[data-seo-page-row]')).toHaveLength(3)
    routes[`/api/account/seo/audits/${A1}/pages?show=errors`] = { pages: [PAGES[1], PAGES[2]], next_offset: null }
    await click('[data-seo-pages-filter="errors"]')
    expect(all('[data-seo-page-row]')).toHaveLength(2)
  })

  it('while it reads: its steps, and Stop', async () => {
    routes[`/api/account/seo/audits/${A2}`] = { audit: RUNNING, issues: [] }
    open(RUNNING)
    await render()
    expect(q('[data-seo-checking="crawl"]')!.textContent).toContain('17 of about 60')
    expect(q('[data-seo-run-again]')).toBeNull()
    // The list is not asked for before there is one.
    expect(asked()).not.toContain(`/api/account/seo/audits/${A2}/fixes`)
    postAnswer = () => ({ status: 200, body: { audit: { ...RUNNING, status: 'canceled' } } })
    routes[`/api/account/seo/audits/${A2}`] = { audit: { ...RUNNING, status: 'canceled' }, issues: [] }
    routes[`/api/account/seo/audits/${A2}/fixes`] = { list: LIST }
    await click('[data-seo-stop]')
    expect(posts.map((p) => p.path)).toEqual([`/api/account/seo/audits/${A2}/cancel`])
    expect(document.body.textContent).toContain('I stopped after 17 pages')
  })

  it('a website that couldn’t be read: why, and trying the same address again', async () => {
    open(FAILED)
    await render()
    expect(document.body.textContent).toContain('The site did not answer.')
    expect(q('[role="tab"]')).toBeNull()
    await click('[data-seo-failed] button')
    expect(posts).toEqual([{ path: '/api/account/seo/audits', body: { url: 'https://fernhillstudio.example/', max_pages: 100 } }])
  })

  it('deleting asks first, then goes back to the checks', async () => {
    postAnswer = () => ({ status: 200, body: { deleted: true } })
    open(DONE)
    await render()
    await click('[data-seo-audit-menu]')
    await click('[data-seo-delete]')
    const dialog = q('[role="alertdialog"], [role="dialog"]')!
    expect(dialog.textContent).toContain('Delete this check?')
    expect(dialog.textContent).toContain('Fixes that are online stay online.')
    expect(posts).toEqual([])
    const yes = Array.from(dialog.querySelectorAll<HTMLButtonElement>('button')).find((b) => b.textContent === 'Delete')!
    await act(async () => yes.click())
    await settle()
    await settle()
    expect(posts).toEqual([{ path: `/api/account/seo/audits/${A1}`, body: null }])
    expect(store.state('seo-1').at).toBeNull()
  })
})

describe('SeoAuditCard: in a card’s header', () => {
  // The page never repeats its title: its controls are the header's, and a check is a breadcrumb after the card's title.
  let hosts: ReturnType<typeof seoHeaderHosts>
  beforeEach(() => {
    hosts = seoHeaderHosts()
  })
  afterEach(() => hosts.remove())
  const renderInCard = async () => {
    await mount.render(hosts.wrap(React.createElement(SeoAuditCard, { toolCallId: 'seo-1', spec, store, fullScreen: true })))
    await settle()
  }

  it('the checks: New check is a pill at the header’s right', async () => {
    await renderInCard()
    expect(mount.container.querySelector('[data-seo-new-audit]')).toBeNull()
    const button = hosts.right.querySelector<HTMLButtonElement>('[data-seo-new-audit]')!
    expect(button.textContent).toBe('New check')
    expect(button.className).toContain('rounded-full')
  })

  it('a check: the site is the breadcrumb, Check again and the menu are the header’s, and the title goes back', async () => {
    open(DONE)
    await renderInCard()
    expect(hosts.trail.textContent).toBe('fernhillstudio.example')
    expect(mount.container.querySelector('[data-seo-audit-menu]')).toBeNull()
    expect(hosts.right.querySelector('[data-seo-run-again]')!.textContent).toBe('Check again')
    expect(hosts.right.querySelector('[data-seo-audit-menu]')).not.toBeNull()
    await act(async () => hosts.back()!.go())
    await settle()
    expect(store.state('seo-1').at).toBeNull()
    expect(hosts.trail.childElementCount).toBe(0)
  })
})
