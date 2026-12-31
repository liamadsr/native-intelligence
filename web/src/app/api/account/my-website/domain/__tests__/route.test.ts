import { NextRequest } from 'next/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const press = vi.fn(async () => ({ ok: true, order: {} }))
let role = 'owner'
vi.mock('@/lib/api-auth', () => ({ requireWorkspaceMember: vi.fn(async () => ({ user: { id: 'u', email: 'a@mail.example', user_metadata: {} }, workspaceId: 'w', member: { id: 'm', role } })) }))
vi.mock('@/lib/admin', () => ({ getServiceClient: () => ({}) }))
vi.mock('@/lib/sites/store', () => ({ getSite: async () => ({ id: 's' }) }))
vi.mock('@/lib/sites/buy/order', () => ({ press }))
vi.mock('@/lib/sites/buy/held', () => ({ actOnHeld: vi.fn(), moveCode: vi.fn() }))
vi.mock('@/lib/sites/buy/store', () => ({ getOrder: vi.fn(), heldOf: vi.fn(async () => null), updateOrder: vi.fn() }))
vi.mock('@/lib/sites/buy/view', () => ({ readBuyView: async () => ({ open: true, order: null, held: null }), findNames: vi.fn(), quoteFor: vi.fn() }))
const { POST } = await import('../route')

const owner = { first: 'Alex', last: 'Rivera', company: '', street: '118 Elm Street', city: 'Harbor City', state: 'NY', zip: '10999', country: 'US', email: 'alex@mail.example', phone: '(212) 555-0118' }
const body = { do: 'buy', key: '3f0e8a52-0000-4000-8000-000000000001', name: 'fernhill.com', first: 1399, renewCents: 2199, renew: true, agreed: 'x', owner }
const send = (b: unknown, headers: Record<string, string> = { origin: 'https://app.example' }) => POST(new NextRequest('https://app.example/api/account/my-website/domain', { method: 'POST', headers: { host: 'app.example', 'content-type': 'application/json', ...headers }, body: JSON.stringify(b) }))
beforeEach(() => { press.mockClear(); role = 'owner' })

describe('who can press Buy', () => {
  it('the owner, on our own page', async () => {
    expect((await send(body)).status).toBe(200)
    expect(press).toHaveBeenCalledTimes(1)
    // Our pages send the person's session along.
    expect((await send(body, { origin: 'https://app.example', authorization: 'Bearer eyJ' })).status).toBe(200)
    expect((press.mock.calls[0] as unknown[])[3]).toMatchObject({ first: 1399, owner: { phone: '+12125550118' } })
  })
  it('never a token, another site, a member, or half an order', async () => {
    expect((await send(body, { origin: 'https://app.example', authorization: 'Bearer nid_x' })).status).toBe(403)
    expect((await send(body, { authorization: 'Bearer eyJ' })).status).toBe(403)
    expect((await send(body, { origin: 'https://evil.example' })).status).toBe(403)
    expect((await send(body, {})).status).toBe(403)
    role = 'member'
    expect((await send(body)).status).toBe(403)
    role = 'admin'
    for (const b of [{ ...body, first: 0 }, { ...body, key: 'x' }, { ...body, owner: { ...owner, email: '' } }, { ...body, first: undefined }, null]) expect((await send(b)).status).toBe(400)
    expect(press).not.toHaveBeenCalled()
  })
})
