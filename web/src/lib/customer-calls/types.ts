/**
 * Customers' calls (migration 756): the agent answers a business's phone,
 * answers questions, reads a booking back and books it. The settings, the
 * shapes and the words the screens and the server share. Client-safe, pure.
 *
 * Two numbers, never mixed: the ANSWERING number (business_phone_number) is
 * the customers', and the business's own number forwards to it; the agent's
 * OWN number (src/lib/sms/agent-number.ts) is the owner's.
 */

// ── Settings (workspace.settings.calls) ─────────────────────────────────────

export const PRICE_UNITS = ['sqft', 'item', 'job'] as const
export type PriceUnit = (typeof PRICE_UNITS)[number]
export const PRICE_UNIT_WORDS: Readonly<Record<PriceUnit, string>> = { sqft: 'a square foot', item: 'each', job: 'a job' }

export interface PriceLine {
  /** "Wool rug": what the customer says they have. */
  what: string
  cents: number
  per: PriceUnit
}

export interface CallAnswer {
  topic: string
  text: string
}

export interface CallBase {
  address: string
  lat: number
  lng: number
}

export interface CallSettings {
  /** The agent answers. Off: a caller hears the plain message and can leave words. */
  on: boolean
  /** What it says first, after which it always says it is an AI that takes notes; null: ours. */
  first_words: string | null
  prices: PriceLine[]
  /** Prices are before tax. */
  plus_tax: boolean
  /** What the business doesn't take. */
  never: string[]
  answers: CallAnswer[]
  /** Where distances are measured from; null: every booking's distance is unsure, and waits. */
  base: CallBase | null
  /** The trip is free this far out; null: always. */
  free_miles: number | null
  /** The trip's price past it. */
  fee_cents: number | null
  /** Books by itself inside the rules below; off: every job waits for the owner. */
  self_book: boolean
  per_day: number
  max_miles: number
  /** A job over this waits; null: none does. */
  big_job_cents: number | null
  minutes_per_month: number
  text_booked: boolean
  text_needs: boolean
  /** No texts between these hours, on the business's clock; null: any time. */
  quiet_start: number | null
  quiet_end: number | null
  /** The number customers know, which forwards to the answering number. */
  business_phone: string | null
  carrier: Carrier
  /** The setup steps the owner has been through. */
  steps: { facts: boolean; rules: boolean; tried: boolean }
  /** The owner said forwarding works. */
  forwarding: boolean
  /** Until then, the next call is the phone company's, reading out a code. */
  code_until: string | null
  /** Carriers let this number text customers (set by an admin of Native Intelligence, not here). */
  can_text: boolean
  /** "It's just quiet": no warning about missing calls before then. */
  quiet_ok_until: string | null
}

export const CARRIERS = ['google_voice', 'verizon', 'att', 'tmobile', 'other'] as const
export type Carrier = (typeof CARRIERS)[number]

/** Starting values: a business changes any of them in Settings › Calls. */
export const DEFAULT_CALL_SETTINGS: Readonly<CallSettings> = Object.freeze({
  on: false,
  first_words: null,
  prices: [],
  plus_tax: true,
  never: [],
  answers: [],
  base: null,
  free_miles: null,
  fee_cents: null,
  self_book: true,
  per_day: 4,
  max_miles: 50,
  big_job_cents: 150_000,
  minutes_per_month: 300,
  text_booked: true,
  text_needs: true,
  quiet_start: 21,
  quiet_end: 8,
  business_phone: null,
  carrier: 'google_voice',
  steps: Object.freeze({ facts: false, rules: false, tried: false }),
  forwarding: false,
  code_until: null,
  can_text: false,
  quiet_ok_until: null,
}) as Readonly<CallSettings>

/** The booking hours a business gets with its first calls setup: every day, 9 to 5, a day's notice, three weeks out. */
export const DEFAULT_CALL_HOURS = { bookingDays: [0, 1, 2, 3, 4, 5, 6], bookingStart: '09:00', bookingEnd: '17:00', slotMinutes: 60, leadHours: 24, horizonDays: 21 } as const

