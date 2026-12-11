import { describe, it, expect, vi, beforeEach } from 'vitest'

/**
 * GET /api/cron/drip-campaign: the next email step to each invited
 * early-access person, never to an address on the opt-out list
 * (email_unsubscribes, migration 739), whatever the row's own flag says; the
 * row's flag alone while the list is not in the database. Made-up people.
 */

type Err = { code?: string; message: string } | null
const hoisted = vi.hoisted(() => ({
  sendCampaignEmail: vi.fn(),
  early: [] as Record<string, unknown>[],
  optOuts: { data: [] as { email: string }[], error: null as Err },
}))

function builder(table: string) {
  const b: Record<string, unknown> = {}
  const self = () => b
  for (const m of ['select', 'eq', 'neq', 'not', 'order']) b[m] = self
  b.range = async () => (table === 'email_unsubscribes' ? hoisted.optOuts : { data: hoisted.early, error: null })
  b.then = (resolve: (r: unknown) => unknown) =>
    Promise.resolve({
      data: [
        {
          id: 'c1',
          slug: 'early-access',
          audience_source: 'early_access',
          campaign_steps: [
            { id: 's0', step_order: 0, delivery_channel: 'email', template_slug: 'invite', delay_days: 0, is_active: true },
            { id: 's1', step_order: 1, delivery_channel: 'email', template_slug: 'tips', delay_days: 0, is_active: true },
          ],
        },
      ],
      error: null,
    }).then(resolve)
  return b
}

vi.mock('@/lib/admin', () => ({ getServiceClient: () => ({ from: (t: string) => builder(t) }) }))
vi.mock('@/lib/api-auth', () => ({ requireCronSecret: () => null }))
vi.mock('@/lib/email', () => ({
  sendCampaignEmail: hoisted.sendCampaignEmail,
  getUnsubscribeUrl: (email: string) => `https://example.test/unsub?email=${email}`,
  BASE_URL: 'https://example.test',
}))

const { GET } = await import('@/app/api/cron/drip-campaign/route')

const invited = (id: string, email: string) => ({
  id,
  email,
  invited_at: '2026-11-01T00:00:00Z',
  last_email_step: 'invite',
  unsubscribed: false,
})

beforeEach(() => {
  hoisted.sendCampaignEmail.mockReset().mockResolvedValue({ id: 'm1' })
  hoisted.early = [invited('e1', 'ann@example.com'), invited('e2', 'Opt@Example.com'), invited('e3', 'cy@example.com')]
  hoisted.optOuts = { data: [{ email: 'opt@example.com' }], error: null }
})

describe('drip campaign', () => {
  it('sends the next step to everyone invited but an address that unsubscribed', async () => {
    const res = await GET(new Request('https://example.test/api/cron/drip-campaign'))
    expect(await res.json()).toMatchObject({ sent: 2, unsubscribed: 1, failed: 0 })
    expect(hoisted.sendCampaignEmail.mock.calls.map((c) => c[0].to)).toEqual(['ann@example.com', 'cy@example.com'])
    expect(hoisted.sendCampaignEmail.mock.calls[0][0]).toMatchObject({ step: 'tips', earlyAccessId: 'e1' })
  })

  it('still sends while the opt-out list is not there yet (the query keeps the row flag)', async () => {
    hoisted.optOuts = { data: [], error: { code: 'PGRST205', message: 'not in the schema cache' } }
    const res = await GET(new Request('https://example.test/api/cron/drip-campaign'))
    expect(await res.json()).toMatchObject({ sent: 3, unsubscribed: 0 })
  })

  it('sends nothing when the opt-out list cannot be read', async () => {
    hoisted.optOuts = { data: [], error: { code: '57014', message: 'canceling statement' } }
    const res = await GET(new Request('https://example.test/api/cron/drip-campaign'))
    expect(res.status).toBe(500)
    expect(hoisted.sendCampaignEmail).not.toHaveBeenCalled()
  })
})
