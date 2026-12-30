/** Not junk, and a long thread's summary, over HTTP: off with Mail's lanes, and only for the person signed in. */
import { beforeEach, expect, it, vi } from 'vitest'
import type { NextRequest } from 'next/server'

const h = vi.hoisted(() => ({ auth: null as unknown, not: vi.fn(), sum: vi.fn() }))
vi.mock('@/lib/admin', () => ({ getServiceClient: () => 'db' }))
vi.mock('@/lib/email/mail-lanes-auth', () => ({ requireMailLanes: async () => h.auth }))
vi.mock('@/lib/email/junk', () => ({ notJunk: h.not }))
vi.mock('@/lib/email/thread-summary', () => ({ summarizeThread: h.sum }))
const { DELETE } = await import('../route')
const { POST } = await import('../../summary/route')

const SCOPE = { userId: 'u', workspaceId: 'w', threadId: 't' }
const params = { params: Promise.resolve({ threadId: 't' }) }
const req = (body: unknown = {}) => new Request('http://x', { method: 'POST', body: JSON.stringify(body) }) as unknown as NextRequest
beforeEach(() => {
  h.auth = { user: { id: 'u' }, workspaceId: 'w' }
  h.not.mockReset().mockResolvedValue({ ok: true })
  h.sum.mockReset().mockResolvedValue('Agreed.')
})

it('brings one back, and says why it couldn’t', async () => {
  expect((await DELETE(req(), params)).status).toBe(200)
  expect(h.not).toHaveBeenCalledWith('db', SCOPE)
  h.not.mockResolvedValue({ ok: false, error: 'Gmail is busy right now.' })
  const res = await DELETE(req(), params)
  expect([res.status, await res.json()]).toMatchObject([409, { error: 'Gmail is busy right now.', code: 'NOT_MOVED' }])
  h.not.mockRejectedValue(new Error('db'))
  expect((await DELETE(req(), params)).status).toBe(500)
})

it('answers with the summary, or none when it couldn’t be written', async () => {
  const res = await POST(req({ account: 'box' }), params)
  expect(await res.json()).toEqual({ summary: 'Agreed.' })
  expect(res.headers.get('cache-control')).toContain('no-store')
  expect(h.sum).toHaveBeenCalledWith('db', SCOPE, 'box')
  h.sum.mockRejectedValue(new Error('no'))
  expect(await (await POST(req(), params)).json()).toEqual({ summary: null })
  expect((await POST(req({ account: 4 }), params)).status).toBe(400)
})

it('nothing without a sign-in or with the lanes off', async () => {
  h.auth = new Response(null, { status: 404 })
  expect((await DELETE(req(), params)).status).toBe(404)
  expect((await POST(req(), params)).status).toBe(404)
  expect(h.not).not.toHaveBeenCalled()
  expect(h.sum).not.toHaveBeenCalled()
})