/** Minutes left at which the owner is warned. */
export const minutesWarnAt = (limit: number): number => Math.floor(limit * 0.8)

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
const wholeIn = (v: unknown, min: number, max: number): v is number => typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max
const text = (v: unknown, max: number): string | null => {
  const s = typeof v === 'string' ? v.replace(/\s+/g, ' ').trim() : ''
  return s ? s.slice(0, max) : null
}

type Reader<T> = (v: unknown) => T | undefined
const orNull =
  <T,>(read: Reader<T>): Reader<T | null> =>
  (v) =>
    v === null ? null : read(v)
const bool: Reader<boolean> = (v) => (typeof v === 'boolean' ? v : undefined)
const whole =
  (min: number, max: number): Reader<number> =>
  (v) =>
    wholeIn(v, min, max) ? v : undefined
const words =
  (max: number): Reader<string> =>
  (v) =>
    text(v, max) ?? undefined
const stamp: Reader<string> = (v) => (typeof v === 'string' && Number.isFinite(Date.parse(v)) ? new Date(v).toISOString() : undefined)
const list =
  <T,>(max: number, read: Reader<T>): Reader<T[]> =>
  (v) => {
    if (!Array.isArray(v) || v.length > max) return undefined
    const out = v.map(read)
    return out.some((x) => x === undefined) ? undefined : (out as T[])
  }
const priceLine: Reader<PriceLine> = (v) => {
  if (!isObject(v)) return undefined
  const what = text(v.what, 80)
  return what && wholeIn(v.cents, 0, 10_000_000) && (PRICE_UNITS as readonly unknown[]).includes(v.per) ? { what, cents: v.cents, per: v.per as PriceUnit } : undefined
}
const answer: Reader<CallAnswer> = (v) => {
  if (!isObject(v)) return undefined
  const topic = text(v.topic, 80)
  const said = text(v.text, 600)
  return topic && said ? { topic, text: said } : undefined
}
const base: Reader<CallBase> = (v) => {
  if (!isObject(v)) return undefined
  const address = text(v.address, 200)
  const ok = typeof v.lat === 'number' && typeof v.lng === 'number' && Math.abs(v.lat) <= 90 && Math.abs(v.lng) <= 180
  return address && ok ? { address, lat: v.lat as number, lng: v.lng as number } : undefined
}
const steps: Reader<CallSettings['steps']> = (v) => {
  if (!isObject(v)) return undefined
  return { facts: v.facts === true, rules: v.rules === true, tried: v.tried === true }
}
const phone: Reader<string> = (v) => (typeof v === 'string' && /^\+[1-9]\d{7,14}$/.test(v) ? v : undefined)
const carrier: Reader<Carrier> = (v) => ((CARRIERS as readonly unknown[]).includes(v) ? (v as Carrier) : undefined)

const FIELDS: { [K in keyof CallSettings]: Reader<CallSettings[K]> } = {
  on: bool,
  first_words: orNull(words(240)),
  prices: list(30, priceLine),
  plus_tax: bool,
  never: list(30, words(80)),
  answers: list(30, answer),
  base: orNull(base),
  free_miles: orNull(whole(0, 500)),
  fee_cents: orNull(whole(0, 1_000_000)),
  self_book: bool,
  per_day: whole(1, 50),
  max_miles: whole(1, 500),
  big_job_cents: orNull(whole(100, 100_000_000)),
  minutes_per_month: whole(0, 5_000),
  text_booked: bool,
  text_needs: bool,
  quiet_start: orNull(whole(0, 23)),
  quiet_end: orNull(whole(0, 23)),
  business_phone: orNull(phone),
  carrier,
  steps,
  forwarding: bool,
  code_until: orNull(stamp),
  can_text: bool,
  quiet_ok_until: orNull(stamp),
}

/** The settings in a workspace's blob; anything missing or malformed is the default. Pure. */
export function callSettingsFrom(settings: unknown): CallSettings {
  const raw = isObject(settings) && isObject(settings.calls) ? settings.calls : {}
  const out = { ...DEFAULT_CALL_SETTINGS } as CallSettings
  for (const key of Object.keys(FIELDS) as Array<keyof CallSettings>) {
    const read = (FIELDS[key] as Reader<unknown>)(raw[key])
    if (read !== undefined) (out as unknown as Record<string, unknown>)[key] = read
  }
  return out
}

