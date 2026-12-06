/**
 * POST /api/account/ai-jobs/waits/[id]/run-now and /cancel: the signed-in
 * person's own wait only; a 409 with its code when it isn't waiting any more
 * (a double click), when the computer just took it, or when nothing else can
 * run it; never for a device token.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { buildRequest, readJson } from '@/test/integration'

const USER = '00000000-0000-4000-8000-0000000000cc'
const WAIT = '00000000-0000-4000-8000-0000000000aa'

const hoisted = vi.hoisted(() => ({
  user: null as null | { id: string },
  runWaitNow: vi.fn(),
  cancelWait: vi.fn(),
}))

vi.mock('@/lib/api-auth', () => ({
  requireUser: async () => (hoisted.user ? { user: hoisted.user, supabase: {} } : new Response(JSON.stringify({ error: 'Unauthorized' }), { status: 401 })),
}))
vi.mock('@/lib/admin', () => ({ getServiceClient: () => ({}) }))
vi.mock('@/lib/ai/jobs/waits', () => ({ runWaitNow: hoisted.runWaitNow, cancelWait: hoisted.cancelWait }))

const { POST: runNow } = await import('@/app/api/account/ai-jobs/waits/[id]/run-now/route')
const { POST: cancel } = await import('@/app/api/account/ai-jobs/waits/[id]/cancel/route')

const call = (fn: typeof runNow, id = WAIT, headers: Record<string, string> = {}) =>
  fn(buildRequest({ url: `http://localhost/api/account/ai-jobs/waits/${id}/x`, method: 'POST', headers: { origin: 'http://localhost', ...headers } }), { params: Promise.resolve({ id }) })

beforeEach(() => {
  hoisted.user = { id: USER }
  hoisted.runWaitNow.mockReset()
  hoisted.cancelWait.mockReset()
})

describe('wait routes', () => {
  it('Run now: the person’s own wait, and the run it started', async () => {
    hoisted.runWaitNow.mockResolvedValue({ ok: true, wait: { status: 'fell_back' }, agentRunId: 'run-1' })
    const res = await call(runNow)
    expect(res.status).toBe(200)
    expect(await readJson(res)).toEqual({ ok: true, status: 'fell_back', agentRunId: 'run-1' })
    expect(hoisted.runWaitNow).toHaveBeenCalledWith({}, { userId: USER, waitId: WAIT })
  })

  it('Cancel: cancelled', async () => {
    hoisted.cancelWait.mockResolvedValue({ ok: true, wait: { status: 'cancelled' } })
    expect(await readJson(await call(cancel))).toEqual({ ok: true, status: 'cancelled' })
  })

  it('a lost race is a 409 with its code; another person’s wait a 404', async () => {
    hoisted.cancelWait.mockResolvedValue({ ok: false, status: 409, code: 'NOT_WAITING', message: 'It isn’t waiting any more.' })
    const res = await call(cancel)
    expect(res.status).toBe(409)
    expect(await readJson(res)).toMatchObject({ code: 'NOT_WAITING' })
    hoisted.runWaitNow.mockResolvedValue({ ok: false, status: 404, code: 'NOT_FOUND', message: 'Nothing is waiting there.' })
    expect((await call(runNow)).status).toBe(404)
  })

  it('signed out 401, a device token 403, a bad id 400: nothing run', async () => {
    expect((await call(runNow, WAIT, { Authorization: 'Bearer nid_made_up_token' })).status).toBe(403)
    expect((await call(runNow, 'nope')).status).toBe(400)
    hoisted.user = null
    expect((await call(cancel)).status).toBe(401)
    expect(hoisted.runWaitNow).not.toHaveBeenCalled()
    expect(hoisted.cancelWait).not.toHaveBeenCalled()
  })

  it('a database error is a 500', async () => {
    hoisted.runWaitNow.mockRejectedValue(new Error('timeout'))
    expect((await call(runNow)).status).toBe(500)
  })
})

describe('wait routes: another site', () => {
  it('a request from another origin is a 403 CROSS_SITE_REQUEST, for both, and nothing runs', async () => {
    hoisted.user = { id: USER }
    for (const fn of [runNow, cancel]) {
      const res = await call(fn, WAIT, { origin: 'https://evil.example' })
      expect(res.status).toBe(403)
      expect(((await res.json()) as { code?: string }).code).toBe('CROSS_SITE_REQUEST')
    }
    expect(hoisted.runWaitNow).not.toHaveBeenCalled()
    expect(hoisted.cancelWait).not.toHaveBeenCalled()
  })
})
