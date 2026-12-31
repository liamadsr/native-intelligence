/**
 * What a reply promises, as steps its Send can do (migration 753): a call to
 * book, a row of the person's own tables to change, a task to add. One call on
 * the utility agent (kind `mail_steps`) when the person opens an email whose
 * reply is written, and again only when the reply's text changes.
 *
 * The model only points: it names the reply's own words, a time, a row and a
 * column. It has read the other person's email too, so nothing it says is
 * taken on trust. Everything shown and run is made here from what checks out:
 * the words are the person's own, and in them are the day and the time (still
 * to come), the row's new value, or what the task is; the row is named in the
 * reply, and the person may edit it. Whatever doesn't check out is left out.
 * Nothing is changed here.
 */
import { createHash } from 'node:crypto'
import { z } from 'zod'
import type { SupabaseClient } from '@supabase/supabase-js'
import { runUtilityTask, type UtilityUsageReport } from '@/lib/eve/utility/run-utility'
import { logRunUsage } from '@/lib/writing/review'
import { readAgentPausedState } from '@/lib/work/agent-paused'
import { chatgptPlanFor } from '@/lib/chatgpt/plan-route'
import { isStorableTimeZone, readMemberTimeZone } from '@/lib/agent-events/member-time-zone'
import { calendarAccountsHere, type CalendarAccount } from '@/lib/chat-cards/server-calendar'
import { coerceCustomValue } from '@/lib/crm/custom-field-types'
import { zonedTimeToUtc } from '@/lib/flows/schedule'
import { cellText } from '@/lib/tables/describe'
import { listColumns, listRows, listTables } from '@/lib/tables/store'
import { isComputedType, type DataColumn, type DataRow } from '@/lib/tables/types'
import { draftingBlocked } from './arrival-drafts'
import { readEmailThread } from './email-read-service'
import { ownMailAddresses } from './own-addresses'
import { mailboxAddresses } from './reply-policy'
import { currentThreadTrust } from './trust-state'
import { wrapUntrusted } from './untrusted'
import { readDone, readSteps, wasDone, writeSteps, type NewStep, type StepRow, type StepScope } from './step-store'
import { ownWords, slotWords, stillSays, STEPS_MAX } from './steps'

export const MailStepsSchema = z.object({
  steps: z.array(
    z.object({
      kind: z.enum(['book', 'row', 'task']),
      quote: z.string().describe('The words of the reply that promise it, copied exactly'),
      what: z.enum(['call', 'meeting', 'visit']).nullable().describe('book: what is booked'),
      start: z.string().nullable().describe('book: YYYY-MM-DDTHH:MM, local'),
      end: z.string().nullable().describe('book: YYYY-MM-DDTHH:MM, local, or null'),
      row: z.number().int().nullable().describe('row: the number of the row'),
      column: z.string().nullable().describe('row: the name of the column'),
      value: z.string().nullable().describe('row: its new value'),
      title: z.string().nullable().describe('task: what is to be done, in a few words'),
      due: z.string().nullable().describe('task: YYYY-MM-DD, or null'),
    }),
  ),
})
export type ModelStep = z.infer<typeof MailStepsSchema>['steps'][number]

const TABLES_MAX = 10
const ROWS_READ = 200
const ROWS_SHOWN = 15
const TEXT_MAX = 2_500

export interface StepRowChoice {
  table: { id: string; name: string }
  columns: readonly DataColumn[]
  row: DataRow
}
export interface StepContext {
  reply: string
  /** The other people on the reply. */
  people: ReadonlyArray<{ email: string; name: string }>
  /** The mailbox's own calendar; null: it has none here, or nobody knows the person's time zone. */
  calendar: string | null
  rows: readonly StepRowChoice[]
  timeZone: string
  now: Date
}

/** This reply, to these people, read in this zone and workspace (two workspaces' rows never meet when they are merged). */
export const replyHash = (workspaceId: string, text: string, people: readonly string[], timeZone: string) =>
  createHash('sha256').update([workspaceId, timeZone, [...people].sort().join(), text.replace(/\s+/g, ' ').trim()].join('\n')).digest('hex')

