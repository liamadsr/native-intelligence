/**
 * Leads (migration 743): everyone who got in touch, by whose turn it is to
 * answer. The shapes, the words and the clock, shared by the server and the
 * screens. Client-safe and pure.
 *
 * A lead is one row on a contact. It is closed by its deal's stage, Won or
 * Lost, never by a field of its own (lib/leads/deal.ts).
 */

export const LEAD_SOURCES = ['phone', 'email', 'form', 'booking', 'text', 'manual'] as const
export type LeadSource = (typeof LEAD_SOURCES)[number]

export const LEAD_SOURCE_LABELS: Readonly<Record<LeadSource, string>> = {
  phone: 'Phone call',
  email: 'Email',
  form: 'Website form',
  booking: 'Booking',
  text: 'Text',
  manual: 'Added by hand',
}

export type LeadTurn = 'yours' | 'theirs'

/** The list's groups, in order. */
export const LEAD_GROUPS = ['yours', 'theirs', 'closed'] as const
export type LeadGroup = (typeof LEAD_GROUPS)[number]
export const LEAD_GROUP_LABELS: Readonly<Record<LeadGroup, string>> = { yours: 'Your turn', theirs: 'Their turn', closed: 'Closed' }

/** The table's columns a server read asks for. */
export const LEAD_COLUMNS =
  'id, workspace_id, contact_id, user_id, source, request, turn, waiting_since, opened_at, last_contact_at, answered_at, can_text, can_text_note, notified_at, nudged_at, reply_text, provider, account_id, provider_thread_id, last_message_id, sending_at, send_ref, created_at'

export interface LeadRow {
  id: string
  workspace_id: string
  contact_id: string
  user_id: string
  source: LeadSource
  request: string | null
  turn: LeadTurn
  waiting_since: string | null
  opened_at: string
  last_contact_at: string
  answered_at: string | null
  can_text: boolean | null
  can_text_note: string | null
  notified_at: string | null
  nudged_at: string | null
  reply_text: string | null
  provider: 'google' | 'microsoft' | null
  account_id: string | null
  provider_thread_id: string | null
  last_message_id: string | null
  sending_at: string | null
  /** The Message-ID of a send that was started and never seen to finish. */
  send_ref: string | null
  created_at: string
}

/** The lead's deal, as the screens show it. */
export interface LeadDeal {
  id: string
  pipeline_id: string
  name: string
  stage: string | null
  status: 'open' | 'won' | 'lost'
  value: number | null
  currency: string
  closed_at: string | null
}

/** One row of the Leads page. `id` is the contact's: a row opens their page. */
export interface LeadListItem extends Record<string, unknown> {
  id: string
  full_name: string
  avatar_url: string | null
  source: LeadSource
  request: string | null
  group: LeadGroup
  waiting_since: string | null
  next_followup_at: string | null
  last_contact_at: string
  stage: string | null
}

/** The reply waiting for the person's yes. */
export interface LeadReply {
  /** `email` goes out from the mailbox; `copy` is copied, or read on a call. */
  kind: 'email' | 'copy'
  /** The email_draft row an email reply is. */
  draft_id: string | null
  text: string
  to: string | null
  /** Who else gets it. */
  cc: string | null
  /** They wrote again after the person changed this reply: it answers the message before. */
  stale: boolean
  /** It was sent once and nobody knows whether it arrived: sending it again could be the second time. */
  maybe_sent: boolean
  /** A part only the person can fill in is still open: it can't be sent yet. */
  needs_input: boolean
}

/** What a contact's page shows of its lead. */
export interface LeadDetail {
  source: LeadSource
  request: string | null
  group: LeadGroup
  waiting_since: string | null
  answered_at: string | null
  can_text: boolean | null
  can_text_note: string | null
  /** The one asking answers these (it is their mailbox). */
  mine: boolean
  reply: LeadReply | null
  /** An email reply can be written and sent from here. */
  can_email: boolean
  deal: LeadDeal | null
  stages: Array<{ name: string; kind: 'open' | 'won' | 'lost' }>
  nudge_minutes: number | null
}

// ── Settings (workspace.settings.leads) ─────────────────────────────────────

export interface LeadSettings {
  /** Someone new writes to a mailbox about work. */
  email: boolean
  /** The phone service's alert after a call. */
  phone: boolean
  /** Tell me when a lead comes in. */
  notify_new: boolean
  /** Tell me when nobody has answered for this long; null never does. */
  nudge_minutes: number | null
  /** Days to the first follow-up once answered; null sets none. */
  followup_days: number | null
  /** Nothing is told outside these hours, by the person's own clock. */
  hours_start: number
  hours_end: number
}

export const DEFAULT_LEAD_SETTINGS: Readonly<LeadSettings> = Object.freeze({
  email: true,
  phone: true,
  notify_new: true,
  nudge_minutes: 120,
  followup_days: 2,
  hours_start: 8,
  hours_end: 21,
})

export const NUDGE_CHOICES = [15, 30, 60, 120, 240, 480, 1440] as const
export const FOLLOWUP_CHOICES = [1, 2, 3, 5, 7] as const

const wholeIn = (v: unknown, min: number, max: number): v is number => typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max

