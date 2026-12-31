// @vitest-environment jsdom
/**
 * Searching from the list page: one press finds, scores and looks up people.
 *
 * The banner, the poll and the words are tested next door. This suite pins
 * where they meet the page:
 *
 *   - Find clients and Keep looking start at once, with no window in between,
 *     and are off while something runs, with the reason.
 *   - A search already running somewhere else (two tabs, a stale page) is
 *     shown, never told as an error.
 *   - Stop stops the press, or a run of its own, and keeps what was found.
 *   - It ends with what it found and what it really cost.
 *   - The stage tabs narrow through `scopeFilters`, the same seam the list
 *     scope uses, so the count on a tab and the rows come from one query.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'

;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const { toastError, toastSuccess } = vi.hoisted(() => ({
  toastError: vi.fn(),
  toastSuccess: vi.fn(),
}))
vi.mock('@/lib/toast', () => ({ toast: { error: toastError, success: toastSuccess } }))
vi.mock('thinking-orbs', () => ({ ThinkingOrb: () => null }))

/** Captures what the shared views layout was scoped to, so the chip wiring can
 *  be asserted on the FILTERS rather than on rows a stub does not render. */
const scopeSpy = vi.fn()
/** What the page publishes to the rows (ProspectListActivityContext) — the
 *  stub layout reads the context where the real rows would. */
const activitySpy = vi.fn()
/** The stage tabs (All · Saved · Needs review · Dismissed) are drawn by the
 *  shared views toolbar now; the stub captures what the page hands it — the
 *  tab in force, the counts and the pick handler. */
const stageSpy = vi.fn()
vi.mock('@/components/views/unified-view-layout', async () => {
  const { useProspectListActivity } = await import('@/lib/prospecting/list-activity')
  return {
    UnifiedViewLayout: (props: {
      scopeFilters?: unknown
      prospectStage?: unknown
      prospectStageCounts?: unknown
      onProspectStageChange?: (tab: string) => void
      toolbarActions?: React.ReactNode
    }) => {
      scopeSpy(props.scopeFilters)
      activitySpy(useProspectListActivity())
      stageSpy({ stage: props.prospectStage, counts: props.prospectStageCounts, pick: props.onProspectStageChange })
      return <>{props.toolbarActions}</>
    },
  }
})
vi.mock('../../views/company-detail-panel', () => ({ CompanyDetailPanel: () => null }))
vi.mock('../../views/contact-detail-panel', () => ({ ContactDetailPanel: () => null }))

const fetchList = vi.fn()
const fetchRuns = vi.fn()
const fetchRun = vi.fn()
const startRun = vi.fn()
const fetchPress = vi.fn()
const fetchReady = vi.fn()
const pressFind = vi.fn()
const stopPress = vi.fn()
const patchList = vi.fn()
const cancelRun = vi.fn()
vi.mock('../api', async () => {
  const actual = await vi.importActual<typeof import('../api')>('../api')
  return {
    ...actual,
    fetchPress: (by: unknown) => fetchPress(by),
    fetchReady: () => fetchReady(),
    pressFind: (body: unknown) => pressFind(body),
    stopPress: (id: string) => stopPress(id),
    fetchActiveRuns: () => Promise.resolve([]),
    fetchSequenced: () => Promise.resolve({}),
    fetchAngles: () => Promise.resolve([]),
    fetchList: (id: string) => fetchList(id),
    fetchRuns: (listId: string, limit?: number) => fetchRuns(listId, limit),
    fetchRun: (id: string) => fetchRun(id),
    startRun: (...args: unknown[]) => startRun(...args),
    patchList: (id: string, body: unknown) => patchList(id, body),
    cancelRun: (id: string) => cancelRun(id),
  }
})

import type { ProspectListActivity } from '@/lib/prospecting/list-activity'
import { ProspectingRequestError } from '../api'
import { ListDetail } from '../list-detail'
import { LIST, entry } from './fixtures'
import { PRESS_POLL_INTERVAL_MS } from '../use-press-poll'
import { press, pressPayload, progress, ready, run } from './run-fixtures'

const COUNTS = { discovered: 8, shortlisted: 0, saved: 2, dismissed: 1, total: 11 }

