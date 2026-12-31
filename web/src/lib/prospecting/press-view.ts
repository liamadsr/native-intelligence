/**
 * What a press says about itself: its counts, the line over the list while it
 * runs and once it ends, and what is left to do with its price. The page, the
 * chat card and the server read the same functions, so they say the same thing.
 *
 * Pure and client-safe.
 */
import { NO_AI_FOR_RUN, estimatePress, MAX_ENTRIES_PER_TARGETED_RUN, newPressWork, PRESS_BUDGET_DOLLARS, PRESS_PEOPLE_COMPANIES, PRESS_SEARCHES, PRESS_TYPICAL_SCORED, sumSpend } from './spend'
import type { PressSummary, ProspectingPressRow, ProspectingPressStatus, ProspectingRunCounts, ProspectingRunProgress, ProspectingRunRow } from './types'
import { capital, countOf, dollars, peopleOf, wholeDollars, type Noun } from './words'

type RunLike = Pick<ProspectingRunRow, 'kind' | 'status' | 'progress' | 'counts' | 'spent_dollars' | 'exa_calls'> & { skip_searches?: number }

const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0)
const progressOf = (run: Pick<ProspectingRunRow, 'progress'>): Partial<ProspectingRunProgress> =>
  (run.progress && typeof run.progress === 'object' ? run.progress : {}) as Partial<ProspectingRunProgress>
const countsOf = (run: Pick<ProspectingRunRow, 'counts'>): Partial<ProspectingRunCounts> =>
  (run.counts && typeof run.counts === 'object' ? run.counts : {}) as Partial<ProspectingRunCounts>

/** The counts of a press, from its runs. */
export function summarizePress(runs: readonly RunLike[]): Required<PressSummary> {
  const out = { found: 0, skipped: 0, scored: 0, people: 0, searches: 0 }
  for (const run of runs) {
    const p = progressOf(run)
    if (run.kind === 'discover') {
      const c = countsOf(run)
      out.found += num(p.new)
      // "You already have": in Contacts, on another list, or written to.
      out.skipped += num(c.crm) + num(c.other_list) + num(c.contacted)
      out.searches += num(run.exa_calls)
    } else if (run.kind === 'account_card') out.scored += num(p.accounts_done)
    else out.people += num(p.people_found)
  }
  return out
}

// ---------------------------------------------------------------------------
// What is left
// ---------------------------------------------------------------------------

export interface PressNext {
  kind: 'search' | 'score' | 'people'
  /** For a search: how many of its calls are already made. */
  skip: number
  /** For the other two: the companies. */
  entryIds: string[]
  /** About what it costs. */
  cost: number
}

const UNFINISHED: readonly ProspectingPressStatus[] = ['stopped', 'limit', 'month_limit', 'failed', 'no_credits', 'not_set_up']

/** What an unfinished press left to do, or null when nothing is. */
export function nextForPress(args: {
  press: Pick<ProspectingPressRow, 'status' | 'find_people'>
  runs: readonly RunLike[]
  toScore: readonly string[]
  best: readonly string[]
  /** The searches this list makes in all. */
  searches?: number
  /** Who to look for was changed since, so it starts from the first one. */
  changed?: boolean
}): PressNext | null {
  const { press, runs, toScore, best } = args
  if (!UNFINISHED.includes(press.status)) return null
  const search = [...runs].reverse().find((r) => r.kind === 'discover')
  if (search && search.status !== 'completed') {
    const made = args.changed ? 0 : num(search.skip_searches) + num(progressOf(search).searches_done ?? search.exa_calls)
    const searches = (args.searches ?? PRESS_SEARCHES) - made
    if (searches > 0) {
      return {
        kind: 'search',
        skip: made,
        entryIds: [],
        cost: estimatePress({
          searches,
          toScore: Math.max(PRESS_TYPICAL_SCORED, toScore.length),
          peopleCompanies: press.find_people ? PRESS_PEOPLE_COMPANIES : 0,
        }),
      }
    }
  }
  if (toScore.length > 0) {
    const entryIds = toScore.slice(0, MAX_ENTRIES_PER_TARGETED_RUN)
    return { kind: 'score', skip: 0, entryIds, cost: estimatePress({ searches: 0, toScore: entryIds.length, peopleCompanies: 0 }) }
  }
  if (press.find_people && best.length > 0) {
    return { kind: 'people', skip: 0, entryIds: [...best], cost: estimatePress({ searches: 0, toScore: 0, peopleCompanies: best.length }) }
  }
  return null
}