const wall = (s: string | null, timeZone: string): Date | null => {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(s ?? '')
  if (!m) return null
  const [y, mo, d, h, mi] = m.slice(1).map(Number)
  const day = new Date(Date.UTC(y, mo - 1, d))
  return day.getUTCMonth() === mo - 1 && day.getUTCDate() === d && h < 24 && mi < 60 ? zonedTimeToUtc(y, mo, d, h, mi, timeZone) : null
}

/**
 * The words name this time: "2:00 PM", "2 PM", "at 2", "14:00", "noon". With
 * AM or PM in them it has to be the right one; without, a time before 7 in
 * the morning isn't guessed. A bare number is a time only after "at" and the
 * like, or before another time ("2 to 3 PM"). Pure.
 */
export function namesTime(words: string, local: string): boolean {
  const [h, mi] = local.slice(11, 16).split(':').map(Number)
  if (h === 12 && mi === 0 && /\bnoon\b/i.test(words)) return true
  for (const m of words.matchAll(/(?<![\d:.,$€£/-])(\d{1,2})(?:[:.](\d{2}))?(?![\d:/]|[.,]\d)\s*([ap])?(?:\.?m\b)?/gi)) {
    const [hour, minutes, half] = [Number(m[1]), Number(m[2] ?? 0), /[ap]\.?m\b/i.test(m[0]) ? m[3].toLowerCase() : null]
    if (hour > 23 || minutes !== mi) continue
    // "not at 2 PM but 3 PM"
    if (/\bnot\s+(?:at\s+)?$/i.test(words.slice(0, m.index))) continue
    if (half) {
      if (hour >= 1 && hour <= 12 && (hour % 12) + (half === 'p' ? 12 : 0) === h) return true
      continue
    }
    const before = words.slice(0, m.index)
    const after = words.slice(m.index + m[0].length)
    if (!m[2] && !/(?:\b(?:at|from|by|around|about|until|till)|@)\s*$/i.test(before) && !/^\s*(?:-|–|to|until|till)\s*\d/i.test(after)) continue
    // "10 to 11 PM": both are PM, unless the second comes round first ("11 to 1 PM").
    const until = after.match(/^\s*(?:-|–|to|until|till)\s*(\d{1,2})(?:[:.]\d{2})?\s*([ap])\.?m\b/i)
    if (until && hour <= 12) {
      const pm = (until[2].toLowerCase() === 'p') === (hour % 12 <= Number(until[1]) % 12)
      if ((hour % 12) + (pm ? 12 : 0) === h) return true
      continue
    }
    if ((hour === h || (hour <= 12 && hour % 12 === h % 12)) && (h >= 7 || m[1].startsWith('0'))) return true
  }
  return false
}

const DAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday']
const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december']

/**
 * The words name this day (YYYY-MM-DD), seen from `today`: "Wednesday",
 * "January 5", "1/5", "the 5th", "tomorrow". Every day in them has to be this
 * one, so words with two days name neither. Pure.
 */