const ENTRIES = [
  entry({ id: 'e1', fit_score: 90, stage: 'discovered' }),
  entry({ id: 'e2', fit_score: 90, stage: 'discovered' }),
  entry({ id: 'e3', fit_score: 70, stage: 'saved' }),
]

let container: HTMLDivElement
let root: Root

beforeEach(() => {
  onBack.mockReset()
  toastError.mockReset()
  toastSuccess.mockReset()
  scopeSpy.mockReset()
  activitySpy.mockReset()
  stageSpy.mockReset()
  startRun.mockReset()
  patchList.mockReset()
  cancelRun.mockReset()
  fetchRun.mockReset()
  fetchPress.mockReset().mockResolvedValue(pressPayload())
  fetchReady.mockReset().mockResolvedValue(ready())
  pressFind.mockReset().mockResolvedValue({ press_id: 'press-1', list_id: 'list-1', list_name: LIST.name })
  stopPress.mockReset().mockResolvedValue(undefined)
  window.localStorage.clear()
  fetchRuns.mockReset().mockResolvedValue([])
  fetchList.mockReset().mockResolvedValue({
    list: LIST,
    entries: ENTRIES,
    entry_counts: COUNTS,
  })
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
const onBack = vi.fn()

async function render() {
  await act(async () => {
    root.render(<ListDetail listId="list-1" onBack={onBack} onNameLoaded={noop} />)
  })
  await act(async () => {})
}

/** Opens the list's menu and returns its first item, the one that searches. */
async function openFindMore(): Promise<HTMLButtonElement> {
  const trigger = document.body.querySelector('button[aria-label="This list"]')
  if (!trigger) throw new Error('menu button not rendered')
  await click(trigger)
  const item = document.body.querySelector('button[data-prospect-find-more]')
  if (!item) throw new Error('nothing in the menu searches')
  return item as HTMLButtonElement
}

const banner = () => document.body.querySelector<HTMLElement>('[data-list-banner]')
const said = () => (banner()?.textContent ?? '').replace(/\s+/g, ' ')
const stopButton = () => document.body.querySelector<HTMLButtonElement>('button[data-stop-search]')
const alerts = () => Array.from(document.body.querySelectorAll('[role="alert"]')).map((el) => el.textContent)
function button(label: string): HTMLButtonElement {
  const found = Array.from(document.body.querySelectorAll('button')).find((b) => b.textContent?.trim() === label)
  if (!found) throw new Error(`no button "${label}"`)
  return found
}
async function pollOnce() {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(PRESS_POLL_INTERVAL_MS)
  })
}

/** Pick a stage tab, the way a click on it in the views toolbar would: the
 *  tabs live in the (stubbed) shared layout, so this drives the handler the
 *  page hands it. */
async function pickStage(tab: string) {
  const pick = stageSpy.mock.calls.at(-1)?.[0]?.pick as ((t: string) => void) | undefined
  if (!pick) throw new Error('stage handler not handed to the layout')
  await act(async () => {
    pick(tab)
  })
}

/** The tab in force and the counts, as the page last handed them to the layout. */
function lastStage(): { stage: unknown; counts: Record<string, number> | null } {
  const last = stageSpy.mock.calls.at(-1)?.[0]
  return { stage: last?.stage, counts: (last?.counts ?? null) as Record<string, number> | null }
}

async function click(el: Element) {
  await act(async () => {
    el.dispatchEvent(new MouseEvent('click', { bubbles: true }))
  })
  await act(async () => {})
}

/** The last filter set handed to UnifiedViewLayout. */
function lastScope(): Array<{ field: string; value: unknown }> {
  return scopeSpy.mock.calls.at(-1)?.[0] ?? []
}

function lastActivity(): ProspectListActivity {
  return activitySpy.mock.calls.at(-1)?.[0] as ProspectListActivity
}

/** A search with its first step going, as the server tells it. */
const FINDING = () => pressPayload(press({ spent_dollars: 0.42 }), { runs: [run({ press_id: 'press-1' })] })
/** The same press, over. */
const DONE = () => pressPayload(press({ status: 'done' }), { runs: [run({ press_id: 'press-1', status: 'completed' })] })

