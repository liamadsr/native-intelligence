import { describe, it, expect, vi, beforeEach } from 'vitest'

/**
 * POST /api/admin/campaigns/bulk-action: the invite email never goes to an
 * early-access person who unsubscribed (the row's flag or the opt-out list,
 * email_unsubscribes, migration 739), and the win-back email after a trial
 * extension never to an account holder on the list, nor to anyone while the
 * list is not in the database. Made-up people.
 */

type Err = { code?: string; message: string } | null
const hoisted = vi.hoisted(() => ({
  sendEmail: vi.fn(),
  early: {} as Record<string, Record<string, unknown>>,
  accounts: {} as Record<string, { id: string; email: string; user_metadata: Record<string, unknown> }>,
  optOuts: { data: [] as { email: string }[], error: null as Err },
  updatedUsers: [] as string[],
}))

function builder(table: string) {
  let id: unknown = null
  const b: Record<string, unknown> = {}
  const self = () => b
  for (const m of ['select', 'in', 'order', 'limit', 'update']) b[m] = self
  b.eq = (col: string, val: unknown) => {
    if (col === 'id') id = val
    return b
  }
  b.single = async () => {
    if (table === 'campaign_steps') return { data: { template_slug: 'step-mail' }, error: null }
    const row = hoisted.early[id as string]
    return { data: row ?? null, error: row ? null : { message: 'none' } }
  }
  b.range = async () => (table === 'email_unsubscribes' ? hoisted.optOuts : { data: [], error: null })
  b.insert = async () => ({ error: null })
  b.then = (resolve: (r: unknown) => unknown) => Promise.resolve({ error: null }).then(resolve)
  return b
}

const client = {
  from: (t: string) => builder(t),
  auth: {
    admin: {
      getUserById: async (id: string) => ({ data: { user: hoisted.accounts[id] ?? null }, error: null }),
      updateUserById: async (id: string) => {
        hoisted.updatedUsers.push(id)
        return { error: null }
      },
    },
  },
}

vi.mock('@/lib/admin', () => ({ requireAdmin: async () => ({ id: 'admin' }), getAdminServiceClient: async () => client }))
vi.mock('@/lib/email', () => ({
  sendEmail: hoisted.sendEmail,
  getUnsubscribeUrl: (email: string) => `https://example.test/unsub?email=${email}`,
  getEmailTemplate: async () => ({ slug: 'step-mail', name: 'Mail', subject: 'Hi', html: '<p>Hi</p>' }),
  getEmailCampaignBySlug: async () => ({ id: 'camp1' }),
  BASE_URL: 'https://example.test',
}))

const { POST } = await import('@/app/api/admin/campaigns/bulk-action/route')

const req = (body: unknown) =>
  new Request('https://example.test/api/admin/campaigns/bulk-action', { method: 'POST', body: JSON.stringify(body) })

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout'] })
  vi.spyOn(console, 'log').mockImplementation(() => {})
  hoisted.sendEmail.mockReset().mockResolvedValue({ data: { id: 'm1' }, error: null })
  hoisted.early = {
    e1: { id: 'e1', email: 'ann@example.com', status: 'waitlisted', unsubscribed: false },
    e2: { id: 'e2', email: 'Opt@Example.com', status: 'waitlisted', unsubscribed: false },
    e3: { id: 'e3', email: 'bo@example.com', status: 'waitlisted', unsubscribed: true },
    e4: { id: 'e4', email: 'cy@example.com', status: 'invited', unsubscribed: false },
  }
  hoisted.accounts = {
    u1: { id: 'u1', email: 'una@example.com', user_metadata: {} },
    u2: { id: 'u2', email: 'opt@example.com', user_metadata: {} },
  }
  hoisted.optOuts = { data: [{ email: 'opt@example.com' }], error: null }
  hoisted.updatedUsers = []
})

/** Run a request whose loop waits between sends, advancing the fake clock. */
async function run(body: unknown) {
  const pending = POST(req(body))
  await vi.runAllTimersAsync()
  const res = await pending
  vi.useRealTimers()
  return res
}

describe('send-invite', () => {
  it('invites only the waitlisted who did not unsubscribe, and says why the rest were skipped', async () => {
    const res = await run({ action: 'send-invite', userIds: ['e1', 'e2', 'e3', 'e4'] })
    expect(await res.json()).toMatchObject({ success: 1, skipped: 3, skippedReason: '1 already invited, 2 unsubscribed' })
    expect(hoisted.sendEmail.mock.calls.map((c) => c[0].to)).toEqual(['ann@example.com'])
  })

  it("goes by the rows' own flag while the opt-out list is not there yet", async () => {
    hoisted.optOuts = { data: [], error: { code: 'PGRST205', message: 'not in the schema cache' } }
    const res = await run({ action: 'send-invite', userIds: ['e1', 'e2', 'e3'] })
    expect(await res.json()).toMatchObject({ success: 2, skipped: 1, skippedReason: 'unsubscribed' })
  })
})

describe('extend-trial with the win-back email', () => {
  it('extends every trial, and emails only the account holders who did not unsubscribe', async () => {
    const res = await run({ action: 'extend-trial', userIds: ['u1', 'u2'], days: 7, sendEmail: true })
    expect(await res.json()).toMatchObject({ success: 2, failed: 0, email_unsubscribed: 1 })
    expect(hoisted.updatedUsers).toEqual(['u1', 'u2'])
    expect(hoisted.sendEmail.mock.calls.map((c) => c[0].to)).toEqual(['una@example.com'])
  })

  it('extends nothing and emails nobody while the opt-out list is not in the database', async () => {
    hoisted.optOuts = { data: [], error: { code: 'PGRST205', message: 'not in the schema cache' } }
    const res = await run({ action: 'extend-trial', userIds: ['u1'], days: 7, sendEmail: true })
    expect(res.status).toBe(503)
    expect((await res.json()).error).toMatch(/migration 739/)
    expect(hoisted.updatedUsers).toEqual([])
    expect(hoisted.sendEmail).not.toHaveBeenCalled()
  })

  it('needs no opt-out list without the email', async () => {
    hoisted.optOuts = { data: [], error: { code: 'PGRST205', message: 'not in the schema cache' } }
    const res = await run({ action: 'extend-trial', userIds: ['u1'], days: 7, sendEmail: false })
    expect(await res.json()).toMatchObject({ success: 1 })
    expect(hoisted.sendEmail).not.toHaveBeenCalled()
  })
})