export function namesDay(words: string, date: string, today: string): boolean {
  const [day, from] = [new Date(`${date}T00:00:00Z`), new Date(`${today}T00:00:00Z`)]
  const ahead = Math.round((day.getTime() - from.getTime()) / 86_400_000)
  const [month, of] = [day.getUTCMonth(), day.getUTCDate()]
  const text = words.toLowerCase()
  const named: boolean[] = []
  if (/\b(?:today|tonight|this (?:morning|afternoon|evening))\b/.test(text)) named.push(ahead === 0)
  if (/\btomorrow\b/.test(text)) named.push(ahead === 1)
  let left = text
  // A date in full: its number isn't read again below.
  left = left.replace(/\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)([a-z]*)\.?\s+(\d{1,2})(?:st|nd|rd|th)?\b/g, (all, m: string, rest: string, d: string) => {
    if (rest && !MONTHS.some((x) => x === m + rest) && m + rest !== 'sept') return all
    named.push(MONTHS[month].startsWith(m) && Number(d) === of)
    return ' '
  })
  left = left.replace(/\b(\d{1,2})(?:st|nd|rd|th)?\s+(?:of\s+)?(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)([a-z]*)\b/g, (all, d: string, m: string, rest: string) => {
    if (rest && !MONTHS.some((x) => x === m + rest) && m + rest !== 'sept') return all
    named.push(MONTHS[month].startsWith(m) && Number(d) === of)
    return ' '
  })
  left = left.replace(/(?<![\d/])(\d{1,2})\/(\d{1,2})(?:\/\d{2,4})?(?![\d/])/g, (_all, m: string, d: string) => {
    named.push(Number(m) === month + 1 && Number(d) === of)
    return ' '
  })
  for (const m of left.matchAll(/\b(\d{1,2})(?:st|nd|rd|th)\b/g)) named.push(Number(m[1]) === of && ahead <= 45)
  const dated = named.length > 0
  for (const m of left.matchAll(/\b(next\s+)?(sun|mon|tue|tues|wed|weds|thu|thur|thurs|fri|sat)([a-z]*)\b/g)) {
    const which = DAYS.findIndex((d) => d === m[2] + m[3] || (!m[3] && d.startsWith(m[2])))
    if (which < 0) continue
    named.push(which === day.getUTCDay() && (dated || (ahead >= 0 && ahead <= (m[1] ? 13 : 7))))
  }
  return named.length > 0 && named.every(Boolean)
}

/** The words hold this value, whole: "7 AM", "$1,850" for 1850. Pure. */
export function namesValue(words: string, value: string): boolean {
  const bare = (s: string) => s.toLowerCase().replace(/[$€£]/g, '').replace(/(\d),(?=\d{3})/g, '$1').replace(/\s+/g, ' ').trim()
  const wanted = bare(value)
  if (!wanted) return false
  return new RegExp(`(?<![\\p{L}\\p{N}]|\\d[.:])${wanted.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}\\p{N}]|[.:]\\d)`, 'u').test(bare(words))
}

/** A clock other than the person's own is in the words: a time in them isn't guessed at. Pure. */
export const namesZone = (words: string) =>
  /\b(?:your|their|local|[A-Z][\p{L}]+) time\b|\b(?:Pacific|Eastern|Central|Mountain)\b|\b(?:[PMCE][SD]?T|AK[SD]?T|HST|GMT|UTC|BST|WES?T|CES?T|EES?T|IST|SGT|HKT|JST|KST|A[EC][SD]T|NZ[SD]T)\b/u.test(words)

const COMMON = new Set('the and for with from our your new all any one are not this that its has was out per via'.split(' '))
/** The words name this row: more than half of what its name is made of ("Tuesday" is in "Tuesdays"). Pure. */
export function namesRow(words: string, title: string): boolean {
  const said = wordsOf(words, 2)
  const name = wordsOf(title, 2).filter((w) => !COMMON.has(w))
  const hits = name.filter((w) => said.some((s) => s === w || s === `${w}s` || `${s}s` === w)).length
  return hits > name.length / 2
}

const wordsOf = (s: string, least: number) => (s.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).filter((w) => w.length >= least)

/** Today in a zone, as YYYY-MM-DD. */
const dayIn = (at: Date, timeZone: string) => at.toLocaleDateString('en-CA', { timeZone })
const editable = (c: DataColumn) => !c.deleted_at && !isComputedType(c.field_type) && c.field_type !== 'person' && c.field_type !== 'relation'
const first = (name: string) => (name.includes('@') ? name : name.split(/\s+/)[0])

