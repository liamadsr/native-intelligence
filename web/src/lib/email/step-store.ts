/**
 * The steps under a reply, kept and run (migration 753). Service role: every
 * read and write names its owner.
 *
 * Send is the approval. The page sends back the ids that were ticked, never a
 * call: what runs is the row the server wrote, held and approved like any
 * approval card (lib/safety/approvals.ts: the exact input, its hash, the
 * ceiling and the membership re-checked), and only after the email has gone.
 * A step is claimed before it runs, so two devices, or a second press, never
 * run it twice. One that may have run is never tried again. The send answers
 * as soon as the email has gone and the steps are claimed; they run after it
 * (finishSteps), and the page asks how they went.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { callerClassOf } from '@/lib/safety/caller'
import { approveToolCall, createToolApproval, inputHash } from '@/lib/safety/approvals'
import { listColumns, listRows } from '@/lib/tables/store'
import { cellText } from '@/lib/tables/describe'
import { mailLanesOn } from './mail-lanes-flag'
import { STEP_TOOLS, stillInvites, stillSays, type MailStep, type StepStatus, type StepTool } from './steps'

type Failure = { code?: string | null; message?: string | null } | null | undefined

/** A read or write that failed because migration 753 isn't applied yet. */
export const isPre753Error = (error: Failure) => !!error && (error.code === 'PGRST205' || error.code === '42P01') && /mail_step/.test(error.message ?? '')

export interface StepRow {
  id: string
  workspace_id: string
  provider_thread_id: string
  position: number
  tool: StepTool | 'none'
  input: Record<string, unknown>
  input_hash: string
  title: string
  detail: string
  done_words: string
  quote: string | null
  /** A row's value when the step was offered: another one since, and the step isn't done. */
  was: string | null
  status: StepStatus
  problem: string | null
  created_at: string
  settled_at: string | null
}
export type NewStep = Pick<StepRow, 'input' | 'title' | 'detail' | 'done_words' | 'quote'> & { tool: StepTool; was?: string }
export interface StepScope {
  userId: string
  workspaceId: string
  threadId: string
}

const COLUMNS = 'id, workspace_id, provider_thread_id, position, tool, input, input_hash, title, detail, done_words, quote, was, status, problem, created_at, settled_at'
/** A step still running after this: whoever ran it is gone, and nobody knows how it ended. */
const RUN_MS = 2 * 60_000
/** What a reply offered and nobody did is kept this long. */
const OFFERED_MS = 7 * 24 * 3_600_000
/** A settled step shows under its email this long. */
const SHOWN_MS = 24 * 3_600_000
export const UNKNOWN_WORDS = 'We don’t know if this was done. Check before doing it again.'

const failed = (error: NonNullable<Failure>) => Object.assign(new Error(`mail steps: ${error.message}`), { code: error.code })

/** A row as the page has it. Pure. */
export function stepForPage(row: StepRow, nowMs = Date.now()): MailStep {
  const lost = row.status === 'running' && nowMs - Date.parse(row.settled_at ?? row.created_at) > RUN_MS
  const { start, end, attendees } = row.input as { start?: unknown; end?: unknown; attendees?: unknown }
  return {
    id: row.id,
    tool: row.tool as StepTool,
    title: row.title,
    detail: row.detail,
    done: row.done_words,
    quote: row.quote,
    status: lost ? 'unknown' : row.status,
    problem: lost ? UNKNOWN_WORDS : row.problem,
    invites: Array.isArray(attendees) ? attendees.filter((a): a is string => typeof a === 'string') : [],
    at: row.tool === 'create_calendar_event' && typeof start === 'string' && typeof end === 'string' ? { start, end } : null,
  }
}

const mine = (db: SupabaseClient, s: StepScope) => db.from('mail_step').select(COLUMNS).eq('user_id', s.userId).eq('workspace_id', s.workspaceId).eq('provider_thread_id', s.threadId)

/** The steps read from this very reply. Null: it was not read yet. */
export async function readSteps(db: SupabaseClient, scope: StepScope, draftHash: string): Promise<StepRow[] | null> {
  const { data, error } = await mine(db, scope).eq('draft_hash', draftHash).order('position')
  if (error) throw failed(error)
  const rows = (data ?? []) as StepRow[]
  return rows.length ? rows.filter((r) => r.tool !== 'none') : null
}