describe('ListDetail: one press', () => {
  it('goes on looking from the menu, with its price, and opens no window', async () => {
    fetchPress.mockResolvedValue(DONE())
    await render()
    const find = await openFindMore()
    expect(find.textContent).toBe('Keep looking, about $0.75')
    expect(find.disabled).toBe(false)

    fetchPress.mockResolvedValue(FINDING())
    await click(find)

    expect(pressFind).toHaveBeenCalledTimes(1)
    const [body] = pressFind.mock.calls[0]
    // Its key and the list. The limit is the server's, not the page's.
    expect(Object.keys(body).sort()).toEqual(['key', 'list_id'])
    expect(body.list_id).toBe('list-1')
    expect(body.key).toMatch(/^[0-9a-f-]{36}$/)
    expect(startRun).not.toHaveBeenCalled()
    expect(document.body.querySelector('[role="dialog"]')).toBeNull()
    expect(toastError).not.toHaveBeenCalled()
    expect(banner()!.dataset.listBanner).toBe('live')
  })

  it('offers Find clients on a list that was never searched, in the banner and in the menu', async () => {
    await render()
    expect(said()).toContain('Not searched yet')
    expect(said()).toContain('About $0.75')
    expect((await openFindMore()).textContent).toBe('Find clients, about $0.75')

    fetchPress.mockResolvedValue(FINDING())
    await click(document.body.querySelector('button[data-find-clients]')!)
    expect(pressFind).toHaveBeenCalledWith({ key: expect.any(String), list_id: 'list-1' })
    expect(said()).toContain('Looking for revenue teams')
  })

  it('two clicks before the answer are one search', async () => {
    let answer: (v: unknown) => void = noop
    pressFind.mockReturnValue(new Promise((resolve) => (answer = resolve)))
    await render()
    const find = document.body.querySelector<HTMLButtonElement>('button[data-find-clients]')!
    await act(async () => {
      find.click()
      find.click()
    })
    expect(pressFind).toHaveBeenCalledTimes(1)
    expect(find.disabled).toBe(true)
    await act(async () => answer({ press_id: 'press-1', list_id: 'list-1', list_name: LIST.name }))
  })

  it('disables it while a search runs and says why', async () => {
    fetchPress.mockResolvedValue(FINDING())
    await render()
    const find = await openFindMore()
    expect(find.disabled).toBe(true)
    expect(find.getAttribute('title')).toBe('It’s searching now')
  })

  it('shows the search already running instead of an error', async () => {
    pressFind.mockRejectedValue(
      new ProspectingRequestError({
        message: 'A search is already going on this list',
        code: 'RUN_ALREADY_LIVE',
        details: { list_id: 'list-1' },
        status: 409,
      }),
    )
    await render()
    fetchPress.mockResolvedValue(FINDING())
    await click(document.body.querySelector('button[data-find-clients]')!)

    expect(toastError).not.toHaveBeenCalled()
    expect(alerts()).toEqual([])
    expect(said()).toContain('12 found so far')
  })

  it('says so on the page when it didn’t start, and trying again is the same press', async () => {
    pressFind.mockRejectedValueOnce(new TypeError('Failed to fetch'))
    await render()
    const find = () => document.body.querySelector<HTMLButtonElement>('button[data-find-clients]')!
    await click(find())
    expect(alerts()).toHaveLength(1)
    expect(find().disabled).toBe(false)

    await click(find())
    expect(alerts()).toEqual([])
    // The answer was lost, not the press: the server must see one search.
    expect(pressFind.mock.calls[1][0].key).toBe(pressFind.mock.calls[0][0].key)
  })

  it('is off before the press when searching needs a plan, and says what helps', async () => {
    fetchReady.mockResolvedValue(ready({ reason: 'needs_plan' }))
    fetchPress.mockResolvedValue(DONE())
    await render()
    await click(await openFindMore())
    expect(pressFind).not.toHaveBeenCalled()
    expect(document.body.querySelector('[data-cant-run="needs_plan"]')).toBeTruthy()
  })

  it('names no price for someone whose searches run on their own plan', async () => {
    fetchReady.mockResolvedValue(ready({ own_plan: true }))
    await render()
    expect((await openFindMore()).textContent).toBe('Find clients')
    expect(said()).not.toContain('$')
  })
})

