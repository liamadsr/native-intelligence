import { describe, it, expect, vi, beforeEach } from 'vitest'

/**
 * GET /api/email/unsubscribe: a signed link unsubscribes the email from the
 * early-access list and from the former Dial8 users (legacy_users, matched
 * lower-cased), records the address on the opt-out list (email_unsubscribes,
 * migration 739: the only record for a person with an account), and a
 * database without 736 or 739 still unsubscribes. Made-up people.
 */

type Result = { error: { code?: string; message: string } | null }
const hoisted = vi.hoisted(() => ({
  updates: [] as { table: string; values: unknown; eqs: [string, unknown][] }[],
  upserts: [] as { table: string; row: unknown; options: unknown }[],
  results: {} as Record<string, Result>,
}))

function builder(table: string) {
  const entry = { table, values: null as unknown, eqs: [] as [string, unknown][] }
  const b = {
    update(values: unknown) {
      entry.values = values
      hoisted.updates.push(entry)
      return b
    },
    async upsert(row: unknown, options: unknown) {
      hoisted.upserts.push({ table, row, options })
      return hoisted.results[table] ?? { error: null }
    },
    eq(col: string, val: unknown) {
      entry.eqs.push([col, val])
      return b
    },
    then(resolve: (r: Result) => unknown) {
      return Promise.resolve(hoisted.results[table] ?? { error: null }).then(resolve)
    },
  }
  return b
}

vi.mock('@/lib/admin', () => ({ getServiceClient: () => ({ from: (t: string) => builder(t) }) }))
vi.mock('@/lib/email', () => ({ verifyUnsubscribeToken: (_e: string, t: string) => t === 'good' }))
vi.mock('@/lib/posthog', () => ({ getPostHogServerClient: () => null, serverDefaultProperties: {} }))

const { GET } = await import('@/app/api/email/unsubscribe/route')

const url = (email: string, token = 'good') =>
  new Request(`https://example.test/api/email/unsubscribe?email=${encodeURIComponent(email)}&token=${token}`)

beforeEach(() => {
  hoisted.updates = []
  hoisted.upserts = []
  hoisted.results = {}
})

describe('unsubscribe link', () => {
  it('unsubscribes the former Dial8 user too, by the lower-cased email, with the time', async () => {
    const res = await GET(url('Ann@Example.com'))
    expect(res.status).toBe(200)
    const legacy = hoisted.updates.find((u) => u.table === 'legacy_users')
    expect(legacy?.values).toMatchObject({ unsubscribed: true })
    expect(typeof (legacy?.values as { unsubscribed_at: unknown }).unsubscribed_at).toBe('string')
    expect(legacy?.eqs).toContainEqual(['email', 'ann@example.com'])
    expect(hoisted.updates.find((u) => u.table === 'early_access')?.eqs).toContainEqual(['email', 'Ann@Example.com'])
  })

  it('still unsubscribes when the former users table is not there yet', async () => {
    hoisted.results.legacy_users = { error: { code: 'PGRST205', message: 'not in the schema cache' } }
    expect((await GET(url('ann@example.com'))).status).toBe(200)
  })

  it('fails when the former users table refuses the update', async () => {
    hoisted.results.legacy_users = { error: { code: '42501', message: 'permission denied' } }
    expect((await GET(url('ann@example.com'))).status).toBe(500)
  })

  it('records the address on the opt-out list, lower-cased, keeping the first time', async () => {
    expect((await GET(url('Una@Example.com'))).status).toBe(200)
    expect(hoisted.upserts).toEqual([
      { table: 'email_unsubscribes', row: { email: 'una@example.com' }, options: { onConflict: 'email', ignoreDuplicates: true } },
    ])
  })

  it('still unsubscribes when the opt-out list is not there yet', async () => {
    hoisted.results.email_unsubscribes = { error: { code: 'PGRST205', message: 'not in the schema cache' } }
    expect((await GET(url('una@example.com'))).status).toBe(200)
  })

  it('fails when the opt-out list refuses the write, so the person can try again', async () => {
    hoisted.results.email_unsubscribes = { error: { code: '42501', message: 'permission denied' } }
    expect((await GET(url('una@example.com'))).status).toBe(500)
  })

  it('changes nothing on a bad token', async () => {
    expect((await GET(url('ann@example.com', 'bad'))).status).toBe(403)
    expect(hoisted.updates).toEqual([])
    expect(hoisted.upserts).toEqual([])
  })
})