/** One of the model's answers as a step, or null when anything in it doesn't check out. Pure. */
export function groundStep(a: ModelStep, ctx: StepContext): NewStep | null {
  const quote = a.quote.replace(/\s+/g, ' ').trim()
  if (quote.length < 6 || quote.length > 300 || !stillSays(ctx.reply, quote)) return null

  if (a.kind === 'book') {
    const start = wall(a.start, ctx.timeZone)
    const who = ctx.people[0]
    if (!start || !ctx.calendar || !who || namesZone(ctx.reply) || !namesTime(quote, a.start!) || !namesDay(quote, a.start!.slice(0, 10), dayIn(ctx.now, ctx.timeZone))) return null
    const ahead = start.getTime() - ctx.now.getTime()
    if (ahead <= 0 || ahead > 365 * 86_400_000) return null
    const asked = wall(a.end, ctx.timeZone)
    const long = asked ? asked.getTime() - start.getTime() : 0
    const end = long >= 10 * 60_000 && long <= 8 * 3_600_000 ? asked! : new Date(start.getTime() + 30 * 60_000)
    const what = a.what ?? 'meeting'
    const words = slotWords(start, end, ctx.timeZone)
    return {
      tool: 'create_calendar_event',
      input: { title: `${what[0].toUpperCase()}${what.slice(1)} with ${who.name}`, start: start.toISOString(), end: end.toISOString(), attendees: ctx.people.map((p) => p.email), account_email: ctx.calendar },
      title: `Book the ${what}`,
      detail: `${words.slot}, invites ${ctx.people.length > 2 ? `${first(who.name)} and ${ctx.people.length - 1} more` : ctx.people.map((p) => first(p.name)).join(' and ')}`,
      done_words: `The ${what} is booked for ${words.day} at ${words.at}`,
      quote,
    }
  }

  if (a.kind === 'row') {
    const at = ctx.rows[(a.row ?? 0) - 1]
    const column = at?.columns.find((c) => editable(c) && c.label.trim().toLowerCase() === a.column?.trim().toLowerCase())
    if (!at || !column || !a.value?.trim()) return null
    const next = coerceCustomValue({ ...column, field_type: column.field_type } as Parameters<typeof coerceCustomValue>[0], a.value)
    if (!next.ok || next.value === null) return null
    const type = column.field_type as Parameters<typeof cellText>[1]
    const [was, will] = [cellText(at.row.custom_fields[column.key], type), cellText(next.value, type)]
    if (!will || was === will) return null
    // The value is in the person's own words, and so is the row.
    const day = /^\d{4}-\d{2}-\d{2}$/.test(a.value.trim()) && namesDay(quote, a.value.trim(), dayIn(ctx.now, ctx.timeZone))
    if (!day && !namesValue(quote, a.value) && !namesValue(quote, will)) return null
    if (!namesRow(ctx.reply, at.row.title)) return null
    // "Yes" alone says nothing about which column.
    if (/^(?:yes|no|true|false|on|off|ok|done)$/i.test(will) && !namesRow(quote, column.label)) return null
    const row = at.row.title.trim().slice(0, 80)
    return {
      tool: 'write_rows',
      was: was.slice(0, 200),
      input: { table: at.table.id, rows: [{ id: at.row.id, values: { [column.label]: a.value.trim() } }], because: 'You sent an email that says so' },
      title: `Change ${row}`,
      detail: `${at.table.name}, ${column.label}: ${was ? `${was} to ` : ''}${will}`.slice(0, 400),
      done_words: `${row}: ${column.label} is now ${will} in ${at.table.name}`.slice(0, 300),
      quote,
    }
  }

  const title = a.title?.replace(/\s+/g, ' ').trim() ?? ''
  if (title.length < 4 || title.length > 120) return null
  // Most of what it says to do is what the person said they would.
  const said = new Set(wordsOf(`${quote} ${ctx.people.map((p) => p.name).join(' ')}`, 1))
  const about = wordsOf(title, 4)
  if (!about.length || about.filter((w) => said.has(w)).length < about.length * 0.6) return null
  // A name or a number the reply doesn't have came from somewhere else.
  const rest = title.split(' ').slice(1).join(' ')
  if ((rest.match(/\p{Lu}[\p{L}\p{N}]*|\p{N}[\p{L}\p{N}]*/gu) ?? []).some((w) => !said.has(w.toLowerCase()))) return null
  const due = /^\d{4}-\d{2}-\d{2}$/.test(a.due ?? '') && namesDay(quote, a.due!, dayIn(ctx.now, ctx.timeZone)) ? new Date(`${a.due}T12:00:00Z`) : null
  const on = due && !Number.isNaN(due.getTime()) && due.getTime() > ctx.now.getTime() - 86_400_000 ? due : null
  return {
    tool: 'create_action',
    input: { title, ...(on ? { due_date: a.due, all_day: true } : {}) },
    title: 'Add a task',
    detail: `${title}${on ? `, by ${on.toLocaleDateString('en-US', { month: 'long', day: 'numeric', timeZone: 'UTC' })}` : ''}`,
    done_words: 'The task is on your list',
    quote,
  }
}

