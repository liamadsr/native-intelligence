/**
 * Open slots for a job (roadmap B4): the business's booking days and hours
 * (its job link since migration 581, business_profile's before), cut into
 * slots of its length, minus what is too soon (its lead time), what the
 * owner's calendar has busy, every claim on the owner's time (a live booking
 * of theirs among them: requested or confirmed), and every live booking.
 * Times are worked in the business's zone, so a slot is 10:00 there across a
 * daylight-saving change.
 *
 * An all-day event counts as a busy day (a day off, travel): never offered.
 * It blocks each local day it covers for at least half the day: a provider's
 * all-day event comes as UTC midnights (Google's dates), which in New York
 * start the evening before, and that evening must not block the day before.
 * The slots are the availability engine's (src/lib/availability/engine.ts),
 * over every calendar of the owner's that counts as busy
 * (src/lib/availability/busy.ts), not their primary one alone.
 * The calendar is read as busy blocks only (src/lib/guests/free-busy.ts):
 * nothing about an event ever reaches a customer. It is read strictly (a
 * calendar account that can't be read throws: a time is never "free" on a
 * failed read), over just the days asked for, never past the horizon.
 *
 * {@link openSlots} is pure; {@link findOpenSlots} reads the calendar and the
 * bookings.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import type { listCalendarEventsUnified } from '@/lib/integrations/calendar'
import { listCountedEvents } from '@/lib/availability/busy'
import { openTimes, type DayRange } from '@/lib/availability/engine'
import { addDays, allDayTakes, allDayTakesDay, localDate, parseDayKey, zonedTime } from '@/lib/availability/zone'
import { readMemberTimeZone } from '@/lib/agent-events/member-time-zone'
import { busyBlocks, type BusyBlock } from '@/lib/guests/free-busy'
import { getBusinessProfile, liveBookingsBetween } from './store'
import { BOOKING_REQUEST_TTL_MS, type BusinessProfile, type CustomerBooking, type OpenSlot } from './types'

const DAY_MS = 24 * 60 * 60_000
/** The most slots one call returns. */
export const OPEN_SLOTS_MAX = 40
/** The most days one call looks at. */
export const OPEN_SLOT_DAYS_MAX = 14
/** The same two for `all`. */
const ALL_SLOT_DAYS_MAX = 92
const ALL_SLOTS_MAX = 2_000

/** The booking rules a business without a profile gets: weekdays 9 to 5, hour-long, a day ahead, two weeks out. */
export const DEFAULT_BOOKING_RULES: Pick<BusinessProfile, 'bookingDays' | 'bookingStart' | 'bookingEnd' | 'slotMinutes' | 'leadHours' | 'horizonDays' | 'bookingKind'> = {
  bookingDays: [1, 2, 3, 4, 5],
  bookingStart: '09:00',
  bookingEnd: '17:00',
  slotMinutes: 60,
  leadHours: 24,
  horizonDays: 14,
  bookingKind: 'pickup',
}

export type BookingRules = typeof DEFAULT_BOOKING_RULES & {
  /** The job link's hours when they are more than one range a day (Sunday first); else bookingDays from bookingStart to bookingEnd. */
  weekly?: DayRange[][] | null
  /** The most jobs a day may have, however they were booked (the job link's daily_cap); none: no limit. */
  dailyCap?: number | null
}

// The zone arithmetic lives with the availability engine; its callers here keep their import.
export { allDayTakes, localDate, zonedTime }

export interface OpenSlotsInput {
  rules: BookingRules
  timeZone: string
  now: number
  busy: readonly BusyBlock[]
  bookings: readonly Pick<CustomerBooking, 'startsAt' | 'endsAt'>[]
  /** First local day to look at (YYYY-MM-DD); default today. */
  fromDate?: string | null
  /** Days from there; default 7, at most OPEN_SLOT_DAYS_MAX. */
  days?: number
  max?: number
  /** Every open slot to the horizon, past the two limits (a customer on the phone may ask for any day). */
  all?: boolean
}

