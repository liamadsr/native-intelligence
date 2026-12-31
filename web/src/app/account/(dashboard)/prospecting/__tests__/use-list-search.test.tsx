// @vitest-environment jsdom
/**
 * One banner, one Stop: what is being looked for on a list, whether that is a
 * press or a run of its own, started here or somewhere else.
 *
 * The polls underneath have their own suites. This one pins which of the two is
 * shown, what Stop stops, and how long a result stays.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'

;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const fetchPress = vi.fn()
const fetchReady = vi.fn()
const fetchRun = vi.fn()
const fetchRuns = vi.fn()
const fetchActiveRuns = vi.fn()
const stopPress = vi.fn()
const cancelRun = vi.fn()
vi.mock('../api', async () => {
  const actual = await vi.importActual<typeof import('../api')>('../api')
  return {
    ...actual,
    fetchPress: (by: unknown) => fetchPress(by),
    fetchReady: () => fetchReady(),
    fetchRun: (id: string) => fetchRun(id),
    fetchRuns: (listId: string, limit?: number) => fetchRuns(listId, limit),
    fetchActiveRuns: () => fetchActiveRuns(),
    stopPress: (id: string) => stopPress(id),
    cancelRun: (id: string) => cancelRun(id),
  }
})

import type { ActiveRunPayload } from '../api'
import type { PastSearch } from '../run-history'
import { ACTIVE_RUNS_IDLE_INTERVAL_MS } from '../use-active-runs'
import { useListSearch, type ListSearch } from '../use-list-search'
import { PRESS_POLL_INTERVAL_MS } from '../use-press-poll'
import { press, pressPayload, progress, ready, run } from './run-fixtures'

const HOUR = 60 * 60_000
const ago = (ms: number) => new Date(Date.now() - ms).toISOString()
const past = (overrides: Partial<PastSearch>): PastSearch => ({ id: 'press-0', pressId: 'press-0', runs: [], ...overrides }) as PastSearch
const active = (overrides: Parameters<typeof run>[0]): ActiveRunPayload =>
  ({ ...run(overrides), list_name: 'Hotels', list_entity_type: 'company' }) as ActiveRunPayload

let container: HTMLDivElement
let root: Root
let latest: ListSearch
const onTick = vi.fn()
const onGone = vi.fn()

function Probe({ listId }: { listId: string }) {
  latest = useListSearch({ listId, onTick, onGone })
  return null
}
async function mount(listId = 'list-1') {
  await act(async () => root.render(<Probe listId={listId} />))
  await act(async () => {})
}
async function pass(ms: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms)
  })
}

beforeEach(() => {
  vi.useFakeTimers({ now: new Date('2026-12-30T12:00:00.000Z') })
  window.localStorage.clear()
  fetchPress.mockReset().mockResolvedValue(pressPayload())
  fetchReady.mockReset().mockResolvedValue(ready())
  fetchRuns.mockReset().mockResolvedValue([])
  fetchRun.mockReset().mockImplementation((id: string) => Promise.resolve(run({ id })))
  fetchActiveRuns.mockReset().mockResolvedValue([])
  stopPress.mockReset().mockResolvedValue(undefined)
  cancelRun.mockReset()
  onTick.mockReset()
  onGone.mockReset()
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
})
afterEach(() => {
  act(() => root.unmount())
  container.remove()
  vi.useRealTimers()
})

describe('never searched', () => {
  it('is said once both answers are in and both are empty', async () => {
    await mount()
    expect(latest).toMatchObject({ never: true, shown: null, visible: false, live: false })
  })

  it('is not said while either is still asked for', async () => {
    fetchRuns.mockReturnValue(new Promise(() => {}))
    await mount()
    expect(latest.never).toBe(false)
  })

  it('is not said of a list searched before there were presses', async () => {
    fetchRuns.mockResolvedValue([run({ status: 'completed' })])
    await mount()
    expect(latest.never).toBe(false)
  })

  it('is not said when the answer didn’t come: nobody knows then', async () => {
    fetchPress.mockRejectedValue(new Error('offline'))
    await mount()
    expect(latest.never).toBe(false)
  })
})

describe('which one is shown', () => {
  const olderPress = () => press({ status: 'done', created_at: ago(2 * HOUR), settled_at: ago(2 * HOUR) })

  it('a running press, also over a newer run of its own', async () => {
    fetchPress.mockResolvedValue(pressPayload(press({ created_at: ago(HOUR) })))
    fetchRuns.mockResolvedValue([run({ status: 'completed', created_at: ago(1000) })])
    await mount()
    expect(latest).toMatchObject({ shown: 'press', live: true, visible: true })
  })

  it('a running run over a press that has ended', async () => {
    fetchPress.mockResolvedValue(pressPayload(olderPress()))
    fetchRuns.mockResolvedValue([run({ kind: 'people', created_at: ago(1000) })])
    await mount()
    expect(latest).toMatchObject({ shown: 'run', live: true })
  })

  it('the newer of two that have ended', async () => {
    fetchPress.mockResolvedValue(pressPayload(olderPress()))
    fetchRuns.mockResolvedValue([run({ status: 'completed', created_at: ago(HOUR), finished_at: ago(HOUR) })])
    await mount()
    expect(latest.shown).toBe('run')

    await act(async () => root.render(null))
    fetchRuns.mockResolvedValue([run({ status: 'completed', created_at: ago(3 * HOUR), finished_at: ago(3 * HOUR) })])
    await mount()
    expect(latest.shown).toBe('press')
  })
})

describe('what the rows are told', () => {
  it('that the press is scoring, or which ones it finds people at, from its newest run', async () => {
    const found = run({ press_id: 'press-1', status: 'completed' })
    fetchPress.mockResolvedValue(pressPayload(press(), { runs: [found, run({ id: 'r2', press_id: 'press-1', kind: 'account_card' })] }))
    await mount()
    expect(latest.activity).toEqual({ runLive: true, profiling: true, findingPeople: null })

    fetchPress.mockResolvedValue(
      pressPayload(press(), {
        runs: [found, run({ id: 'r3', press_id: 'press-1', kind: 'people', target_entry_ids: ['e1', 'e2'], started_at: ago(5000), progress: progress() })],
      }),
    )
    await pass(PRESS_POLL_INTERVAL_MS)
    expect(latest.activity.profiling).toBe(false)
    expect([...latest.activity.findingPeople!.ids]).toEqual(['e1', 'e2'])
    expect(onTick).toHaveBeenCalled()
  })

  it('nothing once it has ended', async () => {
    fetchPress.mockResolvedValue(pressPayload(press({ status: 'done' }), { runs: [run({ kind: 'people', status: 'completed', target_entry_ids: ['e1'] })] }))
    await mount()
    expect(latest.activity).toEqual({ runLive: false, profiling: false, findingPeople: null })
  })
})

describe('Stop', () => {
  it('stops the press, and stays on Stopping until it has ended', async () => {
    fetchPress.mockResolvedValue(pressPayload(press()))
    await mount()
    await act(async () => latest.stop())
    expect(stopPress).toHaveBeenCalledWith('press-1')
    expect(cancelRun).not.toHaveBeenCalled()
    expect(latest).toMatchObject({ stopping: true, live: true })

    fetchPress.mockResolvedValue(pressPayload(press({ status: 'stopped' })))
    await pass(PRESS_POLL_INTERVAL_MS)
    expect(latest).toMatchObject({ stopping: false, live: false, visible: true })
  })

  it('stops a run of its own', async () => {
    fetchRuns.mockResolvedValue([run({ kind: 'people' })])
    cancelRun.mockResolvedValue(run({ kind: 'people', status: 'canceled' }))
    await mount()
    await act(async () => latest.stop())
    expect(cancelRun).toHaveBeenCalledWith('run-1')
    expect(stopPress).not.toHaveBeenCalled()
    expect(latest.live).toBe(false)
  })

  it('fails out loud, and can be pressed again', async () => {
    fetchPress.mockResolvedValue(pressPayload(press()))
    stopPress.mockRejectedValue(new Error('offline'))
    await mount()
    let failed: unknown = null
    await act(async () => void (await latest.stop().catch((e) => (failed = e))))
    expect(failed).toBeInstanceOf(Error)
    expect(latest.stopping).toBe(false)
  })

  it('has not failed when it stopped and only the look afterwards did', async () => {
    fetchPress.mockResolvedValue(pressPayload(press()))
    await mount()
    fetchPress.mockRejectedValueOnce(new Error('offline'))
    let failed: unknown = null
    await act(async () => void (await latest.stop().catch((e) => (failed = e))))
    expect(stopPress).toHaveBeenCalledTimes(1)
    expect(failed).toBeNull()
    expect(latest.stopping).toBe(true)
  })
})

describe('how long a result stays', () => {
  const settled = (status: 'done' | 'nothing_new' | 'stopped' | 'failed', ms: number) =>
    pressPayload(press({ status, created_at: ago(ms), settled_at: ago(ms) }))

  it.each([
    ['done', 23, true],
    ['done', 25, false],
    ['nothing_new', 25, false],
    // Something is left to do there.
    ['stopped', 25, true],
    ['failed', 25, true],
  ] as const)('%s, %i hours ago: %s', async (status, hours, visible) => {
    fetchPress.mockResolvedValue(settled(status, hours * HOUR))
    await mount()
    expect(latest.visible).toBe(visible)
  })

  it('goes when closed, for good, but the next search shows', async () => {
    fetchPress.mockResolvedValue(settled('failed', HOUR))
    await mount()
    await act(async () => latest.close())
    expect(latest.visible).toBe(false)

    await act(async () => root.render(null))
    await mount()
    expect(latest.visible).toBe(false)

    fetchPress.mockResolvedValue(pressPayload(press({ id: 'press-2' })))
    await act(async () => latest.refresh())
    expect(latest.visible).toBe(true)
  })

  it('is closed on its own list only', async () => {
    fetchPress.mockResolvedValue(settled('failed', HOUR))
    await mount()
    await act(async () => latest.close())
    fetchPress.mockResolvedValue(pressPayload(press({ id: 'press-2', list_id: 'list-2', status: 'failed' })))
    await mount('list-2')
    expect(latest.visible).toBe(true)
  })
})

describe('one opened from Past searches', () => {
  it('shows however old it is, also after it was closed, until it is closed again', async () => {
    await mount()
    fetchPress.mockResolvedValue(pressPayload(press({ id: 'press-0', status: 'done', created_at: ago(900 * HOUR), settled_at: ago(900 * HOUR) })))
    await act(async () => latest.openPast(past({})))
    expect(fetchPress).toHaveBeenLastCalledWith({ id: 'press-0' })
    expect(latest).toMatchObject({ shown: 'press', visible: true })

    await act(async () => latest.close())
    expect(latest.visible).toBe(false)
    await act(async () => latest.openPast(past({})))
    expect(latest.visible).toBe(true)
  })

  it('can be a run from before there were presses, over a newer press', async () => {
    fetchPress.mockResolvedValue(pressPayload(press({ status: 'done' })))
    await mount()
    const old = run({ id: 'run-0', status: 'completed', created_at: ago(900 * HOUR) })
    await act(async () => latest.openPast(past({ id: 'run-0', pressId: null, runs: [old] })))
    expect(latest).toMatchObject({ shown: 'run', visible: true })
    expect(latest.run?.id).toBe('run-0')
  })
})

describe('started somewhere else', () => {
  it('a step of a press brings its press in, and only once', async () => {
    await mount()
    const asked = fetchPress.mock.calls.length
    fetchPress.mockResolvedValue(pressPayload(press({ id: 'press-9', status: 'done' })))
    fetchActiveRuns.mockResolvedValue([active({ id: 's1', press_id: 'press-9' })])
    await pass(ACTIVE_RUNS_IDLE_INTERVAL_MS)
    expect(latest.press?.id).toBe('press-9')
    await pass(ACTIVE_RUNS_IDLE_INTERVAL_MS)
    await pass(ACTIVE_RUNS_IDLE_INTERVAL_MS)
    expect(fetchPress.mock.calls.length).toBe(asked + 1)
  })

  it('a run of its own is followed as one', async () => {
    await mount()
    const people = active({ id: 'r9', kind: 'people' })
    fetchRun.mockResolvedValue(people)
    fetchActiveRuns.mockResolvedValue([people])
    await pass(ACTIVE_RUNS_IDLE_INTERVAL_MS)
    expect(latest).toMatchObject({ shown: 'run', live: true })
  })

  it('one on another list is none of ours', async () => {
    await mount()
    fetchActiveRuns.mockResolvedValue([active({ list_id: 'list-2' })])
    await pass(ACTIVE_RUNS_IDLE_INTERVAL_MS)
    expect(latest.live).toBe(false)
  })
})

describe('what the page started', () => {
  it('follows a run of its own at once, and the press of a run that is a step', async () => {
    await mount()
    await act(async () => latest.follow(run({ id: 'r1', kind: 'account_card' })))
    expect(latest).toMatchObject({ shown: 'run', live: true })

    fetchPress.mockResolvedValue(pressPayload(press({ id: 'press-5' })))
    await act(async () => latest.follow(run({ id: 'r2', press_id: 'press-5' })))
    expect(latest.press?.id).toBe('press-5')
    expect(latest.shown).toBe('press')
  })
})

describe('whether a search can start', () => {
  it('is asked again when one ends: the month has less left', async () => {
    fetchPress.mockResolvedValue(pressPayload(press()))
    await mount()
    expect(fetchReady).toHaveBeenCalledTimes(1)
    expect(latest.ready?.reason).toBeNull()

    fetchReady.mockResolvedValue(ready({ month_spent_dollars: 2.25 }))
    fetchPress.mockResolvedValue(pressPayload(press({ status: 'done' })))
    await pass(PRESS_POLL_INTERVAL_MS)
    expect(fetchReady).toHaveBeenCalledTimes(2)
    expect(latest.ready?.month_spent_dollars).toBe(2.25)
    expect(latest.ended).toBe(1)
  })

  it('doesn’t break the page when that isn’t known', async () => {
    fetchReady.mockRejectedValue(new Error('offline'))
    await mount()
    expect(latest.ready).toBeNull()
    expect(latest.never).toBe(true)
  })
})