describe('ListDetail: the banner of a search', () => {
  it('is there after a reload, on its step, with its counts and what it spent', async () => {
    fetchPress.mockResolvedValue(FINDING())
    await render()
    expect(fetchPress).toHaveBeenCalledWith({ listId: 'list-1' })
    expect(said()).toContain('Looking for revenue teams')
    expect(said()).toContain('12 found so far. Skipped 4 you already have. $0.42 spent.')
    const steps = Array.from(banner()!.querySelectorAll('li'))
    expect(steps.map((s) => s.textContent)).toEqual(['Find', 'Score', 'People'])
    expect(steps.map((s) => s.getAttribute('aria-current'))).toEqual(['step', null, null])
  })

  it('moves on to scoring and people, and brings the rows in as they are found', async () => {
    vi.useFakeTimers()
    fetchPress.mockResolvedValue(FINDING())
    await render()
    const reads = fetchList.mock.calls.length

    fetchPress.mockResolvedValue(
      pressPayload(press(), {
        runs: [
          run({ press_id: 'press-1', status: 'completed' }),
          run({ id: 'run-2', press_id: 'press-1', kind: 'account_card', progress: progress({ accounts_done: 4, accounts_total: 12 }) }),
        ],
      }),
    )
    await pollOnce()
    expect(fetchPress).toHaveBeenLastCalledWith({ id: 'press-1' })
    expect(fetchList.mock.calls.length).toBeGreaterThan(reads)
    expect(said()).toContain('Scoring 12 revenue teams')
    expect(banner()!.querySelector('[aria-current="step"]')!.textContent).toBe('Score')
    expect(lastActivity().profiling).toBe(true)

    fetchPress.mockResolvedValue(
      pressPayload(press(), {
        runs: [run({ id: 'run-3', press_id: 'press-1', kind: 'people', target_entry_ids: ['e1'], progress: progress({ accounts_total: 10 }) })],
      }),
    )
    await pollOnce()
    expect(banner()!.querySelector('[aria-current="step"]')!.textContent).toBe('People')
    expect([...lastActivity().findingPeople!.ids]).toEqual(['e1'])
  })

  it('ends with what it found and what it really cost, and can be closed for good', async () => {
    vi.useFakeTimers({ now: Date.now() })
    fetchPress.mockResolvedValue(FINDING())
    await render()
    fetchPress.mockResolvedValue(pressPayload(press({ status: 'done', spent_dollars: 0.61 })))
    await pollOnce()

    expect(banner()!.dataset.listBanner).toBe('ended')
    expect(said()).toContain('24 revenue teams and 12 people to contact')
    expect(said()).toContain('It cost $0.61.')
    expect(stopButton()).toBeNull()
    expect(lastActivity().runLive).toBe(false)

    await click(banner()!.querySelector('[aria-label="Close"]')!)
    expect(banner()).toBeNull()
    // Also after the page is opened again.
    await act(async () => root.unmount())
    root = createRoot(container)
    await render()
    expect(banner()).toBeNull()
  })

  it('Stop stops the press, says it is stopping, and keeps what was found', async () => {
    fetchPress.mockResolvedValue(FINDING())
    await render()
    fetchPress.mockResolvedValue(
      pressPayload(press({ stop_requested_at: new Date().toISOString() }), { runs: [run({ press_id: 'press-1', status: 'canceling' })] }),
    )
    await click(stopButton()!)

    expect(stopPress).toHaveBeenCalledWith('press-1')
    expect(cancelRun).not.toHaveBeenCalled()
    expect(said()).toContain('Everything found is kept.')
    expect(stopButton()!.disabled).toBe(true)
    expect(stopButton()!.textContent).toBe('Stopping')
  })

  it('a stopped search says what is kept, and goes on from where it was', async () => {
    fetchPress.mockResolvedValue(
      pressPayload(press({ status: 'stopped', spent_dollars: 0.2 }), { next: { kind: 'search', skip: 3, entryIds: [], cost: 0.66 } }),
    )
    await render()
    expect(said()).toContain('You stopped the search')
    expect(said()).toContain('3 revenue teams kept. It cost $0.20.')
    await click(button('Keep looking, about $0.66'))
    expect(pressFind).toHaveBeenCalledWith({ key: expect.any(String), list_id: 'list-1', mode: 'continue' })
  })

  it('says so when Stop didn’t get through, and can be pressed again', async () => {
    stopPress.mockRejectedValue(new Error('offline'))
    fetchPress.mockResolvedValue(FINDING())
    await render()
    await click(stopButton()!)
    expect(toastError).toHaveBeenCalledTimes(1)
    expect(stopButton()!.disabled).toBe(false)
  })

  it('goes back to the lists when the search was turned away and took its new list with it', async () => {
    vi.useFakeTimers()
    fetchPress.mockResolvedValue(FINDING())
    await render()
    fetchPress.mockResolvedValue(pressPayload(press({ list_id: null, created_list: true, status: 'no_credits' })))
    await pollOnce()
    expect(onBack).toHaveBeenCalled()
  })
})

