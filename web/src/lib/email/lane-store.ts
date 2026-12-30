/**
 * Mail's lanes, read and kept (migration 751): the person's lanes and
 * settings, who counts as a teammate or a customer, and the inbox sorted.
 * Service role: every read and write names its owner. Without 751, mail is
 * sorted by who sent it and nothing the person changes is kept.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { isMissingColumnError } from '@/lib/mcp-client/public-row'
import { listMemberEmails } from '@/lib/workspace-member-emails'
import { companyDomainFromEmail, normalizeDomain } from '@/lib/crm/domains'
import { archivedHereSinceNewest } from './local-archive'
import { heldThreadsFor } from './held-threads'
import { ownMailAddresses } from './own-addresses'
import { readReturns, returnKey } from './return-store'
import { returnState, type ReturnKind } from './returns'
import { labelsOf, type MailLabel } from './mail-labels'
import {
  MAIL_SETTINGS_DEFAULT, currentAsk, domainOf, homeLane, laneOf, lanesOf, otherGroup,
  type Lane, type LanePeople, type LaneRow, type LaneThread, type MailSettings, type OtherGroup,
} from './lanes'

type Failure = { code?: string | null; message?: string | null } | null | undefined

/** A read or write that failed because migration 751 isn't applied yet. */
export function isPre751Error(error: Failure): boolean {
  if (!error) return false
  const message = error.message ?? ''
  if (['lane', 'ask'].some((c) => isMissingColumnError(error, c))) return true
  return (error.code === 'PGRST205' || error.code === '42P01') && /mail_lane|mail_setting/.test(message)
}

const failed = (what: string, error: NonNullable<Failure>) => Object.assign(new Error(`${what}: ${error.message}`), { code: error.code })

export const LANE_COLUMNS = 'id, kind, name, rule, people, domains, position'

/** The person's lanes. Before 751: none. Throws on any other failed read. */
export async function readLaneRows(db: SupabaseClient, userId: string): Promise<LaneRow[]> {
  const { data, error } = await db.from('mail_lane').select(LANE_COLUMNS).eq('user_id', userId).order('position')
  if (error) {
    if (isPre751Error(error)) return []
    throw failed('lanes read failed', error)
  }
  return (data ?? []) as LaneRow[]
}

/** The person's Mail settings, or the defaults. `strict` throws when they can't be read, for what acts on them unattended. */
export async function readMailSettings(db: SupabaseClient, userId: string, { strict = false } = {}): Promise<MailSettings> {
  const { data, error } = await db.from('mail_setting').select('tidy, junk, followup_days').eq('user_id', userId).maybeSingle()
  if (error && !isPre751Error(error)) {
    if (strict) throw failed('settings read failed', error)
    console.warn('[mail-lanes] settings not read:', error.message)
  }
  return data ? { ...MAIL_SETTINGS_DEFAULT, ...(data as MailSettings) } : MAIL_SETTINGS_DEFAULT
}

export async function writeMailSettings(db: SupabaseClient, userId: string, patch: Partial<MailSettings>): Promise<MailSettings> {
  const { error } = await db.from('mail_setting').upsert({ user_id: userId, ...patch, updated_at: new Date().toISOString() }, { onConflict: 'user_id' })
  if (error) throw failed('settings write failed', error)
  return readMailSettings(db, userId)
}

/** Ids of a long list go in the address of the request: a few dozen at a time. */
const CHUNK = 60
async function inChunks<T>(values: readonly string[], read: (slice: string[]) => PromiseLike<{ data: unknown; error: Failure }>): Promise<T[]> {
  const slices: string[][] = []
  for (let i = 0; i < values.length; i += CHUNK) slices.push(values.slice(i, i + CHUNK))
  const answers = await Promise.all(slices.map(read))
  return answers.flatMap((a) => {
    if (a.error) console.warn('[mail-lanes] people not read:', a.error.message)
    return (a.error ? [] : ((a.data as T[] | null) ?? []))
  })
}

/** Which of these senders are teammates, or at a company in Contacts. A failed read knows nobody. */
export async function readLanePeople(db: SupabaseClient, workspaceId: string, senders: Iterable<string | null>): Promise<LanePeople> {
  const emails = [...new Set([...senders].map((s) => s?.trim().toLowerCase()).filter((s): s is string => !!s))]
  const domains = [...new Set(emails.map((e) => companyDomainFromEmail(e)).filter((d): d is string => !!d))]
  const [members, companies, contacts] = await Promise.all([
    listMemberEmails(workspaceId),
    inChunks<{ domain: string | null }>(domains, (slice) =>
      db.from('company').select('domain').eq('workspace_id', workspaceId).not('is_workspace_company', 'is', true).in('domain', slice)),
    inChunks<{ email: string | null }>(emails, (slice) =>
      db.from('contact').select('email').eq('workspace_id', workspaceId).is('merged_into_contact_id', null).not('company_id', 'is', null).in('email', slice)),
  ])
  return {
    teamEmails: new Set(members.map((m) => m.email)),
    teamDomains: new Set(members.map((m) => companyDomainFromEmail(m.email)).filter((d): d is string => !!d)),
    customerEmails: new Set(contacts.map((c) => c.email?.trim().toLowerCase()).filter((e): e is string => !!e)),
    customerDomains: new Set(companies.map((c) => normalizeDomain(c.domain)).filter((d): d is string => !!d)),
  }
}

