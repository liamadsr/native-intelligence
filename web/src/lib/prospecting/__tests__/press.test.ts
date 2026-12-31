/**
 * One press of Find clients, end to end against rows in memory: the press, the
 * three engines, the worker's hand-offs and the endings, with a stub in the
 * search service's place. Nothing here reaches a network.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NonRetriableError } from 'inngest'
import { createStepMock } from '@/test/inngest-step-mock'
import type { DeepSearchArgs, DeepSearchResult } from '@/lib/exa/deep-search'
import { MemoryDb } from './memory-db'

const h = vi.hoisted(() => ({
  db: null as unknown as import('./memory-db').MemoryDb,
  handler: null as null | ((ctx: unknown) => Promise<unknown>),
  events: [] as Array<{ name: string; data: Record<string, unknown> }>,
  search: null as null | ((args: import('@/lib/exa/deep-search').DeepSearchArgs) => Promise<unknown>),
  ownPlan: false,
  noAi: false,
  sendFails: 0,
  said: [] as Array<{ messageId: string; text: string; conversationId: string }>,
}))

vi.mock('@/lib/inngest/client', async () => ({
  ...(await vi.importActual<typeof import('@/lib/inngest/client')>('@/lib/inngest/client')),
  inngest: {
    createFunction: (_config: unknown, handler: (ctx: unknown) => Promise<unknown>) => ((h.handler = handler), { id: 'run' }),
    send: async (event: { name: string; data: Record<string, unknown> }) => {
      if (h.sendFails > 0) {
        h.sendFails -= 1
        throw new Error('the queue is away')
      }
      h.events.push(event)
    },
  },
}))
vi.mock('@/lib/supabase/service', () => ({ getServiceClient: () => h.db.client() }))
vi.mock('@/lib/inngest/usage-guard', () => ({ guardPaidDataRun: async () => {
  if (h.noAi) throw new NonRetriableError('Usage limit reached for user 1 (blocked)')
}, guardBackgroundUsageOnPlan: async () => ({ chatgptPlan: false }) }))
vi.mock('@/lib/chatgpt/plan-route', () => ({ chatgptPlanFor: async () => h.ownPlan }))
vi.mock('@/lib/web-research/plan-deep-search', () => ({ planDeepSearch: vi.fn() }))
vi.mock('@/lib/work/prospecting-run-mirror', () => ({
  mirrorProspectingRunQueued: async () => {},
  settleProspectingWorkByRun: async () => {},
  createProspectingRunMirror: () => ({ progress: async () => {}, settle: async () => {} }),
}))
vi.mock('@/lib/prospecting/parked', () => ({ probeParkedDomain: async () => ({ status: 'live', reason: null }), probeDomains: async () => new Map() }))
vi.mock('@/lib/onboarding/home-conversation-pointer', () => ({ resolveHomeConversation: async () => ({ conversationId: 'home', created: false }) }))
vi.mock('@/lib/chat/eve-message-writer', () => ({
  persistEveMessage: async (_db: unknown, m: { messageId: string; conversationId: string; parts: Array<{ text: string }> }) => {
    if (!h.said.some((s) => s.messageId === m.messageId)) h.said.push({ messageId: m.messageId, conversationId: m.conversationId, text: m.parts[0].text })
    return { written: true, conversationActivityFired: false }
  },
}))
vi.mock('@/lib/exa/deep-search', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/exa/deep-search')>()),
  deepSearch: (args: DeepSearchArgs) => h.search!(args),
}))

import { ExaNotConfiguredError, ExaRequestError } from '@/lib/exa/deep-search'
import '@/lib/inngest/prospecting-functions'
import { prospectingRunOnFailure } from '@/lib/inngest/prospecting-functions'
import { cancelRun, cleanRequest, healPress, icpForRequest, nextForList, startPress, stopPress } from '../press'
import { PRESS_BUDGET_DOLLARS, PROSPECTING_MONTHLY_CAP_DOLLARS } from '../spend'
import { buildDiscoveryAngles } from '../angles'
import type { Icp, ProspectingPressRow } from '../types'

const WS = 'ws-1'
const USER = 'user-1'
const HOTELS = { text: 'Hotels in New York City with rugs in their rooms', place: 'New York City', who: ['General managers'] }

/** A search service that finds `perSearch` hotels a call and one person each. */
function stub(opts: { perSearch?: number; cost?: number; score?: (n: number) => number; before?: (args: DeepSearchArgs, call: number) => void | Promise<void> } = {}) {
  let call = 0
  const seen: DeepSearchArgs[] = []
  let hotel = 0
  const reply = (content: Record<string, unknown>, cost: number, grounding: DeepSearchResult['grounding'] = []): DeepSearchResult => ({ requestId: null, content, grounding, results: [], costDollars: opts.cost ?? cost })
  h.search = async (args) => {
    call += 1
    seen.push(args)
    await opts.before?.(args, call)
    if (args.category === 'people') {
      const domain = args.includeDomains?.[0] ?? /https?:\/\/(\S+)|website is (\S+?)\. /.exec(args.systemPrompt ?? '')?.[2] ?? 'hotel.example'
      return reply(
        { people: [{ fullName: `Pat ${domain.split('.')[0]}`, jobTitle: 'General manager', linkedinUrl: `https://www.linkedin.com/in/pat-${domain.split('.')[0]}`, whyRelevant: 'Runs the hotel.' }] },
        0.012,
        ['fullName', 'jobTitle', 'linkedinUrl'].map((f) => ({ field: `people[0].${f}`, citations: [{ url: `https://${domain}/team`, title: domain }], confidence: 'high' as const })),
      )
    }
    if (args.includeDomains?.length) {
      const n = Number(/\d+/.exec(args.includeDomains[0])?.[0] ?? 0)
      return reply({ fitScore: opts.score?.(n) ?? 90 - n, whyFit: 'It has wool runners on all nine floors. More words follow.' }, 0.013, [{ field: 'whyFit', citations: [{ url: `https://${args.includeDomains[0]}`, title: 'Home' }], confidence: 'high' }])
    }
    const companies = Array.from({ length: opts.perSearch ?? 3 }, () => ({ name: `Hotel ${++hotel}`, domain: `hotel${hotel}.example`, oneLiner: 'A hotel.', whyMatch: 'Rugs in the lobby.' }))
    return reply(
      { companies },
      0.03,
      companies.flatMap((c, i) => ['name', 'domain'].map((f) => ({ field: `companies[${i}].${f}`, citations: [{ url: `https://${c.domain}`, title: c.name }], confidence: 'high' as const }))),
    )
  }
  return { seen, calls: () => call }
}

