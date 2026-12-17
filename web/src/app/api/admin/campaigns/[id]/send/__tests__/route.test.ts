import { describe, it, expect, vi, beforeEach } from 'vitest'

/**
 * POST /api/admin/campaigns/[id]/send for a campaign whose audience is the
 * former Dial8 users (legacy_users): email only, never to someone who
 * unsubscribed, never an in-app message (they have no account here). For the
 * account holders (auth_users): never an email to an address on the opt-out
 * list (email_unsubscribes, migration 739), reported as skipped, and no email
 * at all while the list is not in the database. Made-up people.
 */

const hoisted = vi.hoisted(() => ({
  requireAdmin: vi.fn(),
  listAllAuthUsers: vi.fn(),
  sendCampaignEmail: vi.fn(),
  inserts: [] as { table: string; row: unknown }[],
  campaign: null as Record<string, unknown> | null,
  step: null as Record<string, unknown> | null,
  legacy: { data: [] as unknown[], error: null as { code?: string; message: string } | null },
  optOuts: { data: [] as { email: string }[], error: null as { code?: string; message: string } | null },
}))

function builder(table: string) {
  const b: Record<string, unknown> = {}
  const self = () => b
  b.select = self
  b.eq = self
  b.order = self
  b.single = async () =>
    table === 'campaigns'
      ? { data: hoisted.campaign, error: hoisted.campaign ? null : { message: 'none' } }
      : { data: hoisted.step, error: hoisted.step ? null : { message: 'none' } }
  b.range = async () => (table === 'email_unsubscribes' ? hoisted.optOuts : hoisted.legacy)
  b.insert = async (row: unknown) => {
    hoisted.inserts.push({ table, row })
    return { error: null }
  }
  return b
}

vi.mock('@/lib/admin', () => ({
  requireAdmin: hoisted.requireAdmin,
  getAdminServiceClient: async () => ({ from: (t: string) => builder(t) }),
  listAllAuthUsers: hoisted.listAllAuthUsers,
}))
vi.mock('@/lib/email', () => ({
  sendCampaignEmail: hoisted.sendCampaignEmail,
  getUnsubscribeUrl: (email: string) => `https://example.test/unsub?email=${email}`,
  BASE_URL: 'https://example.test',
}))
vi.mock('@/lib/posthog', () => ({ getPostHogServerClient: () => null, serverDefaultProperties: {} }))

const { POST } = await import('@/app/api/admin/campaigns/[id]/send/route')

const ctx = { params: Promise.resolve({ id: 'c1' }) }
function req(body: unknown) {
  return new Request('https://example.test/api/admin/campaigns/c1/send', { method: 'POST', body: JSON.stringify(body) })
}
function person(id: string, email: string, unsubscribed = false) {
  return { id, legacy_id: 1, email, name: null, signed_up_at: '2024-11-27T00:00:00Z', last_login_at: null, plan: null, subscription_status: null, unsubscribed }
}

beforeEach(() => {
  hoisted.requireAdmin.mockReset().mockResolvedValue({ id: 'admin', email: 'admin@example.com' })
  hoisted.listAllAuthUsers.mockReset().mockResolvedValue([])
  hoisted.sendCampaignEmail.mockReset().mockResolvedValue({ id: 'm1' })
  hoisted.inserts = []
  hoisted.campaign = { id: 'c1', title: 'Come back', is_active: true, audience_source: 'legacy_users', delivery_channel: 'email' }
  hoisted.step = { id: 's1', delivery_channel: 'email', template_slug: 'comeback' }
  hoisted.legacy = {
    data: [person('a', 'ann@example.com'), person('b', 'bo@example.com', true), person('c', 'cy@example.com')],
    error: null,
  }
  hoisted.optOuts = { data: [], error: null }
})

const MISSING = { code: 'PGRST205', message: 'not in the schema cache' }