// ── The inbox, sorted ──────────────────────────────────────

/** The newest mail one read sorts. */
export const LANE_THREADS_MAX = 500

const BASE = [
  'id', 'provider', 'provider_thread_id', 'provider_message_id', 'account_id', 'folder', 'from_email', 'is_unread', 'is_starred', 'has_attachments',
  'needs_reply', 'message_count', 'last_message_at', 'participant_emails', 'auto_classified', 'trust', 'trust_message_id', 'connected_account:account_id(id, account_email, display_name, color)',
  // What the views bar filters and groups by.
  'created_at', 'linked_contact_id', 'linked_capture_id', 'linked_project_id', 'labels:email_thread_label(label:label(id, name, color))',
]
/** Columns a migration may not have added yet, with the word its error names. */
const LATER: ReadonlyArray<{ word: string; columns: string[] }> = [
  { word: 'local_archived', columns: ['local_archived_at'] },
  { word: 'important_', columns: ['important_reason', 'important_at'] },
  { word: 'lane', columns: ['lane', 'lane_by', 'ask', 'ask_message_id'] },
]

export type LaneIndexRow = LaneThread & {
  id: string
  provider_thread_id: string
  provider_message_id: string | null
  account_id: string | null
  folder: string | null
  last_message_at: string | null
  ask?: string | null
  ask_message_id?: string | null
  local_archived_at?: string | null
  participant_emails?: string[] | null
  labels?: unknown
  created_at?: string | null
  linked_contact_id?: string | null
  linked_capture_id?: string | null
  linked_project_id?: string | null
}

/** Reads index rows with every column the database has: a missing one is left out and the read goes on. */
export async function readLaneThreads(run: (columns: string) => PromiseLike<{ data: unknown; error: Failure }>): Promise<LaneIndexRow[]> {
  let later = [...LATER]
  for (;;) {
    const { data, error } = await run([...BASE, ...later.flatMap((l) => l.columns)].join(', '))
    if (!error) return (data ?? []) as LaneIndexRow[]
    const missing = later.find((l) => isMissingColumnError(error, l.word) || l.columns.some((c) => isMissingColumnError(error, c)))
    if (!missing) throw failed('mail read failed', error)
    later = later.filter((l) => l !== missing)
  }
}

/** An email as the page lists it. */
export type SortedThread = Omit<LaneIndexRow, 'lane' | 'lane_by' | 'ask' | 'ask_message_id' | 'local_archived_at' | 'participant_emails' | 'labels'> & {
  lane: string
  /** In Needs you, or put off: the lane of who it is with. */
  home?: string
  labels?: MailLabel[]
  group: OtherGroup | null
  ask: string | null
  held?: boolean
  held_subject?: string | null
  /** The morning tidy archived it, and this is the batch to undo. */
  tidied?: string
  /** The person wrote last: who they wrote to. */
  to?: { name: string | null; email: string }
  /** It comes back (returns.ts): when, why, and whether it is back now. */
  back?: { kind: ReturnKind; until: string; now: boolean }
}

export interface SortedMail {
  lanes: Array<Lane & { count: number }>
  threads: SortedThread[]
  /** When the morning tidy ran, while it can be undone. */
  tidied_at: string | null
  /** There is older mail in the inbox than this read sorted. */
  more: boolean
  /** Emails in Needs you the app hasn't read for their line yet. */
  unread_asks: number
}

/** Junk is listed this long, as Gmail and Outlook keep it. */
const JUNK_DAYS = 30
const JUNK_MAX = 50

/** Where an email waits until it comes back: out of every lane, in the Snoozed list. */
export const SNOOZED = 'snoozed'

/** The names Contacts has for these addresses. */
export async function contactNames(db: SupabaseClient, workspaceId: string, emails: Iterable<string | null>): Promise<Map<string, string>> {
  const asked = [...new Set([...emails].map((e) => e?.trim().toLowerCase()).filter((e): e is string => !!e))]
  const rows = await inChunks<{ email: string | null; full_name: string | null }>(asked, (slice) =>
    db.from('contact').select('email, full_name').eq('workspace_id', workspaceId).is('merged_into_contact_id', null).in('email', slice))
  return new Map(rows.flatMap((r) => (r.email && r.full_name ? [[r.email.toLowerCase(), r.full_name] as const] : [])))
}