/** What the page may change. The base and the code window have steps of their own; `can_text` is never the owner's to set. */
const EDITABLE = ['on', 'first_words', 'prices', 'plus_tax', 'never', 'answers', 'free_miles', 'fee_cents', 'self_book', 'per_day', 'max_miles', 'big_job_cents', 'minutes_per_month', 'text_booked', 'text_needs', 'quiet_start', 'quiet_end', 'business_phone', 'carrier', 'forwarding', 'quiet_ok_until'] as const

/** A change from the page, checked: the next settings, or what is wrong. Pure. */
export function parseCallSettingsPatch(body: unknown, current: CallSettings): { ok: true; next: CallSettings; changed: boolean } | { ok: false; error: string } {
  if (!isObject(body)) return { ok: false, error: 'Expected an object' }
  const next = { ...current }
  let changed = false
  for (const key of EDITABLE) {
    if (body[key] === undefined) continue
    const read = (FIELDS[key] as Reader<unknown>)(body[key])
    if (read === undefined) return { ok: false, error: `\`${key}\` isn’t something this can be set to` }
    ;(next as unknown as Record<string, unknown>)[key] = read
    changed = true
  }
  if (isObject(body.steps)) {
    next.steps = { facts: current.steps.facts || body.steps.facts === true, rules: current.steps.rules || body.steps.rules === true, tried: current.steps.tried || body.steps.tried === true }
    changed = true
  }
  if ((next.quiet_start === null) !== (next.quiet_end === null)) return { ok: false, error: 'Quiet hours need a start and an end' }
  return { ok: true, next, changed }
}

// ── A call ──────────────────────────────────────────────────────────────────

export const CALL_KINDS = ['customer', 'test', 'code'] as const
export type CallKind = (typeof CALL_KINDS)[number]
export const CALL_OUTCOMES = ['booked', 'changed', 'left', 'question', 'message', 'sales', 'silent', 'hung_up', 'code'] as const
/** What came of a call. `left`: a job that waits for the owner. */
export type CallOutcome = (typeof CALL_OUTCOMES)[number]

export interface CallTurn {
  who: 'caller' | 'agent'
  text: string
  /** Since the call began. */
  ms: number
}

export interface CallItem {
  what: string
  /** Feet. */
  width?: number
  length?: number
  quantity: number
}

/** Why a job waits for the owner. */
export const WAIT_REASONS = ['asked_first', 'too_soon', 'too_late', 'day_full', 'too_far', 'big_job', 'no_place', 'no_price', 'damage', 'wants_person', 'question', 'change', 'not_saved'] as const
export type WaitReason = (typeof WAIT_REASONS)[number]

export interface ReadBack {
  /** What was read, exactly: a yes counts only for these details. */
  key: string
  text: string
  /** On the call's clock. */
  ms: number
  /** The caller's yes, in their words, and when. */
  yes?: { words: string; ms: number }
}

/** What a call's row keeps of the job (`details`). */
export interface CallDetails {
  name: string | null
  /** The number they gave, when they called from a hidden one. */
  phone: string | null
  address: string | null
  items: CallItem[]
  total_cents: number | null
  fee_cents: number | null
  miles: number | null
  /** The start they wanted or took. */
  start: string | null
  end: string | null
  time_zone: string | null
  wait: WaitReason | null
  message: string | null
  read_back: ReadBack | null
  /** What the owner did to the booking since. */
  after: { what: 'moved' | 'called_off' | 'booked'; from: string | null; to: string | null; at: string; told: boolean } | null
}

export const EMPTY_DETAILS: Readonly<CallDetails> = Object.freeze({ name: null, phone: null, address: null, items: [], total_cents: null, fee_cents: null, miles: null, start: null, end: null, time_zone: null, wait: null, message: null, read_back: null, after: null }) as Readonly<CallDetails>

export interface CallRow {
  id: string
  workspace_id: string
  user_id: string
  contact_id: string | null
  booking_id: string | null
  kind: CallKind
  call_sid: string | null
  caller_phone: string | null
  session_id: string | null
  state: 'ringing' | 'live' | 'ended'
  outcome: CallOutcome | null
  started_at: string
  ended_at: string | null
  seconds: number
  turns: CallTurn[]
  details: CallDetails
  summary: string | null
  alert_text: string | null
  alert_due_at: string | null
  alerted_at: string | null
}

