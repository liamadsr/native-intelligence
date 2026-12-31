/** What a press says about itself, on the page and in the chat. */
import { describe, expect, it } from 'vitest'
import { nextForPress, pressLine, runLine, smallNumber, summarizePress, widerSearches, type PressLineArgs, type PressNext, type RunLineArgs } from '../press-view'
import { PROSPECTING_PRESS_STATUSES } from '../types'
import { DEFAULT_NOUN, nounOf } from '../words'

const HOTELS = { one: 'hotel', many: 'hotels' }
type Run = PressLineArgs['runs'][number]

function run(kind: Run['kind'], over: Record<string, unknown> = {}): Run {
  return { kind, status: 'completed', progress: {}, counts: {}, spent_dollars: 0, exa_calls: 0, ...over } as unknown as Run
}

function line(press: Partial<PressLineArgs['press']>, over: Partial<Omit<PressLineArgs, 'press'>> = {}) {
  return pressLine({
    press: { status: 'done', error: null, summary: {}, spent_dollars: 0.61, find_people: true, stop_requested_at: null, ...press },
    runs: [],
    noun: HOTELS,
    list: { companies: 24, scored: 24, people: 0 },
    ...over,
  })
}

const next = (kind: PressNext['kind'], n = 0, cost = 0.13): PressNext => ({ kind, skip: 0, entryIds: Array.from({ length: n }, (_, i) => `e${i}`), cost })

describe('summarizePress', () => {
  it('adds up each step in its own unit', () => {
    expect(
      summarizePress([
        run('discover', { progress: { new: 20, accounts_done: 9 }, counts: { crm: 2, other_list: 1, contacted: 1, this_list: 7 }, exa_calls: 5 }),
        run('discover', { progress: { new: 4 }, exa_calls: 3 }),
        run('account_card', { progress: { accounts_done: 24 }, exa_calls: 24 }),
        run('people', { progress: { people_found: 12, accounts_done: 10 }, exa_calls: 10 }),
      ]),
    ).toEqual({ found: 24, skipped: 4, scored: 24, people: 12, searches: 8 })
  })

  it('is zeros for no runs, and for blobs it cannot read', () => {
    const zeros = { found: 0, skipped: 0, scored: 0, people: 0, searches: 0 }
    expect(summarizePress([])).toEqual(zeros)
    expect(summarizePress([run('discover', { progress: null, counts: 'x', exa_calls: NaN }), run('people', { progress: { people_found: '3' } })])).toEqual(zeros)
  })
})

describe('nextForPress', () => {
  const press = { status: 'stopped', find_people: true } as const
  const base = { press, runs: [run('discover')], toScore: [], best: [] }

  it('goes on with the searches it had not made, then scoring, then people', () => {
    expect(nextForPress({ ...base, runs: [run('discover', { status: 'canceled', exa_calls: 2, skip_searches: 3 })] })).toMatchObject({ kind: 'search', skip: 5, entryIds: [] })
    expect(nextForPress({ ...base, toScore: ['a', 'b'], best: ['c'] })).toEqual({ kind: 'score', skip: 0, entryIds: ['a', 'b'], cost: 0.03 })
    expect(nextForPress({ ...base, best: ['c'] })).toEqual({ kind: 'people', skip: 0, entryIds: ['c'], cost: 0.02 })
    expect(nextForPress(base)).toBeNull()
  })

  it('offers nothing after a press that finished, and no people when they were not wanted', () => {
    expect(nextForPress({ ...base, press: { status: 'done', find_people: true }, toScore: ['a'] })).toBeNull()
    expect(nextForPress({ ...base, press: { status: 'stopped', find_people: false }, best: ['c'] })).toBeNull()
  })
})