/** What was done, or didn't work, with the last send on this thread. */
export async function readSettled(db: SupabaseClient, scope: StepScope, nowMs = Date.now()): Promise<StepRow[]> {
  const { data, error } = await mine(db, scope).in('status', ['running', 'done', 'failed', 'unknown']).gte('settled_at', new Date(nowMs - SHOWN_MS).toISOString()).order('settled_at').order('position').limit(12)
  if (error) throw failed(error)
  return (data ?? []) as StepRow[]
}

/** What was done on this thread, or may have been, by any reply. */
export async function readDone(db: SupabaseClient, scope: StepScope): Promise<StepRow[]> {
  const { data, error } = await mine(db, scope).in('status', ['running', 'done', 'unknown']).order('created_at', { ascending: false }).limit(50)
  if (error) throw failed(error)
  return (data ?? []) as StepRow[]
}

type Does = Pick<StepRow, 'tool' | 'input'>
/** The same call at the same time, the same change, or the same task. Pure. */
function sameStep(a: Does, b: Does): boolean {
  if (a.tool !== b.tool) return false
  if (a.tool === 'create_calendar_event') return a.input.start === b.input.start
  if (a.tool === 'create_action') return String(a.input.title).toLowerCase() === String(b.input.title).toLowerCase()
  return inputHash({ t: a.input.table, r: a.input.rows }) === inputHash({ t: b.input.table, r: b.input.rows })
}

const cellOf = (s: Does) => {
  const [change] = (s.input.rows ?? []) as Array<{ id: string; values: Record<string, unknown> }>
  return s.tool === 'write_rows' && change ? `${s.input.table}:${change.id}:${Object.keys(change.values)[0]}` : null
}
/** `past`, newest first, has done this already. A row set to something else since can be set again. Pure. */
export function wasDone(past: readonly Does[], step: Does): boolean {
  const cell = cellOf(step)
  if (!cell) return past.some((p) => sameStep(p, step))
  const last = past.find((p) => cellOf(p) === cell)
  return !!last && sameStep(last, step)
}

/** Keep what a reply promises. What an older reply on the thread promised, and nobody did, goes in time: another device may be sending it now. */
export async function writeSteps(db: SupabaseClient, scope: StepScope, draftHash: string, steps: readonly NewStep[]): Promise<StepRow[]> {
  const { error: cleared } = await db.from('mail_step').delete().eq('user_id', scope.userId).eq('workspace_id', scope.workspaceId).eq('provider_thread_id', scope.threadId).eq('status', 'offered').neq('draft_hash', draftHash).lt('created_at', new Date(Date.now() - 3_600_000).toISOString())
  if (cleared) throw failed(cleared)
  const base = { user_id: scope.userId, workspace_id: scope.workspaceId, provider_thread_id: scope.threadId, draft_hash: draftHash, status: 'offered' }
  const rows = steps.length
    ? steps.map((s, position) => ({ ...base, position, ...s, was: s.was ?? null, input_hash: inputHash(s.input) }))
    : [{ ...base, position: 0, tool: 'none', input: {}, input_hash: inputHash({}) }]
  // Two devices opening it at once: the first one's rows stand.
  const { error } = await db.from('mail_step').upsert(rows, { onConflict: 'user_id,provider_thread_id,draft_hash,position', ignoreDuplicates: true })
  if (error) throw failed(error)
  return (await readSteps(db, scope, draftHash)) ?? []
}

const settle = async (db: SupabaseClient, userId: string, id: string, status: StepStatus, problem: string | null) => {
  const { error } = await db.from('mail_step').update({ status, problem: problem?.slice(0, 300) ?? null, quote: null, settled_at: new Date().toISOString() }).eq('id', id).eq('user_id', userId)
  if (error) console.warn('[mail-step] not settled:', error.message)
}

/** An error that leaves it open whether the change was made. */
const maybeRan = (error: string) => /timed? ?out|abort|network|fetch failed|socket|ECONN|terminated|\b50\d\b/i.test(error)
const SIGN_IN = /sign in|reconnect|unauthori[sz]ed|invalid_grant|\b401\b|token|no calendar/i

