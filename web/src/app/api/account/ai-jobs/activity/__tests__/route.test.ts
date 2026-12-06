/**
 * GET /api/account/ai-jobs/activity — the signed-in person's running and
 * recent work by job (the grouping itself: src/lib/ai/jobs/__tests__/activity.test.ts).
 * Signed out: 401; a device token: 403; nothing read.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { buildRequest, readJson } from '@/test/integration'
import type { AiJobActivityResponse } from '@/lib/ai/jobs/activity-types'

const USER = '00000000-0000-4000-8000-0000000000dd'

const hoisted = vi.hoisted(() => ({
  user: null as null | { id: string },
  read: vi.fn(),
}))

vi.mock('@/lib/api-auth', () => ({
  requireUser: async () => (hoisted.user ? { user: hoisted.user, supabase: {} } : new Response(JSON.stringify({ error: 'Unauthorized' }), { status: 401 })),
}))
vi.mock('@/lib/admin', () => ({ getServiceClient: () => ({ marker: 'service' }) }))
vi.mock('@/lib/ai/jobs/activity', () => ({ readAiJobActivity: hoisted.read }))

const { GET } = await import('@/app/api/account/ai-jobs/activity/route')
const URL = 'http://localhost/api/account/ai-jobs/activity'

beforeEach(() => {
  hoisted.user = { id: USER }
  hoisted.read.mockReset()
})

describe('GET /api/account/ai-jobs/activity', () => {
  it('answers the person’s activity, read for the verified user', async () => {
    const body: AiJobActivityResponse = { running: [], waiting: [], recent: [], since: '2026-11-28T00:00:00.000Z' }
    hoisted.read.mockResolvedValueOnce(body)
    const res = await GET(buildRequest({ url: URL, method: 'GET' }))
    expect(res.status).toBe(200)
    expect(await readJson(res)).toEqual(body)
    expect(hoisted.read).toHaveBeenCalledWith({ marker: 'service' }, USER)
  })

  it('signed out: 401, nothing read', async () => {
    hoisted.user = null
    const res = await GET(buildRequest({ url: URL, method: 'GET' }))
    expect(res.status).toBe(401)
    expect(hoisted.read).not.toHaveBeenCalled()
  })

  it('a device token: 403, nothing read', async () => {
    const res = await GET(buildRequest({ url: URL, method: 'GET', headers: { authorization: 'Bearer nid_test_device_token' } }))
    expect(res.status).toBe(403)
    expect(hoisted.read).not.toHaveBeenCalled()
  })

  it('an unexpected failure is a 500 in the shared error shape', async () => {
    hoisted.read.mockRejectedValueOnce(new Error('boom'))
    const res = await GET(buildRequest({ url: URL, method: 'GET' }))
    expect(res.status).toBe(500)
    expect(await readJson(res)).toMatchObject({ error: expect.any(String) })
  })
})
