/**
 * One press of Find clients (migration 760).
 *
 * A press makes a list (or takes one there is), searches, scores what it found
 * and looks up who to contact at the ten best. Those are up to a few
 * `prospecting_run` rows, one after the other; the press is what holds them
 * together: one key, so a double press is one search; one limit
 * (PRESS_BUDGET_DOLLARS) that every step takes from; one ending.
 *
 * WHO MOVES IT ON. The worker, in the step after each run ends
 * ({@link advancePress}). A stop kills the worker's function before that step,
 * and a dead worker never reaches it, so the page's own read and the watchdog
 * settle a press whose last run is over too ({@link healPress}). Every ending
 * is one conditional write on `status = 'live'`, so only one of them wins, and
 * only the winner says the closing line in the chat.
 *
 * Every function here takes the SERVICE client for the press's rows (members
 * can only read them) and filters by workspace itself.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { createList, deleteList } from './lists'
import { buildIcpDraft, emptyIcp, normalizeIcp } from './icp'
import { createRun, getRun, isLive, requestCancel, sendRunRequested, type ProspectingRunWithLive, type RunResult } from './runs'
import { readMonthlySpend } from './run-shared'
import { resolveSourceCompany } from './source-company'
import {
  ESTIMATED_ACCOUNT_CARD_DOLLARS,
  ESTIMATED_DISCOVERY_CALL_DOLLARS,
  ESTIMATED_PEOPLE_CALL_DOLLARS,
  KEY_REFUSED_ERROR,
  MAX_ENTRIES_PER_TARGETED_RUN,
  MONTHLY_CAP_ERROR,
  NO_CREDITS_ERROR,
  NOT_SET_UP_ERROR,
  PRESS_BUDGET_DOLLARS,
  PRESS_PEOPLE_COMPANIES,
  PRESS_PEOPLE_MIN_SCORE,
  pressBudgetLeft,
  sumSpend,
} from './spend'
import { nextForPress, summarizePress, type PressNext } from './press-view'
import { writePressLine } from './press-chat'
import { capital, DEFAULT_NOUN, listNameFor, nounOf, placeIn } from './words'
import {
  PROSPECT_LIST_PURPOSES,
  type Icp,
  type PressRequest,
  type ProspectingPressRow,
  type ProspectingPressStatus,
  type ProspectingRunRow,
} from './types'

const PRESS_COLUMNS = '*'
const KEY = /^[A-Za-z0-9_-]{8,200}$/
export const isPressKey = (value: unknown): value is string => typeof value === 'string' && KEY.test(value)

// ---------------------------------------------------------------------------
// What was asked for
// ---------------------------------------------------------------------------

const str = (v: unknown, max: number): string => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '')

/** The request as it may be stored: known fields, bounded. Pure. */
export function cleanRequest(raw: unknown): PressRequest {
  const r = (raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {}) as Record<string, unknown>
  const who = Array.isArray(r.who) ? r.who.map((w) => str(w, 80)).filter(Boolean).slice(0, 12) : []
  const purpose = PROSPECT_LIST_PURPOSES.find((p) => p === r.purpose) ?? 'buyers'
  const skip = r.exclude_contacted
  return {
    text: str(r.text, 600),
    place: str(r.place, 120) || null,
    who,
    purpose,
    ...(r.icp && typeof r.icp === 'object' ? { icp: normalizeIcp(r.icp) } : {}),
    name: str(r.name, 120) || null,
    exclude_crm: r.exclude_crm !== false,
    exclude_other_lists: r.exclude_other_lists === true,
    exclude_contacted: skip === 'off' || skip === 'active' ? skip : 'ever',
  }
}

/**
 * The search a request means: what the person typed is the description; the
 * place and the titles are the chips under the box, and the kind of business
 * is read off the text so a search by kind and place can be made. Whatever
 * All choices holds stays. Pure.
 */