/** The open slots (see the header), soonest first: the availability engine's grid over the business's hours. Pure. */
export function openSlots(input: OpenSlotsInput): OpenSlot[] {
  const { rules, timeZone, now } = input
  const days = input.all ? Math.min(ALL_SLOT_DAYS_MAX, rules.horizonDays + 1) : Math.max(1, Math.min(OPEN_SLOT_DAYS_MAX, Math.round(input.days ?? 7)))
  const max = input.all ? ALL_SLOTS_MAX : Math.max(1, Math.min(OPEN_SLOTS_MAX, input.max ?? OPEN_SLOTS_MAX))
  const hours = [{ start: rules.bookingStart, end: rules.bookingEnd }]
  return openTimes({
    schedule: { timeZone, weekly: rules.weekly ?? [0, 1, 2, 3, 4, 5, 6].map((weekday) => (rules.bookingDays.includes(weekday) ? hours : [])) },
    // A live booking holds its time like a busy block.
    busy: [...input.busy, ...input.bookings.map((b) => ({ start: b.startsAt, end: b.endsAt }))],
    firstDay: parseDayKey(input.fromDate) ?? localDate(now, timeZone),
    days,
    durationMinutes: rules.slotMinutes,
    notBefore: now + rules.leadHours * 60 * 60_000,
    startNotAfter: now + rules.horizonDays * DAY_MS,
    max,
  }).map((slot) => ({ start: new Date(slot.start).toISOString(), end: new Date(slot.end).toISOString() }))
}

const LOCAL_START = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::00)?$/

/** A wall-clock start in `timeZone` as an instant, or null when that local time doesn't exist there (a bad date, a skipped hour). Pure. */
export function localStartInstant(start: string, timeZone: string): number | null {
  const m = LOCAL_START.exec(start)
  if (!m) return null
  const [y, mo, d, h, mi] = m.slice(1).map(Number)
  if (mo < 1 || mo > 12 || d < 1 || d > 31 || h > 23 || mi > 59) return null
  const clock = `${m[4]}:${m[5]}`
  const at = zonedTime({ y, m: mo, d }, clock, timeZone)
  // Read back: a date that doesn't exist (Feb 30) or an hour the clocks skip lands elsewhere.
  const back = localDate(at, timeZone)
  const backClock = new Intl.DateTimeFormat('en-US', { timeZone, hourCycle: 'h23', hour: '2-digit', minute: '2-digit' }).format(new Date(at))
  return back.y === y && back.m === mo && back.d === d && backClock === clock ? at : null
}

/** A slot as a customer reads it: "Tue, Nov 3, 10:00 AM". Pure. */
export function slotLabel(startIso: string, timeZone: string): string {
  try {
    return new Intl.DateTimeFormat('en-US', { timeZone, weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }).format(new Date(startIso))
  } catch {
    return startIso
  }
}

export interface BusinessBookingSetup {
  rules: BookingRules
  timeZone: string
  profile: BusinessProfile | null
}

/** The business's booking rules and zone (its profile's, else the defaults and the owner's zone). Throws on a failed read. */
export async function bookingSetup(supabase: SupabaseClient, business: { workspaceId: string; ownerUserId: string }): Promise<BusinessBookingSetup> {
  const profile = await getBusinessProfile(supabase, business.workspaceId)
  const timeZone = profile?.timeZone ?? (await readMemberTimeZone(supabase, { workspaceId: business.workspaceId, userId: business.ownerUserId })).timeZone
  const rules: BookingRules = profile
    ? {
        bookingDays: profile.bookingDays,
        bookingStart: profile.bookingStart,
        bookingEnd: profile.bookingEnd,
        slotMinutes: profile.slotMinutes,
        leadHours: profile.leadHours,
        horizonDays: profile.horizonDays,
        bookingKind: profile.bookingKind,
        ...(profile.bookingWeekly ? { weekly: profile.bookingWeekly } : {}),
        ...(profile.dailyCap ? { dailyCap: profile.dailyCap } : {}),
      }
    : DEFAULT_BOOKING_RULES
  return { rules, timeZone, profile }
}

/**
 * The instants the asked-for days span in the business's zone, from now at
 * the earliest, to the horizon at the latest (with the day before for an
 * all-day event's UTC midnight). Null when they are all past the horizon.
 * Pure.
 */
export function slotWindow(range: { fromDate?: string | null; days?: number; all?: boolean }, setup: Pick<BusinessBookingSetup, 'rules' | 'timeZone'>, now: number): { from: number; to: number } | null {
  const days = range.all ? Math.min(ALL_SLOT_DAYS_MAX, setup.rules.horizonDays + 1) : Math.max(1, Math.min(OPEN_SLOT_DAYS_MAX, Math.round(range.days ?? 7)))
  const m = range.fromDate ? /^(\d{4})-(\d{2})-(\d{2})$/.exec(range.fromDate) : null
  const first = m ? { y: Number(m[1]), m: Number(m[2]), d: Number(m[3]) } : localDate(now, setup.timeZone)
  const from = Math.max(now, zonedTime(first, '00:00', setup.timeZone)) - DAY_MS
  const to = Math.min(zonedTime(addDays(first, days), '00:00', setup.timeZone), now + setup.rules.horizonDays * DAY_MS + DAY_MS) + DAY_MS
  return to > from + DAY_MS ? { from, to } : null
}

