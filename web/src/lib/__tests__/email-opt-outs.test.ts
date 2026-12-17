import { describe, expect, it } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { isOptedOut, optOutKey, readEmailOptOuts, recordEmailOptOut } from '@/lib/email-opt-outs'

/**
 * The opt-out list by address (email_unsubscribes, migration 739): one key
 * per address whatever its case, recorded once, read whole. Made-up people.
 */

type Err = { code?: string; message: string } | null

function fakeClient({ pages = [] as { email: string }[][], readError = null as Err, writeError = null as Err } = {}) {
  const calls = { upserts: [] as { row: unknown; options: unknown }[], ranges: [] as [number, number][], orders: [] as string[] }
  const client = {
    from(table: string) {
      expect(table).toBe('email_unsubscribes')
      return {
        upsert: async (row: unknown, options: unknown) => {
          calls.upserts.push({ row, options })
          return { error: writeError }
        },
        select: () => {
          const q = {
            order: (col: string) => {
              calls.orders.push(col)
              return q
            },
            range: async (from: number, to: number) => {
              calls.ranges.push([from, to])
              if (readError) return { data: null, error: readError }
              return { data: pages[calls.ranges.length - 1] ?? [], error: null }
            },
          }
          return q
        },
      }
    },
  }
  return { client: client as unknown as SupabaseClient, calls }
}

describe('optOutKey and isOptedOut', () => {
  it('match an address whatever its case and spaces', () => {
    expect(optOutKey('  Ann@Example.COM ')).toBe('ann@example.com')
    const list = new Set(['ann@example.com'])
    expect(isOptedOut(list, 'Ann@Example.com')).toBe(true)
    expect(isOptedOut(list, 'bo@example.com')).toBe(false)
    expect(isOptedOut(list, null)).toBe(false)
    expect(isOptedOut(list, '')).toBe(false)
  })
})

describe('recordEmailOptOut', () => {
  it('records the lower-cased address once, keeping the first time', async () => {
    const { client, calls } = fakeClient()
    expect(await recordEmailOptOut(client, ' Ann@Example.com')).toEqual({ error: null })
    expect(calls.upserts).toEqual([
      { row: { email: 'ann@example.com' }, options: { onConflict: 'email', ignoreDuplicates: true } },
    ])
  })

  it('writes nothing for an empty address', async () => {
    const { client, calls } = fakeClient()
    expect(await recordEmailOptOut(client, '   ')).toEqual({ error: null })
    expect(calls.upserts).toEqual([])
  })

  it('hands the error back, a missing table included', async () => {
    const missing = { code: 'PGRST205', message: 'not in the schema cache' }
    const { client } = fakeClient({ writeError: missing })
    expect((await recordEmailOptOut(client, 'ann@example.com')).error).toBe(missing)
  })
})

describe('readEmailOptOuts', () => {
  it('reads every page, ordered by address', async () => {
    const full = Array.from({ length: 1000 }, (_, i) => ({ email: `p${String(i).padStart(4, '0')}@example.com` }))
    const { client, calls } = fakeClient({ pages: [full, [{ email: 'zed@example.com' }]] })
    const { data, error } = await readEmailOptOuts(client)
    expect(error).toBeNull()
    expect(data.size).toBe(1001)
    expect(data.has('zed@example.com')).toBe(true)
    expect(calls.ranges).toEqual([
      [0, 999],
      [1000, 1999],
    ])
    expect(calls.orders).toEqual(['email', 'email'])
  })

  it('gives an empty list, never a partial one, with the error', async () => {
    const missing = { code: 'PGRST205', message: 'not in the schema cache' }
    const { client } = fakeClient({ readError: missing })
    const { data, error } = await readEmailOptOuts(client)
    expect(error).toBe(missing)
    expect(data.size).toBe(0)
  })
})