// ---------------------------------------------------------------------------
// The line over the list
// ---------------------------------------------------------------------------

export const PRESS_STEPS = ['Find', 'Score', 'People'] as const

export interface PressLine {
  title: string
  line: string
  /** While it runs: the step it is on (0–2). Null once it has ended. */
  step: number | null
  /** Something broke: said in amber. */
  trouble: boolean
  /** The button that goes on from here. */
  action: { kind: 'search_again' | 'continue' | 'sequence' | 'change' | 'none'; label: string }
}

const SENTENCE = (parts: string[]): string => parts.filter(Boolean).join(' ')

/** "Skipped 3 you already have." */
const skippedLine = (n: number): string => (n > 0 ? `Skipped ${n} you already have.` : '')

export interface PressLineArgs {
  press: Pick<ProspectingPressRow, 'status' | 'error' | 'summary' | 'spent_dollars' | 'find_people' | 'stop_requested_at'>
  runs: readonly RunLike[]
  noun: Noun
  /** What the list holds now: businesses, those with a score, people. */
  list: { companies: number; scored: number; people: number }
  next?: PressNext | null
}

/** The banner of a press, live or ended. */
export function pressLine(args: PressLineArgs): PressLine {
  const { press, runs, noun, list, next } = args
  const none = { kind: 'none', label: '' } as const
  const again = { kind: 'search_again', label: `Keep looking, about ${dollars(estimatePress(newPressWork()))}` } as const

  if (press.status === 'live') {
    const s = summarizePress(runs)
    const spent = `${dollars(sumSpend([...runs]))} spent.`
    const stopping = press.stop_requested_at !== null
    const run = runs[runs.length - 1]
    const p = run ? progressOf(run) : {}
    const line = (step: number, title: string, text: string): PressLine => ({
      title: stopping ? 'Stopping' : title,
      line: stopping ? 'Finishing the search that’s under way. Everything found is kept.' : text,
      step,
      trouble: false,
      action: none,
    })
    if (run?.kind === 'people') {
      const total = num(p.accounts_total)
      const done = num(p.accounts_done)
      const title = total === 1 ? `Finding who to contact at ${noun.one === 'business' ? 'one business' : `one ${noun.one}`}` : `Finding who to contact at the ${total > 1 ? smallNumber(total) : 'ten'} best`
      return line(2, title, done > 0 || s.people > 0 ? `${countOf(done, noun)} done, ${peopleOf(s.people)} so far. ${spent}` : `It takes about a minute. ${spent}`)
    }
    if (run?.kind === 'account_card') {
      const total = num(p.accounts_total)
      const done = num(p.accounts_done)
      return line(1, total > 0 ? `Scoring ${countOf(total, noun)}` : `Scoring ${noun.many}`, done > 0 ? `${done} done, best first. ${spent}` : `Reading each one’s website. ${spent}`)
    }
    return line(
      0,
      `Looking for ${noun.many}`,
      s.found > 0 ? SENTENCE([`${s.found} found so far.`, skippedLine(s.skipped), spent]) : 'The first ones show up in about a minute. You can leave this page.',
    )
  }

  const s = { found: 0, skipped: 0, scored: 0, people: 0, searches: 0, ...press.summary }
  const cost = dollars(press.spent_dollars)
  const ended = (title: string, line: string, action: PressLine['action'], trouble = false): PressLine => ({ title, line, step: null, trouble, action })
  const goOn = (label: string): PressLine['action'] => (next ? { kind: 'continue', label: `${label}, about ${dollars(next.cost)}` } : again)
  const nextLabel = (search: string): string => {
    if (next?.kind === 'score') return next.entryIds.length === 1 ? `Score the other one` : `Score the other ${next.entryIds.length}`
    if (next?.kind === 'people') return `Find people at the ${next.entryIds.length === 1 ? 'best one' : `${smallNumber(next.entryIds.length)} best`}`
    return search
  }

  switch (press.status) {
    case 'done': {
      const companies = s.found || list.companies
      const people = s.people
      const title = people > 0 ? `${countOf(companies, noun)} and ${peopleOf(people)} to contact` : countOf(companies, noun)
      return ended(title, SENTENCE([skippedLine(s.skipped), `It cost ${cost}.`]), people > 0 ? { kind: 'sequence', label: 'Add people to a sequence' } : none)
    }
    case 'nothing_new':
      return ended('Nothing new this time', `This list already has every ${noun.one} I can find for it. The search cost ${cost}.`, { kind: 'change', label: 'Change who to look for' })
    case 'nothing':
      return ended(`No ${noun.many} fit all of that`, `I searched ${s.searches} ${s.searches === 1 ? 'way' : 'ways'}. It cost ${cost}.`, none)
    case 'stopped':
      return ended('You stopped the search', `${countOf(list.companies, noun)} kept. It cost ${cost}.`, goOn(nextLabel('Keep looking')))
    case 'limit': {
      const scored = list.scored >= list.companies ? 'and each one has a score' : `and ${list.scored} ${list.scored === 1 ? 'has' : 'have'} a score`
      const line = list.companies === 1 ? `The ${noun.one} it found is here.` : `All ${countOf(list.companies, noun)} are here, ${scored}.`
      return ended(`I stopped at ${wholeDollars(PRESS_BUDGET_DOLLARS)}, the most one search can spend`, line, goOn(nextLabel('Keep looking')))
    }
    case 'month_limit':
      return ended('This month’s money for searches ran out', `${countOf(list.companies, noun)} kept. It cost ${cost}.`, none)
    case 'no_credits':
      return ended(
        'The search service ran out of credits',
        `Exa, the service that does the searching, is out of credits. ${countOf(list.companies, noun)} kept. It cost ${cost}.`,
        goOn(nextLabel('Pick up where it stopped')),
        true,
      )
    case 'not_set_up':
      return ended('Client search isn’t set up yet', `Exa, the service that does the searching, turned the key down. ${countOf(list.companies, noun)} kept.`, none, true)
    default:
      if (press.error === NO_AI_FOR_RUN) {
        return ended('Your plan has no AI left for this', `${countOf(list.companies, noun)} kept. It cost ${cost}.`, goOn(nextLabel('Pick up where it stopped')), true)
      }
      return ended(
        'The search broke off halfway',
        `${/Exa/i.test(press.error ?? '') ? 'Exa stopped answering' : 'Something went wrong on our side'}. I kept the ${countOf(list.companies, noun)} I’d found. It cost ${cost}.`,
        goOn(nextLabel('Pick up where it stopped')),
        true,
      )
  }
}

