// @vitest-environment jsdom
/**
 * The Reviews card (docs/plans/github-reviews.md, "Reviews on the app's own
 * list"): the person's pull requests from GET /api/account/github/reviews on
 * the shared ViewList and ViewBoard, what needs the person on top, All / Open /
 * Closed and whose in the header, the view's filters narrowing GitHub's search, a pull request opened over the list as a record (description,
 * files, checks, properties, linked actions) and a merge that always confirms
 * first, pinned to the head commit shown.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as React from 'react'
import { act } from 'react'
import { makeStore, mountRoot } from './page-card-harness'

const hoisted = vi.hoisted(() => ({ toastSuccess: vi.fn(), toastError: vi.fn() }))
vi.mock('@/lib/toast', () => ({ toast: { success: hoisted.toastSuccess, error: hoisted.toastError } }))
vi.mock('@/components/ui/markdown', () => ({ Markdown: ({ children }: { children: string }) => React.createElement('div', { 'data-md': '' }, children) }))
// jsdom cannot size the shared list's virtualizer: every row drawn.
vi.mock('@tanstack/react-virtual', () => ({
  useVirtualizer: (opts: { count: number; estimateSize: () => number }) => ({
    getVirtualItems: () => Array.from({ length: opts.count }, (_, index) => ({ index, key: index, start: index * opts.estimateSize(), size: opts.estimateSize(), end: (index + 1) * opts.estimateSize() })),
    getTotalSize: () => opts.count * opts.estimateSize(),
    measureElement: () => {},
    measure: () => {},
    scrollToIndex: () => {},
  }),
}))
vi.mock('../card-body', () => ({
  CardRecordPanel: ({ record }: { record: { type: string; id: string } }) => React.createElement('div', { 'data-record-panel': `${record.type}:${record.id}` }),
  useOpenRecords: () => {
    const [stack, setStack] = React.useState<Array<{ type: string; id: string }>>([])
    return { current: stack[stack.length - 1] ?? null, open: (r: { type: string; id: string }) => setStack((s) => [...s, r]), close: () => setStack([]) }
  },
}))

import ReviewsCard from '../pages/reviews-card'
import { cleanBody } from '../pages/reviews/pull-detail'
import type { PageCardSpec } from '@/lib/chat-cards/pages'
import type { ReviewPr } from '@/lib/github/reviews'

const spec: PageCardSpec = { kind: 'reviews', title: 'Reviews' }
const SHA = 'd'.repeat(40)
const ago = (hours: number) => new Date(Date.now() - hours * 3_600_000).toISOString()

const pr = (n: number, over: Partial<ReviewPr> = {}): ReviewPr => ({
  id: `PR_${n}`,
  repo: 'acme/app',
  number: n,
  title: `Change ${n}`,
  url: `https://github.com/acme/app/pull/${n}`,
  state: 'open',
  draft: false,
  mergeable: 'MERGEABLE',
  mergeState: 'CLEAN',
  reviewDecision: 'APPROVED',
  checks: 'SUCCESS',
  createdAt: ago(48),
  updatedAt: ago(n),
  additions: 12,
  deletions: 3,
  changedFiles: 1,
  headRef: 'eng-1-change',
  headSha: SHA,
  baseRef: 'main',
  author: { login: 'dana', avatarUrl: null },
  labels: [],
  assignees: [],
  permission: 'WRITE',
  mergeMethods: ['squash', 'merge'],
  byViewer: true,
  mine: true,
  reviewAsked: false,
  reviewAskedAt: null,
  pushedAt: ago(n),
  changesAskedAt: null, changesByViewer: false,
  unansweredAt: null,
  linked: [],
  ...over,
})

const READY = pr(1, { linked: [{ id: 'act-1', identifier: 'ENG-1', title: 'Fix it' }] })
const DRAFT = pr(2, { draft: true, mine: false, byViewer: false })
const FAILING = pr(3, { checks: 'FAILURE' })
const CLOSED = pr(4, { state: 'closed' })

let list: ReviewPr[]
let pull: (repo: string, n: number) => Response
let mergeAnswer: () => Response
const asked: string[] = []
const posts: unknown[] = []
let mount: ReturnType<typeof mountRoot>

const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { 'Content-Type': 'application/json' } })

beforeEach(() => {
  // jsdom has none: nothing scrolls into view by itself, so the closed ones wait for their button.
  vi.stubGlobal('IntersectionObserver', class { observe() {} unobserve() {} disconnect() {} })
  asked.length = 0
  posts.length = 0
  localStorage.clear()
  hoisted.toastSuccess.mockClear()
  hoisted.toastError.mockClear()
  list = [READY, DRAFT, FAILING, CLOSED]
  pull = (_repo, n) => {
    const p = list.find((x) => x.number === n)!
    return json({
      pr: p,
      body: 'Fixes the login.<!-- template hint -->',
      checks: [{ name: 'test', outcome: 'success', url: 'https://ci.test/1' }],
      files: [{ filename: 'src/a.ts', status: 'modified', additions: 1, deletions: 1, patch: '@@ -1,2 +1,2 @@\n-old\n+new\n same', previousFilename: null }],
      mergeBlocker: n === 1 ? null : 'It is a draft.',
    })
  }
  mergeAnswer = () => json({ merged: true, sha: 'e'.repeat(40) })
  vi.stubGlobal('fetch', async (input: unknown, init?: RequestInit) => {
    const url = new URL(String(input), 'http://localhost')
    asked.push(`${url.pathname}${url.search}`)
    if (url.pathname === '/api/account/github/reviews') {
      const open = url.searchParams.get('state') === 'open'
      const prs = list.filter((p) => (p.state === 'open') === open)
      if (open) return json({ viewer: { login: 'dana' }, total: prs.length, cursor: null, prs })
      const from = Number(url.searchParams.get('after') ?? 0)
      return json({ viewer: { login: 'dana' }, total: prs.length, cursor: from + 20 < prs.length ? String(from + 20) : null, prs: prs.slice(from, from + 20) })
    }
    if (url.pathname === '/api/account/github/reviews/pull') return pull(url.searchParams.get('repo')!, Number(url.searchParams.get('number')))
    if (url.pathname === '/api/account/github/reviews/merge') {
      posts.push(JSON.parse(String(init?.body)))
      return mergeAnswer()
    }
    return json({}, 404)
  })
  mount = mountRoot()
})
afterEach(() => {
  mount.unmount()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

const settle = async () => {
  await act(async () => {
    await new Promise((r) => setTimeout(r, 0))
  })
}
const q = <T extends Element = HTMLElement>(sel: string) => (mount.container.querySelector<T>(sel) ?? document.body.querySelector<T>(sel))
const rows = () => Array.from(mount.container.querySelectorAll<HTMLElement>('[data-list-row-id]')).map((r) => r.dataset.listRowId)
const row = (id: string) => `[data-list-row-id="${id}"]`
const groups = () => Array.from(mount.container.querySelectorAll<HTMLElement>('[data-list-group]')).map((g) => [g.dataset.listGroup, g.querySelectorAll('button span')[1].textContent])
const searchFor = async (words: string) => {
  await click('button[aria-label="Search pull requests"]')
  const field = mount.container.querySelector<HTMLInputElement>('input[aria-label="Search pull requests"], input[placeholder="Search pull requests…"]')!
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, words)
    field.dispatchEvent(new Event('input', { bubbles: true }))
  })
  await settle()
}
/** A menu opens on a press down, not a click. */
const pickWhose = async (section: string) => {
  await act(async () => void q('[data-reviews-whose]')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })))
  await settle()
  await click(`[role="menuitemradio"][data-reviews-section="${section}"]`)
}
const click = async (sel: string) => {
  await act(async () => q(sel)!.click())
  await settle()
}

