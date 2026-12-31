// @vitest-environment jsdom
/**
 * The workspace-wide active-run feed meeting the list detail (§B5b).
 *
 * The polls resume an unknown live search at MOUNT and never again, which was
 * complete while the only way to start one was a button on this page. The chat
 * starts them beside the list without unmounting anything, and so do another
 * tab and a teammate, so the feed fills the gap. The seam it creates is the
 * whole reason this suite exists:
 *
 *   - An EMPTY banner is filled by the feed. That is the feature.
 *   - A step of a press brings in its PRESS, once, not itself as a run.
 *   - A banner already showing a LIVE run is left to the 3s poll. The feed's copy
 *     is staler by construction, and adopting it every 5s would make the banner
 *     tick backwards twice a minute.
 *   - A banner showing a search the USER OPENED out of Past searches is left
 *     alone entirely. The feed hands out a fresh object every poll, so a guard
 *     that only knew "am I already following this run" would pass on every one
 *     of them and yank the user off the run they deliberately opened, forever.
 *
 * That last case is the regression this file was written for.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'

;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true

vi.mock('@/lib/toast', () => ({ toast: { error: vi.fn(), success: vi.fn() } }))
vi.mock('thinking-orbs', () => ({ ThinkingOrb: () => null }))
vi.mock('@/components/views/unified-view-layout', () => ({
  UnifiedViewLayout: () => null,
}))
vi.mock('../../views/company-detail-panel', () => ({ CompanyDetailPanel: () => null }))
vi.mock('../../views/contact-detail-panel', () => ({ ContactDetailPanel: () => null }))

const fetchList = vi.fn()
const fetchRuns = vi.fn()
const fetchRun = vi.fn()
const fetchPress = vi.fn()
const fetchAngles = vi.fn()
vi.mock('../api', async () => {
  const actual = await vi.importActual<typeof import('../api')>('../api')
  return {
    ...actual,
    fetchPress: (by: unknown) => fetchPress(by),
    fetchReady: () => Promise.reject(new Error('not under test')),
    fetchList: (id: string) => fetchList(id),
    fetchRuns: (listId: string, limit?: number) => fetchRuns(listId, limit),
    fetchRun: (id: string) => fetchRun(id),
    fetchSequenced: () => Promise.resolve({}),
    fetchAngles: (id: string) => fetchAngles(id),
  }
})

/**
 * The feed is stubbed at the HOOK rather than at `fetchActiveRuns`, so a test
 * can hand the page a specific run at a specific moment without driving the
 * hook's own two-speed timer. The hook's fetching and cadence are pinned next
 * door in `use-active-runs.test.tsx`.
 */
let feedRun: ActiveRunPayload | null = null
vi.mock('../use-active-runs', () => ({
  useActiveRuns: () => ({
    runs: feedRun ? [feedRun] : [],
    // A NEW Map (and a new run object) every render — exactly what the real
    // hook produces on each 5s poll, and the thing a weak guard trips over.
    byListId: new Map(feedRun ? [[feedRun.list_id, { ...feedRun }]] : []),
    loading: false,
    reload: () => {},
  }),
}))

import { ListDetail } from '../list-detail'
import type { ActiveRunPayload } from '../api'
import { LIST, entry } from './fixtures'
import { press, pressPayload, run } from './run-fixtures'

const COUNTS = { discovered: 8, shortlisted: 0, saved: 2, dismissed: 1, total: 11 }
const ENTRIES = [entry({ id: 'e1', fit_score: 90, stage: 'discovered' })]

/** The feed's row shape: a run plus the list name the endpoint joins in. */
function active(overrides: Parameters<typeof run>[0] = {}): ActiveRunPayload {
  return { ...run(overrides), list_name: 'Series A fintech' }
}

let container: HTMLDivElement
let root: Root

beforeEach(() => {
  feedRun = null
  fetchRun.mockReset()
  fetchAngles.mockReset().mockResolvedValue([])
  fetchPress.mockReset().mockResolvedValue(pressPayload())
  window.localStorage.clear()
  fetchRuns.mockReset().mockResolvedValue([])
  fetchList.mockReset().mockResolvedValue({ list: LIST, entries: ENTRIES, entry_counts: COUNTS })
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
})

afterEach(() => {
  act(() => root.unmount())
  container.remove()
  vi.useRealTimers()
})

const noop = () => {}

async function render() {
  await act(async () => {
    root.render(<ListDetail listId="list-1" onBack={noop} onNameLoaded={noop} />)
  })
  await act(async () => {})
}

/** Re-render without changing props — the way a 5s feed poll reaches the page. */
async function feedTick() {
  await act(async () => {
    root.render(<ListDetail listId="list-1" onBack={noop} onNameLoaded={noop} />)
  })
  await act(async () => {})
}

/**
 * One banner, live or ended, and only a live one carries Stop: the cleanest
 * read of "a LIVE search is what this page is showing".
 */
function liveBanner(): boolean {
  const stop = document.body.querySelector('[data-stop-search]') !== null
  expect(document.body.querySelector('[data-list-banner="live"]') !== null).toBe(stop)
  return stop
}