describe('pressLine while it runs', () => {
  const live = (runs: Run[], press: Partial<PressLineArgs['press']> = {}) => line({ status: 'live', ...press }, { runs })

  it('finds, with what it skipped and spent', () => {
    expect(live([])).toMatchObject({ title: 'Looking for hotels', line: 'The first ones show up in about a minute. You can leave this page.', step: 0, trouble: false, action: { kind: 'none' } })
    expect(live([run('discover', { progress: { new: 7 }, counts: { crm: 3 }, spent_dollars: 0.09 })]).line).toBe('7 found so far. Skipped 3 you already have. $0.09 spent.')
    expect(live([run('discover', { progress: { new: 7 }, spent_dollars: 0.09 })]).line).toBe('7 found so far. $0.09 spent.')
  })

  it('scores, with the money of every step so far', () => {
    const found = run('discover', { progress: { new: 24 }, spent_dollars: 0.24 })
    expect(live([found, run('account_card', { progress: { accounts_total: 24 } })])).toMatchObject({ title: 'Scoring 24 hotels', line: 'Reading each one’s website. $0.24 spent.', step: 1 })
    expect(live([found, run('account_card', { progress: { accounts_total: 24, accounts_done: 6 }, spent_dollars: '0.08' })]).line).toBe('6 done, best first. $0.32 spent.')
  })

  it('looks up people at the best', () => {
    const people = (progress: Record<string, unknown>) => live([run('people', { progress, spent_dollars: 0.05 })])
    expect(people({ accounts_total: 9 })).toMatchObject({ title: 'Finding who to contact at the nine best', line: 'It takes about a minute. $0.05 spent.', step: 2 })
    expect(people({ accounts_total: 1 }).title).toBe('Finding who to contact at one hotel')
    expect(people({ accounts_total: 9, accounts_done: 1, people_found: 1 }).line).toBe('1 hotel done, 1 person so far. $0.05 spent.')
  })

  it('says it is stopping, on the step it is on', () => {
    const said = live([run('account_card', { progress: { accounts_total: 24 } })], { stop_requested_at: '2026-12-30T12:00:00Z' })
    expect(said).toMatchObject({ title: 'Stopping', line: 'Finishing the search that’s under way. Everything found is kept.', step: 1 })
  })
})

