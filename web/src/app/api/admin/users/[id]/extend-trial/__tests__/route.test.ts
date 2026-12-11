import { describe, it, expect, vi, beforeEach } from 'vitest'

/**
 * POST /api/admin/users/[id]/extend-trial: the trial-extension email never
 * goes to an address on the opt-out list (email_unsubscribes, migration 739):
 * the trial is extended and the answer says why no email went. While the list
 * is not in the database, extend-with-email does nothing. Made-up people.
 */

type Err = { code?: string; message: string } | null
const hoisted = vi.hoisted(() => ({
  sendEmail: vi.fn(),
  user: { id: 'u1', email: 'Una@Example.com', user_metadata: {} as Record<string, unknown> },
  optOuts: { data: [] as { email: string }[], error: null as Err },
  updated: 0,
}))

function builder(table: string) {
  const b: Record<string, unknown> = {}
  const self = () => b
  for (const m of ['select', 'eq', 'order']) b[m] = self
  b.range = async () => (table === 'email_unsubscribes' ? hoisted.optOuts : { data: [], error: null })
  b.insert = async () => ({ error: null })
  return b
}

const client = {
  from: (t: string) => builder(t),
  auth: {
    admin: {
      getUserById: async () => ({ data: { user: hoisted.user }, error: null }),
      updateUserById: async () => {
        hoisted.updated++
        return { error: null }
      },
    },
  },
}

vi.mock('@/lib/admin', () => ({ requireAdmin: async () => ({ id: 'admin' }), getAdminServiceClient: async () => client }))
vi.mock('@/lib/email', () => ({
  sendEmail: hoisted.sendEmail,
  getUnsubscribeUrl: (email: string) => `https://example.test/unsub?email=${email}`,
  getEmailTemplate: async () => ({ slug: 'trial_extended', name: 'Trial', subject: 'More time', html: '<p>More time</p>' }),
  getEmailCampaignBySlug: async () => ({ id: 'camp1' }),
  BASE_URL: 'https://example.test',
}))

const { POST } = await import('@/app/api/admin/users/[id]/extend-trial/route')

const ctx = { params: Promise.resolve({ id: 'u1' }) }
const req = (body: unknown) =>
  new Request('https://example.test/api/admin/users/u1/extend-trial', { method: 'POST', body: JSON.stringify(body) })

beforeEach(() => {
  hoisted.sendEmail.mockReset().mockResolvedValue({ data: { id: 'm1' }, error: null })
  hoisted.optOuts = { data: [], error: null }
  hoisted.updated = 0
})

describe('extend a trial', () => {
  it('emails an account holder who did not unsubscribe', async () => {
    const body = await (await POST(req({ days: 7, sendEmail: true }), ctx)).json()
    expect(body).toMatchObject({ email_sent: true })
    expect(body.email_skipped).toBeUndefined()
    expect(hoisted.sendEmail.mock.calls.map((c) => c[0].to)).toEqual(['Una@Example.com'])
  })

  it('extends but sends no email to an address that unsubscribed, whatever its case', async () => {
    hoisted.optOuts = { data: [{ email: 'una@example.com' }], error: null }
    const res = await POST(req({ days: 7, sendEmail: true }), ctx)
    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({ email_sent: false, email_skipped: 'unsubscribed' })
    expect(hoisted.updated).toBe(1)
    expect(hoisted.sendEmail).not.toHaveBeenCalled()
  })

  it('does nothing while the opt-out list is not in the database, and says so', async () => {
    hoisted.optOuts = { data: [], error: { code: 'PGRST205', message: 'not in the schema cache' } }
    const res = await POST(req({ days: 7, sendEmail: true }), ctx)
    expect(res.status).toBe(503)
    expect((await res.json()).error).toMatch(/migration 739/)
    expect(hoisted.updated).toBe(0)
    expect(hoisted.sendEmail).not.toHaveBeenCalled()
  })

  it('needs no opt-out list without the email', async () => {
    hoisted.optOuts = { data: [], error: { code: 'PGRST205', message: 'not in the schema cache' } }
    const res = await POST(req({ days: 7, sendEmail: false }), ctx)
    expect(res.status).toBe(200)
    expect(hoisted.updated).toBe(1)
  })
})