/** What the last morning tidy archived, for a day, unless it was undone. */
async function lastTidy(db: SupabaseClient, scope: { userId: string; workspaceId: string }, nowMs: number): Promise<{ id: string; at: string; threadIds: string[] } | null> {
  const { data, error } = await db
    .from('email_auto_archive')
    .select('id, archived_ids, updated_at')
    .eq('user_id', scope.userId)
    .eq('workspace_id', scope.workspaceId)
    .eq('status', 'done')
    .is('undone_at', null)
    .gt('updated_at', new Date(nowMs - 86_400_000).toISOString())
    .order('updated_at', { ascending: false })
    .limit(1)
  const row = error ? null : (data as Array<{ id: string; archived_ids: string[] | null; updated_at: string }> | null)?.[0]
  return row?.archived_ids?.length ? { id: row.id, at: row.updated_at, threadIds: row.archived_ids } : null
}

/** The person's inbox in this workspace, each email in its lane, newest first. */
export async function readSortedMail(
  db: SupabaseClient,
  scope: { userId: string; workspaceId: string; accountIds: readonly string[] },
  nowMs = Date.now(),
  /** The person's own client, for names: a teammate's private contact stays theirs. */
  asPerson: SupabaseClient = db,
): Promise<SortedMail> {
  const mail = (columns: string) =>
    db.from('email_thread_index').select(columns).eq('user_id', scope.userId).eq('workspace_id', scope.workspaceId).in('account_id', [...scope.accountIds])
  const [rows, held, inbox, tidy, returns, own] = await Promise.all([
    readLaneRows(db, scope.userId),
    heldThreadsFor(db, { userId: scope.userId, workspaceId: scope.workspaceId }),
    scope.accountIds.length
      ? readLaneThreads((columns) => mail(columns).eq('folder', 'inbox').order('last_message_at', { ascending: false, nullsFirst: false }).limit(LANE_THREADS_MAX + 1))
      : Promise.resolve([]),
    lastTidy(db, scope, nowMs),
    readReturns(db, scope.userId),
    ownMailAddresses(db, scope.userId),
  ])
  const tidied: LaneIndexRow[] = []
  if (tidy && scope.accountIds.length) {
    for (let i = 0; i < tidy.threadIds.length; i += 25) {
      const slice = tidy.threadIds.slice(i, i + 25)
      tidied.push(...(await readLaneThreads((columns) => mail(columns).eq('folder', 'archive').in('provider_thread_id', slice))))
    }
  }
  // What looked like phishing and went to Spam: listed, so the person can bring it back.
  const junk = scope.accountIds.length
    ? await readLaneThreads((columns) =>
        mail(columns).eq('folder', 'spam').eq('trust', 'suspicious').gt('last_message_at', new Date(nowMs - JUNK_DAYS * 86_400_000).toISOString()).order('last_message_at', { ascending: false }).limit(JUNK_MAX))
    : []
  const more = inbox.length > LANE_THREADS_MAX
  const listed = inbox.slice(0, LANE_THREADS_MAX).filter((t) => !archivedHereSinceNewest(t))
  const holds = new Map(held.map((h) => [`${h.account_id ?? ''}:${h.provider_thread_id}`, h]))
  // What comes back is listed wherever it was put since: a follow-up's email is usually archived.
  const here = new Set(listed.map(returnKey))
  const away = [...returns.values()].filter((r) => !here.has(returnKey(r)) && scope.accountIds.includes(r.account_id))
  for (let i = 0; i < away.length; i += 25) {
    const slice = away.slice(i, i + 25)
    const found = await readLaneThreads((columns) => mail(columns).not('folder', 'in', '(trash,spam)').in('provider_thread_id', slice.map((r) => r.provider_thread_id)))
    listed.push(...found.filter((t) => returns.has(returnKey(t)) && !here.has(returnKey(t))))
  }
  const comes = new Map(
    listed.flatMap((t) => {
      const r = returns.get(returnKey(t))
      const state = r ? returnState(r, t, own, nowMs) : 'over'
      return r && state !== 'over' ? [[returnKey(t), { kind: r.kind, until: r.until, now: state === 'back' }] as const] : []
    }),
  )
  // An email the person answered last is still about who they wrote to.
  const isOwn = (email: string | null | undefined) => own.has(email?.trim().toLowerCase() ?? '')
  const otherOf = (t: LaneIndexRow) => (isOwn(t.from_email) ? ((t.participant_emails ?? []).find((e) => e && !isOwn(e)) ?? null) : null)
  const people = await readLanePeople(db, scope.workspaceId, listed.map((t) => otherOf(t) ?? t.from_email))
  const names = await contactNames(asPerson, scope.workspaceId, listed.map(otherOf))

  const lanes = lanesOf(rows)
  const counts = new Map<string, number>()
  let unreadAsks = 0
  const sorted = (t: LaneIndexRow, batch?: string): SortedThread | null => {
    const spam = t.folder === 'spam'
    const back = batch || spam ? undefined : comes.get(returnKey(t))
    const inboxed = here.has(returnKey(t))
    // Nothing more to say about an email that isn't in the inbox.
    if (!batch && !back && !inboxed && !spam) return null
    const other = otherOf(t)
    // Asked for longer: what was written for it waits too.
    const waits = !!back && !back.now && back.kind === 'follow_up'
    const hold = batch || waits ? undefined : holds.get(`${t.account_id ?? ''}:${t.provider_thread_id}`)
    // Tidied mail is done: it is only ever listed under Everything else.
    const lane = batch || spam ? 'other'
      : back?.now ? 'needs'
      : back && (back.kind === 'snooze' || !inboxed) ? SNOOZED
      : laneOf({ ...t, from_email: other ?? t.from_email, held: !!hold }, rows, people, nowMs)
    counts.set(lane, (counts.get(lane) ?? 0) + 1)
    if ((lane === 'needs' || back?.kind === 'follow_up') && t.ask_message_id !== undefined && t.ask_message_id !== t.provider_message_id) unreadAsks += 1
    const { lane: _lane, lane_by: _by, ask: _ask, ask_message_id: _about, local_archived_at: _mark, participant_emails: _all, labels, ...row } = t
    const home = lane === 'needs' || lane === SNOOZED ? homeLane({ ...t, from_email: other ?? t.from_email }, rows, people) : null
    const tags = labelsOf(labels)
    return {
      ...row,
      lane,
      ...(home ? { home } : {}),
      ...(tags.length ? { labels: tags } : {}),
      group: lane === 'other' ? otherGroup(t) : null,
      ask: currentAsk(t),
      ...(hold ? { held: true, held_subject: hold.subject } : {}),
      ...(batch ? { tidied: batch } : {}),
      ...(other ? { to: { name: names.get(other.toLowerCase()) ?? null, email: other } } : {}),
      ...(back ? { back } : {}),
    }
  }
  const threads = [...listed.map((t) => sorted(t)), ...tidied.map((t) => sorted(t, tidy!.id)), ...junk.map((t) => sorted(t))].filter((t): t is SortedThread => !!t)
  threads.sort((a, b) => Date.parse(b.last_message_at ?? '') - Date.parse(a.last_message_at ?? '') || 0)
  return { lanes: lanes.map((l) => ({ ...l, count: counts.get(l.id) ?? 0 })), threads, tidied_at: tidied.length ? tidy!.at : null, more, unread_asks: unreadAsks }
}

