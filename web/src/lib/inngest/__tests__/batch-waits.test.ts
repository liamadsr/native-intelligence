/** A free account's notes, held for a sleeping Mac: written once it wakes, unless somebody did it or put the note away. */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({ handler: null as null | ((a: unknown) => Promise<unknown>), row: null as unknown, columns: '', asked: '', seen: null as string | null, batch: vi.fn(async () => 'completed'), after: vi.fn(async () => {}) }))
vi.mock('../client', () => ({ inngest: { createFunction: (_c: unknown, fn: never) => ((h.handler = fn), {}) } }))
vi.mock('../capture-finalizer', () => ({ runOwnerBatch: h.batch, postExtraction: h.after }))
vi.mock('@/lib/admin', () => ({
  getServiceClient: () => {
    const q: Record<string, unknown> = { select: (c: string) => (c === 'last_seen_at' ? (h.asked = 'device') : ((h.asked = 'capture'), (h.columns = c)), q), eq: () => q, maybeSingle: async () => ({ data: h.asked === 'device' ? { last_seen_at: h.seen } : h.row, error: null }) }
    return { from: () => q }
  },
}))
await import('../batch-waits')

const run = (online: unknown = {}) =>
  h.handler!({ event: { data: { captureId: 'c1', workspaceId: 'w1', userId: 'u1', deviceId: 'd1' } }, step: { waitForEvent: async () => online, run: async (_n: string, fn: () => unknown) => fn() } })

beforeEach(() => {
  h.batch.mockClear()
  h.after.mockClear()
  h.seen = null
  h.row = { user_id: 'u1', batch_processed_at: null, status: 'completed', created_at: new Date().toISOString() }
})

describe('notes that wait for the Mac', () => {
  it('are written when it wakes, and finished as any other', async () => {
    expect(await run()).toEqual({ status: 'completed' })
    expect(h.batch).toHaveBeenCalledOnce()
    expect(h.after).toHaveBeenCalledOnce()
  })
  it('reads only columns captures has: an archived note is a status', async () => {
    await run()
    expect(h.columns).toBe('user_id, batch_processed_at, status, created_at')
  })
  it.each([
    ['written meanwhile', { user_id: 'u1', batch_processed_at: '2026-12-29', status: 'completed', created_at: new Date().toISOString() }],
    ['archived', { user_id: 'u1', batch_processed_at: null, status: 'archived', created_at: new Date().toISOString() }],
    ['gone', null],
  ])('are left alone when %s', async (_w, row) => {
    h.row = row
    expect(await run()).toEqual({ status: 'skipped' })
    expect(h.batch).not.toHaveBeenCalled()
  })
  it('give up after two weeks', async () => {
    expect(await run(null)).toEqual({ status: 'given_up' })
    expect(h.batch).not.toHaveBeenCalled()
  })
  it('are tried again on a Mac that never went away, which sends no event', async () => {
    h.seen = new Date().toISOString()
    expect(await run(null)).toEqual({ status: 'completed' })
  })
  it('stop being tried once the note is two weeks old', async () => {
    h.row = { user_id: 'u1', batch_processed_at: null, status: 'completed', created_at: '2026-01-01T00:00:00Z' }
    expect(await run()).toEqual({ status: 'skipped' })
  })
})
