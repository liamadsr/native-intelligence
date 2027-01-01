/**
 * The widget's routes, from the request in: without a live key each answers
 * 401 and reads nothing; with one, only what the contract says. And the
 * route that issues it: the signed-in person, never a device token.
 */
import { NextRequest } from 'next/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeDb, type FakeDb } from '@/lib/widget/__tests__/fake-db'
import { hashWidgetKey } from '@/lib/widget/key'

const hoisted = vi.hoisted(() => ({ db: null as unknown as FakeDb, member: vi.fn(), authorization: null as string | null, snapshot: vi.fn(), done: vi.fn() }))
vi.mock('@/lib/supabase/service', () => ({ getServiceClient: () => hoisted.db.client }))
vi.mock('@/lib/api-auth', () => ({ requireWorkspaceMember: hoisted.member }))
vi.mock('next/headers', () => ({ headers: async () => new Headers(hoisted.authorization ? { authorization: hoisted.authorization } : {}) }))
vi.mock('@/lib/widget/snapshot', () => ({ readWidgetSnapshot: hoisted.snapshot }))
vi.mock('@/lib/widget/todo-done', () => ({ setTodoDone: hoisted.done }))

import { POST as issue } from '@/app/api/account/widget-key/route'
import { WIDGET_REQUESTS_PER_MINUTE } from '@/lib/widget/request'
import { config } from '@/proxy'
import { GET as read } from '../route'
import { DELETE as revoke } from '../key/route'
import { PUT as token } from '../push-token/route'
import { POST as done } from '../todos/[id]/done/route'

const TODO = '00000000-0000-4000-8000-000000000001'
const INSTALL = '00000000-0000-4000-8000-000000000002'
let n = 0
/** A live key of Ana's, its own each time (the limit is per key). */
function live(over: Record<string, unknown> = {}): string {
  const key = `niw_${String(++n).padStart(43, 'k')}`
  hoisted.db.tables.widget_key.push({ id: `k${n}`, key_hash: hashWidgetKey(key), user_id: 'ana', workspace_id: 'w1', expires_at: new Date(Date.now() + 60_000).toISOString(), push_token: null, ...over })
  return key
}
const call = (method: string, path: string, key: string | null, body?: unknown) =>
  new NextRequest(`http://localhost/api/widget${path}`, { method, headers: key ? { authorization: `Bearer ${key}` } : {}, ...(body === undefined ? {} : { body: typeof body === 'string' ? body : JSON.stringify(body) }) })
const params = (id = TODO) => ({ params: Promise.resolve({ id }) })

const ROUTES: Array<[string, (key: string | null) => Promise<Response>]> = [
  ['GET /api/widget', (key) => read(call('GET', '', key))],
  ['POST todos/done', (key) => done(call('POST', `/todos/${TODO}/done`, key), params())],
  ['PUT push-token', (key) => token(call('PUT', '/push-token', key, { token: null }))],
  ['DELETE key', (key) => revoke(call('DELETE', '/key', key))],
]

beforeEach(() => {
  vi.clearAllMocks()
  vi.spyOn(console, 'error').mockImplementation(() => {})
  hoisted.authorization = null
  hoisted.db = fakeDb({ widget_key: [], member: [{ id: 'm-ana', user_id: 'ana', workspace_id: 'w1', display_name: 'Ana Ruiz', time_zone: 'Europe/Paris' }] })
  hoisted.snapshot.mockResolvedValue({ count: 0 })
  hoisted.done.mockResolvedValue('ok')
  hoisted.member.mockResolvedValue({ user: { id: 'ana' }, workspaceId: 'w1', member: { id: 'm-ana' } })
})

describe('the key', () => {
  it.each(ROUTES)('%s: 401 without one, with a wrong one, and with one that ran out', async (_name, send) => {
    for (const key of [null, 'eyJhbGciOiJI.x.y', `niw_${'z'.repeat(43)}`, live({ expires_at: new Date(Date.now() - 1).toISOString() })]) expect((await send(key)).status).toBe(401)
    expect(hoisted.snapshot).not.toHaveBeenCalled()
    expect(hoisted.done).not.toHaveBeenCalled()
  })

  it.each(ROUTES.slice(0, 3))('%s: 401 once the person is out of the workspace', async (_name, send) => {
    hoisted.db.tables.member = []
    expect((await send(live())).status).toBe(401)
  })

  it.each(ROUTES)('%s: 500 when the database is down, so the phone keeps its key', async (_name, send) => {
    const key = live()
    hoisted.db.broken.add('widget_key')
    expect((await send(key)).status).toBe(500)
  })

  it('is taken back once, also after leaving the workspace', async () => {
    const key = live()
    hoisted.db.tables.member = []
    expect((await revoke(call('DELETE', '/key', key))).status).toBe(200)
    expect(hoisted.db.tables.widget_key).toEqual([])
    expect((await revoke(call('DELETE', '/key', key))).status).toBe(401)
  })

  it('can’t be used to read in a loop', async () => {
    const key = live()
    const statuses: number[] = []
    for (let i = 0; i <= WIDGET_REQUESTS_PER_MINUTE; i++) statuses.push((await read(call('GET', '', key))).status)
    expect(statuses.filter((s) => s === 200)).toHaveLength(WIDGET_REQUESTS_PER_MINUTE)
    expect(statuses.at(-1)).toBe(429)
    expect((await read(call('GET', '', live()))).status).toBe(200)
  })

  it('the session proxy leaves /api/widget alone and still holds the route that issues', () => {
    const matchers = config.matcher.map((m) => (typeof m === 'string' ? m : (m as { source: string }).source))
    expect(matchers.some((m) => m.startsWith('/api/widget'))).toBe(false)
    expect(matchers.some((m) => m.startsWith('/api/account'))).toBe(true)
  })
})

