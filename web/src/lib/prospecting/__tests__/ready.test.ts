/** Whether a search can start, and the one reason the page gives when it can't. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({ lacksPaidSeat: vi.fn(), chatgptPlanFor: vi.fn(), isAdminEmail: vi.fn() }))
vi.mock('@/lib/billing/free-account.server', () => ({ lacksPaidSeat: h.lacksPaidSeat }))
vi.mock('@/lib/chatgpt/plan-route', () => ({ chatgptPlanFor: h.chatgptPlanFor, usageOnPlan: vi.fn() }))
vi.mock('@/lib/admin-emails', () => ({ isAdminEmail: h.isAdminEmail }))

import { readReady } from '../ready'
import { ESTIMATED_DISCOVERY_CALL_DOLLARS, KEY_REFUSED_ERROR, NO_AI_FOR_RUN, PROSPECTING_MONTHLY_CAP_DOLLARS } from '../spend'
import { MemoryDb } from './memory-db'

const NOW = new Date('2026-12-15T12:00:00.000Z')
const ago = (hours: number) => new Date(NOW.getTime() - hours * 3_600_000).toISOString()
const REQUEST = { text: 'Hotels in Port Harlow', purpose: 'buyers' }
let db: MemoryDb

const read = () => readReady(db.client(), { workspaceId: 'ws-1', userId: 'user-1', userEmail: 'ada@acme.test', now: NOW })
const spent = (dollars: number, over = {}) => db.seed('prospecting_run', { workspace_id: 'ws-1', list_id: 'l', status: 'succeeded', spent_dollars: dollars, created_at: ago(24), ...over })
const pressed = (over = {}) => db.seed('prospecting_press', { workspace_id: 'ws-1', started_by: 'user-1', idempotency_key: Math.random(), status: 'no_credits', request: REQUEST, created_at: ago(1), ...over })

beforeEach(() => {
  db = new MemoryDb()
  h.lacksPaidSeat.mockReset().mockResolvedValue(false)
  h.chatgptPlanFor.mockReset().mockResolvedValue(false)
  h.isAdminEmail.mockReset().mockReturnValue(false)
  vi.stubEnv('EXA_API_KEY', 'test-key')
})
afterEach(() => vi.unstubAllEnvs())

describe('whether it can run', () => {
  it('can, and says what the month has used and when it starts again', async () => {
    spent(1.25)
    spent(0.5)
    spent(9, { workspace_id: 'ws-2' })
    spent(9, { created_at: '2026-11-30T23:59:00.000Z' })
    expect(await read()).toEqual({
      reason: null,
      month_spent_dollars: 1.75,
      cap_dollars: PROSPECTING_MONTHLY_CAP_DOLLARS,
      resets_at: '2027-01-01T00:00:00.000Z',
      runs_server: false,
      own_plan: false,
      refused: null,
    })
  })

  it('can’t once what is left wouldn’t pay for one search', async () => {
    spent(PROSPECTING_MONTHLY_CAP_DOLLARS - ESTIMATED_DISCOVERY_CALL_DOLLARS * 2)
    expect((await read()).reason).toBeNull()
    spent(ESTIMATED_DISCOVERY_CALL_DOLLARS * 1.5)
    expect((await read()).reason).toBe('month_limit')
  })

  it('needs a key, and a blank one is none', async () => {
    vi.stubEnv('EXA_API_KEY', ' ')
    spent(PROSPECTING_MONTHLY_CAP_DOLLARS)
    // The month doesn't matter when nothing can run at all.
    expect((await read()).reason).toBe('not_set_up')
  })

  it('needs neither on their own ChatGPT plan', async () => {
    vi.stubEnv('EXA_API_KEY', '')
    h.chatgptPlanFor.mockResolvedValue(true)
    spent(PROSPECTING_MONTHLY_CAP_DOLLARS)
    expect(await read()).toMatchObject({ reason: null, own_plan: true })
  })

  it('needs a seat before anything else', async () => {
    h.lacksPaidSeat.mockResolvedValue(true)
    h.chatgptPlanFor.mockResolvedValue(true)
    vi.stubEnv('EXA_API_KEY', '')
    expect((await read()).reason).toBe('needs_plan')
  })

  it('knows who runs the server by their address', async () => {
    h.isAdminEmail.mockImplementation((email: string) => email === 'ada@acme.test')
    expect((await read()).runs_server).toBe(true)
  })

  it('throws when it can’t tell, rather than say yes', async () => {
    h.lacksPaidSeat.mockRejectedValue(new Error('down'))
    await expect(read()).rejects.toThrow('down')
  })
})

describe('the last press, when it was turned away', () => {
  it('comes back with what was asked', async () => {
    pressed()
    expect((await read()).refused).toEqual({ reason: 'no_credits', request: REQUEST })
  })

  it('tells a key that was turned down from a server that has none', async () => {
    pressed({ status: 'not_set_up', error: KEY_REFUSED_ERROR })
    expect((await read()).refused?.reason).toBe('key_refused')
    db = new MemoryDb()
    // The page says that by itself; what was typed still comes back.
    pressed({ status: 'not_set_up', error: 'no key' })
    expect((await read()).refused).toMatchObject({ reason: null, request: expect.any(Object) })
  })

  it.each([
    ['the month ran out', { status: 'month_limit', error: 'monthly_cap' }, null],
    ['the plan had no AI left', { status: 'failed', error: NO_AI_FOR_RUN }, 'no_ai'],
  ])('gives the text back when %s', async (_why, over, reason) => {
    pressed(over)
    expect((await read()).refused).toMatchObject({ reason, request: expect.any(Object) })
  })

  it('gives nothing back for a search that simply broke', async () => {
    pressed({ status: 'failed', error: 'exa 500' })
    expect((await read()).refused).toBeNull()
  })

  it.each([
    ['it left a list', { list_id: 'list-1' }],
    ['it was over a day ago', { created_at: ago(25) }],
    ['it worked', { status: 'done' }],
    ['it was somebody else’s', { started_by: 'user-2' }],
    ['it was in another workspace', { workspace_id: 'ws-2' }],
  ])('says nothing when %s', async (_why, over) => {
    pressed(over)
    expect((await read()).refused).toBeNull()
  })

  it('says nothing once a newer press went through', async () => {
    pressed({ created_at: ago(2) })
    pressed({ created_at: ago(1), status: 'live', list_id: 'list-1' })
    expect((await read()).refused).toBeNull()
  })

  /** Without it, pressing again buys the people step the person had turned off. */
  it('remembers that the people step was off', async () => {
    pressed({ find_people: false })
    expect(JSON.stringify((await read()).refused)).toContain('"find_people":false')
  })
})