const SMALL = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten']
/** "nine" for 9, "14" for 14. */
export const smallNumber = (n: number): string => SMALL[n] ?? String(n)

// ---------------------------------------------------------------------------
// Two wider searches, when nothing was found
// ---------------------------------------------------------------------------

export interface WiderSearch {
  title: string
  why: string
  text: string
  place: string | null
}

/** Where the narrowing in "hotels in Red Hook with more than 200 rooms" starts. */
const NARROWED = /[,;]|\s(?:with|that|who|whose|which|needing|using|having|over|under|more than|at least)\s/i

/**
 * Two searches with one condition dropped each: the detail kept to the place,
 * then the detail kept without it. One that would be the same search again is
 * left out.
 */
export function widerSearches(args: { text: string; place: string | null; noun: Noun }): WiderSearch[] {
  const text = args.text.replace(/\s+/g, ' ').trim()
  const { noun, place } = args
  const kind = capital(noun.many)
  // Without its place first: that may hold a comma, or come after the detail.
  const at = place ? text.toLowerCase().lastIndexOf(place.toLowerCase()) : -1
  const placeless = at >= 0 && place ? `${text.slice(0, at).replace(/\s+(?:in|near|around|across|on|at)\s+$/i, '')} ${text.slice(at + place.length)}`.replace(/\s+/g, ' ').replace(/\s+([,;])/g, '$1').trim() : text
  const cut = placeless.search(NARROWED)
  const detail = cut >= 0 ? placeless.slice(cut).replace(/^[,;\s]+/, '') : ''
  const out: WiderSearch[] = []
  if (detail) {
    out.push({ title: place ? `Any ${noun.many} in ${place}` : `Any ${noun.many}`, why: `Leaves out “${detail}”`, text: place ? `${kind} in ${place}` : kind, place })
  }
  if (place) {
    const wide = `${kind}${detail ? ` ${detail}` : ''}`
    out.push({ title: `${wide}, outside ${place} too`, why: 'Looks further away', text: wide, place: null })
  }
  if (out.length < 2) out.push({ title: `Businesses like ${noun.many}`, why: 'Looks at close kinds of business too', text: `${kind} and businesses like them${place ? ` in ${place}` : ''}`, place })
  return out.filter((w) => w.text.toLowerCase() !== text.toLowerCase()).slice(0, 2)
}