describe('send to former Dial8 users', () => {
  it('emails everyone but the unsubscribed, with their own unsubscribe link, and no in-app message', async () => {
    const res = await POST(req({ step_id: 's1' }), ctx)
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body).toMatchObject({
      success: 2,
      failed: 0,
      total: 2,
      skipped: 1,
      skippedReason: 'unsubscribed',
      skippedDetail: { unsubscribed: 1, unknown: 0 },
    })
    expect(hoisted.sendCampaignEmail.mock.calls.map((c) => c[0].to)).toEqual(['ann@example.com', 'cy@example.com'])
    expect(hoisted.sendCampaignEmail.mock.calls[0][0]).toMatchObject({
      step: 'comeback',
      campaignId: 'c1',
      templateVars: { unsubscribe_url: 'https://example.test/unsub?email=ann@example.com' },
    })
    expect(hoisted.inserts.filter((i) => i.table === 'in_app_messages')).toEqual([])
    expect(hoisted.listAllAuthUsers).not.toHaveBeenCalled()
  })

  it('sends only to the chosen ones, still never to the unsubscribed', async () => {
    const res = await POST(req({ step_id: 's1', user_ids: ['c', 'b'] }), ctx)
    expect(await res.json()).toMatchObject({ success: 1, skipped: 1, skippedDetail: { unsubscribed: 1, unknown: 0 } })
    expect(hoisted.sendCampaignEmail.mock.calls.map((c) => c[0].to)).toEqual(['cy@example.com'])
  })

  it('counts a failed email as failed and goes on', async () => {
    hoisted.sendCampaignEmail.mockRejectedValueOnce(new Error('429'))
    expect(await (await POST(req({ step_id: 's1' }), ctx)).json()).toMatchObject({ success: 1, failed: 1 })
  })

  it('refuses an in-app step: they have no account here', async () => {
    hoisted.step = { id: 's1', delivery_channel: 'in_app', template_slug: null }
    const res = await POST(req({ step_id: 's1' }), ctx)
    expect(res.status).toBe(400)
    expect(hoisted.sendCampaignEmail).not.toHaveBeenCalled()
    expect(hoisted.inserts).toEqual([])
  })

  it('emails only on a "both" step', async () => {
    hoisted.step = { id: 's1', delivery_channel: 'both', template_slug: 'comeback', message_title: 'Hi' }
    expect((await POST(req({ step_id: 's1' }), ctx)).status).toBe(200)
    expect(hoisted.sendCampaignEmail).toHaveBeenCalledTimes(2)
    expect(hoisted.inserts).toEqual([])
  })

  it('says nobody is loaded yet when migration 736 is not applied', async () => {
    hoisted.legacy = { data: [], error: { code: 'PGRST205', message: 'not in the schema cache' } }
    const res = await POST(req({ step_id: 's1' }), ctx)
    expect(res.status).toBe(400)
    expect((await res.json()).error).toMatch(/no former dial8 users are loaded/i)
  })

  it('sends nothing when everyone chosen unsubscribed', async () => {
    const res = await POST(req({ step_id: 's1', user_ids: ['b'] }), ctx)
    expect(res.status).toBe(400)
    expect(hoisted.sendCampaignEmail).not.toHaveBeenCalled()
  })

  it('also leaves out an address on the opt-out list, whatever its case', async () => {
    hoisted.optOuts = { data: [{ email: 'cy@example.com' }], error: null }
    hoisted.legacy.data = [person('a', 'ann@example.com'), person('c', 'Cy@Example.com')]
    const body = await (await POST(req({ step_id: 's1' }), ctx)).json()
    expect(body).toMatchObject({ success: 1, skipped: 1, skippedDetail: { unsubscribed: 1, unknown: 0 } })
    expect(hoisted.sendCampaignEmail.mock.calls.map((c) => c[0].to)).toEqual(['ann@example.com'])
  })

  it('goes by the rows\' own flag while the opt-out list is not there yet', async () => {
    hoisted.optOuts = { data: [], error: MISSING }
    const body = await (await POST(req({ step_id: 's1' }), ctx)).json()
    expect(body).toMatchObject({ success: 2, skipped: 1 })
  })

  it('sends nothing when the opt-out list cannot be read', async () => {
    hoisted.optOuts = { data: [], error: { code: '57014', message: 'canceling statement' } }
    expect((await POST(req({ step_id: 's1' }), ctx)).status).toBe(500)
    expect(hoisted.sendCampaignEmail).not.toHaveBeenCalled()
  })
})