export interface FindOpenSlotsDeps {
  listEvents?: typeof listCalendarEventsUnified
  now?: () => number
  /** What a move leaves behind: the booking being moved (its claim too) and its own calendar event never block its new time. */
  except?: { bookingId?: string | null; eventId?: string | null; websiteBookingId?: string | null }
  /** The limit on a day's jobs when the job link has none (a call's own rule). */
  dailyCap?: number
}

/** The local day an instant falls on, as instants. Pure. */
export function dayBounds(at: string, timeZone: string): { start: string; end: string } {
  const d = localDate(Date.parse(at), timeZone)
  return { start: new Date(zonedTime(d, '00:00', timeZone)).toISOString(), end: new Date(zonedTime(addDays(d, 1), '00:00', timeZone)).toISOString() }
}

/** "2027-01-02", the local day an instant falls on. Pure. */
export function localDay(at: string | number, timeZone: string): string {
  const d = localDate(typeof at === 'number' ? at : Date.parse(at), timeZone)
  return `${d.y}-${String(d.m).padStart(2, '0')}-${String(d.d).padStart(2, '0')}`
}

/** What a booking's write is held to: the day it falls on and the job link's limit, or nothing. Pure. */
export function dayLimit(at: string, timeZone: string, rules: Pick<BookingRules, 'dailyCap'>): { start: string; end: string; cap: number } | undefined {
  return rules.dailyCap ? { ...dayBounds(at, timeZone), cap: rules.dailyCap } : undefined
}

/** The times the business's website holds just now (migration 761): each counts as one of its day's jobs. Throws on a failed read. */
async function websiteHolds(supabase: SupabaseClient, business: { workspaceId: string; ownerUserId: string }, range: { from: string; to: string }, now: number, except?: string | null): Promise<string[]> {
  const { data, error } = await supabase
    .from('host_time_claim')
    .select('starts_at, website_booking_id')
    .eq('host_user_id', business.ownerUserId)
    .eq('workspace_id', business.workspaceId)
    .eq('kind', 'hold')
    .not('website_booking_id', 'is', null)
    .gt('expires_at', new Date(now).toISOString())
    .gte('starts_at', range.from)
    .lt('starts_at', range.to)
  if (error) throw new Error(`Held times could not be read: ${error.message}`)
  return ((data ?? []) as Array<{ starts_at: string; website_booking_id: string }>).filter((h) => h.website_booking_id !== except).map((h) => h.starts_at)
}

/**
 * The business's open slots from its owner's calendar and its bookings.
 * Throws when the calendar can't be read (a slot offered blind could be
 * double-booked).
 */
export async function findOpenSlots(
  supabase: SupabaseClient,
  business: { workspaceId: string; ownerUserId: string },
  range: { fromDate?: string | null; days?: number; max?: number; all?: boolean } = {},
  deps: FindOpenSlotsDeps = {},
): Promise<{ slots: OpenSlot[]; timeZone: string; rules: BookingRules; fullDays: string[] }> {
  const now = (deps.now ?? Date.now)()
  const setup = await bookingSetup(supabase, business)
  // The calendar is read over exactly the days asked for (never past the
  // horizon), strictly: a calendar that can't be read throws, so no time is
  // ever offered as free on a failed read.
  const window = slotWindow(range, setup, now)
  const cap = setup.rules.dailyCap ?? deps.dailyCap
  const rules = cap ? { ...setup.rules, dailyCap: cap } : setup.rules
  if (!window) return { slots: [], timeZone: setup.timeZone, rules, fullDays: [] }
  const timeMin = new Date(window.from).toISOString()
  const timeMax = new Date(window.to).toISOString()
  const exceptClaims = claimsLeftOut(deps.except)
  const [events, bookings, holds] = await Promise.all([
    (deps.listEvents ?? listCountedEvents)(business.ownerUserId, { timeMin, timeMax, maxResults: 500, workspaceId: business.workspaceId, strict: true, exceptClaims }),
    liveBookingsBetween(supabase, business.workspaceId, business.ownerUserId, timeMin, timeMax),
    cap ? websiteHolds(supabase, business, { from: timeMin, to: timeMax }, now, deps.except?.websiteBookingId) : [],
  ])
  // A request the owner never answered lapses with its approval: its slot is open again.
  const staleBefore = now - BOOKING_REQUEST_TTL_MS
  const live = bookings.filter((b) => b.id !== deps.except?.bookingId && (b.state === 'confirmed' || Date.parse(b.createdAt) > staleBefore))
  const busy = busyBlocks(deps.except?.eventId ? events.filter((e) => e.id !== deps.except?.eventId) : events, timeMin, timeMax)
  // A day with its fill of jobs is closed, whoever took them: by phone, on the website, on the booking page, by hand.
  const jobs = new Map<string, number>()
  if (cap) for (const at of [...live.filter((b) => b.origin === 'customer').map((b) => b.startsAt), ...holds]) jobs.set(localDay(at, setup.timeZone), (jobs.get(localDay(at, setup.timeZone)) ?? 0) + 1)
  const fullDays = [...jobs].filter(([, n]) => !!cap && n >= cap).map(([day]) => day)
  const closed = fullDays.map((day) => dayBounds(new Date(zonedTime(parseDayKey(day)!, '12:00', setup.timeZone)).toISOString(), setup.timeZone))
  const slots = openSlots({ rules, timeZone: setup.timeZone, now, busy: [...busy, ...closed], bookings: live, ...range })
  return { slots, timeZone: setup.timeZone, rules, fullDays }
}