export function icpForRequest(request: PressRequest, draft: Icp = emptyIcp()): Icp {
  const base = request.icp ? normalizeIcp(request.icp) : fromProfile(draft)
  const text = request.text || base.target.description
  const place = request.place || null
  const noun = nounOf(text)
  // A place the person kept as a chip but didn't type belongs in the search's
  // own words too: three of the four searches read only those.
  const said = place && text && !text.toLowerCase().includes(place.toLowerCase()) ? `${text} in ${place}` : text
  return normalizeIcp({
    ...base,
    target: {
      ...base.target,
      description: said,
      geographies: base.target.geographies.length > 0 ? base.target.geographies : place ? [place] : [],
      industries: base.target.industries.length > 0 || noun === DEFAULT_NOUN ? base.target.industries : [capital(noun.many)],
      buyer_titles: base.target.buyer_titles.length > 0 ? base.target.buyer_titles : (request.who ?? []),
    },
  })
}

/** What the company profile adds to a search typed in the box: who we are, what
 *  we're used for and who we compete with. Its own industry stays out: that is
 *  what we are, not who we look for. Pure. */
function fromProfile(draft: Icp): Icp {
  const empty = emptyIcp()
  return { ...empty, source: draft.source, target: { ...empty.target, use_cases: draft.target.use_cases, competitors: draft.target.competitors, comparables: draft.target.comparables } }
}

// ---------------------------------------------------------------------------
// Starting
// ---------------------------------------------------------------------------

export type StartPressError =
  | 'INVALID_INPUT'
  | 'NOT_FOUND'
  | 'LIST_ARCHIVED'
  | 'RUN_ALREADY_LIVE'
  | 'MONTH_LIMIT'
  | 'NOTHING_LEFT'
  | 'DB_ERROR'

export type StartPressResult =
  | { ok: true; press: ProspectingPressRow; listId: string; listName: string; again: boolean }
  | { ok: false; code: StartPressError; error: string; listId?: string }

export interface StartPressArgs {
  workspaceId: string
  userId: string
  userEmail?: string | null
  key: string
  request?: unknown
  /** A list there is: search it again, or pick up where its last press stopped. */
  listId?: string | null
  mode?: 'search' | 'continue'
  findPeople?: boolean
  origin?: 'page' | 'chat'
  conversationId?: string | null
}

const refuse = (code: StartPressError, error: string, listId?: string): StartPressResult => ({
  ok: false,
  code,
  error,
  ...(listId ? { listId } : {}),
})

/** How long a second press waits for the first one's list. */
const TWIN_WAIT_MS = 8_000
const TWIN_POLL_MS = 250

/**
 * Create the list and start its search, once per key.
 *
 * `db` is the caller's client (row rules apply to the list and the run);
 * `service` writes the press.
 */
