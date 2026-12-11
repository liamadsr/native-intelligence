import { describe, it, expect, vi, beforeEach } from 'vitest'

/**
 * POST /api/admin/send-invites: the invite to the next waitlisted early-access
 * people, never to an address on the opt-out list (email_unsubscribes,
 * migration 739): such a row gets its own flag set instead, so it stops
 * taking a place in the batch. Made-up people.
 */

type Err = { code?: string; message: string } | null
const hoisted = vi.hoisted(() => ({
  sendEmail: vi.fn(),
  waitlisted: [] as Record<string, unknown>[],
  optOuts: { data: [] as { email: string }[], error: null as Err },
  updates: [] as { values: Record<string, unknown>; id: unknown }[],
}))

function builder(table: string) {
  const b: Record<string, unknown> = {}
  let values: Record<string, unknown> | null = null
  const self = () => b
  for (const m of ['select', 'in', 'order']) b[m] = self
  b.update = (v: Record<string, unknown>) => {
    values = v
    return b
  }
  b.eq = (col: string, val: unknown) => {
    if (values && col === 'id') hoisted.updates.push({ values, id: val })
    return b
  }
  b.single = async () => ({ data: { template_slug: 'invite' }, error: null })
  b.limit = (n: number) => {
    if (table === 'campaign_steps') return b
    return Promise.resolve({ data: hoisted.waitlisted.slice(0, n), error: null })
  }
  b.range = async () => (table === 'email_unsubscribes' ? hoisted.optOuts : { data: [], error: null })
  b.insert = async () => ({ error: null })
  b.then = (resolve: (r: unknown) => unknown) => Promise.resolve({ error: null }).then(resolve)
  return b
}

vi.mock('@/lib/admin', () => ({
  requireAdmin: async () => ({ id: 'admin' }),
  getAdminServiceClient: async () => ({ from: (t: string) => builder(t) }),
}))
vi.mock('@/lib/email', () => ({
  sendEmail: hoisted.sendEmail,
  getUnsubscribeUrl: (email: string) => `https://example.test/unsub?email=${email}`,
  getEmailTemplate: async () => ({ slug: 'invite', name: 'Invite', subject: 'You are in', html: '<p>In</p>' }),
  getEmailCampaignBySlug: async () => ({ id: 'camp1' }),
  BASE_URL: 'https://example.test',
}))

const { POST } = await import('@/app/api/admin/send-invites/route')

const req = (body: unknown) =>
  new Request('https://example.test/api/admin/send-invites', { method: 'POST', body: JSON.stringify(body) })

beforeEach(() => {
  vi.spyOn(console, 'log').mockImplementation(() => {})
  hoisted.sendEmail.mockReset().mockResolvedValue({ data: { id: 'm1' }, error: null })
  hoisted.waitlisted = [
    { id: 'e1', email: 'ann@example.com', status: 'waitlisted', unsubscribed: false },
    { id: 'e2', email: 'Opt@Example.com', status: 'waitlisted', unsubscribed: false },
  ]
  hoisted.optOuts = { data: [{ email: 'opt@example.com' }], error: null }
  hoisted.updates = []
})

describe('send invites', () => {
  it('invites the waitlisted but an address that unsubscribed, and sets that row\'s flag', async () => {
    const body = await (await POST(req({ batchSize: 10 }))).json()
    expect(body).toMatchObject({ sent: 1, failed: 0, unsubscribed: 1 })
    expect(hoisted.sendEmail.mock.calls.map((c) => c[0].to)).toEqual(['ann@example.com'])
    expect(hoisted.updates).toContainEqual({ values: { unsubscribed: true }, id: 'e2' })
  })

  it('still sends while the opt-out list is not there yet (the query keeps the row flag)', async () => {
    hoisted.optOuts = { data: [], error: { code: 'PGRST205', message: 'not in the schema cache' } }
    expect(await (await POST(req({ batchSize: 10 }))).json()).toMatchObject({ sent: 2, unsubscribed: 0 })
  })

  it('sends nothing when the opt-out list cannot be read', async () => {
    hoisted.optOuts = { data: [], error: { code: '57014', message: 'canceling statement' } }
    expect((await POST(req({ batchSize: 10 }))).status).toBe(500)
    expect(hoisted.sendEmail).not.toHaveBeenCalled()
  })
})
