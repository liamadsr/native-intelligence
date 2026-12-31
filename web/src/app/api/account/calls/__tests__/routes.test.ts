/** Who may use the calls settings and a call's booking, and that the switch really switches. */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_CALL_SETTINGS, type CallSettings } from '@/lib/customer-calls/types'

const CALL = 'c0000000-0000-4000-8000-000000000001'
const m = vi.hoisted(() => ({
  auth: null as unknown,
  settings: null as unknown,
  written: [] as unknown[],
  perDay: [] as number[],
  number: null as unknown,
  wired: true,
  call: null as unknown,
  asked: [] as Array<[string, unknown]>,
}))
vi.mock('@/lib/api-auth', () => ({ requireWorkspaceMember: async () => m.auth }))
vi.mock('@/lib/supabase/service', () => ({ getServiceClient: () => ({ from: () => { throw new Error('nothing is read past the check') } }) }))
vi.mock('@/lib/customer-calls/store', async (real) => ({ ...(await real<object>()), readCallSettings: async () => m.settings, writeCallSettings: async (_db: unknown, _ws: string, next: unknown) => (m.written.push(next), true), writeJobsPerDay: async (_db: unknown, _ws: string, n: number) => void m.perDay.push(n) }))
vi.mock('@/lib/customer-calls/page', () => ({ readCallsPage: async (_db: unknown, i: { canEdit: boolean }) => ({ can_edit: i.canEdit }) }))
vi.mock('@/lib/customers/numbers', () => ({ activeBusinessNumber: async () => m.number, rewireBusinessNumber: async () => m.wired }))
vi.mock('@/lib/customers/store', async (real) => ({ ...(await real<object>()), businessOwnerUserId: async () => 'u-owner', getBusinessProfile: async () => ({ workspaceId: 'ws-1' }), businessName: async () => 'Example Rugs' }))

const { GET, PATCH } = await import('../route')
const booking = await import('../[callId]/booking/route')

const as = (role: string) => {
  const rows = { select: () => rows, eq: (k: string, v: unknown) => (m.asked.push([k, v]), rows), maybeSingle: async () => ({ data: m.call }) }
  m.auth = { supabase: { from: () => rows }, user: { id: 'u-1' }, workspaceId: 'ws-1', member: { id: 'm-1', role } }
}
const patch = (body: unknown) => PATCH(new Request('http://x/api/account/calls', { method: 'PATCH', body: JSON.stringify(body) }) as never)

beforeEach(() => {
  m.settings = { ...DEFAULT_CALL_SETTINGS, on: false } satisfies CallSettings
  m.written = []
  m.perDay = []
  m.number = { id: 'bn-1', phone: '+13325550119' }
  m.wired = true
  m.call = null
  m.asked = []
  as('owner')
})

describe('/api/account/calls', () => {
  it('turns answering on and off', async () => {
    expect((await patch({ on: true, forwarding: true })).status).toBe(200)
    expect(m.written[0]).toMatchObject({ on: true, forwarding: true })
    m.settings = m.written[0]
    expect((await patch({ on: false })).status).toBe(200)
    expect(m.written[1]).toMatchObject({ on: false, forwarding: true })
    // The day's limit goes on the job link when it is turned on.
    expect(m.perDay).toEqual([DEFAULT_CALL_SETTINGS.per_day])
  })

  it('is never on without a number, or with one that reaches nothing', async () => {
    m.number = null
    expect((await patch({ on: true })).status).toBe(400)
    m.number = { id: 'bn-1' }
    m.wired = false
    expect((await patch({ on: true })).status).toBe(500)
    expect(m.written).toEqual([])
  })

  it('a member may look, not change; and nobody sets whether customers can be texted', async () => {
    as('member')
    expect(await (await GET()).json()).toEqual({ can_edit: false })
    expect((await patch({ per_day: 9 })).status).toBe(403)
    as('admin')
    expect((await patch({ can_text: true, per_day: 9 })).status).toBe(200)
    expect(m.written).toHaveLength(1)
    expect(m.written[0]).toMatchObject({ per_day: 9, can_text: false })
    expect(m.perDay).toEqual([9])
  })
})

describe("a call's booking", () => {
  const post = (callId = CALL) => booking.POST(new Request('http://x', { method: 'POST', body: JSON.stringify({ action: 'cancel' }) }) as never, { params: Promise.resolve({ callId }) } as never)

  it("is looked up in the person's own workspace, and another's isn't there", async () => {
    expect((await post()).status).toBe(404)
    expect(m.asked).toContainEqual(['workspace_id', 'ws-1'])
    expect((await post('not-a-call')).status).toBe(404)
  })

  it('is changed by an owner or an admin only', async () => {
    m.call = { id: CALL, workspace_id: 'ws-1', details: null }
    as('member')
    expect((await post()).status).toBe(403)
  })
})
