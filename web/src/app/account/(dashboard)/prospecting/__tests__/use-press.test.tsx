// @vitest-environment jsdom
/**
 * One press is one search. A search costs money, so the key is what stands
 * between a double press (or a lost answer, tried again) and paying twice.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act } from 'react'

;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const pressFind = vi.hoisted(() => vi.fn())
vi.mock('../api', async () => ({ ...(await vi.importActual<typeof import('../api')>('../api')), pressFind }))

import { NEEDS_SEAT_CODE } from '@/lib/billing/free-account'
import { ProspectingRequestError } from '../api'
import { usePress } from '../use-press'
import { mount, unmount } from './search-dom'

const onStarted = vi.fn()
const onRefused = vi.fn()
let now: ReturnType<typeof usePress>

function Probe() {
  now = usePress({ onStarted, onRefused })
  return null
}

const BODY = { request: { text: 'Hotels in Port Harlow' }, find_people: true }
const ANSWER = { press: { id: 'press-1' }, list_id: 'list-1', list_name: 'Hotels in Port Harlow' }
const refusal = (code: string, status: number, details: Record<string, unknown> | null = null) => new ProspectingRequestError({ message: 'The server said no', code, details, status })
const keys = () => pressFind.mock.calls.map(([body]) => body.key as string)
const press = (body = BODY) => act(async () => void (await now.press(body)))

beforeEach(async () => {
  pressFind.mockReset().mockResolvedValue(ANSWER)
  onStarted.mockReset()
  onRefused.mockReset()
  await mount(<Probe />)
})
afterEach(unmount)

describe('one press, one search', () => {
  it('sends one request for a double press', async () => {
    let answer: (v: unknown) => void = () => {}
    pressFind.mockReturnValue(new Promise((resolve) => (answer = resolve)))
    // Both in one tick, before the button could have been drawn as off.
    await act(async () => {
      void now.press(BODY)
      void now.press(BODY)
    })
    expect(now.pressing).toBe(true)
    await press()
    expect(pressFind).toHaveBeenCalledTimes(1)
    await act(async () => answer(ANSWER))
    expect(now.pressing).toBe(false)
    expect(onStarted).toHaveBeenCalledTimes(1)
    expect(onStarted).toHaveBeenCalledWith('list-1', 'Hotels in Port Harlow')
  })

  it('sends what was asked, with a key the server takes', async () => {
    await press()
    expect(pressFind.mock.calls[0][0]).toMatchObject(BODY)
    // What the server takes for a key (KEY in src/lib/prospecting/press.ts).
    expect(keys()[0]).toMatch(/^[A-Za-z0-9_-]{8,200}$/)
  })

  it.each([
    ['the answer was lost', () => new TypeError('Failed to fetch')],
    ['the server broke', () => refusal('INTERNAL', 500)],
  ])('asks about the same press again when %s', async (_why, failure) => {
    pressFind.mockRejectedValueOnce(failure())
    await press()
    expect(onStarted).not.toHaveBeenCalled()
    await press()
    expect(keys()[1]).toBe(keys()[0])
    expect(onStarted).toHaveBeenCalledTimes(1)
  })

  it('is a new press when something else is asked, when the server refused, and after one that worked', async () => {
    pressFind.mockRejectedValueOnce(new TypeError('Failed to fetch'))
    await press()
    pressFind.mockRejectedValueOnce(refusal('INVALID_INPUT', 400))
    await press({ ...BODY, find_people: false })
    await press({ ...BODY, find_people: false })
    await press({ ...BODY, find_people: false })
    expect(new Set(keys()).size).toBe(4)
  })
})

describe('when it wouldn’t start', () => {
  it.each([
    [NEEDS_SEAT_CODE, 403, 'needs_plan'],
    ['NOT_SET_UP', 503, 'not_set_up'],
    ['MONTH_LIMIT', 402, 'month_limit'],
  ])('%s is the notice that explains it', async (code, status, reason) => {
    pressFind.mockRejectedValue(refusal(code, status))
    await press()
    expect(onRefused).toHaveBeenCalledWith(reason)
    expect(now.error).toBeNull()
    expect(now.pressing).toBe(false)
  })

  it('opens the search that is already running on the list', async () => {
    pressFind.mockRejectedValue(refusal('RUN_ALREADY_LIVE', 409, { list_id: 'list-7' }))
    await press()
    expect(onStarted).toHaveBeenCalledWith('list-7', '')
    expect(now.error).toBeNull()
  })

  it('says so when it can’t tell which list that is', async () => {
    pressFind.mockRejectedValue(refusal('RUN_ALREADY_LIVE', 409, { list_id: null }))
    await press()
    expect(onStarted).not.toHaveBeenCalled()
    expect(now.error).toBe('The server said no')
  })

  it('has its own sentence when there is none, and takes it away on the next press', async () => {
    pressFind.mockRejectedValueOnce(new Error(''))
    await press()
    expect(now.error).toBe('The search didn’t start. Try again.')
    await press()
    expect(now.error).toBeNull()
  })
})