describe('ListDetail: a search that found nothing', () => {
  const EMPTY = { discovered: 0, shortlisted: 0, saved: 0, dismissed: 0, total: 0 }

  it('shows rows on their way while it runs, then two wider searches that start with one press', async () => {
    vi.useFakeTimers()
    fetchList.mockResolvedValue({ list: LIST, entries: [], entry_counts: EMPTY })
    fetchPress.mockResolvedValue(pressPayload(press()))
    await render()
    expect(document.body.querySelector('[data-ghost-rows]')).toBeTruthy()

    fetchPress.mockResolvedValue(pressPayload(press({ status: 'nothing', summary: { searches: 8 }, spent_dollars: 0.24 })))
    await pollOnce()
    const nothing = document.body.querySelector('[data-nothing-found]')!
    expect(document.body.querySelector('[data-ghost-rows]')).toBeNull()
    expect(nothing.textContent).toContain('I searched 8 ways')
    expect(nothing.textContent).toContain('It cost $0.24')
    // Said once: the banner steps aside.
    expect(banner()).toBeNull()

    patchList.mockImplementation((_id: string, body: { icp: unknown; name?: string }) =>
      Promise.resolve({ list: { ...LIST, ...body }, icp_version_bumped: true }),
    )
    const order: string[] = []
    patchList.mockImplementationOnce((_id: string, body: object) => {
      order.push('save')
      return Promise.resolve({ list: { ...LIST, ...body }, icp_version_bumped: true })
    })
    pressFind.mockImplementation(() => {
      order.push('press')
      return Promise.resolve({ press_id: 'press-2', list_id: 'list-1', list_name: LIST.name })
    })
    await click(nothing.querySelector('button')!)
    // The search reads the list, so the list has to hold the new words first.
    expect(order).toEqual(['save', 'press'])
  })
})

/**
 * Score again, Find people and searches from before the press are runs of their
 * own. They get the same banner and the same Stop.
 */