export const CALL_COLUMNS =
  'id, workspace_id, user_id, contact_id, booking_id, kind, call_sid, caller_phone, session_id, state, outcome, started_at, ended_at, seconds, turns, details, summary, alert_text, alert_due_at, alerted_at'

// ── What the screens read ───────────────────────────────────────────────────

/** GET /api/account/calls: Settings › Calls. */
export interface CallsPage {
  settings: CallSettings
  can_edit: boolean
  business_name: string
  owner_first_name: string | null
  /** Booking hours, shared with the business's booking page. */
  hours: { days: number[]; start: string; end: string; slot_minutes: number; lead_hours: number; horizon_days: number; kind: string }
  /** The number the business's own forwards to; null until it has one. */
  answering_number: string | null
  /** A number can be got here (production, set up for calls). */
  can_get_number: boolean
  /** The owner's agent's own number, or the shared one; null: none. */
  agent_number: string | null
  /** Their phone is linked: alerts can reach them. */
  phone_linked: boolean
  calendar: { connected: boolean; label: string | null }
  /** The greeting as it is said. */
  greeting: string
  /** The server can answer calls at all. */
  ready: boolean
  /** "Try a call" works here. */
  can_try: boolean
  week: { calls: number; booked: number; left: number; sales: number }
  minutes_used: number
  last_customer_call_at: string | null
  /** The code the phone company read out, while it is news. */
  code: { code: string; at: string } | null
}

const CLOCK = /^([01]\d|2[0-3]):[0-5]\d$/
/** Booking hours as the page sends them, as the business profile's patch. Pure. */
export function parseCallHoursPatch(v: unknown): { ok: true; patch: { bookingDays?: number[]; bookingStart?: string; bookingEnd?: string; slotMinutes?: number; leadHours?: number; horizonDays?: number } } | { ok: false; error: string } {
  const h = (typeof v === 'object' && v ? v : {}) as Record<string, unknown>
  const whole = (n: unknown, min: number, max: number) => typeof n === 'number' && Number.isInteger(n) && n >= min && n <= max
  const patch: Extract<ReturnType<typeof parseCallHoursPatch>, { ok: true }>['patch'] = {}
  if (h.days !== undefined) {
    if (!Array.isArray(h.days) || !h.days.length || !h.days.every((d) => whole(d, 0, 6))) return { ok: false, error: 'Pick at least one day' }
    patch.bookingDays = h.days as number[]
  }
  for (const [key, to] of [['start', 'bookingStart'], ['end', 'bookingEnd']] as const) {
    if (h[key] === undefined) continue
    if (typeof h[key] !== 'string' || !CLOCK.test(h[key] as string)) return { ok: false, error: 'Hours look like 09:00' }
    patch[to] = h[key] as string
  }
  if (patch.bookingStart && patch.bookingEnd && patch.bookingStart >= patch.bookingEnd) return { ok: false, error: 'The day has to end after it starts' }
  for (const [key, to, min, max] of [['slot_minutes', 'slotMinutes', 15, 480], ['lead_hours', 'leadHours', 0, 168], ['horizon_days', 'horizonDays', 1, 60]] as const) {
    if (h[key] === undefined) continue
    if (!whole(h[key], min, max)) return { ok: false, error: `\`${key}\` isn’t something this can be set to` }
    patch[to] = h[key] as number
  }
  return { ok: true, patch }
}

/** One call on a contact's page: GET /api/account/calls/contact/<id>. */
export interface ContactCall {
  id: string
  state: CallRow['state']
  outcome: CallOutcome | null
  started_at: string
  seconds: number
  summary: string | null
  turns: CallTurn[]
  details: CallDetails
  /** The number to call them back on. */
  phone: string | null
  /** The price before tax follows the business's own rates. */
  plus_tax: boolean
  /** Carriers let the business's number text its customers; else the words are copied or said. */
  can_text: boolean
  /** The person may change the booking (an owner or admin). */
  can_edit: boolean
  /** What to tell them about the last change, in the owner's words; null when there is nothing to tell. */
  tell: string | null
  booking: { id: string; starts_at: string; ends_at: string; state: string; address: string | null; on_calendar: boolean; kind: string } | null
}