export async function startPress(db: SupabaseClient, service: SupabaseClient, args: StartPressArgs): Promise<StartPressResult> {
  const { workspaceId, userId } = args
  if (!isPressKey(args.key)) return refuse('INVALID_INPUT', 'A press needs its key')
  const request = cleanRequest(args.request)
  const onList = args.listId || null
  if (!onList && !request.text) return refuse('INVALID_INPUT', 'Type who you want first.')

  // The same press again is that press, whatever happened since.
  const twin = await pressByKey(service, { workspaceId, userId }, args.key)
  if (twin) return joinTwin(service, twin)

  let list: { id: string; name: string } | null = null
  if (onList) {
    const { data, error } = await db.from('prospect_list').select('id, name, status').eq('workspace_id', workspaceId).eq('id', onList).maybeSingle()
    if (error) return refuse('DB_ERROR', 'Could not load the list')
    if (!data) return refuse('NOT_FOUND', 'List not found')
    if ((data as { status?: string }).status === 'archived') return refuse('LIST_ARCHIVED', 'This list is archived; restore it before searching')
    list = data as { id: string; name: string }
    if (await hasLiveRun(service, workspaceId, list.id)) return refuse('RUN_ALREADY_LIVE', 'This list is already being searched', list.id)
  } else {
    // The same words, already being searched for (a second tab): open that one.
    const same = await liveTwinSearch(service, workspaceId, request)
    if (same) return refuse('RUN_ALREADY_LIVE', 'That search is already running', same)
  }

  const monthSpent = await readMonthlySpend(service, workspaceId, '', new Date())
  const budget = pressBudgetLeft(PRESS_BUDGET_DOLLARS, 0, monthSpent)

  let next: PressNext = { kind: 'search', skip: 0, entryIds: [], cost: 0 }
  if (list && args.mode === 'continue') {
    const left = await nextForList(service, { workspaceId, listId: list.id })
    if (!left) return refuse('NOTHING_LEFT', 'There is nothing left to do on this list')
    next = left
  }
  if (budget < firstCall(next)) return refuse('MONTH_LIMIT', "This month's money for searches is used")

  const { data: inserted, error: insertError } = await service
    .from('prospecting_press')
    .insert({
      workspace_id: workspaceId,
      idempotency_key: args.key,
      list_id: list?.id ?? null,
      created_list: !list,
      origin: args.origin ?? 'page',
      conversation_id: args.conversationId ?? null,
      started_by: userId,
      budget_dollars: Math.floor(budget * 1e4) / 1e4,
      // Scoring the ones left over is only that; the button said its price.
      find_people: next.kind === 'score' ? false : args.findPeople !== false,
      request,
    })
    .select(PRESS_COLUMNS)
    .single()
  if (insertError) {
    if (insertError.code !== '23505') {
      console.error('[prospecting] press insert failed:', insertError.message)
      return refuse('DB_ERROR', 'Could not start the search')
    }
    const first = await pressByKey(service, { workspaceId, userId }, args.key)
    return first ? joinTwin(service, first) : refuse('DB_ERROR', 'Could not start the search')
  }
  const press = inserted as unknown as ProspectingPressRow

  // From here a failure takes back what this press made, so the same button
  // (and the same key) starts clean.
  const undo = async (code: StartPressError, error: string, busyList?: string): Promise<StartPressResult> => {
    if (press.created_list && list) await deleteList(service, { workspaceId, listId: list.id }).catch(() => null)
    await service.from('prospecting_press').delete().eq('workspace_id', workspaceId).eq('id', press.id)
    return refuse(code, error, busyList)
  }

  try {
    if (!list) {
      const { company } = await resolveSourceCompany(service, { workspaceId, userId, userEmail: args.userEmail ?? null })
      const icp = icpForRequest(request, buildIcpDraft(company, request.purpose ?? 'buyers').icp)
      const made = await createNamedList(db, { workspaceId, userId, request, icp })
      if (!made.ok) return await undo(made.code, made.error)
      list = made.list
      const { error } = await service.from('prospecting_press').update({ list_id: list.id }).eq('workspace_id', workspaceId).eq('id', press.id)
      if (error) return await undo('DB_ERROR', 'Could not start the search')
      press.list_id = list.id
    }

    const run = await createRun(db, {
      workspaceId,
      userId,
      listId: list.id,
      kind: next.kind === 'search' ? 'discover' : next.kind === 'score' ? 'account_card' : 'people',
      ...(next.kind === 'search' ? {} : { entryIds: next.entryIds }),
      pressId: press.id,
      budgetDollars: press.budget_dollars,
      skipSearches: next.skip,
    })
    if (!run.ok) {
      // Another run took the list between the check and here.
      if (run.code === 'RUN_ALREADY_LIVE') return await undo('RUN_ALREADY_LIVE', 'This list is already being searched', list.id)
      if (run.code === 'DB_ERROR' && (await runsOf(service, press)).some((r) => isLive(r.status))) {
        // The run is there; only its message to the worker was lost. Send it
        // again, and let the watchdog have it if that fails too.
        const live = (await runsOf(service, press)).find((r) => isLive(r.status))!
        await sendRunRequested({ runId: live.id, workspaceId, listId: list.id, userId })
      } else {
        const code = run.code === 'NOT_FOUND' || run.code === 'LIST_ARCHIVED' || run.code === 'INVALID_INPUT' ? run.code : 'DB_ERROR'
        return await undo(code, run.error)
      }
    }
  } catch (err) {
    console.error('[prospecting] press start failed:', err instanceof Error ? err.message : String(err))
    return await undo('DB_ERROR', 'Could not start the search')
  }

  // In the chat the agent says so itself; from the page the app does.
  if (press.origin === 'page' && next.kind === 'search') await writePressLine(service, press, { when: 'start' })
  return { ok: true, press, listId: list.id, listName: list.name, again: false }
}