describe('ListDetail: a run of its own', () => {
  const PEOPLE = () =>
    run({
      kind: 'people',
      status: 'running',
      target_entry_ids: ['e1', 'e2'],
      started_at: '2026-09-06T10:00:00.000Z',
      progress: progress({ accounts_total: 2 }),
    })

  it('shows a people run in the banner, and hands the rows its targets', async () => {
    fetchRuns.mockResolvedValue([PEOPLE()])
    fetchRun.mockResolvedValue(PEOPLE())
    await render()

    expect(said()).toContain('Finding who to contact at 2 revenue teams')
    // The rows it looks at show it too: which ones, and since when.
    const activity = lastActivity()
    expect(activity.runLive).toBe(true)
    expect(activity.profiling).toBe(false)
    expect([...activity.findingPeople!.ids]).toEqual(['e1', 'e2'])
    expect(activity.findingPeople!.since).toBe('2026-09-06T10:00:00.000Z')
    expect(document.body.querySelectorAll('button[data-stop-search]')).toHaveLength(1)
    expect((await openFindMore()).disabled).toBe(true)
  })

  it('tells the rows when it is scoring', async () => {
    fetchRuns.mockResolvedValue([run({ kind: 'account_card', status: 'running' })])
    fetchRun.mockResolvedValue(run({ kind: 'account_card', status: 'running' }))
    await render()
    expect(said()).toContain('Scoring')
    expect(lastActivity().profiling).toBe(true)
    expect(lastActivity().findingPeople).toBeNull()
  })

  it('Stop cancels it and says what is found is kept', async () => {
    fetchRuns.mockResolvedValue([PEOPLE()])
    fetchRun.mockResolvedValue(PEOPLE())
    cancelRun.mockResolvedValue({ ...PEOPLE(), status: 'canceling' })
    await render()
    await click(stopButton()!)

    expect(cancelRun).toHaveBeenCalledWith('run-1')
    expect(stopPress).not.toHaveBeenCalled()
    expect(said()).toContain('Everything found is kept.')
    // It is still live until the engine stops between two of them, and the
    // rows keep their orbs until then.
    expect(stopButton()!.textContent).toBe('Stopping')
    expect(stopButton()!.disabled).toBe(true)
    expect(lastActivity().findingPeople).not.toBeNull()
  })

  it('hands the rows nothing once it has settled: the orbs come off with it', async () => {
    fetchRuns.mockResolvedValue([run({ ...PEOPLE(), status: 'completed', is_live: false })])
    await render()
    expect(lastActivity().runLive).toBe(false)
    expect(lastActivity().findingPeople).toBeNull()
    expect(stopButton()).toBeNull()
  })

  it('tries a failed people run again as a people run over its own rows, not as a search', async () => {
    fetchRuns.mockResolvedValue([run({ kind: 'people', status: 'failed', is_live: false, target_entry_ids: ['e1', 'e2'] })])
    startRun.mockResolvedValue(run({ kind: 'people', status: 'queued', target_entry_ids: ['e1', 'e2'] }))
    await render()
    expect(said()).toContain('The search broke off halfway')
    await click(button('Try again'))
    expect(startRun).toHaveBeenCalledWith('list-1', { kind: 'people', entryIds: ['e1', 'e2'] })
    expect(pressFind).not.toHaveBeenCalled()
  })

  it('tries a failed search from before the press again as a press', async () => {
    fetchRuns.mockResolvedValue([run({ status: 'failed', is_live: false })])
    await render()
    await click(button('Try again'))
    expect(pressFind).toHaveBeenCalledWith({ key: expect.any(String), list_id: 'list-1' })
    expect(startRun).not.toHaveBeenCalled()
  })

  it('says why a failed run with no rows of its own can’t be tried again, and starts nothing', async () => {
    fetchRuns.mockResolvedValue([run({ kind: 'account_card', status: 'failed', is_live: false, target_entry_ids: [] })])
    await render()
    // Either there is no button, or pressing it says something.
    const retry = Array.from(document.body.querySelectorAll('button')).find((b) => b.textContent?.trim() === 'Try again')
    if (retry) await click(retry)
    expect(startRun).not.toHaveBeenCalled()
    const told = toastError.mock.calls.length + alerts().length
    expect(retry && told === 0 ? 'a button that does nothing and says nothing' : 'fine').toBe('fine')
  })
})

describe('ListDetail: the stage tabs', () => {
  it('opens on Saved — this list has two saved rows, and the Saved tab IS the list', async () => {
    // Liam, 2026-09-06: "once you save at least one, the default view should
    // be saved and not all". The stage rides the SAME scopeFilters seam as the
    // list scope, so the tab and the rows are one query and cannot disagree.
    await render()
    expect(lastStage().stage).toBe('saved')
    expect(lastScope().find((f) => f.field === 'stage')?.value).toBe('saved')
  })

  it('narrows the list through scopeFilters — All is the list scope and the kind, nothing more', async () => {
    await render()
    await pickStage('all')
    // The list scope plus the Companies kind (the kind rides the same seam).
    // "All" adds NO stage filter: the SERVER hides the dismissed rows unless a
    // filter names `stage` (applyEntityDefaults), which is also what lets a
    // custom view built as "Stage is dismissed" be honoured.
    const scope = lastScope()
    expect(scope.map((f) => f.field)).toEqual(['list_id', 'kind'])
  })

  it('narrows by stage for Saved and Dismissed', async () => {
    await render()

    await pickStage('dismissed')
    expect(lastScope().find((f) => f.field === 'stage')?.value).toBe('dismissed')

    await pickStage('saved')
    expect(lastScope().find((f) => f.field === 'stage')?.value).toBe('saved')

    await pickStage('all')
    expect(lastScope().map((f) => f.field)).toEqual(['list_id', 'kind'])
  })

  it('counts the tabs from the loaded entries', async () => {
    fetchRuns.mockResolvedValue([run({ status: 'completed', is_live: false })])
    await render()
    // Three rows still on the list; the saved and dismissed tallies come from
    // the route's counts.
    expect(lastStage().counts).toMatchObject({ all: 3, saved: 2, dismissed: 1, needs_review: 0 })
  })
})
