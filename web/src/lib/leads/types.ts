/**
 * Leads (migration 743): everyone who got in touch, by whose turn it is to
 * answer. The shapes, the words and the clock, shared by the server and the
 * screens. Client-safe and pure.
 *
 * A lead is one row on a contact. It is closed by its deal's stage, Won or
 * Lost, never by a field of its own (lib/leads/deal.ts).
 */

import type { LeadSendFailure } from './failure'

export const LEAD_SOURCES = ['phone', 'email', 'form', 'booking', 'text', 'chat', 'manual'] as const
export type LeadSource = (typeof LEAD_SOURCES)[number]

export const LEAD_SOURCE_LABELS: Readonly<Record<LeadSource, string>> = {
  phone: 'Phone call',
  email: 'Email',
  form: 'Website form',
  booking: 'Booking',
  text: 'Text',
  chat: 'Website chat',
  manual: 'Added by hand',
}

export type LeadTurn = 'yours' | 'theirs'

/** The list's groups, in order. */
export const LEAD_GROUPS = ['yours', 'theirs', 'booked', 'closed'] as const
export type LeadGroup = (typeof LEAD_GROUPS)[number]
export const LEAD_GROUP_LABELS: Readonly<Record<LeadGroup, string>> = { yours: 'Your turn', theirs: 'Their turn', booked: 'Booked', closed: 'Closed' }

/** The table's columns a server read asks for. */
export const LEAD_COLUMNS =
  'id, workspace_id, contact_id, user_id, source, request, turn, waiting_since, opened_at, last_contact_at, answered_at, can_text, can_text_note, notified_at, nudged_at, reply_text, provider, account_id, provider_thread_id, last_message_id, sending_at, send_ref, created_at, later_sources, booked_for, booked_what, reach_email, reach_phone, reply_subject, guest_id, quote_id, approval_id, texted_at, maybe_same_as, writing_at, writing_stopped_at, reply_failed, sent_sid, sent_text, sent_waiting_since, by_phone, last_source, booked_at'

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
  /** The ways in after the first one, in order. */
  later_sources: LeadSource[]
  /** A finished booking: when they are expected, and what for. */
  booked_for: string | null
  booked_what: string | null
  /** Where the reply goes when there is no mail thread: the address typed in the form. */
  reach_email: string | null
  reach_phone: string | null
  reply_subject: string | null
  /** They text the business's number (an agent_guest row): the reply goes there. */
  guest_id: string | null
  quote_id: string | null
  /** The yes by text that would send the reply. */
  approval_id: string | null
  texted_at: string | null
  /** A contact with the same name who may be the same person. */
  maybe_same_as: string | null
  /** A reply is being written since; and when the person last pressed Stop. */
  writing_at: string | null
  writing_stopped_at: string | null
  /** Why the last reply provably didn't reach them. */
  reply_failed: LeadSendFailure | null
  /** The last text sent, until they write again: its id, its words, and since when they had waited (./delivery.ts). */
  sent_sid: string | null
  sent_text: string | null
  sent_waiting_since: string | null
  /** The person chose another number for this reply: a text or a call, never a mail. */
  by_phone: boolean
  /** The way they used last. */
  last_source: LeadSource | null
  /** When the booking came in. */
  booked_at: string | null
}

/** "Website form, then text". Pure. */
export function leadWaysIn(source: LeadSource, later: readonly LeadSource[] | null | undefined): string {
  const rest = (later ?? []).filter((s) => s !== source)
  return [LEAD_SOURCE_LABELS[source], ...rest.map((s) => LEAD_SOURCE_LABELS[s].toLowerCase())].join(', then ')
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
  later_sources: LeadSource[]
  request: string | null
  group: LeadGroup
  waiting_since: string | null
  next_followup_at: string | null
  last_contact_at: string
  stage: string | null
  booked_for: string | null
  booked_at: string | null
}

/** The reply waiting for the person's yes. */
export interface LeadReply {
  /** `email` goes out from the mailbox, `text` from the business's number; `copy` is copied, or read on a call. */
  kind: 'email' | 'text' | 'copy'
  /** The email_draft row a reply on a mail thread is; null for one kept on the lead. */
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
  later_sources: LeadSource[]
  request: string | null
  group: LeadGroup
  waiting_since: string | null
  /** When they last got in touch, and by which way. */
  last_contact_at: string
  last_source: LeadSource
  answered_at: string | null
  can_text: boolean | null
  can_text_note: string | null
  /** The number to call them on: the one they gave, else their contact's. */
  phone: string | null
  /** A reply is being written right now. */
  writing: boolean
  /** Why the last reply didn't reach them; it is still in `reply`. */
  failed: LeadSendFailure | null
  /** The one asking answers these (it is their mailbox). */
  mine: boolean
  reply: LeadReply | null
  /** An email or text reply can be sent from here. */
  can_email: boolean
  booking: { at: string; what: string | null; new: boolean } | null
  /** What they sent from the website: "3 items, $310". */
  quote: string | null
  /** Someone already in the contacts who may be them. */
  maybe_same_as: { id: string; name: string; evidence: string[] } | null
  deal: LeadDeal | null
  stages: Array<{ name: string; kind: 'open' | 'won' | 'lost' }>
  nudge_minutes: number | null
}

