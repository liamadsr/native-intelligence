/**
 * A business's own website booking into its calendar here (migration 761;
 * the contract is docs/WEBSITE_BOOKING.md): what the screens and the server
 * share. Client-safe and pure.
 */

/** Calls one key may make: reads a minute, writes an hour. */
export const READS_PER_MINUTE = 120
export const WRITES_PER_HOUR = 60
/** Of those, times only held: a booking, a move or a cancel always has room. */
export const HOLDS_PER_HOUR = 40
/** How long the website keeps a time while someone types the code from their text. */
export const HOLD_MINUTES = 30
/** How long the website goes on by its last list of times. */
export const ALONE_HOURS = 12
/** Misses in a row (one check every 5 minutes) before the screens and an email say it isn't answering. */
export const MISSES_SHOWN = 3
/** How long a change is tried before it is the owner's to pass on. */
export const CHANGE_TRIES_MS = 24 * 60 * 60_000

export interface OrderLine {
  what: string
  detail?: string | null
  quantity: number
  /** The whole line, in cents; null: no price yet. */
  cents: number | null
}

export interface Order {
  lines: OrderLine[]
  subtotal_cents: number | null
  tax_cents: number | null
  /** Null: no price yet. */
  total_cents: number | null
}

/** What the website sent of one booking (website_booking.detail). */
export interface BookingDetail extends Order {
  name: string
  email: string | null
  phone: string | null
  phone_checked: boolean
  address: string | null
  note: string | null
}

export interface SiteRules {
  time_zone: string
  first: string
  last: string
  days: number[]
  minutes: number
  per_day: number
  notice_minutes: number
  window_days: number
}

/** One line of "Lately" and of "What happened". `words` is the whole line. */
export interface WebsiteLine {
  id: string
  at: string
  words: string
  contact_id: string | null
}

/** The setup's practice booking. */
export interface Practice {
  state: 'running' | 'worked' | 'failed'
  at: string
  /** Where it was booked, moved to and cancelled. */
  start: string | null
  moved_to: string | null
  /** What didn't work, for the person who looks after the site. */
  error: string | null
}

export interface WebsiteConnectionView {
  id: string
  host: string
  enabled: boolean
  /** 'waiting': nothing heard yet. 'working', 'not_answering' (three misses). */
  status: 'waiting' | 'working' | 'not_answering'
  last_read_at: string | null
  last_ok_at: string | null
  failing_since: string | null
  /** When the site stops taking bookings on its last list. */
  alone_until: string | null
  book_without_asking: boolean
  email_owner: boolean
  owner_email: string | null
  key_last4: string
  key_made_at: string
  /** Bookings made this month, and the month's name. */
  booked: { count: number; month: string }
  lately: WebsiteLine[]
  /** Customers whose email from the website hasn't gone yet. */
  unheard: Array<{ booking_id: string; contact_id: string | null; name: string; what: 'moved' | 'cancelled' | 'booked'; when: string }>
  practice: Practice | null
  /** The site's own rules differ from the job link's: what differs, in words. */
  differs: string[]
  /** The site has been told to use this calendar ("on"), or only compares ("watch"). */
  site_mode: 'watch' | 'on' | null
}

export interface WebsitePageView {
  can_edit: boolean
  /** The job link it books into; null: the business has no booking hours yet. */
  link: { id: string; title: string; hours: string; per_day: number | null } | null
  connection: WebsiteConnectionView | null
}

/** Before it is turned on: what the website already has booked. */
export interface ComingBookings {
  count: number
  clashes: number
  items: Array<{ reference: string; name: string; when: string; clash: boolean }>
}

/** A website booking on its customer's page. */
export interface ContactWebsiteBooking {
  id: string
  host: string
  kind: string
  time_zone: string
  can_edit: boolean
  /** booked, waiting (the owner is asked first), clash (two people for one hour), cancelled. */
  state: 'booked' | 'waiting' | 'clash' | 'cancelled'
  start: string
  end: string
  moved: boolean
  cancelled_by: 'customer' | 'owner' | null
  on_calendar: boolean
  came_by: 'web' | 'assistant'
  detail: BookingDetail
  /** The owner's answer is wanted before this. */
  held_until: string | null
  /** The website hasn't emailed them its last change. */
  unheard: { what: 'moved' | 'cancelled' | 'booked'; failing: boolean } | null
  clash: ClashView | null
  events: WebsiteLine[]
}

export interface ClashView {
  /** Who has the hour, how they booked it and when; null: something else on the calendar. */
  with: { name: string; by: 'phone' | 'website' | 'other'; booked_at: string | null; contact_id: string | null } | null
  /** When this one was taken by the website on its own. */
  taken_at: string
  /** The open time the drafted email offers; null: none found. */
  offer: string | null
  /** The drafted email to them. */
  subject: string
  text: string
  to: string | null
  sent_at: string | null
}

/** "$522.60". Pure. */
export function money(cents: number): string {
  return new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(cents / 100)
}

/** "Saturday at 2 PM", "Saturday, January 2 at 2 PM" with the date. Pure. */
export function whenWords(iso: string, timeZone: string, date = false): string {
  const at = new Date(iso)
  const day = new Intl.DateTimeFormat('en-US', { timeZone, weekday: 'long', ...(date ? { month: 'long', day: 'numeric' } : {}) }).format(at)
  return `${day} at ${clockWords(iso, timeZone)}`
}

/** "2 PM", "2:30 PM". Pure. */
export function clockWords(iso: string, timeZone: string): string {
  return new Intl.DateTimeFormat('en-US', { timeZone, hour: 'numeric', minute: '2-digit' }).format(new Date(iso)).replace(':00', '').replace(/\u202f/g, ' ')
}

/** "Saturday, January 2, between 2 and 3 PM". Pure. */
export function windowWords(start: string, end: string, timeZone: string): string {
  const day = new Intl.DateTimeFormat('en-US', { timeZone, weekday: 'long', month: 'long', day: 'numeric' }).format(new Date(start))
  const a = clockWords(start, timeZone)
  const b = clockWords(end, timeZone)
  const same = a.slice(-2) === b.slice(-2)
  return `${day}, between ${same ? a.slice(0, -3) : a} and ${b}`
}

/** "Helen". Pure. */
export const firstName = (name: string): string => name.trim().split(/\s+/)[0] || name
