import { describe, it, expect, vi, beforeEach } from 'vitest'

/**
 * GET /api/email/unsubscribe: a signed link unsubscribes the email from the
 * early-access list and from the former Dial8 users (legacy_users, matched
 * lower-cased), and a database without migration 736 still unsubscribes.
 * Made-up people.
 */

type Result = { error: { code?: string; message: string } | null }
const hoisted = vi.hoisted(() => ({
  updates: [] as { table: string; values: unknown; eqs: [string, unknown][] }[],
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

  it('changes nothing on a bad token', async () => {
    expect((await GET(url('ann@example.com', 'bad'))).status).toBe(403)
    expect(hoisted.updates).toEqual([])
  })
})
