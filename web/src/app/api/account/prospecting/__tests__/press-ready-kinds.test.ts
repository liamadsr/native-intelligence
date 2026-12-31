/**
 * The routes behind the first page: can a search run, one press of Find
 * clients, the searches it suggests, and Stop.
 *
 * The engines have their own tests (src/lib/prospecting/__tests__). Here it is
 * the route's part: who gets in, what is refused before money is spent, and
 * which code each refusal leaves with, because the page picks its notice by it.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { buildRequest } from '@/test/integration'
import { NEEDS_SEAT_CODE } from '@/lib/billing/free-account'

const h = vi.hoisted(() => ({
  requireWorkspace: vi.fn(),
  readReady: vi.fn(),
  lacksPaidSeat: vi.fn(),
  chatgptPlanFor: vi.fn(),
  usageOnPlan: vi.fn(),
  startPress: vi.fn(),
  stopPress: vi.fn(),
  loadPress: vi.fn(),
  latestPress: vi.fn(),
  healPress: vi.fn(),
  runsOf: vi.fn(),
  nextForList: vi.fn(),
  resolveSourceCompany: vi.fn(),
  saveOwnWords: vi.fn(),
  currentKinds: vi.fn(),
  makeKinds: vi.fn(),
}))
const service = { service: true }
const supabase = { theirs: true }

vi.mock('@/lib/api-auth', () => ({ requireWorkspace: h.requireWorkspace }))
vi.mock('@/lib/admin', () => ({ getServiceClient: () => service }))
vi.mock('@/lib/prospecting/ready', () => ({ readReady: h.readReady }))
vi.mock('@/lib/billing/free-account.server', () => ({ lacksPaidSeat: h.lacksPaidSeat }))
vi.mock('@/lib/chatgpt/plan-route', () => ({ chatgptPlanFor: h.chatgptPlanFor, usageOnPlan: h.usageOnPlan }))
vi.mock('@/lib/prospecting/press', () => ({
  isPressKey: (v: unknown) => typeof v === 'string' && v.length >= 8,
  startPress: h.startPress,
  stopPress: h.stopPress,
  loadPress: h.loadPress,
  latestPress: h.latestPress,
  healPress: h.healPress,
  runsOf: h.runsOf,
  nextForList: h.nextForList,
}))
vi.mock('@/lib/prospecting/source-company', () => ({ resolveSourceCompany: h.resolveSourceCompany }))
vi.mock('@/lib/prospecting/kinds', () => ({ saveOwnWords: h.saveOwnWords, currentKinds: h.currentKinds, makeKinds: h.makeKinds }))

const readyRoute = await import('@/app/api/account/prospecting/ready/route')
const pressRoute = await import('@/app/api/account/prospecting/press/route')
const stopRoute = await import('@/app/api/account/prospecting/press/[id]/stop/route')
const kindsRoute = await import('@/app/api/account/prospecting/kinds/route')

const BASE = 'https://nativeintelligence.dev/api/account/prospecting'
function get(path: string) {
  const req = new Request(`${BASE}${path}`)
  Object.defineProperty(req, 'nextUrl', { value: new URL(`${BASE}${path}`) })
  return req as never
}
const post = (path: string, body?: unknown, raw = false) => buildRequest({ url: `${BASE}${path}`, body, raw }) as never
const params = (id: string) => ({ params: Promise.resolve({ id }) })

const PRESS = { id: 'press-1', list_id: 'list-1', status: 'live' }
const BODY = { key: 'key-abcdefgh', request: { text: 'Hotels in Port Harlow' } }
const COMPANY = { id: 'company-1', workspace_id: 'ws-1', name: 'Harlow Rug Care' }

beforeEach(() => {
  for (const fn of Object.values(h)) fn.mockReset()
  h.requireWorkspace.mockResolvedValue({ supabase, user: { id: 'user-1', email: 'ada@acme.test' }, workspaceId: 'ws-1' })
  h.lacksPaidSeat.mockResolvedValue(false)
  h.chatgptPlanFor.mockResolvedValue(false)
  h.usageOnPlan.mockResolvedValue(false)
  vi.stubEnv('EXA_API_KEY', 'test-key')
  vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => {
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

it('lets nobody in without a workspace', async () => {
  h.requireWorkspace.mockImplementation(async () => new Response('no', { status: 401 }))
  const answers = await Promise.all([
    readyRoute.GET(),
    pressRoute.POST(post('/press', BODY)),
    pressRoute.GET(get('/press?list_id=list-1')),
    stopRoute.POST(post('/press/press-1/stop'), params('press-1')),
    kindsRoute.POST(post('/kinds')),
  ])
  expect(answers.map((r) => r.status)).toEqual([401, 401, 401, 401, 401])
  for (const fn of [h.readReady, h.startPress, h.latestPress, h.stopPress, h.makeKinds, h.resolveSourceCompany]) expect(fn).not.toHaveBeenCalled()
})

describe('GET /ready', () => {
  it('answers for this person in this workspace', async () => {
    h.readReady.mockResolvedValue({ reason: null })
    const res = await readyRoute.GET()
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ reason: null })
    expect(h.readReady).toHaveBeenCalledWith(service, { workspaceId: 'ws-1', userId: 'user-1', userEmail: 'ada@acme.test' })
  })

  it('fails rather than guess that a search can run', async () => {
    h.readReady.mockRejectedValue(new Error('monthly spend read failed'))
    const res = await readyRoute.GET()
    expect(res.status).toBe(500)
    expect(JSON.stringify(await res.json())).not.toContain('monthly spend')
  })
})

describe('POST /press', () => {
  it('starts the search that was asked for', async () => {
    h.startPress.mockResolvedValue({ ok: true, press: PRESS, listId: 'list-1', listName: 'Hotels in Port Harlow', again: false })
    const res = await pressRoute.POST(post('/press', BODY))
    expect(res.status).toBe(201)
    expect(await res.json()).toEqual({ press: PRESS, list_id: 'list-1', list_name: 'Hotels in Port Harlow' })
    expect(h.startPress).toHaveBeenCalledWith(supabase, service, {
      workspaceId: 'ws-1',
      userId: 'user-1',
      userEmail: 'ada@acme.test',
      key: 'key-abcdefgh',
      ownPlan: false,
      request: BODY.request,
      listId: null,
      mode: 'search',
      findPeople: true,
    })
  })

  it('answers the same press again with 200 and the same list', async () => {
    h.startPress.mockResolvedValue({ ok: true, press: PRESS, listId: 'list-1', listName: 'Hotels', again: true })
    const res = await pressRoute.POST(post('/press', BODY))
    expect(res.status).toBe(200)
    expect((await res.json()).list_id).toBe('list-1')
  })

  it('passes on the list, the mode and the people step that was turned off', async () => {
    h.startPress.mockResolvedValue({ ok: true, press: PRESS, listId: 'list-1', listName: 'Hotels', again: false })
    await pressRoute.POST(post('/press', { ...BODY, list_id: 'list-1', mode: 'continue', find_people: false }))
    expect(h.startPress.mock.calls[0][2]).toMatchObject({ listId: 'list-1', mode: 'continue', findPeople: false })
  })

  it.each([
    ['no key', { request: BODY.request }],
    ['a key that isn’t one', { ...BODY, key: 'x' }],
    ['null', null],
  ])('needs a key: %s', async (_what, body) => {
    expect((await pressRoute.POST(post('/press', body))).status).toBe(400)
    expect(h.startPress).not.toHaveBeenCalled()
  })

  it('says so when the body isn’t JSON', async () => {
    expect((await pressRoute.POST(post('/press', '{', true))).status).toBe(400)
  })

  it('refuses without a plan before there is a list or a run', async () => {
    h.lacksPaidSeat.mockResolvedValue(true)
    const res = await pressRoute.POST(post('/press', BODY))
    expect(res.status).toBe(403)
    expect((await res.json()).code).toBe(NEEDS_SEAT_CODE)
    expect(h.startPress).not.toHaveBeenCalled()
  })

  it('needs an Exa key, or their own ChatGPT plan', async () => {
    vi.stubEnv('EXA_API_KEY', '  ')
    const res = await pressRoute.POST(post('/press', BODY))
    expect(res.status).toBe(503)
    expect((await res.json()).code).toBe('NOT_SET_UP')
    expect(h.startPress).not.toHaveBeenCalled()

    h.chatgptPlanFor.mockResolvedValue(true)
    h.startPress.mockResolvedValue({ ok: true, press: PRESS, listId: 'list-1', listName: 'Hotels', again: false })
    expect((await pressRoute.POST(post('/press', BODY))).status).toBe(201)
  })

  it.each([
    ['NOT_FOUND', 404],
    ['RUN_ALREADY_LIVE', 409],
    ['MONTH_LIMIT', 402],
    ['DB_ERROR', 500],
    ['INVALID_INPUT', 400],
  ])('%s leaves with %i', async (code, status) => {
    h.startPress.mockResolvedValue({ ok: false, code, error: 'No', listId: 'list-7' })
    const res = await pressRoute.POST(post('/press', BODY))
    expect(res.status).toBe(status)
    const body = await res.json()
    if (code === 'RUN_ALREADY_LIVE') expect(body.details).toEqual({ list_id: 'list-7' })
    if (code === 'MONTH_LIMIT' || code === 'RUN_ALREADY_LIVE') expect(body.code).toBe(code)
  })

  it('is a 500 when the seat can’t be read, with nothing started', async () => {
    h.lacksPaidSeat.mockRejectedValue(new Error('db down'))
    expect((await pressRoute.POST(post('/press', BODY))).status).toBe(500)
    expect(h.startPress).not.toHaveBeenCalled()
  })
})

describe('GET /press', () => {
  beforeEach(() => {
    h.healPress.mockImplementation(async (_s: unknown, p: object) => ({ ...p, healed: true }))
    h.runsOf.mockResolvedValue([{ id: 'run-1' }])
    h.nextForList.mockResolvedValue({ kind: 'score' })
  })

  it('has a list’s newest press, settled, with its runs and what is left', async () => {
    h.latestPress.mockResolvedValue(PRESS)
    const res = await pressRoute.GET(get('/press?list_id=list-1'))
    expect(await res.json()).toEqual({ press: { ...PRESS, healed: true }, runs: [{ id: 'run-1' }], next: { kind: 'score' } })
    expect(h.latestPress).toHaveBeenCalledWith(service, { workspaceId: 'ws-1', listId: 'list-1' })
    expect(h.nextForList).toHaveBeenCalledWith(service, { workspaceId: 'ws-1', listId: 'list-1' })
  })

  it('has one press by id, in this workspace, with nothing left once its list is gone', async () => {
    h.loadPress.mockResolvedValue({ ...PRESS, list_id: null })
    const res = await pressRoute.GET(get('/press?id=press-1'))
    expect((await res.json()).next).toBeNull()
    expect(h.loadPress).toHaveBeenCalledWith(service, { workspaceId: 'ws-1', pressId: 'press-1' })
    expect(h.nextForList).not.toHaveBeenCalled()
  })

  it('is empty for a list nobody searched, 400 without one, 500 when it can’t be read', async () => {
    h.latestPress.mockResolvedValue(null)
    expect(await (await pressRoute.GET(get('/press?list_id=list-1'))).json()).toEqual({ press: null, runs: [], next: null })
    expect((await pressRoute.GET(get('/press'))).status).toBe(400)
    h.latestPress.mockRejectedValue(new Error('down'))
    expect((await pressRoute.GET(get('/press?list_id=list-1'))).status).toBe(500)
  })
})

describe('POST /press/[id]/stop', () => {
  it('stops it in this workspace', async () => {
    h.stopPress.mockResolvedValue({ ok: true, status: 'stopped' })
    const res = await stopRoute.POST(post('/press/press-1/stop'), params('press-1'))
    expect(await res.json()).toEqual({ status: 'stopped' })
    expect(h.stopPress).toHaveBeenCalledWith(service, { workspaceId: 'ws-1', pressId: 'press-1' })
  })

  it('is 404 for one that isn’t theirs, and 500 when it broke', async () => {
    h.stopPress.mockResolvedValue({ ok: false })
    expect((await stopRoute.POST(post('/x'), params('press-9'))).status).toBe(404)
    h.stopPress.mockRejectedValue(new Error('down'))
    expect((await stopRoute.POST(post('/x'), params('press-1'))).status).toBe(500)
  })
})

describe('POST /kinds', () => {
  beforeEach(() => {
    h.resolveSourceCompany.mockResolvedValue({ company: COMPANY, resolved_by: 'workspace' })
    h.currentKinds.mockReturnValue({ kinds: null, stale: true })
    h.makeKinds.mockResolvedValue({ kinds: ['new'] })
  })

  it('writes them once, on the plan the person is on', async () => {
    h.usageOnPlan.mockResolvedValue(true)
    const res = await kindsRoute.POST(post('/kinds'))
    expect(await res.json()).toEqual({ kinds: { kinds: ['new'] } })
    expect(h.makeKinds).toHaveBeenCalledWith(service, { company: COMPANY, userId: 'user-1', chatgptPlan: true })
    expect(h.saveOwnWords).not.toHaveBeenCalled()
  })

  it('asks no model, and no allowance, for ones that still fit', async () => {
    h.currentKinds.mockReturnValue({ kinds: { kinds: ['kept'] }, stale: false })
    expect(await (await kindsRoute.POST(post('/kinds'))).json()).toEqual({ kinds: { kinds: ['kept'] } })
    expect(h.usageOnPlan).not.toHaveBeenCalled()
    expect(h.makeKinds).not.toHaveBeenCalled()
  })

  it('keeps their own words first, and works from those', async () => {
    const said = { ...COMPANY, metadata: { prospecting_does: 'We clean rugs' } }
    h.saveOwnWords.mockResolvedValue(said)
    await kindsRoute.POST(post('/kinds', { does: ' We clean rugs ' }))
    expect(h.saveOwnWords).toHaveBeenCalledWith(service, { company: COMPANY, does: 'We clean rugs' })
    expect(h.currentKinds).toHaveBeenCalledWith(said)
    expect(h.makeKinds.mock.calls[0][1].company).toBe(said)
  })

  it('refuses as the allowance does', async () => {
    h.usageOnPlan.mockRejectedValue(new Response('limit', { status: 429 }))
    expect((await kindsRoute.POST(post('/kinds'))).status).toBe(429)
    expect(h.makeKinds).not.toHaveBeenCalled()
  })

  it('is 400 for a body it can’t read, 404 without a company, 500 when the model failed', async () => {
    expect((await kindsRoute.POST(post('/kinds', { does: 4 }))).status).toBe(400)
    expect((await kindsRoute.POST(post('/kinds', '{', true))).status).toBe(400)
    h.makeKinds.mockRejectedValue(new Error('model down'))
    expect((await kindsRoute.POST(post('/kinds'))).status).toBe(500)
    h.resolveSourceCompany.mockResolvedValue({ company: null, resolved_by: 'none' })
    expect((await kindsRoute.POST(post('/kinds'))).status).toBe(404)
  })
})