/** What the first call of a step costs: the least a press needs to begin. */
function firstCall(next: PressNext): number {
  if (next.kind === 'score') return ESTIMATED_ACCOUNT_CARD_DOLLARS
  if (next.kind === 'people') return ESTIMATED_PEOPLE_CALL_DOLLARS
  return ESTIMATED_DISCOVERY_CALL_DOLLARS
}

/** The list, under a name nobody has: "Hotels in Brooklyn", then "Hotels in Brooklyn 2". */
async function createNamedList(
  db: SupabaseClient,
  args: { workspaceId: string; userId: string; request: PressRequest; icp: Icp },
): Promise<{ ok: true; list: { id: string; name: string } } | { ok: false; code: StartPressError; error: string }> {
  const { request } = args
  const base = request.name || listNameFor(request.place && !placeIn(request.text) ? `${request.text} in ${request.place}` : (request.text ?? ''))
  for (let n = 1; n <= 20; n++) {
    const made = await createList(db, {
      workspaceId: args.workspaceId,
      userId: args.userId,
      input: {
        name: n === 1 ? base : `${base} ${n}`,
        purpose: request.purpose,
        icp: args.icp,
        exclude_crm: request.exclude_crm,
        exclude_other_lists: request.exclude_other_lists,
        exclude_contacted: request.exclude_contacted,
      },
    })
    if (made.ok) return { ok: true, list: { id: made.list.id, name: made.list.name } }
    if (made.code !== 'LIST_NAME_TAKEN') {
      return { ok: false, code: made.code === 'INVALID_INPUT' ? 'INVALID_INPUT' : 'DB_ERROR', error: made.error }
    }
  }
  return { ok: false, code: 'INVALID_INPUT', error: `There are many lists called "${base}" already. Give this one its own name.` }
}

async function pressByKey(service: SupabaseClient, args: { workspaceId: string; userId: string }, key: string): Promise<ProspectingPressRow | null> {
  const { data, error } = await service.from('prospecting_press').select(PRESS_COLUMNS).eq('workspace_id', args.workspaceId).eq('started_by', args.userId).eq('idempotency_key', key).maybeSingle()
  if (error) throw new Error(`prospecting_press read failed: ${error.message}`)
  return (data as unknown as ProspectingPressRow | null) ?? null
}

/** The answer for a press that was already made: its list, once it has one. */
async function joinTwin(service: SupabaseClient, twin: ProspectingPressRow): Promise<StartPressResult> {
  let press: ProspectingPressRow | null = twin
  for (let waited = 0; press && !press.list_id && press.status === 'live' && waited < TWIN_WAIT_MS; waited += TWIN_POLL_MS) {
    await new Promise((resolve) => setTimeout(resolve, TWIN_POLL_MS))
    press = await loadPress(service, { workspaceId: twin.workspace_id, pressId: twin.id })
  }
  if (!press) return refuse('DB_ERROR', 'The search did not start. Try again.')
  if (!press.list_id) return refuse('NOT_FOUND', 'That search has ended and its list is gone')
  const { data } = await service.from('prospect_list').select('name').eq('workspace_id', press.workspace_id).eq('id', press.list_id).maybeSingle()
  return { ok: true, press, listId: press.list_id, listName: (data as { name?: string } | null)?.name ?? 'New list', again: true }
}

async function hasLiveRun(service: SupabaseClient, workspaceId: string, listId: string): Promise<boolean> {
  const { data, error } = await service
    .from('prospecting_run')
    .select('id')
    .eq('workspace_id', workspaceId)
    .eq('list_id', listId)
    .in('status', ['queued', 'running', 'canceling'])
    .limit(1)
  if (error) throw new Error(`prospecting_run read failed: ${error.message}`)
  if ((data ?? []).length > 0) return true
  // Between two steps of a press no run is live, but the search still is.
  const press = await latestPress(service, { workspaceId, listId })
  return press?.status === 'live'
}

