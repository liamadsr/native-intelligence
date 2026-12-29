/** What we pay for outside our models is closed to a free account where it is bought: speech to text, provider jobs, texts. */
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { closedToFreeAccount, setFreeAccountLookupForTests } from '../free-account.server'
import { queueJob } from '@/lib/studio/server/jobs'
import { recorderWork } from '@/lib/team-calls/recorder'
import { textGuest, textPerson } from '@/lib/chat/text-turn-server'
import { textCustomer } from '@/lib/payments/deliver'
import { checkUsageLimits } from '@/lib/ai/auth'

vi.mock('server-only', () => ({}))
const service = vi.hoisted(() => ({ rpc: vi.fn(), from: vi.fn() }))
vi.mock('@/lib/supabase/service', () => ({ getServiceClient: () => service }))

const FREE = 'u-free'
const PAID = 'u-paid'
afterEach(() => setFreeAccountLookupForTests(() => false))
const freeFor = (id: string) => setFreeAccountLookupForTests((u) => u === id)

/** Answers every read of a table with one row picked by its last `eq`. */
function db(rows: Record<string, (id: unknown) => unknown>, rpc: (name: string) => unknown = () => []) {
  const from = (table: string) => {
    let id: unknown
    const answer = () => ({ data: rows[table]?.(id) ?? null, error: null })
    const q: Record<string, unknown> = {
      then: (ok: (v: unknown) => unknown) => Promise.resolve(answer()).then(ok),
      maybeSingle: async () => answer(),
    }
    for (const k of ['select', 'in', 'lt', 'order', 'limit', 'is', 'gte', 'neq', 'update', 'insert']) q[k] = () => q
    q.eq = (_c: string, v: unknown) => ((id = v), q)
    return q
  }
  return { from, rpc: vi.fn(async (name: string) => ({ data: rpc(name), error: null })) } as unknown as SupabaseClient & { rpc: ReturnType<typeof vi.fn> }
}

describe('the Studio', () => {
  const ctx = (userId: string) => ({ supabase: db({}, () => [{ id: 'job-1', kind: 'transcribe', status: 'queued', input: {} }]), workspaceId: 'w1', userId }) as never
  it.each(['transcribe', 'narration', 'shot', 'revoice', 'sound-effect', 'music'] as const)('queues no %s for a free account', async (kind) => {
    freeFor(FREE)
    await expect(queueJob(ctx(FREE), kind, {} as never)).rejects.toMatchObject({ status: 403, code: 'NEEDS_SEAT' })
  })
  it('still transcribes for a subscriber', async () => {
    freeFor(FREE)
    expect(await queueJob(ctx(PAID), 'transcribe', {} as never)).toMatchObject({ id: 'job-1' })
  })
})

describe('team calls', () => {
  const calls = db(
    {
      team_call: (id) => (id ? { started_by: id === 'c-free' ? 'm-free' : 'm-paid', notes_by: null } : [{ id: 'c-free', peak_participants: 2 }, { id: 'c-paid', peak_participants: 2 }]),
      member: (id) => ({ user_id: id === 'm-free' ? FREE : PAID }),
    },
    () => [{ call_id: 'c-free', room: 'r1', round: 1 }, { call_id: 'c-paid', room: 'r2', round: 1 }],
  )
  it('the recorder is never offered a call a free account started', async () => {
    freeFor(FREE)
    expect((await recorderWork(calls, { producerId: 'p', running: [], max: 5 })).map((j) => j.callId)).toEqual(['c-paid'])
  })
  it('nor one whose account can’t be read', async () => {
    setFreeAccountLookupForTests(() => {
      throw new Error('down')
    })
    expect(await recorderWork(calls, { producerId: 'p', running: [], max: 5 })).toEqual([])
  })
})

describe('texts', () => {
  const send = vi.fn(async () => ({ ok: true as const, sid: 'SM1' }))
  it('a number linked while they paid gets none, a guest gets none, a customer gets none', async () => {
    setFreeAccountLookupForTests(() => true)
    const svc = db({
      user_phone: () => ({ id: 'p1', user_id: FREE, phone_e164: '+12125550123', opted_out_at: null, line: 'ni' }),
      agent_guest: () => ({ phone_e164: '+12125550124', state: 'active', opted_out_at: null, preset: 'friend', business_number_id: null }),
      member: () => ({ user_id: FREE }),
    })
    await textPerson(svc, { userId: FREE, workspaceId: null, body: 'Hello', kind: 'reply' }, { send })
    await textGuest(svc, { guestId: 'g1', ownerUserId: FREE, body: 'Hello', kind: 'guest_reply' }, { send })
    expect(send).not.toHaveBeenCalled()
    expect(await closedToFreeAccount(FREE, 'a text')).toBe(true)
  })
  it('a check that fails sends nothing', async () => {
    setFreeAccountLookupForTests(() => {
      throw new Error('down')
    })
    expect(await closedToFreeAccount(PAID, 'a text')).toBe(true)
  })
  it('a customer gets none when the workspace’s owner is on a free account, and theirs when the owner pays', async () => {
    setFreeAccountLookupForTests(null)
    service.from.mockImplementation((t: string) => (db({ member: () => ({ user_id: FREE }) }) as unknown as { from: (t: string) => unknown }).from(t))
    const text = () => textCustomer(db({}), { workspaceId: 'w1', phone: '+12125550125', body: 'Hi' }, { businessNumber: async () => '+12125550126', optedOut: async () => false, send })
    service.rpc.mockResolvedValueOnce({ data: true, error: null })
    expect(await text()).toEqual({ sent: false, reason: 'no_seat' })
    expect(send).not.toHaveBeenCalled()
    service.rpc.mockResolvedValueOnce({ data: false, error: null })
    expect(await text()).toEqual({ sent: true })
  })
})

describe('the switch that lets work on while the usage check is down', () => {
  afterEach(() => vi.unstubAllEnvs())
  it('never lets a free account on, nor somebody it can’t tell', async () => {
    vi.stubEnv('BILLING_FAIL_OPEN', 'true')
    service.rpc.mockResolvedValue({ data: null, error: { message: 'down' } })
    freeFor(FREE)
    await expect(checkUsageLimits(PAID)).resolves.toBeUndefined()
    await expect(checkUsageLimits(FREE)).rejects.toMatchObject({ status: 503 })
    setFreeAccountLookupForTests(() => {
      throw new Error('down')
    })
    await expect(checkUsageLimits(PAID)).rejects.toMatchObject({ status: 503 })
  })
})