/** Why it didn't work, in words for the person. */
const problemWords = (tool: StepTool, error: string) => {
  if (SIGN_IN.test(error) && tool === 'create_calendar_event') return 'Your calendar needs you to sign in again.'
  return tool === 'create_calendar_event' ? 'Your calendar didn’t take it.' : tool === 'write_rows' ? 'The table didn’t take the change.' : 'The task wasn’t added.'
}

export interface RunDeps {
  /** A row's value now, as text (null: it can't be read). */
  cell?: typeof cellNow
  hold?: typeof createToolApproval
  approve?: typeof approveToolCall
}

/**
 * The email about to go is the one these steps were ticked under: it still
 * says each of them, and everyone invited is on it. Asked before it is sent.
 * True when that can't be read: the page asked the same before the press.
 */
export async function stepsFit(db: SupabaseClient, scope: StepScope, ids: readonly string[], email: { words: string; recipients: readonly string[] }): Promise<boolean> {
  if (!ids.length || !mailLanesOn()) return true
  const { data, error } = await mine(db, scope).in('id', [...ids]).eq('status', 'offered')
  if (error) return true
  return ((data ?? []) as StepRow[]).every((r) => stillSays(email.words, r.quote) && stillInvites(stepForPage(r).invites, email.recipients))
}

/**
 * Take the steps ticked when Send was pressed, once the email has gone, or one
 * tried again: only one in a state of `from`. `rows` are to be run
 * (finishSteps); `steps` is every one asked for that is known, as it stands.
 * Never throws.
 */
export async function claimSteps(db: SupabaseClient, scope: StepScope, ids: readonly string[], from: readonly StepStatus[] = ['offered']): Promise<{ rows: StepRow[]; steps: MailStep[] }> {
  if (!ids.length || !mailLanesOn()) return { rows: [], steps: [] }
  try {
    const { data, error } = await db
      .from('mail_step')
      .update({ status: 'running', settled_at: new Date().toISOString(), problem: null })
      .in('id', [...ids])
      .eq('user_id', scope.userId)
      .eq('workspace_id', scope.workspaceId)
      .eq('provider_thread_id', scope.threadId)
      .in('status', [...from])
      .select(COLUMNS)
    if (error) throw failed(error)
    const rows = ids.flatMap((id) => ((data ?? []) as StepRow[]).filter((r) => r.id === id))
    // One another device took: how it stands there.
    const { data: rest } = rows.length < ids.length ? await mine(db, scope).in('id', ids.filter((id) => !rows.some((r) => r.id === id))) : { data: [] }
    return { rows, steps: [...rows, ...((rest ?? []) as StepRow[])].map((r) => ({ ...stepForPage(r), quote: null })) }
  } catch (err) {
    console.warn('[mail-step] not taken:', err instanceof Error ? err.message : err)
    return { rows: [], steps: [] }
  }
}

/** Do the steps that were taken, one after the other. Never throws: the email has gone, whatever happens here. */
export async function finishSteps(db: SupabaseClient, scope: StepScope, rows: readonly StepRow[], deps: RunDeps = {}): Promise<MailStep[]> {
  const out: MailStep[] = []
  for (const row of rows) {
    let result: { status: StepStatus; problem: string | null } = { status: 'unknown', problem: UNKNOWN_WORDS }
    try {
      result = await runOne(db, scope, row, deps)
    } catch (err) {
      console.warn('[mail-step] not run:', err instanceof Error ? err.message : err)
    }
    await settle(db, scope.userId, row.id, result.status, result.problem).catch(() => {})
    out.push({ ...stepForPage(row), ...result, quote: null })
  }
  return out
}

/** After a send: what the thread's replies offered and nobody took is done with. Never throws. */
export async function dropOffered(db: SupabaseClient, scope: StepScope): Promise<void> {
  if (!mailLanesOn()) return
  const { error } = await db.from('mail_step').delete().eq('user_id', scope.userId).eq('workspace_id', scope.workspaceId).eq('provider_thread_id', scope.threadId).eq('status', 'offered')
  if (error && !isPre753Error(error)) console.warn('[mail-step] not cleared:', error.message)
}