/** The list a live press is filling for the same words, or null. */
async function liveTwinSearch(service: SupabaseClient, workspaceId: string, request: PressRequest): Promise<string | null> {
  const { data, error } = await service
    .from('prospecting_press')
    .select('list_id, request')
    .eq('workspace_id', workspaceId)
    .eq('status', 'live')
    .not('list_id', 'is', null)
    .limit(20)
  if (error) throw new Error(`prospecting_press read failed: ${error.message}`)
  const words = (r: PressRequest) => `${r.purpose ?? 'buyers'}|${(r.text ?? '').toLowerCase()}|${(r.place ?? '').toLowerCase()}`
  const twin = ((data ?? []) as Array<{ list_id: string | null; request: PressRequest | null }>).find((row) => row.request?.text && words(row.request) === words(request))
  return twin?.list_id ?? null
}

// ---------------------------------------------------------------------------
// Reading
// ---------------------------------------------------------------------------

export async function loadPress(service: SupabaseClient, args: { workspaceId: string; pressId: string }): Promise<ProspectingPressRow | null> {
  const { data, error } = await service.from('prospecting_press').select(PRESS_COLUMNS).eq('workspace_id', args.workspaceId).eq('id', args.pressId).maybeSingle()
  if (error) throw new Error(`prospecting_press read failed: ${error.message}`)
  return (data as unknown as ProspectingPressRow | null) ?? null
}

/** A list's newest press. */
export async function latestPress(service: SupabaseClient, args: { workspaceId: string; listId: string }): Promise<ProspectingPressRow | null> {
  const { data, error } = await service
    .from('prospecting_press')
    .select(PRESS_COLUMNS)
    .eq('workspace_id', args.workspaceId)
    .eq('list_id', args.listId)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle()
  if (error) throw new Error(`prospecting_press read failed: ${error.message}`)
  return (data as unknown as ProspectingPressRow | null) ?? null
}

/** A press's runs, first to last. */
export async function runsOf(service: SupabaseClient, press: Pick<ProspectingPressRow, 'id' | 'workspace_id'>): Promise<ProspectingRunRow[]> {
  const { data, error } = await service
    .from('prospecting_run')
    .select('*')
    .eq('workspace_id', press.workspace_id)
    .eq('press_id', press.id)
    .order('created_at', { ascending: true })
  if (error) throw new Error(`prospecting_run read failed: ${error.message}`)
  return (data ?? []) as unknown as ProspectingRunRow[]
}

/** The companies on a list that have no score yet and were never read, newest first. */
async function unscored(service: SupabaseClient, args: { workspaceId: string; listId: string }): Promise<string[]> {
  const { data, error } = await service
    .from('prospect_list_entry')
    .select('id')
    .eq('workspace_id', args.workspaceId)
    .eq('list_id', args.listId)
    .eq('kind', 'company')
    .neq('stage', 'dismissed')
    .is('fit_score', null)
    .is('candidate->>account_card_at', null)
    .order('created_at', { ascending: false })
    .limit(MAX_ENTRIES_PER_TARGETED_RUN)
  if (error) throw new Error(`prospect_list_entry read failed: ${error.message}`)
  return ((data ?? []) as Array<{ id: string }>).map((r) => r.id)
}

/** The best companies nobody has been looked up at: the ten best that score 40 or more. */
export async function bestWithoutPeople(service: SupabaseClient, args: { workspaceId: string; listId: string }): Promise<string[]> {
  const { data, error } = await service
    .from('prospect_list_entry')
    .select('id')
    .eq('workspace_id', args.workspaceId)
    .eq('list_id', args.listId)
    .eq('kind', 'company')
    .neq('stage', 'dismissed')
    .gte('fit_score', PRESS_PEOPLE_MIN_SCORE)
    .is('candidate->>people_searched_at', null)
    .order('fit_score', { ascending: false })
    .order('created_at', { ascending: true })
    .limit(PRESS_PEOPLE_COMPANIES)
  if (error) throw new Error(`prospect_list_entry read failed: ${error.message}`)
  return ((data ?? []) as Array<{ id: string }>).map((r) => r.id)
}