describe('ListDetail — adopting a run from the active-run feed', () => {
  it('fills an EMPTY banner with a run started elsewhere', async () => {
    await render()
    expect(liveBanner()).toBe(false)

    feedRun = active({ id: 'agent-run', status: 'running' })
    await feedTick()

    expect(liveBanner()).toBe(true)
  })

  it('does not re-adopt the same run on every feed tick', async () => {
    feedRun = active({ id: 'agent-run', status: 'running' })
    await render()
    expect(liveBanner()).toBe(true)

    // Three more polls, each handing over a fresh object for the same run. The
    // poll must stay the owner: `track` is a no-op once it knows the id.
    for (let i = 0; i < 3; i++) await feedTick()

    expect(liveBanner()).toBe(true)
    // The 3s poll — not the feed — is what refetches this run.
    expect(fetchRun).not.toHaveBeenCalledWith('agent-run')
  })

  /**
   * THE REGRESSION. The user opens a finished run out of the history popover;
   * a run is live elsewhere in the workspace. Before the fix, the feed's next
   * fresh object passed `track`'s id guard and replaced the terminal run on
   * screen — and did it again 5 seconds later, so the user could not keep a
   * past run open at all while anything was running.
   */
  it('replaces a run that merely SETTLED on screen with the live run that followed it — the hand-off', async () => {
    // The poll follows one run to `completed`, its result shows, and the feed
    // then reports another scoring the rows on screen. It must take the
    // banner, or the list sits on a stale result while 50 scores land unseen.
    const past = run({ id: 'discover-run', status: 'completed', stage: 'done' })
    fetchRuns.mockResolvedValue([past])
    await render()
    expect(liveBanner()).toBe(false)

    feedRun = active({ id: 'profile-run', status: 'running' })
    await feedTick()
    await feedTick()

    expect(liveBanner()).toBe(true)
  })

  it('leaves a finished search the user opened from Past searches alone', async () => {
    const past = run({ id: 'past-run', status: 'completed', stage: 'done' })
    fetchRuns.mockResolvedValue([past])
    await render()

    // Open it deliberately: the menu, Past searches, its row.
    const byLabel = (label: string) =>
      Array.from(document.body.querySelectorAll('button')).find(
        (b) => b.getAttribute('aria-label') === label,
      )
    const byText = (text: string) =>
      Array.from(document.body.querySelectorAll('button')).find((b) =>
        (b.textContent ?? '').includes(text),
      )
    await act(async () => {
      byLabel('This list')!.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
    await act(async () => {
      byText('Past searches')!.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
    await act(async () => {})
    const row = byText('12 new')
    expect(row, 'the past run is listed under Past searches').toBeTruthy()
    await act(async () => {
      row!.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })

    feedRun = active({ id: 'agent-run', status: 'running' })
    await feedTick()
    await feedTick()

    // The live run never takes the screen: the result they opened stays.
    expect(liveBanner()).toBe(false)
    expect(document.body.querySelector('[data-list-banner="ended"]')?.textContent).toContain('12 ')
  })

  it('a live run on screen is still replaced by nothing — the poll keeps it', async () => {
    const live = run({ id: 'own-run', status: 'running' })
    fetchRuns.mockResolvedValue([live])
    fetchRun.mockResolvedValue(live)
    await render()
    expect(liveBanner()).toBe(true)

    // A DIFFERENT live run in the feed (another list's run mis-keyed, or a
    // second run this list somehow has) may take over: both are live, so the
    // "deliberate choice" guard does not apply and the feed is the fresher
    // workspace-wide answer.
    feedRun = active({ id: 'agent-run', status: 'running' })
    await feedTick()

    expect(liveBanner()).toBe(true)
  })

  it('brings in the whole press when the feed shows one of its steps', async () => {
    await render()
    expect(liveBanner()).toBe(false)
    const before = fetchPress.mock.calls.length

    const step = run({ id: 'step-1', press_id: 'press-9' })
    fetchPress.mockResolvedValue(pressPayload(press({ id: 'press-9', origin: 'chat' }), { runs: [step] }))
    feedRun = active({ id: 'step-1', press_id: 'press-9' })
    await feedTick()

    expect(liveBanner()).toBe(true)
    expect(fetchPress).toHaveBeenLastCalledWith({ listId: 'list-1' })
    // The press's own banner, with its three steps, not one run's line.
    expect(document.body.querySelectorAll('[data-list-banner] li')).toHaveLength(3)

    // Known now: later sightings, its next step included, ask for nothing.
    const once = fetchPress.mock.calls.length
    expect(once).toBe(before + 1)
    feedRun = active({ id: 'step-2', press_id: 'press-9', kind: 'account_card' })
    await feedTick()
    await feedTick()
    expect(fetchPress.mock.calls.length).toBe(once)
  })

  it('leaves a past press the user opened alone while another search runs', async () => {
    const past = run({ id: 'old-step', press_id: 'press-old', status: 'completed', stage: 'done' })
    fetchRuns.mockResolvedValue([past])
    fetchPress.mockResolvedValue(pressPayload(press({ id: 'press-old', status: 'done' }), { runs: [past] }))
    await render()
    const byText = (text: string) =>
      Array.from(document.body.querySelectorAll('button')).find((b) => (b.textContent ?? '').includes(text))!
    await act(async () => document.body.querySelector<HTMLButtonElement>('button[aria-label="This list"]')!.click())
    await act(async () => byText('Past searches').click())
    await act(async () => byText('12 new').click())
    await act(async () => {})
    expect(fetchPress).toHaveBeenLastCalledWith({ id: 'press-old' })

    feedRun = active({ id: 'step-1', press_id: 'press-9' })
    await feedTick()
    await feedTick()
    expect(liveBanner()).toBe(false)
    expect(document.body.querySelector('[data-list-banner="ended"]')?.textContent).toContain('12 people to contact')
  })
})
