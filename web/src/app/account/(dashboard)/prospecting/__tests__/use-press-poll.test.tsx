// @vitest-environment jsdom
/**
 * The newest press of a list, asked for every three seconds while it runs.
 *
 *   - It asks again only while the server says `live`, and never after the page
 *     has gone.
 *   - While it runs it asks by the press's own id: one that is turned away
 *     takes its new list along, and can't be asked for by list any more.
 *   - A tick that fails is not the end of the search.
 *   - What is shown is what was asked for last, whichever answer comes first.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'

;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const fetchPress = vi.fn()
vi.mock('../api', async () => {
  const actual = await vi.importActual<typeof import('../api')>('../api')
  return { ...actual, fetchPress: (by: unknown) => fetchPress(by) }
})

import type { PressPayload } from '../api'
import { PRESS_POLL_INTERVAL_MS, tookItsListAlong, usePressPoll } from '../use-press-poll'
import { press, pressPayload, run } from './run-fixtures'

let container: HTMLDivElement
let root: Root
let latest: ReturnType<typeof usePressPoll>
const onTick = vi.fn()
const onGone = vi.fn()

function Probe({ listId }: { listId: string }) {
  latest = usePressPoll({ listId, onTick, onGone })
  return null
}
async function mount(listId = 'list-1') {
  await act(async () => root.render(<Probe listId={listId} />))
  await act(async () => {})
}
async function tick() {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(PRESS_POLL_INTERVAL_MS)
  })
}
/** An answer that comes when the test says so. */
function later() {
  let answer!: (p: PressPayload) => void
  const promise = new Promise<PressPayload>((resolve) => (answer = resolve))
  return { promise, answer: (p: PressPayload) => act(async () => answer(p)) }
}