/** What a stopped press left to do on a list, with its price, or null. */
export async function nextForList(service: SupabaseClient, args: { workspaceId: string; listId: string }): Promise<PressNext | null> {
  const press = await latestPress(service, args)
  if (!press || press.status === 'live') return null
  const [runs, toScore, best] = await Promise.all([runsOf(service, press), unscored(service, args), bestWithoutPeople(service, args)])
  return nextForPress({ press, runs, toScore, best })
}

// ---------------------------------------------------------------------------
// Moving on
// ---------------------------------------------------------------------------

export type AdvanceResult = { status: ProspectingPressStatus; next_run_id?: string | null }

/**
 * After a run of a press ends: start the next step, or end the press.
 *
 * Safe to repeat. A step that is already going is asked for again (the engine
 * refuses a run it has finished), and an ended press is left alone.
 */
export async function advancePress(service: SupabaseClient, args: { workspaceId: string; pressId: string }): Promise<AdvanceResult> {
  const press = await loadPress(service, args)
  if (!press) return { status: 'failed' }
  if (press.status !== 'live') return { status: press.status }

  const runs = await runsOf(service, press)
  const live = runs.find((r) => isLive(r.status))
  if (live) {
    if (live.status === 'queued' && press.list_id) {
      await sendRunRequested({
        runId: live.id,
        workspaceId: press.workspace_id,
        listId: press.list_id,
        userId: press.started_by,
      })
    }
    return { status: 'live', next_run_id: live.id }
  }

  const last = runs[runs.length - 1]
  if (!press.list_id || !last) return settlePress(service, press, runs, 'failed', 'list_gone')
  if (press.stop_requested_at || last.status === 'canceled') return settlePress(service, press, runs, 'stopped', null)
  if (last.status === 'failed') return settlePress(service, press, runs, endingForError(last.error), last.error)

  const monthSpent = await readMonthlySpend(service, press.workspace_id, '', new Date())
  const left = pressBudgetLeft(Number(press.budget_dollars), sumSpend(runs), monthSpent)
  // Which limit it was: the month's when that is what is left of the two.
  const monthIsShort = pressBudgetLeft(PRESS_BUDGET_DOLLARS, 0, monthSpent) < ESTIMATED_DISCOVERY_CALL_DOLLARS
  const outOfMoney = (): ProspectingPressStatus => (monthIsShort ? 'month_limit' : 'limit')
  if (last.status === 'budget_exhausted') {
    return settlePress(service, press, runs, last.error === MONTHLY_CAP_ERROR ? 'month_limit' : outOfMoney(), last.error)
  }

  const list = { workspaceId: press.workspace_id, listId: press.list_id }
  if (last.kind === 'discover' || last.kind === 'account_card') {
    // Everything without a score gets one, at most 50 companies a pass. One
    // this press already tried (no website to read, no usable answer) isn't
    // tried again, so the passes end.
    const tried = new Set(runs.filter((r) => r.kind === 'account_card').flatMap((r) => r.target_entry_ids ?? []))
    const toScore = (await unscored(service, list)).filter((id) => !tried.has(id))
    if (last.kind === 'discover' && !summarizePress(runs).found && toScore.length === 0) {
      return settlePress(service, press, runs, (await countCompanies(service, list)) === 0 ? 'nothing' : 'nothing_new', null)
    }
    if (toScore.length > 0) {
      if (left < ESTIMATED_ACCOUNT_CARD_DOLLARS) return settlePress(service, press, runs, outOfMoney(), null)
      return startStep(service, press, { kind: 'account_card', entryIds: toScore, budgetDollars: left })
    }
    if (press.find_people) {
      const best = await bestWithoutPeople(service, list)
      if (best.length > 0) {
        if (left < ESTIMATED_PEOPLE_CALL_DOLLARS) return settlePress(service, press, runs, outOfMoney(), null)
        return startStep(service, press, { kind: 'people', entryIds: best, budgetDollars: left })
      }
    }
  }
  return settlePress(service, press, runs, 'done', null)
}