describe('GET /api/widget', () => {
  it('reads for the key’s person in the asked zone, and isn’t stored', async () => {
    const res = await read(call('GET', '?tz=America/New_York', live()))
    expect(res.headers.get('cache-control')).toBe('no-store')
    expect(hoisted.snapshot).toHaveBeenCalledWith(hoisted.db.client, expect.objectContaining({ userId: 'ana', workspaceId: 'w1', memberId: 'm-ana' }), { timeZone: 'America/New_York' })
  })

  it('a zone it doesn’t know is the person’s own', async () => {
    await read(call('GET', '?tz=Nowhere/Land', live()))
    expect(hoisted.snapshot).toHaveBeenCalledWith(expect.anything(), expect.anything(), { timeZone: 'Europe/Paris' })
  })

  it('a source that failed is a 500, without what it said', async () => {
    hoisted.snapshot.mockRejectedValue(new Error('cards not read: secret detail'))
    const res = await read(call('GET', '', live()))
    expect(res.status).toBe(500)
    expect(await res.text()).not.toContain('secret')
  })
})

describe('POST /api/widget/todos/[id]/done', () => {
  it('done unless told otherwise', async () => {
    const send = (body?: unknown) => done(call('POST', `/todos/${TODO}/done`, live(), body), params())
    for (const body of [undefined, {}, { done: true }, { done: false }]) expect(await (await send(body)).json()).toEqual({ ok: true })
    expect(hoisted.done.mock.calls.map((c) => c[3])).toEqual([true, true, true, false])
    expect((await send({ done: 'no' })).status).toBe(400)
    expect((await send('{')).status).toBe(400)
  })

  it('404 for what isn’t theirs or isn’t an id, 409 when there is nowhere to move it', async () => {
    hoisted.done.mockResolvedValueOnce('not_found').mockResolvedValueOnce('no_state')
    expect((await done(call('POST', '', live()), params())).status).toBe(404)
    expect((await done(call('POST', '', live()), params())).status).toBe(409)
    expect((await done(call('POST', '', live()), params('1,id.neq.2'))).status).toBe(404)
    expect(hoisted.done).toHaveBeenCalledTimes(2)
  })
})

describe('PUT /api/widget/push-token', () => {
  it('saves it on that key’s row, takes it off with null, refuses anything else', async () => {
    const other = live({ push_token: 'b'.repeat(64) })
    const key = live()
    expect(other).not.toBe(key)
    const send = (body: unknown) => token(call('PUT', '/push-token', key, body))
    expect((await send({ token: 'AB'.repeat(32) })).status).toBe(200)
    expect(hoisted.db.tables.widget_key.map((r) => r.push_token)).toEqual(['b'.repeat(64), 'ab'.repeat(32)])
    for (const bad of [{}, { token: 'nope' }, { token: 5 }, '{']) expect((await send(bad)).status).toBe(400)
    expect((await send({ token: null })).status).toBe(200)
    expect(hoisted.db.tables.widget_key.map((r) => r.push_token)).toEqual(['b'.repeat(64), null])
  })
})

describe('POST /api/account/widget-key', () => {
  const ask = (body: unknown) => issue(new NextRequest('http://localhost/api/account/widget-key', { method: 'POST', body: JSON.stringify(body) }))
  const good = { install_id: INSTALL, bundle_id: 'com.example.app', environment: 'sandbox' }

  it('answers a key that opens the widget, for the workspace the request resolved to', async () => {
    const res = await ask(good)
    const { key, expires_at } = await res.json()
    expect(Date.parse(expires_at)).toBeGreaterThan(Date.now() + 89 * 24 * 60 * 60_000)
    expect(res.headers.get('cache-control')).toBe('no-store')
    expect(hoisted.db.tables.widget_key[0]).toMatchObject({ user_id: 'ana', workspace_id: 'w1', install_id: INSTALL, environment: 'sandbox' })
    expect((await read(call('GET', '', key))).status).toBe(200)
  })

  it('passes on what the account check answers, and refuses a device token before it', async () => {
    hoisted.member.mockResolvedValueOnce(new Response(null, { status: 401 }))
    expect((await ask(good)).status).toBe(401)
    hoisted.authorization = `Bearer nid_${'A'.repeat(43)}`
    expect((await ask(good)).status).toBe(401)
    expect(hoisted.member).toHaveBeenCalledTimes(1)
    expect(hoisted.db.tables.widget_key).toEqual([])
  })

  it('400 for anything that isn’t as agreed', async () => {
    for (const bad of [null, {}, { ...good, install_id: 'x' }, { ...good, bundle_id: 'a b' }, { ...good, environment: 'dev' }]) expect((await ask(bad)).status).toBe(400)
  })
})
