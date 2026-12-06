/**
 * ai-job-wait: checks once, then sleeps in waitForEvent('device/online') for
 * the person's own computer until the wait's end, in pieces of at most
 * WAIT_RECHECK_MS with the same check between them (C3: a wake-up sent before
 * the sleep began is never lost for longer than one piece), then finishes.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createStepMock } from '@/test/inngest-step-mock'

const hoisted = vi.hoisted(() => ({
  handler: null as null | ((ctx: { event: unknown; step: unknown }) => Promise<unknown>),
  config: null as null | Record<string, unknown>,
  check: vi.fn(async (): Promise<'open' | 'done'> => 'open'),
  finish: vi.fn(async (_svc: unknown, _id: string, back: boolean) => (back ? 'ran' : 'skipped')),
}))

vi.mock('@/lib/inngest/client', () => ({
  inngest: {
    createFunction: (config: Record<string, unknown>, handler: (ctx: { event: unknown; step: unknown }) => Promise<unknown>) => {
      hoisted.config = config
      hoisted.handler = handler
      return {}
    },
  },
}))
vi.mock('@/lib/admin', () => ({ getServiceClient: () => ({}) }))
vi.mock('@/lib/ai/jobs/waits', async (orig) => ({
  ...(await orig<typeof import('@/lib/ai/jobs/waits')>()),
  checkWaitNow: hoisted.check,
  finishWait: hoisted.finish,
}))

const { waitPieces, WAIT_RECHECK_MS } = await import('../ai-job-wait')

const EXPIRES = '2026-12-01T11:00:00.000Z'
const event = { name: 'ai-job/wait.started', data: { waitId: 'w-1', userId: 'u-1', deviceId: 'd-1', expiresAt: EXPIRES } }

beforeEach(() => {
  hoisted.check.mockReset().mockResolvedValue('open')
  hoisted.finish.mockClear()
})

describe('ai-job-wait', () => {
  it('starts on a recorded wait and is cancelled by Run now or Cancel for that wait', () => {
    expect(hoisted.config).toMatchObject({ id: 'ai-job-wait', triggers: [{ event: 'ai-job/wait.started' }], cancelOn: [{ event: 'ai-job/wait.resolved', match: 'data.waitId' }] })
  })

  it('waits for that person’s that computer until the wait’s end; back means ran', async () => {
    const step = createStepMock({ waitForEvent: async () => ({ name: 'device/online', data: { userId: 'u-1', deviceId: 'd-1' } }) })
    expect(await hoisted.handler!({ event, step })).toEqual({ status: 'ran' })
    expect(step.waitForEvent).toHaveBeenCalledWith('computer-back', {
      event: 'device/online',
      timeout: new Date(EXPIRES),
      if: 'async.data.userId == event.data.userId && async.data.deviceId == event.data.deviceId',
    })
    expect(hoisted.finish).toHaveBeenCalledWith({}, 'w-1', true)
  })

  it('the wait ran out: the rule’s outcome', async () => {
    const step = createStepMock({ waitForEvent: async () => null })
    expect(await hoisted.handler!({ event, step })).toEqual({ status: 'skipped' })
    expect(hoisted.finish).toHaveBeenCalledWith({}, 'w-1', false)
  })

  it('over at the start (the computer is online, or took it): no sleep', async () => {
    hoisted.check.mockResolvedValue('done')
    const step = createStepMock()
    expect(await hoisted.handler!({ event, step })).toEqual({ done: 'at_start' })
    expect(step.waitForEvent).not.toHaveBeenCalled()
  })

  it('a long wait sleeps in pieces, checking the computer between them (C3)', async () => {
    const start = Date.parse('2026-12-06T10:00:00.000Z')
    const until = new Date(start + 25 * 60_000).toISOString()
    expect(waitPieces(start, until)).toEqual([
      new Date(start + WAIT_RECHECK_MS).toISOString(),
      new Date(start + 2 * WAIT_RECHECK_MS).toISOString(),
      until,
    ])
    // Already over: one piece, the wait's own end.
    expect(waitPieces(start, '2026-12-06T09:00:00.000Z')).toEqual(['2026-12-06T09:00:00.000Z'])
    vi.useFakeTimers({ now: start, toFake: ['Date'] })
    try {
      const longEvent = { ...event, data: { ...event.data, expiresAt: until } }
      // The wake-up was sent before the sleep began: no event, but the check after the first piece finds the job taken.
      hoisted.check.mockResolvedValueOnce('open').mockResolvedValueOnce('done')
      const step = createStepMock({ waitForEvent: async () => null })
      expect(await hoisted.handler!({ event: longEvent, step })).toEqual({ done: 'piece_1' })
      expect(step.waitForEvent).toHaveBeenCalledTimes(1)
      expect(hoisted.finish).not.toHaveBeenCalled()
      // Nothing all along: every piece slept, every check made, then the rule.
      hoisted.check.mockReset().mockResolvedValue('open')
      const step2 = createStepMock({ waitForEvent: async () => null })
      expect(await hoisted.handler!({ event: longEvent, step: step2 })).toEqual({ status: 'skipped' })
      expect(step2.waitForEvent).toHaveBeenCalledTimes(3)
      expect((step2.waitForEvent as unknown as { mock: { calls: unknown[][] } }).mock.calls.map((c) => c[0])).toEqual(['computer-back', 'computer-back-1', 'computer-back-2'])
      expect(hoisted.check).toHaveBeenCalledTimes(3)
      expect(hoisted.finish).toHaveBeenCalledWith({}, 'w-1', false)
    } finally {
      vi.useRealTimers()
    }
  })

  it('a malformed event does nothing', async () => {
    const step = createStepMock()
    expect(await hoisted.handler!({ event: { name: 'x', data: {} }, step })).toEqual({ skipped: 'bad_event' })
    expect(step.run).not.toHaveBeenCalled()
  })
})