// ── What the person changes ────────────────────────────────

/** Put an email in a lane, on every workspace's copy. `lane` null: back to where its sender belongs. */
export async function writeThreadLane(
  db: SupabaseClient,
  ref: { userId: string; accountId: string | null; threadId: string },
  lane: { lane: string; by: 'person' | 'app' } | null,
): Promise<void> {
  let query = db
    .from('email_thread_index')
    .update({ lane: lane?.lane ?? null, lane_by: lane?.by ?? null })
    .eq('user_id', ref.userId)
    .eq('provider_thread_id', ref.threadId)
  query = ref.accountId ? query.eq('account_id', ref.accountId) : query.is('account_id', null)
  // The app never moves an email the person has put somewhere.
  if (lane?.by === 'app') query = query.or('lane_by.is.null,lane_by.eq.app')
  const { error } = await query
  if (error) throw failed('lane write failed', error)
}

/** Always put this address in a lane (and in no other). `lane` null: nowhere in particular. */
export async function alwaysInLane(db: SupabaseClient, userId: string, address: string, lane: string | null): Promise<void> {
  const email = address.trim().toLowerCase()
  if (!email || !domainOf(email)) throw new Error('not an address')
  const rows = await readLaneRows(db, userId)
  const now = new Date().toISOString()
  for (const row of rows) {
    const here = lane === (row.kind === 'own' ? row.id : row.kind)
    if (here === row.people.includes(email)) continue
    const people = here ? [...row.people, email] : row.people.filter((p) => p !== email)
    const { error } = await db.from('mail_lane').update({ people, updated_at: now }).eq('id', row.id).eq('user_id', userId)
    if (error) throw failed('lane write failed', error)
  }
  if (lane && !rows.some((r) => (r.kind === 'own' ? r.id : r.kind) === lane)) {
    const { error } = await db.from('mail_lane').insert({ user_id: userId, kind: lane, people: [email] })
    if (error) throw failed('lane write failed', error)
  }
}