const claimsLeftOut = (except: FindOpenSlotsDeps['except']) =>
  except?.bookingId || except?.websiteBookingId
    ? { ...(except.bookingId ? { bookingId: except.bookingId } : {}), ...(except.websiteBookingId ? { websiteBookingId: except.websiteBookingId } : {}) }
    : undefined

/** Whether `startIso` is one of the open slots right now; its slot when it is. */
export async function openSlotAt(
  supabase: SupabaseClient,
  business: { workspaceId: string; ownerUserId: string },
  startIso: string,
  deps: FindOpenSlotsDeps = {},
): Promise<{ slot: OpenSlot | null; timeZone: string; rules: BookingRules; full?: boolean }> {
  const at = Date.parse(startIso)
  if (!Number.isFinite(at)) return { slot: null, ...(await bookingSetup(supabase, business)) }
  const now = (deps.now ?? Date.now)()
  const setup = await bookingSetup(supabase, business)
  const found = await findOpenSlots(supabase, business, { fromDate: localDay(at, setup.timeZone), days: 1 }, { ...deps, now: () => now })
  const slot = found.slots.find((s) => Date.parse(s.start) === at) ?? null
  return { slot, timeZone: found.timeZone, rules: found.rules, full: found.fullDays.includes(localDay(at, setup.timeZone)) }
}

/**
 * Whether [start, end) is still free: nothing on the owner's calendar then
 * (an all-day event that day included) and no other live booking (a fresh
 * request or a confirmed one), `exceptBookingId`'s own hold aside (and, for
 * a move, `deps.except`'s booking and calendar event). The owner's yes checks
 * it again before booking. Throws when the calendar can't be read.
 */
export async function isSlotFree(
  supabase: SupabaseClient,
  business: { workspaceId: string; ownerUserId: string },
  slot: { start: string; end: string; exceptBookingId?: string | null },
  deps: FindOpenSlotsDeps = {},
): Promise<boolean> {
  const now = (deps.now ?? Date.now)()
  const from = Date.parse(slot.start)
  const to = Date.parse(slot.end)
  if (!Number.isFinite(from) || !Number.isFinite(to) || to <= from) return false
  // The whole local day around it, so an all-day event that day is seen.
  const timeMin = new Date(from - DAY_MS).toISOString()
  const timeMax = new Date(to + DAY_MS).toISOString()
  const exceptBookingId = slot.exceptBookingId ?? deps.except?.bookingId
  // The booking's own claim on the owner's time isn't in its way.
  const exceptClaims = claimsLeftOut({ ...deps.except, bookingId: exceptBookingId })
  const [events, bookings] = await Promise.all([
    (deps.listEvents ?? listCountedEvents)(business.ownerUserId, { timeMin, timeMax, maxResults: 500, workspaceId: business.workspaceId, strict: true, exceptClaims }),
    liveBookingsBetween(supabase, business.workspaceId, business.ownerUserId, slot.start, slot.end),
  ])
  const staleBefore = now - BOOKING_REQUEST_TTL_MS
  if (bookings.some((b) => b.id !== exceptBookingId && (b.state === 'confirmed' || Date.parse(b.createdAt) > staleBefore))) return false
  const setup = await bookingSetup(supabase, business)
  const day = localDate(from, setup.timeZone)
  // A moved booking's own calendar event never blocks its new time.
  const theirs = deps.except?.eventId
  for (const block of busyBlocks(theirs ? events.filter((e) => e.id !== theirs) : events, timeMin, timeMax)) {
    const s = Date.parse(block.start)
    const e = Date.parse(block.end)
    if (block.allDay ? allDayTakesDay({ start: s, end: e }, day, setup.timeZone) : s < to && e > from) return false
  }
  return true
}