/** Someone on the phone now, for the strip on Leads. */
export interface LiveCall {
  id: string
  contact_id: string | null
  caller: string
  started_at: string
  /** What was said so far. */
  turns: CallTurn[]
}

// ── Words ───────────────────────────────────────────────────────────────────

export const firstNameOf = (name: string | null | undefined): string | null => (name ?? '').trim().split(/\s+/)[0] || null

/** "(646) 555-0100". Pure. */
export function prettyPhone(value: string | null | undefined): string {
  const m = /^\+1(\d{3})(\d{3})(\d{4})$/.exec(value ?? '')
  return m ? `(${m[1]}) ${m[2]}-${m[3]}` : (value ?? '')
}

/** "$690", "$612.50". Pure. */
export function money(cents: number): string {
  return `$${(cents / 100).toLocaleString('en-US', cents % 100 ? { minimumFractionDigits: 2, maximumFractionDigits: 2 } : {})}`
}

const clock = (at: number, timeZone: string) => {
  const p = new Intl.DateTimeFormat('en-US', { timeZone, hour: 'numeric', minute: '2-digit' }).formatToParts(new Date(at))
  const of = (t: string) => p.find((x) => x.type === t)?.value ?? ''
  return { time: of('minute') === '00' ? of('hour') : `${of('hour')}:${of('minute')}`, half: of('dayPeriod').toUpperCase() }
}

/** "between 10 and 11", with AM or PM when asked (they differ: both). Pure. */
export function betweenWords(start: string, end: string, timeZone: string, half = false): string {
  const a = clock(Date.parse(start), timeZone)
  const b = clock(Date.parse(end), timeZone)
  if (!half) return `between ${a.time} and ${b.time}`
  return a.half === b.half ? `between ${a.time} and ${b.time} ${b.half}` : `between ${a.time} ${a.half} and ${b.time} ${b.half}`
}

/** "Saturday", or "Saturday, January 2". Pure. */
export function dayWords(at: string, timeZone: string, date = false): string {
  return new Intl.DateTimeFormat('en-US', { timeZone, weekday: 'long', ...(date ? { month: 'long', day: 'numeric' } : {}) }).format(new Date(at))
}

const NUMBERS = ['no', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten']
/** "two wool rugs". Pure. */
export function itemsWords(items: readonly CallItem[]): string {
  const by = new Map<string, number>()
  for (const i of items) {
    const what = i.what.trim().toLowerCase()
    by.set(what, (by.get(what) ?? 0) + Math.max(1, i.quantity))
  }
  const parts = [...by].map(([what, n]) => `${NUMBERS[n] ?? n} ${n === 1 ? what : /(s|sh|ch|x)$/.test(what) ? (what.endsWith('s') ? what : `${what}es`) : `${what}s`}`)
  return parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}` : (parts[0] ?? '')
}

/** "an 8 by 10 and a 5 by 7", to say; '' when no sizes. Pure. */
export function sizesSaid(items: readonly CallItem[]): string {
  const sized = items.filter((i) => i.width && i.length)
  if (sized.length === 1 && items.length === 1 && sized[0].quantity > 1) return `${sized[0].width} by ${sized[0].length} each`
  const parts = sized.map((i) => `${i.quantity > 1 ? `${NUMBERS[i.quantity] ?? i.quantity} of` : /^(8|11|18)/.test(String(i.width)) ? 'an' : 'a'} ${i.width} by ${i.length}`)
  return parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}` : (parts[0] ?? '')
}

/** "an 8×10 and a 5×7", for the screens; '' when no sizes. Pure. */
export function sizesWords(items: readonly CallItem[]): string {
  const sizes = items.filter((i) => i.width && i.length).map((i) => `${i.width}×${i.length}`)
  const a = (s: string) => `${/^(8|11|18)/.test(s) ? 'an' : 'a'} ${s}`
  return sizes.length > 1 ? `${sizes.slice(0, -1).map(a).join(', ')} and ${a(sizes.at(-1)!)}` : sizes[0] ? a(sizes[0]) : ''
}

/** "1 min 52 s". Pure. */
export function lengthWords(seconds: number): string {
  const m = Math.floor(seconds / 60)
  const s = seconds % 60
  return [m ? `${m} min` : '', s || !m ? `${s} s` : ''].filter(Boolean).join(' ')
}