/** What is set up, and when each way last brought someone (./ways.ts). */
export interface LeadWays {
  /** The mailbox read for leads. */
  mailbox: string | null
  /** The business's own number. */
  number: string | null
  /** A form made here is marked as bringing in work. */
  own_form: boolean
  booking_link: boolean
  /** The person's own phone, where they are texted. */
  my_phone: string | null
  last: Record<LeadSource, string | null>
}

/** Nobody can reach them here yet: no way in is set up, and none has brought anyone. Pure. */
export const noWaysIn = (w: LeadWays): boolean => !w.mailbox && !w.number && !w.own_form && !w.booking_link && Object.values(w.last).every((at) => !at)

// ── Settings (workspace.settings.leads) ─────────────────────────────────────

export interface LeadSettings {
  /** Someone new writes to a mailbox about work. */
  email: boolean
  /** The phone service's alert after a call. */
  phone: boolean
  /** Enquiries from a website's form: read from its mail, or sent here directly. */
  form: boolean
  /** Bookings made on a website or a booking link. */
  booking: boolean
  /** Texts to the business's number. */
  text: boolean
  /** Tell me when a lead comes in. */
  notify_new: boolean
  /** And by text, where a yes sends the reply. */
  text_me: boolean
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
  form: true,
  booking: true,
  text: true,
  notify_new: true,
  text_me: true,
  nudge_minutes: 120,
  followup_days: 2,
  hours_start: 8,
  hours_end: 21,
})

const SWITCHES = ['email', 'phone', 'form', 'booking', 'text', 'notify_new', 'text_me'] as const

export const NUDGE_CHOICES = [15, 30, 60, 120, 240, 480, 1440] as const
export const FOLLOWUP_CHOICES = [1, 2, 3, 5, 7] as const

const wholeIn = (v: unknown, min: number, max: number): v is number => typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max

/** The settings in a workspace's blob; anything missing or malformed is the default. */
export function leadSettingsFrom(settings: unknown): LeadSettings {
  const raw = ((settings as { leads?: unknown } | null)?.leads ?? {}) as Record<string, unknown>
  const d = DEFAULT_LEAD_SETTINGS
  const bool = (key: (typeof SWITCHES)[number]) => (typeof raw[key] === 'boolean' ? (raw[key] as boolean) : d[key])
  const start = wholeIn(raw.hours_start, 0, 23) ? raw.hours_start : d.hours_start
  const end = wholeIn(raw.hours_end, 1, 24) ? raw.hours_end : d.hours_end
  const hoursOk = start < end
  return {
    email: bool('email'),
    phone: bool('phone'),
    form: bool('form'),
    booking: bool('booking'),
    text: bool('text'),
    notify_new: bool('notify_new'),
    text_me: bool('text_me'),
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
  for (const key of SWITCHES) {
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
  lead: { group: LeadGroup; waiting_since: string | null; next_followup_at?: string | null; booked_for?: string | null },
  now: number,
  nudgeMinutes: number | null,
): { label: string; tone: 'late' | 'waiting' | 'followup' | 'booked' } | null {
  if (lead.group === 'yours' && lead.waiting_since) {
    return { label: `Waiting ${waitedFor(lead.waiting_since, now)}`, tone: waitedTooLong(lead.waiting_since, now, nudgeMinutes) ? 'late' : 'waiting' }
  }
  if (lead.group === 'booked' && lead.booked_for) return { label: bookedWhen(lead.booked_for), tone: 'booked' }
  if (lead.group === 'theirs' && lead.next_followup_at) return { label: followUpLabel(lead.next_followup_at, now), tone: 'followup' }
  return null
}

/** "Called today at 9:46 AM": the line under the name on a phone. */
export function lastInTouch(lead: Pick<LeadDetail, 'last_source' | 'last_contact_at'>, now: number): string {
  const did: Readonly<Record<LeadSource, string>> = { phone: 'Called', email: 'Emailed', form: 'Filled in your form', booking: 'Booked', text: 'Texted', chat: 'Wrote on your website', manual: 'Added' }
  const at = new Date(lead.last_contact_at)
  const start = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()
  const days = Math.round((start(new Date(now)) - start(at)) / 86_400_000)
  const day = days <= 0 ? 'today' : days === 1 ? 'yesterday' : at.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
  return `${did[lead.last_source]} ${day} at ${at.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}`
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

// ── Booked ──────────────────────────────────────────────────────────────────

/** "Sat, Jan 2, 10 AM" on the reader's clock, or the zone named. */
export function bookedWhen(at: string, timeZone?: string): string {
  const d = new Date(at)
  const zone = timeZone ? { timeZone } : {}
  const day = d.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', ...zone })
  return `${day}, ${d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', ...zone }).replace(':00', '')}`
}

/** Booked since yesterday: shown as "New", because nobody has to answer it. */
export const bookingIsNew = (bookedAt: string | null, now = Date.now()): boolean => !!bookedAt && now - Date.parse(bookedAt) < 86_400_000

/** The Booked tab's two groups: the next seven days, and after. Pure. */
export function bookedWeek(at: string | null, now: number): 'week' | 'later' {
  return at && Date.parse(at) - now < 7 * 86_400_000 ? 'week' : 'later'
}