describe('pressLine once it ended', () => {
  it('done: what it found, and the people ready for a sequence', () => {
    expect(line({ status: 'done', summary: { found: 24, skipped: 3, people: 12 } })).toEqual({
      title: '24 hotels and 12 people to contact',
      line: 'Skipped 3 you already have. It cost $0.61.',
      step: null,
      trouble: false,
      action: { kind: 'sequence', label: 'Add people to a sequence' },
    })
    expect(line({ status: 'done', summary: { found: 1 } })).toMatchObject({ title: '1 hotel', line: 'It cost $0.61.', action: { kind: 'none' } })
  })

  it('nothing, and nothing new', () => {
    expect(line({ status: 'nothing', summary: { searches: 8 } })).toMatchObject({ title: 'No hotels fit all of that', line: 'I searched 8 ways. It cost $0.61.' })
    expect(line({ status: 'nothing', summary: { searches: 1 } }).line).toContain('I searched 1 way.')
    expect(line({ status: 'nothing_new' })).toMatchObject({ title: 'Nothing new this time', action: { kind: 'change' } })
  })

  it('stopped: offers what is left with its price, or a new search', () => {
    expect(line({ status: 'stopped' })).toMatchObject({ title: 'You stopped the search', line: '24 hotels kept. It cost $0.61.', action: { kind: 'search_again', label: 'Keep looking, about $0.75' } })
    const label = (n: PressNext) => line({ status: 'stopped' }, { next: n }).action
    expect(label(next('search', 0, 0.6))).toEqual({ kind: 'continue', label: 'Keep looking, about $0.60' })
    expect(label(next('score', 10)).label).toBe('Score the other 10, about $0.13')
    expect(label(next('score', 1)).label).toBe('Score the other one, about $0.13')
    expect(label(next('people', 9)).label).toBe('Find people at the nine best, about $0.13')
    expect(label(next('people', 1)).label).toBe('Find people at the best one, about $0.13')
  })

  it('limit: the most one search can spend is an outcome, not trouble', () => {
    const limit = (list: PressLineArgs['list']) => line({ status: 'limit' }, { list })
    expect(limit({ companies: 24, scored: 24, people: 0 })).toMatchObject({ title: 'I stopped at $2, the most one search can spend', line: 'All 24 hotels are here, and each one has a score.', trouble: false })
    expect(limit({ companies: 24, scored: 1, people: 0 }).line).toBe('All 24 hotels are here, and 1 has a score.')
    expect(limit({ companies: 24, scored: 9, people: 0 }).line).toBe('All 24 hotels are here, and 9 have a score.')
    expect(limit({ companies: 1, scored: 1, people: 0 }).line).toBe('The hotel it found is here.')
  })

  it('offers no way on when the month is used or there is no key', () => {
    expect(line({ status: 'month_limit' }, { next: next('score', 3) })).toMatchObject({ title: 'This month’s money for searches ran out', trouble: false, action: { kind: 'none' } })
    expect(line({ status: 'not_set_up' }, { next: next('score', 3) })).toMatchObject({ title: 'Client search isn’t set up yet', trouble: true, action: { kind: 'none' } })
  })

  it('no credits and a break: trouble, what was kept, and picking up again', () => {
    const go = { next: next('search', 0, 0.5) }
    expect(line({ status: 'no_credits' }, go)).toMatchObject({ title: 'The search service ran out of credits', trouble: true, action: { kind: 'continue', label: 'Pick up where it stopped, about $0.50' } })
    expect(line({ status: 'failed', error: 'Exa returned 502' }, go)).toMatchObject({ title: 'The search broke off halfway', line: 'Exa stopped answering. I kept the 24 hotels I’d found. It cost $0.61.', trouble: true })
    expect(line({ status: 'failed' }, go).line).toContain('Something went wrong on our side.')
  })

  it('has a title and a line for every way a press can end', () => {
    for (const status of PROSPECTING_PRESS_STATUSES) {
      const said = line({ status })
      expect(said.title, status).toBeTruthy()
      expect(said.line, status).toBeTruthy()
      expect(said.step === null, status).toBe(status !== 'live')
      expect(`${said.title} ${said.line} ${said.action.label}`, status).not.toMatch(/undefined|NaN|null/)
    }
  })
})