/** Run the worker until it has nothing left to do, as the queue would. */
async function work(max = 20): Promise<void> {
  for (let i = 0; i < max; i++) {
    const at = h.events.findIndex((e) => e.name === 'prospecting/run.requested')
    if (at < 0) return
    const [event] = h.events.splice(at, 1)
    try {
      await h.handler!({ event, step: createStepMock() })
    } catch (error) {
      await prospectingRunOnFailure({ event: { data: { event } }, error: error as Error })
    }
  }
}

const press = () => h.db.rows('prospecting_press').at(-1) as unknown as ProspectingPressRow
const start = (extra: Partial<Parameters<typeof startPress>[2]> = {}) =>
  startPress(h.db.client(), h.db.client(), { workspaceId: WS, userId: USER, key: `key-${Math.random().toString(36).slice(2, 12)}`, request: HOTELS, ...extra })

beforeEach(() => {
  h.db = new MemoryDb()
  h.events.length = 0
  h.said.length = 0
  h.ownPlan = false
  h.noAi = false
  h.sendFails = 0
  h.db.seed('member', { workspace_id: WS, user_id: USER })
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

describe('one press', () => {
  it('finds businesses, scores them and finds people, with nothing in between', async () => {
    const exa = stub()
    const started = await start()
    expect(started).toMatchObject({ ok: true, listName: 'Hotels in New York City' })
    await work()

    const entries = h.db.rows('prospect_list_entry')
    const hotels = entries.filter((e) => e.kind === 'company')
    const people = entries.filter((e) => e.kind === 'person')
    expect(hotels.length).toBeGreaterThanOrEqual(12)
    expect(hotels.every((e) => typeof e.fit_score === 'number')).toBe(true)
    // The ten best, and nobody else.
    const best = [...hotels].sort((a, b) => Number(b.fit_score) - Number(a.fit_score)).slice(0, 10)
    expect(new Set(people.map((p) => p.parent_entry_id))).toEqual(new Set(best.map((b) => b.id)))
    expect(h.db.rows('prospecting_run').map((r) => r.kind)).toEqual(['discover', 'account_card', 'people'])

    // What it says it cost is what was charged.
    const charged = exa.seen.reduce((sum, a) => sum + (a.category === 'people' ? 0.012 : a.includeDomains?.length ? 0.013 : 0.03), 0)
    expect(press()).toMatchObject({ status: 'done', summary: { found: hotels.length, people: 10 } })
    expect(press().spent_dollars).toBeCloseTo(charged, 6)
    expect(press().spent_dollars).toBeLessThanOrEqual(PRESS_BUDGET_DOLLARS)
  })

  it('says two lines in the chat, the second with the best one', async () => {
    stub()
    await start()
    expect(h.said).toHaveLength(1)
    expect(h.said[0]).toMatchObject({ conversationId: 'home', text: 'I’m on it. Hotels go on the list as I find them, and I’ll tell you when it’s done.' })
    await work()
    expect(h.said).toHaveLength(2)
    expect(h.said[1].text).toMatch(/^Your hotel list is ready: \d+ hotels, and 10 people to contact at the best ten\. I’d start with Hotel 1\./)
    expect(h.said[1].text).toContain('It has wool runners on all nine floors.')
  })

  it('skips people below 40, and skips the step when the switch is off', async () => {
    stub({ score: (n) => (n <= 2 ? 80 : 39) })
    await start()
    await work()
    expect(new Set(h.db.rows('prospect_list_entry').filter((e) => e.kind === 'person').map((p) => p.parent_entry_id)).size).toBe(2)

    h.db = new MemoryDb()
    const exa = stub()
    await start({ findPeople: false })
    await work()
    expect(exa.seen.some((a) => a.category === 'people')).toBe(false)
    expect(press().status).toBe('done')
  })

  it('is one search however often the same press arrives', async () => {
    const exa = stub()
    const [a, b] = await Promise.all([start({ key: 'the-same-key' }), start({ key: 'the-same-key' })])
    expect(a.ok && b.ok && a.listId === b.listId).toBe(true)
    expect(h.db.rows('prospect_list')).toHaveLength(1)
    expect(h.db.rows('prospecting_run')).toHaveLength(1)
    expect(h.events).toHaveLength(1)
    await work()
    const calls = exa.calls()
    // Pressed again after it is done: the same list, nothing new bought.
    await start({ key: 'the-same-key' })
    await work()
    expect(exa.calls()).toBe(calls)
  })

  it('opens the running search when the same words are searched from a second tab', async () => {
    stub()
    const first = await start()
    const second = await start()
    expect(second).toMatchObject({ ok: false, code: 'RUN_ALREADY_LIVE', listId: first.ok ? first.listId : '' })
    expect(h.db.rows('prospect_list')).toHaveLength(1)
  })

  it('gives a second list of the same kind its own name', async () => {
    stub()
    await start()
    await work()
    const second = await start()
    expect(second).toMatchObject({ ok: true, listName: 'Hotels in New York City 2' })
  })
})

describe('the one limit', () => {
  it('is shared by the steps, and stops before the call that would pass it', async () => {
    // Every call costs 15 cents, five to eleven times the usual price.
    stub({ cost: 0.15 })
    await start()
    await work()
    expect(press().spent_dollars).toBeGreaterThan(1.8)
    // One call can cost more than was set aside for it, never a second one.
    expect(press().spent_dollars).toBeLessThan(PRESS_BUDGET_DOLLARS + 0.15)
    expect(press().status).toBe('limit')
    const next = await nextForList(h.db.client(), { workspaceId: WS, listId: press().list_id! })
    expect(next).toMatchObject({ kind: 'score' })
  })

  it('never takes more than the month has left', async () => {
    h.db.seed('prospecting_run', { workspace_id: WS, list_id: 'old', kind: 'discover', status: 'completed', spent_dollars: 19.8 })
    stub()
    await start()
    expect(Number(press().budget_dollars)).toBeCloseTo(0.2, 4)
    await work()
    expect(press().status).toBe('month_limit')
    expect(press().spent_dollars).toBeLessThanOrEqual(0.2)
  })

  it('refuses the press when the month is used, and makes no list', async () => {
    h.db.seed('prospecting_run', { workspace_id: WS, list_id: 'old', kind: 'discover', status: 'completed', spent_dollars: 19.99 })
    stub()
    expect(await start()).toMatchObject({ ok: false, code: 'MONTH_LIMIT' })
    expect(h.db.rows('prospect_list')).toHaveLength(0)
    expect(h.db.rows('prospecting_press')).toHaveLength(0)
  })
})

describe('when the search service refuses', () => {
  it.each([
    ['out of credits', new ExaRequestError('Exa deep search failed (402)', 402), 'no_credits', 'exa_no_credits'],
    ['no key', new ExaNotConfiguredError(), 'not_set_up', 'exa_not_set_up'],
    ['a refused key', new ExaRequestError('Exa deep search failed (401)', 401), 'not_set_up', 'exa_key_refused'],
  ])('%s: no empty list, nothing charged, what was typed is kept', async (_name, error, status, code) => {
    h.search = async () => {
      throw error
    }
    await start()
    await work()
    expect(h.db.rows('prospect_list')).toHaveLength(0)
    expect(press()).toMatchObject({ status, error: code, list_id: null, spent_dollars: 0, request: { text: HOTELS.text, place: 'New York City' } })
  })

  it('halfway: keeps the list and says what is left', async () => {
    stub({
      before: (_a, call) => {
        if (call > 2) throw new ExaRequestError('Exa deep search failed (402)', 402)
      },
    })
    await start()
    await work()
    expect(press()).toMatchObject({ status: 'no_credits', summary: { found: 6 } })
    expect(h.db.rows('prospect_list')).toHaveLength(1)
    expect(await nextForList(h.db.client(), { workspaceId: WS, listId: press().list_id! })).toMatchObject({ kind: 'search', skip: 2 })
  })

  it('tries nothing again for a refusal', async () => {
    h.search = async () => {
      throw new ExaRequestError('Exa deep search failed (402)', 402)
    }
    await start()
    const [event] = h.events
    const outcome = await h.handler!({ event, step: createStepMock() })
    expect(outcome).toMatchObject({ status: 'failed', error: 'exa_no_credits' })
    expect(new NonRetriableError('x')).toBeInstanceOf(Error)
  })
})

describe('stopping', () => {
  it('keeps what it found, starts nothing else, and picks up where it stopped', async () => {
    const exa = stub({
      before: async (_a, call) => {
        if (call === 2) await stopPress(h.db.client(), { workspaceId: WS, pressId: press().id })
      },
    })
    await start()
    await work()
    expect(press()).toMatchObject({ status: 'stopped', summary: { found: 6 } })
    expect(h.db.rows('prospecting_run')).toHaveLength(1)
    const paid = exa.calls()

    const listId = press().list_id!
    const next = await nextForList(h.db.client(), { workspaceId: WS, listId })
    expect(next).toMatchObject({ kind: 'search', skip: 2 })
    const queries = exa.seen.map((a) => a.query)
    await start({ listId, mode: 'continue', request: {} })
    await work()
    expect(press().status).toBe('done')
    // The first two searches are not bought again.
    const again = exa.seen.slice(paid).filter((a) => a.category === 'company' && !a.includeDomains)
    const { icp_snapshot: icp } = h.db.rows('prospecting_run')[0] as unknown as { icp_snapshot: Icp }
    const planned = [1, 2].flatMap((round) => buildDiscoveryAngles(icp, 'buyers', round).map((a) => a.query))
    expect(queries).toEqual(planned.slice(0, 2))
    // Round two asks the direct question again on purpose; the point is that
    // the plan goes on at its third search.
    expect(again.map((a) => a.query)).toEqual(planned.slice(2))
    expect(h.db.rows('prospect_list_entry').filter((e) => e.kind === 'company').every((e) => e.fit_score !== null)).toBe(true)
  })

  it('stops at once when the search is still waiting its turn', async () => {
    stub()
    await start()
    const run = h.db.rows('prospecting_run')[0]
    await cancelRun(h.db.client(), h.db.client(), { workspaceId: WS, runId: String(run.id) })
    expect(press().status).toBe('stopped')
    await work()
    expect(h.db.rows('prospecting_run')).toHaveLength(1)
  })

  it('ends a press whose worker was stopped with its run', async () => {
    stub()
    await start()
    const run = h.db.rows('prospecting_run')[0]
    Object.assign(run, { status: 'canceled', finished_at: new Date().toISOString() })
    expect((await healPress(h.db.client(), press())).status).toBe('stopped')
  })

  it('moves a press on when its worker died between two steps, but not while it may be alive', async () => {
    stub()
    await start()
    const [event] = h.events.splice(0, 1)
    // The run finished; the step after it never ran.
    await h.handler!({ event, step: createStepMock({ run: ((id: string, fn: () => unknown) => (id === 'advance-press' ? { status: 'live' } : fn())) as never }) })
    h.events.length = 0
    expect((await healPress(h.db.client(), press())).status).toBe('live')
    expect(h.db.rows('prospecting_run')).toHaveLength(1)
    await healPress(h.db.client(), press(), Date.now() + 10 * 60_000)
    expect(h.db.rows('prospecting_run').map((r) => r.kind)).toEqual(['discover', 'account_card'])
    await work()
    expect(press().status).toBe('done')
  })
})

describe('nothing found', () => {
  it('on a new list, and on a list that has them all', async () => {
    stub({ perSearch: 0 })
    await start()
    await work()
    expect(press()).toMatchObject({ status: 'nothing', summary: { found: 0 } })
    expect(h.db.rows('prospect_list')).toHaveLength(1)

    h.db = new MemoryDb()
    stub()
    await start()
    await work()
    const listId = press().list_id!
    stub({ perSearch: 0 })
    await start({ listId, request: {} })
    await work()
    expect(press().status).toBe('nothing_new')
  })
})

describe('a scoring pass that gives no score', () => {
  it('ends instead of trying the same business for ever', async () => {
    stub()
    await start()
    const [event] = h.events.splice(0, 1)
    await h.handler!({ event, step: createStepMock() })
    // One with no website: the pass can't read it and can't score it.
    const entry = h.db.rows('prospect_list_entry')[0]
    entry.candidate = { name: 'No site' }
    await work()
    expect(h.db.rows('prospecting_run').filter((r) => r.kind === 'account_card')).toHaveLength(1)
    expect(press().status).toBe('done')
  })
})

describe('what was asked for', () => {
  it('becomes a search: the words, the place, the kind and who to reach', () => {
    const icp = icpForRequest(cleanRequest({ text: 'Hotels with rugs in the lobby', place: 'Brooklyn', who: ['Owners'] }))
    expect(icp.target).toMatchObject({ description: 'Hotels with rugs in the lobby in Brooklyn', geographies: ['Brooklyn'], industries: ['Hotels'], buyer_titles: ['Owners'] })
  })
  it('keeps only fields it knows', () => {
    expect(cleanRequest({ text: 'x'.repeat(900), who: [1, 'Owners'], purpose: 'nope', extra: 1 })).toEqual({
      text: 'x'.repeat(600), place: null, who: ['Owners'], purpose: 'buyers', name: null, exclude_crm: true, exclude_other_lists: false, exclude_contacted: 'ever',
    })
  })
})

/** The worker, where a throw is tried once more, as the queue does. */
async function workWithRetry(): Promise<void> {
  for (let i = 0; i < 20; i++) {
    const at = h.events.findIndex((e) => e.name === 'prospecting/run.requested')
    if (at < 0) return
    const [event] = h.events.splice(at, 1)
    await h.handler!({ event, step: createStepMock() }).catch(() => h.handler!({ event, step: createStepMock() }))
  }
}

describe('a step that is tried again', () => {
  it.each([
    ['a search', (a: DeepSearchArgs) => a.category === 'company' && !a.includeDomains?.length],
    ['a score', (a: DeepSearchArgs) => a.category === 'company' && !!a.includeDomains?.length],
    ['a lookup', (a: DeepSearchArgs) => a.category === 'people'],
  ])('never buys %s twice', async (_what, mine) => {
    // The same press, first with nothing going wrong.
    const smooth = stub()
    await start()
    await work()
    const once = smooth.calls()

    h.db = new MemoryDb()
    let seen = 0
    let paid = 0
    stub({
      before: (args) => {
        if (mine(args) && ++seen === 3) throw new Error('exa 500')
        paid += 1
      },
    })
    await start()
    await workWithRetry()
    expect(seen).toBeGreaterThan(3)
    expect(paid).toBe(once)
    const hotels = h.db.rows('prospect_list_entry').filter((e) => e.kind === 'company')
    expect(press()).toMatchObject({ status: 'done', summary: { found: hotels.length, scored: hotels.length, people: 10 } })
  })

  it('counts a call whose result could not be saved, and makes it again', async () => {
    stub()
    await start()
    const client = h.db.client()
    const from = client.from.bind(client)
    let broke = false
    const spy = vi.spyOn(h.db, 'client').mockImplementation(
      () =>
        ({
          ...client,
          from: (table: string) => {
            if (table === 'prospect_list_entry' && !broke && Number(h.db.rows('prospecting_run')[0]?.exa_calls) === 1) {
              broke = true
              throw new Error('the database is away')
            }
            return from(table)
          },
        }) as never,
    )
    await workWithRetry()
    spy.mockRestore()
    expect(broke).toBe(true)
    // Six searches, and the one whose hotels were lost, made and counted twice.
    expect(Number(h.db.rows('prospecting_run')[0].exa_calls)).toBe(7)
    expect(h.db.rows('prospecting_run')[0].progress).toMatchObject({ searches_done: 6 })
    expect(Number(h.db.rows('prospecting_run')[0].spent_dollars)).toBeCloseTo(0.21, 6)
  })
})

describe('picking up a stopped search', () => {
  it('starts from the first search when who to look for was changed', async () => {
    stub({ before: async (_a, call) => void (call === 3 && (await stopPress(h.db.client(), { workspaceId: WS, pressId: press().id }))) })
    const started = await start()
    if (!started.ok) throw new Error('not started')
    await work()
    const at = { workspaceId: WS, listId: started.listId }
    expect(await nextForList(h.db.client(), at)).toMatchObject({ kind: 'search', skip: 3 })
    const list = h.db.rows('prospect_list')[0] as unknown as { icp: Icp }
    list.icp = { ...list.icp, target: { ...list.icp.target, description: 'Museums with old rugs' } }
    expect(await nextForList(h.db.client(), at)).toMatchObject({ kind: 'search', skip: 0 })
  })
})

describe('the month', () => {
  const others = (spent: number) => h.db.seed('prospecting_run', { workspace_id: WS, list_id: 'other', kind: 'discover', status: 'completed', spent_dollars: spent, created_at: new Date().toISOString() })

  it('holds when two searches were started before either had spent', async () => {
    stub()
    others(PROSPECTING_MONTHLY_CAP_DOLLARS - 2)
    await start({ request: { ...HOTELS, text: 'Hotels in Port Harlow' } })
    await start({ request: { ...HOTELS, text: 'Museums in Port Harlow' } })
    // While they wait, the rest of the month's money goes almost entirely.
    others(1.9)
    await work()
    const total = h.db.rows('prospecting_run').reduce((sum, r) => sum + Number(r.spent_dollars ?? 0), 0)
    expect(total).toBeLessThanOrEqual(PROSPECTING_MONTHLY_CAP_DOLLARS)
    expect(h.db.rows('prospecting_press').some((p) => p.status === 'month_limit')).toBe(true)
  })

  it('keeps what a deleted list cost', async () => {
    stub()
    h.db.seed('prospecting_press', { workspace_id: WS, list_id: null, status: 'done', spent_dollars: PROSPECTING_MONTHLY_CAP_DOLLARS, created_at: new Date().toISOString() })
    expect(await start()).toMatchObject({ ok: false, code: 'MONTH_LIMIT' })
  })

  it('is not the limit of someone on their own ChatGPT plan', async () => {
    others(PROSPECTING_MONTHLY_CAP_DOLLARS)
    h.ownPlan = true
    expect(await start({ ownPlan: true })).toMatchObject({ ok: true })
  })
})

describe('more ways to stop and to be refused', () => {
  it('stops the whole search when the run named is a step that is over', async () => {
    const exa = stub()
    await start()
    const [event] = h.events.splice(0, 1)
    await h.handler!({ event, step: createStepMock() })
    const first = h.db.rows('prospecting_run')[0]
    expect(first.status).toBe('completed')
    const before = exa.calls()
    expect(await cancelRun(h.db.client(), h.db.client(), { workspaceId: WS, runId: String(first.id) })).toMatchObject({ ok: true })
    await work()
    expect(exa.calls()).toBe(before)
    expect(press().status).toBe('stopped')
  })

  it('keeps the search when the queue is away as it starts', async () => {
    stub()
    h.sendFails = 5
    expect(await start({ key: 'queue-away' })).toMatchObject({ ok: true })
    h.sendFails = 0
    expect(await start({ key: 'queue-away' })).toMatchObject({ ok: true, again: true })
    expect(h.db.rows('prospect_list')).toHaveLength(1)
    expect(h.db.rows('prospecting_run')).toHaveLength(1)
  })

  it('leaves no empty list when the plan has no AI left', async () => {
    const exa = stub()
    h.noAi = true
    await start()
    await work()
    expect(exa.calls()).toBe(0)
    expect(h.db.rows('prospect_list')).toHaveLength(0)
    expect(press()).toMatchObject({ status: 'failed', error: 'This search was stopped: your plan has no AI left for it.' })
    expect(h.said.at(-1)?.text).toBe('The search didn’t start: your plan has no AI left for it.')
  })
})