/** The settings in a workspace's blob; anything missing or malformed is the default. */
export function leadSettingsFrom(settings: unknown): LeadSettings {
  const raw = ((settings as { leads?: unknown } | null)?.leads ?? {}) as Record<string, unknown>
  const d = DEFAULT_LEAD_SETTINGS
  const bool = (key: 'email' | 'phone' | 'notify_new') => (typeof raw[key] === 'boolean' ? (raw[key] as boolean) : d[key])
  const start = wholeIn(raw.hours_start, 0, 23) ? raw.hours_start : d.hours_start
  const end = wholeIn(raw.hours_end, 1, 24) ? raw.hours_end : d.hours_end
  const hoursOk = start < end
  return {
    email: bool('email'),
    phone: bool('phone'),
    notify_new: bool('notify_new'),
    nudge_minutes: raw.nudge_minutes === null ? null : wholeIn(raw.nudge_minutes, 5, 10_080) ? raw.nudge_minutes : d.nudge_minutes,
    followup_days: raw.followup_days === null ? null : wholeIn(raw.followup_days, 1, 60) ? raw.followup_days : d.followup_days,
    hours_start: hoursOk ? start : d.hours_start,
    hours_end: hoursOk ? end : d.hours_end,
  }
}

/** A settings change from the page, checked: the fields to write, or what is wrong. */
export function parseLeadSettingsPatch(body: unknown, current: LeadSettings): { ok: true; next: LeadSettings } | { ok: false; error: string } {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return { ok: false, error: 'Expected an object' }
  const b = body as Record<string, unknown>
  const next = { ...current }
  let any = false
  for (const key of ['email', 'phone', 'notify_new'] as const) {
    if (b[key] === undefined) continue
    if (typeof b[key] !== 'boolean') return { ok: false, error: `\`${key}\` must be true or false` }
    next[key] = b[key] as boolean
    any = true
  }
  if (b.nudge_minutes !== undefined) {
    if (b.nudge_minutes !== null && !wholeIn(b.nudge_minutes, 5, 10_080)) return { ok: false, error: '`nudge_minutes` must be 5 to 10080, or null' }
    next.nudge_minutes = b.nudge_minutes as number | null
    any = true
  }
  if (b.followup_days !== undefined) {
    if (b.followup_days !== null && !wholeIn(b.followup_days, 1, 60)) return { ok: false, error: '`followup_days` must be 1 to 60, or null' }
    next.followup_days = b.followup_days as number | null
    any = true
  }
  for (const [key, min, max] of [['hours_start', 0, 23], ['hours_end', 1, 24]] as const) {
    if (b[key] === undefined) continue
    if (!wholeIn(b[key], min, max)) return { ok: false, error: `\`${key}\` must be an hour` }
    next[key] = b[key] as number
    any = true
  }
  if (next.hours_start >= next.hours_end) return { ok: false, error: 'The hours must start before they end' }
  return any ? { ok: true, next } : { ok: false, error: 'Nothing to change' }
}

// ── The clock ───────────────────────────────────────────────────────────────

const MINUTE = 60_000

/** "39 min", "2 h 8 min", "3 days". */
export function waitedFor(since: string, now: number): string {
  const minutes = Math.max(0, Math.floor((now - Date.parse(since)) / MINUTE))
  if (minutes < 1) return 'less than a minute'
  if (minutes < 60) return `${minutes} min`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return minutes % 60 ? `${hours} h ${minutes % 60} min` : `${hours} h`
  const days = Math.floor(hours / 24)
  return days === 1 ? '1 day' : `${days} days`
}

/** True once a person has waited past the nudge time. */
export function waitedTooLong(since: string | null, now: number, nudgeMinutes: number | null): boolean {
  return !!since && nudgeMinutes !== null && now - Date.parse(since) >= nudgeMinutes * MINUTE
}

/** "Follow up today", "Follow up tomorrow", "Follow up Jan 2". A date gone by reads as today. */
export function followUpLabel(at: string, now: number): string {
  const day = new Date(at)
  const start = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()
  const days = Math.round((start(day) - start(new Date(now))) / 86_400_000)
  if (days <= 0) return 'Follow up today'
  if (days === 1) return 'Follow up tomorrow'
  return `Follow up ${day.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}`
}

/** The chip on a lead: the words and its colour, or null when there is nothing to say. */
export function leadClock(
  lead: { group: LeadGroup; waiting_since: string | null; next_followup_at?: string | null },
  now: number,
  nudgeMinutes: number | null,
): { label: string; tone: 'late' | 'waiting' | 'followup' } | null {
  if (lead.group === 'yours' && lead.waiting_since) {
    return { label: `Waiting ${waitedFor(lead.waiting_since, now)}`, tone: waitedTooLong(lead.waiting_since, now, nudgeMinutes) ? 'late' : 'waiting' }
  }
  if (lead.group === 'theirs' && lead.next_followup_at) return { label: followUpLabel(lead.next_followup_at, now), tone: 'followup' }
  return null
}

/** The first name a button or a question uses. */
export function firstName(fullName: string): string {
  const first = fullName.trim().split(/\s+/)[0] ?? ''
  return /^[\p{L}][\p{L}'’.-]*$/u.test(first) ? first : fullName.trim() || 'them'
}

/** A phone number's last ten digits: two spellings of one number compare equal. */
export function phoneKey(value: string | null | undefined): string | null {
  const digits = (value ?? '').replace(/\D/g, '')
  return digits.length >= 10 ? digits.slice(-10) : null
}