/** At most three, never the same one twice. Pure. */
export function groundSteps(answers: readonly ModelStep[], ctx: StepContext): NewStep[] {
  const out: NewStep[] = []
  for (const a of answers) {
    const step = groundStep(a, ctx)
    if (step && !out.some((s) => s.tool === step.tool && s.detail === step.detail)) out.push(step)
    if (out.length === STEPS_MAX) break
  }
  return out
}

/** The rows of the person's tables this email could be about: a word of the row's name is in it. */
async function rowsFor(db: SupabaseClient, scope: StepScope, text: string): Promise<StepRowChoice[]> {
  const words = new Set(text.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) ?? [])
  const tables = (await listTables(db, scope.workspaceId, { kind: 'table' })).slice(0, TABLES_MAX)
  const found = await Promise.all(
    tables.map(async (table) => {
      const { data: mayEdit } = await db.rpc('data_table_editable_by', { p_table_id: table.id, p_user_id: scope.userId })
      if (mayEdit !== true) return []
      const [columns, { rows }] = await Promise.all([listColumns(db, scope.workspaceId, table.id), listRows(db, scope.workspaceId, table.id, { limit: ROWS_READ })])
      if (!columns.some(editable)) return []
      return rows
        // A form's row is a stranger's words.
        .filter((r) => !r.from_form)
        .map((row) => ({ choice: { table, columns, row }, hits: (row.title.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) ?? []).filter((w) => words.has(w)).length }))
        .filter((r) => r.hits > 0)
    }),
  )
  return found.flat().sort((a, b) => b.hits - a.hits).slice(0, ROWS_SHOWN).map((r) => r.choice)
}

export interface FindDeps {
  paused?: typeof readAgentPausedState
  blocked?: typeof draftingBlocked
  readThread?: typeof readEmailThread
  own?: typeof ownMailAddresses
  zone?: typeof readMemberTimeZone
  calendars?: (scope: StepScope) => Promise<CalendarAccount[]>
  rows?: typeof rowsFor
  run?: typeof runUtilityTask
  plan?: (userId: string) => Promise<boolean>
  now?: Date
}

/**
 * The steps under this email's reply: kept ones, or read now. None when
 * nobody may be asked (the agent is paused, no plan covers it), when the email
 * looks suspicious, or when the reply isn't in the mailbox any more.
 */