describe('send to auth users', () => {
  beforeEach(() => {
    hoisted.campaign = { id: 'c1', title: 'News', is_active: true, audience_source: 'auth_users', delivery_channel: 'email' }
    hoisted.listAllAuthUsers.mockResolvedValue([
      { id: 'u1', email: 'una@example.com', last_sign_in_at: '2026-12-01T00:00:00Z' },
      { id: 'u2', email: 'never@example.com', last_sign_in_at: null },
      { id: 'u3', email: 'Opt@Example.com', last_sign_in_at: '2026-12-02T00:00:00Z' },
      { id: 'u4', email: 'vic@example.com', last_sign_in_at: '2026-12-03T00:00:00Z' },
    ])
    hoisted.optOuts = { data: [{ email: 'opt@example.com' }], error: null }
  })

  it('emails the accounts that signed in, by their account email, never one that unsubscribed', async () => {
    const res = await POST(req({ step_id: 's1' }), ctx)
    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({
      success: 2,
      failed: 0,
      total: 3,
      skipped: 1,
      skippedReason: 'unsubscribed',
      skippedDetail: { unsubscribed: 1 },
    })
    expect(hoisted.sendCampaignEmail.mock.calls.map((c) => c[0].to)).toEqual(['una@example.com', 'vic@example.com'])
    expect(hoisted.sendCampaignEmail.mock.calls[0][0].templateVars).toMatchObject({
      unsubscribe_url: 'https://example.test/unsub?email=una@example.com',
    })
    // One read of the accounts, not one per channel.
    expect(hoisted.listAllAuthUsers).toHaveBeenCalledTimes(1)
  })

  it('leaves the unsubscribed out of a chosen set too', async () => {
    const body = await (await POST(req({ step_id: 's1', user_ids: ['u3', 'u4'] }), ctx)).json()
    expect(body).toMatchObject({ success: 1, total: 2, skipped: 1 })
    expect(hoisted.sendCampaignEmail.mock.calls.map((c) => c[0].to)).toEqual(['vic@example.com'])
  })

  it('reports nobody skipped when nobody unsubscribed', async () => {
    hoisted.optOuts = { data: [], error: null }
    expect(await (await POST(req({ step_id: 's1' }), ctx)).json()).toMatchObject({ success: 3, skipped: 0 })
  })

  it('on a "both" step still gives every account the in-app message, and emails only the subscribed', async () => {
    hoisted.step = { id: 's1', delivery_channel: 'both', template_slug: 'news', message_title: 'Hi' }
    const body = await (await POST(req({ step_id: 's1' }), ctx)).json()
    expect(hoisted.inserts.filter((i) => i.table === 'in_app_messages').map((i) => (i.row as { user_id: string }).user_id)).toEqual([
      'u1',
      'u3',
      'u4',
    ])
    expect(hoisted.sendCampaignEmail.mock.calls.map((c) => c[0].to)).toEqual(['una@example.com', 'vic@example.com'])
    expect(body).toMatchObject({ skipped: 1, skippedReason: expect.stringMatching(/in-app message still went/) })
  })

  it('emails nobody, and leaves no in-app message, while the opt-out list is not in the database', async () => {
    hoisted.step = { id: 's1', delivery_channel: 'both', template_slug: 'news', message_title: 'Hi' }
    hoisted.optOuts = { data: [], error: MISSING }
    const res = await POST(req({ step_id: 's1' }), ctx)
    expect(res.status).toBe(503)
    expect((await res.json()).error).toMatch(/migration 739/)
    expect(hoisted.sendCampaignEmail).not.toHaveBeenCalled()
    expect(hoisted.inserts).toEqual([])
  })

  it('sends nothing when the opt-out list cannot be read', async () => {
    hoisted.optOuts = { data: [], error: { code: '57014', message: 'canceling statement' } }
    expect((await POST(req({ step_id: 's1' }), ctx)).status).toBe(500)
    expect(hoisted.sendCampaignEmail).not.toHaveBeenCalled()
  })

  it('needs no opt-out list for an in-app step', async () => {
    hoisted.step = { id: 's1', delivery_channel: 'in_app', template_slug: null, message_title: 'Hi' }
    hoisted.optOuts = { data: [], error: MISSING }
    const res = await POST(req({ step_id: 's1', user_ids: ['u3'] }), ctx)
    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({ success: 1, skipped: 0 })
    expect(hoisted.listAllAuthUsers).not.toHaveBeenCalled()
  })
})