describe('runLine', () => {
  const say = (over: Record<string, unknown>, args: Partial<RunLineArgs> = {}) =>
    runLine({
      run: { kind: 'discover', status: 'completed', progress: {}, counts: {}, spent_dollars: 0.04, exa_calls: 1, budget_dollars: 2, error: null, ...over } as unknown as RunLineArgs['run'],
      live: false,
      noun: HOTELS,
      ...args,
    })

  it('live: what it is doing, and where', () => {
    const live = { live: true }
    expect(say({ status: 'running' }, live).title).toBe('Looking for hotels')
    expect(say({ status: 'running', progress: { new: 5 } }, live).line).toBe('5 found so far. $0.04 spent.')
    expect(say({ status: 'running', kind: 'account_card' }, live).title).toBe('Scoring your hotels')
    expect(say({ status: 'running', kind: 'account_card', progress: { accounts_total: 9, accounts_done: 2 } }, live)).toMatchObject({ title: 'Scoring 9 hotels', line: '2 done. $0.04 spent.' })
    expect(say({ status: 'running', kind: 'people', progress: { accounts_total: 1 } }, { live: true, at: 'The Alder' })).toMatchObject({ title: 'Finding who to contact at The Alder', line: 'It takes under a minute.' })
    expect(say({ status: 'canceling' }, live).title).toBe('Stopping')
  })

  it('completed: the result in the unit of its kind', () => {
    expect(say({ progress: { new: 5 } })).toEqual({ title: '5 hotels', line: 'It cost $0.04.', trouble: false, retry: false })
    expect(say({ spent_dollars: 0 })).toMatchObject({ title: 'Nothing new this time', line: '' })
    expect(say({ kind: 'account_card', progress: { accounts_done: 1 } }).title).toBe('1 hotel scored')
    expect(say({ kind: 'people', progress: { people_found: 2 } }).title).toBe('2 people to contact')
    expect(say({ kind: 'people' }, { at: 'The Alder' }).title).toBe('Nobody new to contact at The Alder')
  })

  it('cut short: what was kept, and a retry only where one helps', () => {
    const cut = (over: Record<string, unknown>) => say({ progress: { new: 5 }, ...over })
    expect(cut({ status: 'canceled' })).toEqual({ title: 'You stopped the search', line: '5 hotels. It cost $0.04.', trouble: false, retry: false })
    expect(cut({ status: 'budget_exhausted', error: 'run_cap' })).toMatchObject({ title: 'I stopped at $2, the most this search could spend', trouble: false, retry: true })
    expect(cut({ status: 'budget_exhausted', error: 'monthly_cap' })).toMatchObject({ title: 'This month’s money for searches ran out', retry: false })
    expect(cut({ status: 'failed', error: 'boom' })).toMatchObject({ title: 'The search broke off halfway', line: '5 hotels. It cost $0.04.', trouble: true, retry: true })
    expect(cut({ status: 'failed', error: 'exa_no_credits' })).toMatchObject({ title: 'The search service ran out of credits', trouble: true, retry: true })
    for (const error of ['exa_not_set_up', 'exa_key_refused']) expect(cut({ status: 'failed', error })).toMatchObject({ title: 'Client search isn’t set up yet', trouble: true, retry: false })
  })
})

describe('widerSearches', () => {
  const wider = (text: string, place: string | null) => widerSearches({ text, place, noun: nounOf(text) })

  it('drops the detail and keeps the place, then the other way round', () => {
    expect(wider('Hotels in New York City with more than 200 rooms', 'New York City')).toEqual([
      { title: 'Any hotels in New York City', why: 'Leaves out “with more than 200 rooms”', text: 'Hotels in New York City', place: 'New York City' },
      { title: 'Hotels with more than 200 rooms, outside New York City too', why: 'Looks further away', text: 'Hotels with more than 200 rooms', place: null },
    ])
  })

  it('fills up with businesses like them when there is one condition or none', () => {
    expect(wider('Hotels in Brooklyn', 'Brooklyn').map((w) => w.text)).toEqual(['Hotels', 'Hotels and businesses like them in Brooklyn'])
    expect(wider('Hotels with rugs', null).map((w) => w.text)).toEqual(['Hotels', 'Hotels and businesses like them'])
    expect(wider('Hotels', null).map((w) => w.text)).toEqual(['Hotels and businesses like them'])
  })

  it('never offers the same search again', () => {
    for (const [text, place] of [['Hotels in Brooklyn', 'Brooklyn'], ['hotels', null], ['Hotels with rugs in Brooklyn', 'Brooklyn']] as const) {
      expect(wider(text, place).map((w) => w.text.toLowerCase())).not.toContain(text.toLowerCase())
    }
    expect(widerSearches({ text: 'someone who fixes boats', place: null, noun: DEFAULT_NOUN }).length).toBeGreaterThan(0)
  })

  it('does not take the comma inside a place for a detail', () => {
    expect(wider('Hotels in New York, NY', 'New York, NY').map((w) => w.text)).toEqual(['Hotels', 'Hotels and businesses like them in New York, NY'])
  })

  it('drops the place when it comes after the detail', () => {
    expect(wider('Hotels with rugs in Brooklyn', 'Brooklyn').map((w) => w.text)).toEqual(['Hotels in Brooklyn', 'Hotels with rugs'])
  })
})

it('smallNumber spells up to ten', () => {
  expect([0, 9, 10, 14].map(smallNumber)).toEqual(['zero', 'nine', 'ten', '14'])
})