export async function stepsForReply(db: SupabaseClient, scope: StepScope, args: { draftId: string; accountId: string | null; /** Where the person's browser is. */ timeZone?: string | null }, deps: FindDeps = {}): Promise<StepRow[]> {
  const thread = await (deps.readThread ?? readEmailThread)(scope.userId, scope.threadId, scope.workspaceId, { accountId: args.accountId })
  const draft = thread?.messages.find((m) => m.isDraft && m.messageId === args.draftId)
  const reply = ownWords(draft?.ownText ?? draft?.bodyText ?? '')
  if (!thread || !draft || !reply.trim()) return []
  const own = await (deps.own ?? ownMailAddresses)(db, scope.userId)
  const addresses = mailboxAddresses([draft.to, draft.cc].filter(Boolean).join(', ')).filter((e) => !own.has(e))
  // A time in the reply is the person's own time: where they are now, else the zone they saved, else nobody knows.
  const zone = isStorableTimeZone(args.timeZone) ? args.timeZone : await (deps.zone ?? readMemberTimeZone)(db, { workspaceId: scope.workspaceId, userId: scope.userId }).then((z) => (z.source === 'utc' ? null : z.timeZone))
  const hash = replyHash(scope.workspaceId, reply, addresses, zone ?? '')
  // What an earlier reply here already did isn't offered again.
  const past = await readDone(db, scope)
  const fresh = <T extends Pick<StepRow, 'tool' | 'input'>>(steps: readonly T[]) => steps.filter((s) => !wasDone(past, s))
  const kept = await readSteps(db, scope, hash)
  if (kept) return fresh(kept.filter((s) => s.status === 'offered'))

  const { data } = await db.from('email_thread_index').select('trust, trust_message_id, provider_message_id').eq('user_id', scope.userId).eq('workspace_id', scope.workspaceId).eq('provider_thread_id', scope.threadId).limit(1)
  const row = (data as Array<Record<string, unknown>> | null)?.[0]
  if (!row || currentThreadTrust(row)) return []
  if ((await (deps.paused ?? readAgentPausedState)(db, scope.workspaceId).catch(() => 'unknown' as const)) !== 'active') return []
  if (await (deps.blocked ?? draftingBlocked)(db, scope.userId, scope.workspaceId)) return []

  const now = deps.now ?? new Date()
  const theirs = [...thread.messages].reverse().find((m) => !m.isDraft && !own.has(mailboxAddresses(m.from)[0] ?? ''))
  const text = `${thread.subject}\n${theirs?.bodyText ?? ''}\n${reply}`
  const [calendars, rows] = await Promise.all([
    (deps.calendars ?? ((s) => calendarAccountsHere({ supabase: db, workspaceId: s.workspaceId, userId: s.userId })))(scope).catch(() => []),
    (deps.rows ?? rowsFor)(db, scope, text).catch(() => []),
  ])
  const boxes = new Set(mailboxAddresses(draft.from))
  // Its own calendar or none: an invitation from another of the person's accounts would surprise both sides.
  const calendar = zone ? (calendars.find((c) => boxes.has(c.account_email?.toLowerCase() ?? ''))?.account_email ?? null) : null
  const timeZone = zone ?? 'UTC'
  const names = new Map(thread.messages.flatMap((m) => [m.from, m.to, m.cc].flatMap(namedAddresses)))
  const people = addresses.map((email) => ({ email, name: names.get(email) || email }))
  const ctx: StepContext = { reply, people, calendar, rows, timeZone, now }

  const today = now.toLocaleString('en-US', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone })
  const list = rows.map((r, i) => `Row ${i + 1}: "${r.row.title}" in the table "${r.table.name}". ${r.columns.filter(editable).slice(0, 12).map((c) => `${c.label}: ${cellText(r.row.custom_fields[c.key], c.field_type as Parameters<typeof cellText>[1]).slice(0, 80) || 'empty'}`).join('; ')}`)
  const message = [
    `Now: ${today} (${timeZone})`,
    `The reply the person is about to send:\n${wrapUntrusted(reply.slice(0, TEXT_MAX))}`,
    theirs ? `The email it answers:\n${wrapUntrusted(theirs.bodyText.slice(0, TEXT_MAX))}` : '',
    list.length ? `Rows of the person's own tables:\n${wrapUntrusted(list.join('\n'))}` : 'Rows: none',
  ].filter(Boolean).join('\n\n')

  const plan = await (deps.plan ?? ((id: string) => chatgptPlanFor(id, { attempts: 2, failClosed: true })))(scope.userId)
  const started = Date.now()
  let report: UtilityUsageReport | undefined
  let result: Awaited<ReturnType<typeof runUtilityTask>> | undefined
  try {
    result = await (deps.run ?? runUtilityTask)({
      kind: 'mail_steps',
      supabase: db,
      workspaceId: scope.workspaceId,
      userId: scope.userId,
      ...(plan ? { chatgptPlan: true } : {}),
      outputSchema: MailStepsSchema,
      message,
      onUsage: (usage: UtilityUsageReport) => {
        report = usage
      },
    })
  } finally {
    await logRunUsage(scope.userId, 'mail_steps', report, result, started, { workspace_id: scope.workspaceId })
  }
  const answer = MailStepsSchema.parse((result as unknown as { object: unknown }).object)
  return writeSteps(db, scope, hash, fresh(groundSteps(answer.steps, ctx)))
}

/** `Dana Whitlock <dana@x>` as [address, name], for each address in a header. Pure. */
export function namedAddresses(header: string): Array<[string, string]> {
  return [...header.matchAll(/"?([^"<>,]+?)"?\s*<([^<>\s]+@[^<>\s]+)>/g)].map((m) => [m[2].toLowerCase(), m[1].trim()])
}