/** Steps nobody took for a week, thrown away with the words they quote. Never throws. */
export async function dropOldSteps(db: SupabaseClient, nowMs = Date.now()): Promise<void> {
  const { error } = await db.from('mail_step').delete().eq('status', 'offered').lt('created_at', new Date(nowMs - OFFERED_MS).toISOString())
  if (error && !isPre753Error(error)) console.warn('[mail-step] old rows not cleared:', error.message)
}

async function cellNow(db: SupabaseClient, workspaceId: string, input: Record<string, unknown>): Promise<string | null> {
  const table = String(input.table)
  const [change] = input.rows as Array<{ id: string; values: Record<string, unknown> }>
  const [columns, { rows }] = await Promise.all([listColumns(db, workspaceId, table), listRows(db, workspaceId, table, { ids: [change.id] })])
  const column = columns.find((c) => c.label === Object.keys(change.values)[0])
  return column && rows[0] ? cellText(rows[0].custom_fields[column.key], column.field_type as Parameters<typeof cellText>[1]).slice(0, 200) : null
}

async function runOne(db: SupabaseClient, scope: StepScope, row: StepRow, deps: RunDeps): Promise<{ status: StepStatus; problem: string | null }> {
  const tool = row.tool as StepTool
  const no = (problem: string) => ({ status: 'failed' as const, problem })
  if (!STEP_TOOLS.includes(tool) || inputHash(row.input) !== row.input_hash) return no('This step changed since it was shown, so it wasn’t done.')
  const start = tool === 'create_calendar_event' ? Date.parse(String(row.input.start)) : NaN
  if (start <= Date.now()) return no('That time has passed.')
  if (tool === 'write_rows' && row.was !== null) {
    const now = await (deps.cell ?? cellNow)(db, scope.workspaceId, row.input)
    if (now === null) return no('That row is no longer there.')
    if (now !== row.was) return no(`Someone changed it to ${now || 'nothing'} since, so it was left alone.`)
  }
  const held = await (deps.hold ?? createToolApproval)(db, {
    door: 'chat',
    userId: scope.userId,
    workspaceId: scope.workspaceId,
    toolName: tool,
    sideEffect: tool === 'create_calendar_event' ? 'external-write' : 'internal-write',
    input: row.input,
    reason: 'mail_step',
    card: { title: row.title, why: row.detail },
    // The invitation is what was ticked, and the step's id keeps a second try from booking twice.
    context: { mailStep: { id: row.id } },
    // Send was the approval: nothing to ask in the home thread.
    announce: false,
  } as Parameters<typeof createToolApproval>[1])
  if (!held.ok) return no(held.code === 'TOO_MANY_PENDING' ? 'You have too many approvals waiting. Answer some of them in your chat first.' : problemWords(tool, ''))
  const outcome = await (deps.approve ?? approveToolCall)(db, { callerClass: callerClassOf({ kind: 'app_session' }), userId: scope.userId }, { workspace_id: scope.workspaceId, payload: { approval_id: held.approvalId } })
  // The held call's own card was this Send: it settles with it.
  await db.from('attention_item').update({ status: outcome.ok && outcome.success ? 'accepted' : 'dismissed', resolved_at: new Date().toISOString() }).eq('id', held.cardId).eq('workspace_id', scope.workspaceId).eq('status', 'pending')
  if (!outcome.ok) return no(problemWords(tool, ''))
  if (outcome.success) return { status: 'done', problem: null }
  const error = String((outcome.result as { error?: unknown } | null)?.error ?? '')
  return maybeRan(error) ? { status: 'unknown', problem: UNKNOWN_WORDS } : no(problemWords(tool, error))
}

/** The person leaves a step that didn't work. */
export async function leaveStep(db: SupabaseClient, scope: StepScope, id: string): Promise<void> {
  const { error } = await db.from('mail_step').update({ status: 'left' }).eq('id', id).eq('user_id', scope.userId).eq('workspace_id', scope.workspaceId).in('status', ['failed', 'unknown', 'running'])
  if (error) throw failed(error)
}