async function render(lists?: Record<string, Record<string, unknown>>) {
  const store = makeStore('rev-1', spec)
  if (lists) store.update('rev-1', { lists })
  await mount.render(React.createElement(ReviewsCard, { toolCallId: 'rev-1', spec, store, fullScreen: true }))
  await settle()
}

describe('ReviewsCard', () => {
  it("opens on everything, what needs the person on top in its order, whatever an older page saved on the device", async () => {
    localStorage.setItem('ni:reviews:prefs', JSON.stringify({ section: 'review_requests', state: 'open' }))
    list = [
      FAILING,
      pr(5, { draft: true, headRef: 'claude/pickup-form' }),
      READY,
      pr(6, { reviewAsked: true, mine: false, byViewer: false, headRef: 'copilot/captions' }),
      pr(7, { checks: 'PENDING' }),
      pr(8, { draft: true, updatedAt: ago(24 * 40), pushedAt: ago(24 * 40) }),
      CLOSED,
    ]
    await render()
    expect(asked.filter((a) => a.includes('/reviews?'))).toEqual(['/api/account/github/reviews?section=any&state=open', '/api/account/github/reviews?section=any&state=closed'])
    expect(groups()).toEqual([['needs', '4'], ['open', '1'], ['quiet', '1'], ['closed', '1']])
    // The quiet one is folded.
    expect(rows()).toEqual(['acme/app#6', 'acme/app#1', 'acme/app#5', 'acme/app#3', 'acme/app#7', 'acme/app#4'])
    const text = (id: string) => q(row(id))!.textContent
    expect(text('acme/app#6')).toContain('Asked for your review')
    expect(text('acme/app#6')).toContain('Copilot')
    expect(text('acme/app#1')).toContain('Ready to merge')
    expect(text('acme/app#5')).toContain('Finished draft')
    expect(text('acme/app#5')).toContain('Claude Code')
    expect(text('acme/app#3')).toContain('Checks fail')
    expect(text('acme/app#3')).toContain('You')
    expect(text('acme/app#7')).toContain('Checks running')
    await click('[data-list-group="quiet"] button')
    expect(rows()).toContain('acme/app#8')
  })

  it('says nothing needs them, and still shows the rest', async () => {
    list = [pr(7, { checks: 'PENDING' }), CLOSED]
    await render()
    expect(q('[data-group-note]')!.textContent).toBe('Nothing needs you. Each one below comes up here when it’s your turn.')
    expect(rows()).toEqual(['acme/app#7', 'acme/app#4'])
  })

  it('All, Open and Closed pick what shows, asking GitHub nothing more', async () => {
    await render()
    const before = asked.length
    await click('[data-reviews-state="open"]')
    expect(groups().map(([key]) => key)).toEqual(['needs', 'open'])
    await click('[data-reviews-state="closed"]')
    expect(rows()).toEqual(['acme/app#4'])
    expect(asked.length).toBe(before)
  })

  it('reads every open one, page after page, and the closed ones 20 at a time', async () => {
    list = Array.from({ length: 45 }, (_, i) => pr(100 + i, { state: 'merged' }))
    await render()
    expect(groups()).toEqual([['needs', '0'], ['closed', '45']])
    expect(rows()).toHaveLength(20)
    const more = Array.from(mount.container.querySelectorAll('button')).find((b) => b.textContent === 'Show more (25)')!
    await act(async () => more.click())
    await settle()
    expect(rows()).toHaveLength(40)
    expect(asked.at(-1)).toBe('/api/account/github/reviews?section=any&state=closed&after=20')
  })

  it('keeps the older closed ones in reach of a search that finds nothing yet', async () => {
    list = [READY, ...Array.from({ length: 30 }, (_, i) => pr(100 + i, { state: 'merged', title: i === 29 ? 'Rare words' : 'Common' }))]
    await render()
    await searchFor('rare')
    expect(q('[data-reviews-empty]')).toBeNull()
    const more = Array.from(mount.container.querySelectorAll('button')).find((b) => b.textContent === 'Show more')!
    await act(async () => more.click())
    await settle()
    expect(rows()).toEqual(['acme/app#129'])
  })

  it('stays folded as the person left it, after an empty choice took the list away', async () => {
    await render()
    await click('[data-list-group="closed"] button')
    expect(rows()).not.toContain('acme/app#4')
    const all = list
    list = []
    await pickWhose('assigned')
    expect(q('[data-reviews-empty]')).not.toBeNull()
    list = all
    await click('[data-reviews-everything]')
    expect(rows()).toContain('acme/app#1')
    expect(rows()).not.toContain('acme/app#4')
  })

  it('narrows to whose from the menu, and offers a way back when that finds nothing', async () => {
    await render()
    list = []
    await pickWhose('assigned')
    expect(asked.slice(-2)).toEqual(['/api/account/github/reviews?section=assigned&state=open', '/api/account/github/reviews?section=assigned&state=closed'])
    expect(q('[data-reviews-empty]')!.textContent).toBe('None assigned to you')
    list = [READY]
    await click('[data-reviews-everything]')
    expect(asked.at(-1)).toBe('/api/account/github/reviews?section=any&state=closed')
    expect(rows()).toEqual(['acme/app#1'])
  })

  it('says so when there are none at all, with nothing to go back to', async () => {
    list = []
    await render()
    expect(q('[data-reviews-empty]')!.textContent).toBe('No pull requests yet. When you or an agent opens one on GitHub, it shows up here.')
    expect(q('[data-reviews-everything]')).toBeNull()
  })

  it('a merged one leaves "Needs you" for the top of Closed at once, though the search still says open', async () => {
    await render()
    expect(groups()[0]).toEqual(['needs', '2'])
    await click(row('acme/app#1'))
    await click('[data-reviews-merge]')
    await act(async () => document.body.querySelector<HTMLElement>('[data-reviews-merge-confirm]')!.click())
    await settle()
    expect(groups()[0]).toEqual(['needs', '1'])
    expect(rows().slice(-2)).toEqual(['acme/app#1', 'acme/app#4'])
  })

  it('asks again while GitHub still works out whether one merges', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    try {
      list = [pr(1, { mergeable: 'UNKNOWN', mergeState: 'UNKNOWN' })]
      await render()
      expect(q(row('acme/app#1'))!.textContent).toContain('Checking')
      list = [READY]
      await act(async () => void (await vi.advanceTimersByTimeAsync(3_100)))
      await settle()
      expect(q(row('acme/app#1'))!.textContent).toContain('Ready to merge')
    } finally {
      vi.useRealTimers()
    }
  })

  it("narrows GitHub's search by the view's plain filters and sort, and applies the rest to the rows", async () => {
    await render({
      github_pr: {
        filters: [
          { id: 'f1', field: 'repo', operator: 'is', value: ['acme/app'] },
          { id: 'f2', field: 'checks', operator: 'is', value: ['failing'] },
        ],
        ordering: [{ field: 'created_at', direction: 'desc' }],
      },
    })
    expect(asked[0]).toContain('repo=acme%2Fapp')
    expect(asked[0]).toContain('sort=created')
    expect(rows()).toEqual(['acme/app#3'])
  })

  it('draws the board by stage, closed-unmerged ones noted under it', async () => {
    await render({ github_pr: { layout: 'board' } })
    expect(rows().sort()).toEqual(['acme/app#1', 'acme/app#2', 'acme/app#3'])
    expect(q('[data-reviews-closed-note]')!.textContent).toContain('1 closed without merging')
  })

  it('opens a pull request over the list: description without template comments, checks, properties, linked actions, and GitHub for reviewing', async () => {
    const open = vi.fn()
    vi.stubGlobal('open', open)
    await render()
    await click(row('acme/app#1'))
    expect(asked).toContain('/api/account/github/reviews/pull?repo=acme%2Fapp&number=1')
    const panel = q('[data-reviews-panel="acme/app#1"]')!
    expect(panel.querySelector('[data-md]')!.textContent).toBe('Fixes the login.')
    await click('[data-reviews-tab="checks"]')
    expect(q('[data-reviews-checks]')!.textContent).toContain('test')
    expect(q('[data-reviews-prop="Review"]')!.textContent).toContain('Approved')
    expect(q('[data-reviews-prop="Repository"]')!.textContent).toContain('acme/app')
    await click('[data-reviews-github]')
    expect(open).toHaveBeenCalledWith('https://github.com/acme/app/pull/1', '_blank', 'noopener,noreferrer')
    await click('[data-reviews-linked="act-1"]')
    expect(q('[data-record-panel="action:act-1"]')).not.toBeNull()
  })

  it('in a card, an action opened from a pull request covers it: the pull request\'s header controls leave the header (a review, 11-23)', async () => {
    const right = document.createElement('div')
    document.body.append(right)
    const { CardHeaderSlotsProvider } = await import('../card-header-slot')
    await mount.render(
      React.createElement(CardHeaderSlotsProvider, { value: { left: null, right } }, React.createElement(ReviewsCard, { toolCallId: 'rev-1', spec, store: makeStore('rev-1', spec), fullScreen: true })),
    )
    await settle()
    await click(row('acme/app#1'))
    // The pull request's arrows in the header; its sections on its own first row, never there.
    expect(right.querySelectorAll('.lucide-chevron-up').length).toBe(1)
    expect(right.querySelector('[role="tablist"]')).toBeNull()
    await click('[data-reviews-linked="act-1"]')
    expect(q('[data-record-panel="action:act-1"]')).not.toBeNull()
    // Covered: the pull request's arrows leave the header while the action is over it.
    expect(right.querySelector('.lucide-chevron-up')).toBeNull()
    right.remove()
  })

  it('steps to the next pull request from the open one', async () => {
    await render()
    await click(row('acme/app#1'))
    const next = Array.from(document.body.querySelectorAll<HTMLButtonElement>('button')).find((b) => b.querySelector('.lucide-chevron-down') && !b.closest('[data-reviews-whose], [data-list-group]'))!
    await act(async () => next.click())
    await settle()
    // The next row as the page groups them: the other one that needs the person.
    expect(q('[data-reviews-panel="acme/app#3"]')).not.toBeNull()
  })

  it('shows the files changed as a read-only diff', async () => {
    await render()
    await click(row('acme/app#1'))
    await click('[data-reviews-tab="files"]')
    const file = q('[data-reviews-file="src/a.ts"]')!
    expect(Array.from(file.querySelectorAll<HTMLElement>('[data-diff]')).map((r) => r.dataset.diff)).toEqual(['hunk', 'del', 'add', 'ctx'])
    expect(file.querySelector('textarea, input, [contenteditable]')).toBeNull()
  })

  it('merges only after the confirm, pinned to the head it showed, with the method picked', async () => {
    await render()
    await click(row('acme/app#1'))
    await click('[data-reviews-merge]')
    // Nothing merges before the confirm.
    expect(posts).toEqual([])
    const merge = document.body.querySelector<HTMLInputElement>('[data-reviews-method="merge"]')!
    await act(async () => merge.click())
    await act(async () => document.body.querySelector<HTMLElement>('[data-reviews-merge-confirm]')!.click())
    await settle()
    expect(posts).toEqual([{ repo: 'acme/app', number: 1, method: 'merge', sha: SHA }])
    expect(hoisted.toastSuccess).toHaveBeenCalledWith('Merged acme/app#1')
  })

  it('offers no merge while something blocks it, and says what', async () => {
    await render()
    await click(row('acme/app#2'))
    expect(q<HTMLButtonElement>('[data-reviews-merge]')!.disabled).toBe(true)
    expect(q('[data-reviews-merge-blocker]')!.textContent).toBe('It is a draft.')
  })

  it('says GitHub refused the merge in its own words', async () => {
    mergeAnswer = () => json({ error: 'Required status check is expected.', code: 'merge_refused' }, 409)
    await render()
    await click(row('acme/app#1'))
    await click('[data-reviews-merge]')
    await act(async () => document.body.querySelector<HTMLElement>('[data-reviews-merge-confirm]')!.click())
    await settle()
    expect(hoisted.toastError).toHaveBeenCalledWith('Required status check is expected.')
  })

  it('points to Connectors when GitHub is not connected', async () => {
    vi.stubGlobal('fetch', async () => json({ error: 'Connect GitHub in Settings › Connectors to see your pull requests.', code: 'github_not_connected' }, 409))
    await render()
    expect(q('[data-reviews-error="github_not_connected"]')!.textContent).toContain('Connect GitHub')
    expect(q<HTMLAnchorElement>('[data-reviews-error] a')!.getAttribute('href')).toBe('/account/settings/connectors')
  })

  it('moves with J and K, and opens with Enter', async () => {
    // jsdom lays nothing out: the list reads as shown.
    vi.spyOn(Element.prototype, 'getClientRects').mockReturnValue([{}] as unknown as DOMRectList)
    // Nor has it CSS.escape, which scrolling the row into view uses.
    vi.stubGlobal('CSS', { escape: (v: string) => v.replace(/["\\]/g, '\\$&') })
    await render()
    const key = (k: string) => act(async () => { document.body.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true })) })
    await key('j')
    await key('j')
    await key('Enter')
    await settle()
    expect(q('[data-reviews-panel="acme/app#3"]')).not.toBeNull()
  })
})

describe('opened on one pull request (a GitHub notice)', () => {
  it('opens its panel, even one not in the section listed', async () => {
    list = [READY]
    pull = (_repo, n) => json({ pr: pr(n, { title: 'From a notice' }), body: '', checks: [], files: [], mergeBlocker: 'It is a draft.' })
    const onSpec: PageCardSpec = { kind: 'reviews', title: 'Reviews', target: { type: 'github_pr', id: 'acme/app#9', label: 'From a notice' } }
    await mount.render(React.createElement(ReviewsCard, { toolCallId: 'rev-2', spec: onSpec, store: makeStore('rev-2', onSpec), fullScreen: true }))
    await settle()
    expect(asked).toContain('/api/account/github/reviews/pull?repo=acme%2Fapp&number=9')
    expect(q('[data-reviews-panel="acme/app#9"]')!.textContent).toContain('From a notice')
  })
})

describe('cleanBody', () => {
  it('drops HTML comments', () => {
    expect(cleanBody('<!-- hi -->\nBody <!--\nmore\n--> end')).toBe('Body  end')
  })
})