/**
 * Start a press's next step. When its row is there but the call failed, only
 * the message to the worker was lost, so it is sent again (a throw has the
 * caller try once more). Otherwise someone else's run holds the list, and this
 * press has done its part.
 */
async function startStep(
  service: SupabaseClient,
  press: ProspectingPressRow,
  step: { kind: 'account_card' | 'people'; entryIds: string[]; budgetDollars: number },
): Promise<AdvanceResult> {
  const started = await createRun(service, {
    workspaceId: press.workspace_id,
    listId: press.list_id!,
    userId: press.started_by,
    pressId: press.id,
    ...step,
  })
  // A people step can join a people run someone started by hand: that run has
  // its own limit and its own ending.
  if (started.ok && started.joined) return settlePress(service, press, await runsOf(service, press), 'done', null)
  if (started.ok) return stopIfAsked(service, press, started.run.id)
  console.error('[prospecting] press step start failed:', step.kind, started.code, started.error)
  const runs = await runsOf(service, press)
  const live = runs.find((r) => isLive(r.status))
  if (!live) {
    if (started.code === 'DB_ERROR') throw new Error(started.error)
    return settlePress(service, press, runs, 'done', null)
  }
  await sendRunRequested({ runId: live.id, workspaceId: press.workspace_id, listId: live.list_id, userId: press.started_by })
  return stopIfAsked(service, press, live.id)
}

/** Stop pressed while the next step was being started: stop that one too. */
async function stopIfAsked(service: SupabaseClient, press: ProspectingPressRow, runId: string): Promise<AdvanceResult> {
  const now = await loadPress(service, { workspaceId: press.workspace_id, pressId: press.id })
  if (now && (now.status !== 'live' || now.stop_requested_at)) {
    await requestCancel(service, { workspaceId: press.workspace_id, runId })
    if (now.status === 'live') return settlePress(service, now, await runsOf(service, now), 'stopped', null)
    return { status: now.status }
  }
  return { status: 'live', next_run_id: runId }
}

/** How a press ends when a run failed with this error. Pure. */
export function endingForError(error: string | null | undefined): ProspectingPressStatus {
  const text = error ?? ''
  if (text.includes(NO_CREDITS_ERROR)) return 'no_credits'
  if (text.includes(NOT_SET_UP_ERROR) || text.includes(KEY_REFUSED_ERROR)) return 'not_set_up'
  return 'failed'
}

async function countCompanies(service: SupabaseClient, args: { workspaceId: string; listId: string }): Promise<number> {
  const { data, error } = await service
    .from('prospect_list_entry')
    .select('id')
    .eq('workspace_id', args.workspaceId)
    .eq('list_id', args.listId)
    .limit(1)
  if (error) throw new Error(`prospect_list_entry read failed: ${error.message}`)
  return (data ?? []).length
}

/** End a press, once. The write that wins also says the closing line. */
async function settlePress(
  service: SupabaseClient,
  press: ProspectingPressRow,
  runs: ProspectingRunRow[],
  status: ProspectingPressStatus,
  error: string | null,
): Promise<AdvanceResult> {
  const summary = summarizePress(runs)
  const spent = sumSpend(runs)
  const { data, error: writeError } = await service
    .from('prospecting_press')
    .update({ status, error: error ? error.slice(0, 500) : null, summary, spent_dollars: spent, settled_at: new Date().toISOString() })
    .eq('workspace_id', press.workspace_id)
    .eq('id', press.id)
    .eq('status', 'live')
    .select(PRESS_COLUMNS)
  if (writeError) throw new Error(`prospecting_press settle failed: ${writeError.message}`)
  const won = ((data ?? []) as unknown as ProspectingPressRow[])[0]
  if (!won) return { status: (await loadPress(service, { workspaceId: press.workspace_id, pressId: press.id }))?.status ?? status }

  // Refused before it could find anything: no empty list stays behind. A list
  // with anything on it, or a search that cost something, is kept.
  const refused = status === 'no_credits' || status === 'not_set_up' || status === 'month_limit'
  if (refused && won.created_list && won.list_id && spent === 0) {
    const list = { workspaceId: won.workspace_id, listId: won.list_id }
    if ((await countCompanies(service, list)) === 0) {
      const gone = await deleteList(service, list)
      if (!gone.ok) console.error('[prospecting] empty list delete failed:', gone.error)
    }
  }
  await writePressLine(service, won, { when: 'end' })
  return { status }
}

