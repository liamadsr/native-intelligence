import { NextRequest } from 'next/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const m = vi.hoisted(() => ({ fill: vi.fn(), hostOf: vi.fn(), ready: vi.fn() }))
vi.mock('@/lib/admin', () => ({ getServiceClient: () => ({}) }))
vi.mock('@/lib/sites/move', () => ({ fillHost: m.fill }))
vi.mock('@/lib/sites/hosting', () => ({ hostOf: m.hostOf, hostingReady: m.ready }))
import { POST } from '../route'

const second = { waiting: async () => 2 }
const ask = (body: unknown, key = 'cron-secret') => POST(new NextRequest('http://localhost/api/cron/customer-sites/fill', { method: 'POST', body: JSON.stringify(body), headers: { authorization: `Bearer ${key}` } }))

beforeEach(() => {
  vi.stubEnv('CRON_SECRET', 'cron-secret')
  m.fill.mockReset().mockResolvedValue({ online: 1, closed: 0, again: [], next: null })
  m.ready.mockReturnValue(true)
  m.hostOf.mockImplementation((w: string) => (w === 'second' ? second : { waiting: async () => Promise.reject(new Error('gone')) }))
})

describe('filling a host', () => {
  it('needs the key', async () => {
    expect((await ask({ to: 'second' }, 'wrong')).status).toBe(401)
    expect(m.fill).not.toHaveBeenCalled()
  })
  it('fills the host asked for, and answers with the old one gone', async () => {
    const res = await ask({ to: 'second' })
    expect(await res.json()).toEqual({ ok: true, online: 1, closed: 0, again: [], next: null, waiting: { current: null, second: 2 } })
    expect(m.fill.mock.calls[0][1]).toBe(second)
  })
  it('takes no host from the request, and none that isn’t set', async () => {
    expect((await ask({ to: 'https://elsewhere.test' })).status).toBe(400)
    m.hostOf.mockReturnValue(null)
    expect((await ask({ to: 'second' })).status).toBe(409)
    m.ready.mockReturnValue(false)
    expect((await ask({ to: 'current' })).status).toBe(409)
    expect(m.fill).not.toHaveBeenCalled()
  })
})