beforeEach(() => {
  vi.useFakeTimers()
  fetchPress.mockReset().mockResolvedValue(pressPayload())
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

describe('usePressPoll', () => {
  it('asks once for a list with no press, and is loaded only after the answer', async () => {
    const first = later()
    fetchPress.mockReturnValue(first.promise)
    await mount()
    expect(latest.loaded).toBe(false)
    await first.answer(pressPayload())
    expect(latest).toMatchObject({ press: null, runs: [], next: null, live: false, loaded: true })
    await tick()
    expect(fetchPress.mock.calls).toEqual([[{ listId: 'list-1' }]])
  })

  it('does not go on asking for one that has ended', async () => {
    fetchPress.mockResolvedValue(pressPayload(press({ status: 'done' })))
    await mount()
    expect(latest.press?.status).toBe('done')
    await tick()
    await tick()
    expect(fetchPress).toHaveBeenCalledTimes(1)
    expect(onTick).not.toHaveBeenCalled()
  })

  it('picks up a running one, follows it by its id, and stops when it ends', async () => {
    fetchPress.mockResolvedValue(pressPayload(press()))
    await mount()
    expect(latest.live).toBe(true)

    const step = run({ press_id: 'press-1' })
    fetchPress.mockResolvedValue(pressPayload(press(), { runs: [step] }))
    await tick()
    expect(fetchPress).toHaveBeenLastCalledWith({ id: 'press-1' })
    expect(latest.runs).toEqual([step])
    expect(onTick).toHaveBeenCalledTimes(1)

    const next = { kind: 'score' as const, skip: 0, entryIds: ['e1'], cost: 0.01 }
    fetchPress.mockResolvedValue(pressPayload(press({ status: 'stopped' }), { next }))
    await tick()
    // The last tick counts too: the rows it brought are only on the server yet.
    expect(onTick).toHaveBeenCalledTimes(2)
    expect(latest.live).toBe(false)
    expect(latest.next).toEqual(next)

    const asked = fetchPress.mock.calls.length
    await tick()
    expect(fetchPress.mock.calls.length).toBe(asked)
  })

  it('goes on after a tick that failed, with what it had', async () => {
    fetchPress.mockResolvedValue(pressPayload(press()))
    await mount()
    fetchPress.mockRejectedValueOnce(new Error('offline'))
    await tick()
    expect(latest.live).toBe(true)
    expect(onTick).not.toHaveBeenCalled()
    fetchPress.mockResolvedValue(pressPayload(press({ status: 'done' })))
    await tick()
    expect(latest.press?.status).toBe('done')
  })

  it('never has two questions open: the next waits for the answer', async () => {
    fetchPress.mockResolvedValue(pressPayload(press()))
    await mount()
    const slow = later()
    fetchPress.mockReturnValue(slow.promise)
    await tick()
    await tick()
    await tick()
    expect(fetchPress).toHaveBeenCalledTimes(2)
    await slow.answer(pressPayload(press()))
    await tick()
    expect(fetchPress).toHaveBeenCalledTimes(3)
  })

  it('stops asking when the page goes away', async () => {
    fetchPress.mockResolvedValue(pressPayload(press()))
    await mount()
    await act(async () => root.render(null))
    await tick()
    await tick()
    expect(fetchPress).toHaveBeenCalledTimes(1)
  })

  it('says the list is gone when the press took it along, and reads its rows no more', async () => {
    fetchPress.mockResolvedValue(pressPayload(press({ created_list: true })))
    await mount()
    fetchPress.mockResolvedValue(pressPayload(press({ created_list: true, list_id: null, status: 'no_credits' })))
    await tick()
    expect(onGone).toHaveBeenCalledTimes(1)
    expect(onTick).not.toHaveBeenCalled()
  })

  it('drops the answer for a list the page has left', async () => {
    const first = later()
    fetchPress.mockReturnValueOnce(first.promise)
    await mount('list-1')
    fetchPress.mockResolvedValue(pressPayload(press({ id: 'press-2', list_id: 'list-2', status: 'done' })))
    await mount('list-2')
    await first.answer(pressPayload(press()))
    expect(latest.press?.id).toBe('press-2')
    expect(latest.live).toBe(false)
  })

  it('shows nothing of the list before while the next one loads', async () => {
    fetchPress.mockResolvedValue(pressPayload(press({ status: 'done' })))
    await mount('list-1')
    fetchPress.mockReturnValue(later().promise)
    await mount('list-2')
    expect(latest.press).toBeNull()
    expect(latest.loaded).toBe(false)
  })

  it('refresh takes the newest; open takes the one asked for', async () => {
    fetchPress.mockResolvedValue(pressPayload(press({ status: 'done' })))
    await mount()
    fetchPress.mockResolvedValue(pressPayload(press({ id: 'press-0', status: 'stopped' })))
    await act(async () => latest.open('press-0'))
    expect(fetchPress).toHaveBeenLastCalledWith({ id: 'press-0' })
    expect(latest.press?.id).toBe('press-0')

    fetchPress.mockResolvedValue(pressPayload(press({ id: 'press-3' })))
    await act(async () => void (await latest.refresh()))
    expect(fetchPress).toHaveBeenLastCalledWith({ listId: 'list-1' })
    expect(latest.live).toBe(true)
  })

  it('keeps showing the one that was opened when a slow tick of the running one answers after it', async () => {
    fetchPress.mockResolvedValue(pressPayload(press()))
    await mount()
    const slow = later()
    fetchPress.mockReturnValueOnce(slow.promise)
    await tick()

    fetchPress.mockResolvedValue(pressPayload(press({ id: 'press-0', status: 'done' })))
    await act(async () => latest.open('press-0'))
    expect(latest.press?.id).toBe('press-0')
    await slow.answer(pressPayload(press()))
    expect(latest.press?.id).toBe('press-0')
  })

  it('goes on following the running one when an earlier one didn’t open', async () => {
    fetchPress.mockResolvedValue(pressPayload(press()))
    await mount()
    fetchPress.mockRejectedValueOnce(new Error('offline'))
    await act(async () => void (await latest.open('press-0').catch(() => null)))
    await tick()
    expect(fetchPress).toHaveBeenLastCalledWith({ id: 'press-1' })
  })
})

describe('tookItsListAlong', () => {
  it('is only for one that ended without a list', () => {
    expect(tookItsListAlong(null)).toBe(false)
    expect(tookItsListAlong(press({ list_id: null }))).toBe(false)
    expect(tookItsListAlong(press({ status: 'failed' }))).toBe(false)
    expect(tookItsListAlong(press({ list_id: null, status: 'failed' }))).toBe(true)
  })
})
