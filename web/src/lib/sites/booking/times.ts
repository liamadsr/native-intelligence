/**
 * The open times of one thing on a website's Book page, a week at a time
 * (POST /api/sites/booking/times, and the app's own preview). Read live, as
 * the booking link's own page does: a calendar that can't be read is never
 * "open", it is the form that asks for days. The answer never says who has
 * booked, nor why a time isn't there. Weeks are seven days from today, in the
 * shop's own zone. Server only.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { addDays, dayKey, localDate, parseDayKey, zonedTime } from '@/lib/availability/zone'
import { readLinkTimes, type LinkTimesResult } from '@/lib/booking-links/times'
import type { BookingLink } from '@/lib/booking-links/types'
import type { CustomerSite } from '../types'
import { onlineBooking, ownerCalendar, type Offered } from './offer'
import { tellFull, tellSignedOut } from './owner'
import type { TimesAnswer, TimesPost } from './wire'

const WEEK = 7
/** What one read covers, and how long nothing has to be free before the page asks for days instead. */
const AHEAD_DAYS = 30

export interface TimesDeps {
  now?: () => number
  readTimes?: (link: BookingLink, range: { from: number; to: number }) => Promise<LinkTimesResult>
  /** The owner's emails about a calendar that signed out, or a month that is full. */
  signedOut?: typeof tellSignedOut
  full?: typeof tellFull
}

/** The week of `offered` asked for, or the first with a time in it. */
export async function weekOf(offered: readonly Offered[], ask: { what?: string; week?: string }, deps: { now: number; read: NonNullable<TimesDeps['readTimes']> }): Promise<TimesAnswer> {
  const things = offered.map((o) => o.thing)
  const one = offered.find((o) => o.link.id === ask.what) ?? offered[0]
  if (!one) return { answer: 'ask', things, what: null }
  const unknown: TimesAnswer = { answer: 'ask', things, what: one.link.id }
  const { now } = deps
  const first = await deps.read(one.link, { from: now, to: now + (AHEAD_DAYS + 1) * 86_400_000 })
  if (!first.known) return unknown
  const zone = first.timeZone
  const today = localDate(now, zone)
  const days = Math.min(AHEAD_DAYS, one.link.windowDays)
  const last = Math.floor(one.link.windowDays / WEEK)
  const dayAt = (n: number) => dayKey(addDays(today, n))
  const nth = (key: string) => {
    const d = parseDayKey(key)
    return d ? Math.round((Date.UTC(d.y, d.m - 1, d.d) - Date.UTC(today.y, today.m - 1, today.d)) / 86_400_000) : null
  }
  // A few days with nothing in them can be a weekend: only a whole week and more is "every time is taken".
  if (!first.slots.length && days - one.link.noticeMinutes / 1440 < WEEK) return unknown
  if (!first.slots.length) return { answer: 'none_free', things, what: one.link.id, until: dayAt(days) }
  const asked = ask.week ? nth(ask.week) : null
  const week = asked === null ? Math.floor(nth(dayKey(localDate(first.slots[0].start, zone)))! / WEEK) : Math.min(last, Math.max(0, Math.floor(asked / WEEK)))
  let { slots } = first
  if ((week + 1) * WEEK > AHEAD_DAYS) {
    // Further ahead than the first read: that week on its own.
    const more = await deps.read(one.link, { from: zonedTime(addDays(today, week * WEEK), '00:00', zone), to: zonedTime(addDays(today, (week + 1) * WEEK), '00:00', zone) })
    if (!more.known) return unknown
    slots = more.slots
  }
  const byDay = new Map<string, string[]>()
  for (const s of slots) {
    const key = dayKey(localDate(s.start, zone))
    byDay.set(key, [...(byDay.get(key) ?? []), new Date(s.start).toISOString()])
  }
  return {
    answer: 'ok',
    things,
    what: one.link.id,
    zone,
    days: Array.from({ length: WEEK }, (_, i) => dayAt(week * WEEK + i)).map((day) => ({ day, starts: byDay.get(day) ?? [] })),
    before: week > 0 ? dayAt((week - 1) * WEEK) : null,
    after: week < last ? dayAt((week + 1) * WEEK) : null,
  }
}

export const readerOf = (db: SupabaseClient, deps: Pick<TimesDeps, 'readTimes'>, now: number): NonNullable<TimesDeps['readTimes']> => deps.readTimes ?? ((link, range) => readLinkTimes(link, range, { supabase: db, now: () => now }))

/** The answer for a site that is online, and its owner told when it can't show times. */
export async function timesFor(db: SupabaseClient, at: { site: CustomerSite; offered: readonly Offered[] }, ask: { what?: string; week?: string }, deps: TimesDeps = {}): Promise<TimesAnswer> {
  const now = (deps.now ?? Date.now)()
  // A calendar we can read but not write to (the desktop app's own) can't take a booking: its times aren't open.
  if (!(await ownerCalendar(db, at.site))) return { answer: 'ask', things: at.offered.map((o) => o.thing), what: at.offered.find((o) => o.link.id === ask.what)?.link.id ?? at.offered[0]?.link.id ?? null }
  const out = await weekOf(at.offered, ask, { now, read: readerOf(db, deps, now) })
  try {
    if (out.answer === 'ask' && out.what) await (deps.signedOut ?? tellSignedOut)(db, at.site)
    if (out.answer === 'none_free') await (deps.full ?? tellFull)(db, at.site, at.offered.find((o) => o.link.id === out.what)!.link, out.until)
  } catch (err) {
    console.warn('[sites] owner not told about booking:', err instanceof Error ? err.message : err)
  }
  return out
}

/** Questions under way: many visitors at once are one read of the calendar. Never kept after it. */
const asking = new Map<string, Promise<TimesAnswer>>()
export async function bookingTimes(db: SupabaseClient, post: TimesPost, deps: TimesDeps = {}): Promise<TimesAnswer> {
  const key = `${post.siteId} ${post.what ?? ''} ${post.week ?? ''}`
  const under = asking.get(key)
  if (under) return under
  const read = (async (): Promise<TimesAnswer> => {
    const at = await onlineBooking(db, post.siteId)
    return at ? timesFor(db, at, post, deps) : { answer: 'off' }
  })()
  asking.set(key, read)
  try {
    return await read
  } finally {
    asking.delete(key)
  }
}