// ---------------------------------------------------------------------------
// Stopping, and presses nobody moved on
// ---------------------------------------------------------------------------

/** Stop a press. What it found stays. */
export async function stopPress(service: SupabaseClient, args: { workspaceId: string; pressId: string }): Promise<{ ok: boolean; status: ProspectingPressStatus | null }> {
  const { data, error } = await service
    .from('prospecting_press')
    .update({ stop_requested_at: new Date().toISOString() })
    .eq('workspace_id', args.workspaceId)
    .eq('id', args.pressId)
    .eq('status', 'live')
    .select(PRESS_COLUMNS)
  if (error) throw new Error(`prospecting_press stop failed: ${error.message}`)
  const press = ((data ?? []) as unknown as ProspectingPressRow[])[0]
  if (!press) {
    const now = await loadPress(service, args)
    return { ok: !!now, status: now?.status ?? null }
  }
  const live = (await runsOf(service, press)).find((r) => isLive(r.status))
  if (live && live.status !== 'canceling') await requestCancel(service, { workspaceId: args.workspaceId, runId: live.id })
  // Nothing in flight (a queued step stops at once, or it was between steps).
  const after = await runsOf(service, press)
  if (!after.some((r) => isLive(r.status))) return { ok: true, status: (await settlePress(service, press, after, 'stopped', null)).status }
  return { ok: true, status: 'live' }
}

/**
 * Stop one run, and the press it is a step of. `db` is the caller's client;
 * this is what every Stop that names a run goes through (the chat's card, the
 * agent's tool, the run route).
 */
export async function cancelRun(db: SupabaseClient, service: SupabaseClient, args: { workspaceId: string; runId: string }): Promise<RunResult<{ run: ProspectingRunWithLive }>> {
  const canceled = await requestCancel(db, args)
  if (!canceled.ok || !canceled.run.press_id) return canceled
  await stopPress(service, { workspaceId: args.workspaceId, pressId: canceled.run.press_id })
  return await getRun(db, args)
}

/** How long after its last run ended a press is the worker's to move on. */
export const HEAL_AFTER_MS = 90_000

/**
 * A live press whose last run is over: the worker was stopped with the run (a
 * cancel ends its function) or died. Moves it on; anything else is left alone.
 */
export async function healPress(service: SupabaseClient, press: ProspectingPressRow, now = Date.now()): Promise<ProspectingPressRow> {
  if (press.status !== 'live') return press
  const runs = await runsOf(service, press)
  if (runs.some((r) => isLive(r.status))) return press
  const last = runs[runs.length - 1]
  const quietSince = Date.parse(last?.finished_at ?? last?.created_at ?? press.created_at)
  const cut = last?.status === 'canceled' || (press.stop_requested_at !== null && !!last)
  if (!cut && now - quietSince < HEAL_AFTER_MS) return press
  await advancePress(service, { workspaceId: press.workspace_id, pressId: press.id })
  return (await loadPress(service, { workspaceId: press.workspace_id, pressId: press.id })) ?? press
}

/** Every live press, for the watchdog, after it has settled the silent runs. */
export async function sweepPresses(service: SupabaseClient, now = Date.now()): Promise<{ settled: number }> {
  const { data, error } = await service
    .from('prospecting_press')
    .select(PRESS_COLUMNS)
    .eq('status', 'live')
    .lt('created_at', new Date(now - HEAL_AFTER_MS).toISOString())
    .order('created_at', { ascending: true })
    .limit(200)
  if (error) throw new Error(`prospecting_press sweep failed: ${error.message}`)
  let settled = 0
  for (const press of (data ?? []) as unknown as ProspectingPressRow[]) {
    try {
      if ((await healPress(service, press, now)).status !== 'live') settled += 1
    } catch (err) {
      console.error('[prospecting-watchdog] press sweep failed:', press.id, err instanceof Error ? err.message : String(err))
    }
  }
  return { settled }
}