// ---------------------------------------------------------------------------
// A run of its own: Score again, Find people, and the ones from before presses
// ---------------------------------------------------------------------------

export interface RunLineArgs {
  run: Pick<ProspectingRunRow, 'kind' | 'status' | 'progress' | 'counts' | 'spent_dollars' | 'exa_calls' | 'budget_dollars' | 'error'>
  live: boolean
  noun: Noun
  /** The one business it looks at, when it is one. */
  at?: string | null
}

/** The same banner for a run that is no press. `retry`: running it again helps. */
export function runLine({ run, live, noun, at }: RunLineArgs): { title: string; line: string; trouble: boolean; retry: boolean } {
  const p = progressOf(run)
  const done = num(p.accounts_done)
  const total = num(p.accounts_total)
  const people = num(p.people_found)
  const found = num(p.new)
  const spent = dollars(run.spent_dollars)
  const say = (title: string, line: string, extra: { trouble?: boolean; retry?: boolean } = {}) => ({ title, line, trouble: extra.trouble === true, retry: extra.retry === true })
  const where = at ?? (total > 0 ? countOf(total, noun) : `your ${noun.many}`)

  if (live) {
    if (run.status === 'canceling') return say('Stopping', 'Finishing what’s under way. Everything found is kept.')
    if (run.kind === 'people') return say(`Finding who to contact at ${where}`, total > 1 && done > 0 ? `${countOf(done, noun)} done, ${peopleOf(people)} so far. ${spent} spent.` : 'It takes under a minute.')
    if (run.kind === 'account_card') return say(`Scoring ${where}`, total > 1 && done > 0 ? `${done} done. ${spent} spent.` : 'It takes under a minute.')
    return say(`Looking for ${noun.many}`, found > 0 ? `${found} found so far. ${spent} spent.` : 'The first ones show up in about a minute. You can leave this page.')
  }

  const result =
    run.kind === 'people'
      ? people > 0
        ? `${peopleOf(people)} to contact`
        : `Nobody new to contact${at ? ` at ${at}` : ''}`
      : run.kind === 'account_card'
        ? `${countOf(done, noun)} scored`
        : found > 0
          ? countOf(found, noun)
          : 'Nothing new this time'
  const cost = num(run.spent_dollars) > 0 ? `It cost ${spent}.` : ''
  if (run.status === 'completed') return say(result, cost)
  const kept = SENTENCE([`${result}.`, cost])
  if (run.status === 'canceled') return say('You stopped the search', kept)
  if (run.status === 'budget_exhausted') {
    if (/month/i.test(run.error ?? '')) return say('This month’s money for searches ran out', kept)
    return say(`I stopped at ${wholeDollars(num(run.budget_dollars))}, the most this search could spend`, kept, { retry: true })
  }
  const error = run.error ?? ''
  if (error.includes('exa_no_credits')) return say('The search service ran out of credits', `Exa, the service that does the searching, is out of credits. ${cost}`.trim(), { trouble: true, retry: true })
  if (error.includes('exa_not_set_up') || error.includes('exa_key_refused')) return say('Client search isn’t set up yet', 'Exa, the service that does the searching, has no working key here.', { trouble: true })
  return say('The search broke off halfway', kept, { trouble: true, retry: true })
}
