/**
 * The emails a website's owner gets about booking (../../email/owner-outbox.ts
 * sends each once):
 *
 *   booked, moved, cancelled   one each, for bookings made on the website and
 *                              changes the customer made. Replying goes to
 *                              the customer. One switch turns these three off
 *                              (customer_site.booking_email). A booking that
 *                              asks first has its email when it is asked for,
 *                              and no second one at the yes.
 *   calendar signed out        one each time a calendar's sign-in ends: until
 *                              then the page asks people for days.
 *   full                       once per thing, the first time nothing is free.
 *
 * A customer's words are escaped where the email is made. Server only. The
 * three about a booking never throw: a booking is never undone by its email.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { appUrl } from '@/lib/app-url'
import type { BookingLink } from '@/lib/booking-links/types'
import { oweOwnerEmail, sendOwedEmails, type Owed } from '@/lib/email/owner-outbox'
import type { OwnerEmail } from '@/lib/email/owner-email'
import { hostZone } from '@/lib/time-offers/manage'
import { BOOKING_COLUMNS, toBooking, type BookingRow } from '@/lib/time-offers/store'
import type { MeetingBooking } from '@/lib/time-offers/types'
import { withOwner } from '../store'
import type { CustomerSite } from '../types'
import { onlineBooking, ownerCalendar } from './offer'
import { clock, dateWords, shortWhen, span } from './page'

export const bookingTabUrl = (workspaceId: string) => `${appUrl()}/account?page=website&tab=booking&workspace=${workspaceId}`
const calendarUrl = (workspaceId: string) => `${appUrl()}/account?page=calendar&workspace=${workspaceId}`
const SIGN_IN = () => `${appUrl()}/account/settings/connectors`

const firstName = (name: string) => name.trim().split(/\s+/)[0]
const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s)
const long = (iso: string, zone: string) => new Intl.DateTimeFormat('en-US', { timeZone: zone, weekday: 'long', month: 'long', day: 'numeric' }).format(Date.parse(iso))
const thing = (title: string) => {
  const t = clip(title.trim(), 60)
  // "a wedding talk", and "Wedding Consultation (30 min)" as it is written.
  return /^[A-Z][a-z]+(?: [a-z]+)*$/.test(t) ? `${/^[AEIOU]/.test(t) ? 'an' : 'a'} ${t.toLowerCase()}` : `“${t}”`
}

export type BookingNews = { kind: 'booked' } | { kind: 'moved'; fromIso: string } | { kind: 'cancelled' }

/** What it says. Pure. */
export function bookingEmail(b: Pick<MeetingBooking, 'guestName' | 'guestEmail' | 'guestPhone' | 'workspaceId' | 'title' | 'startsAt' | 'endsAt' | 'location' | 'video' | 'answers' | 'state'> & Partial<Pick<MeetingBooking, 'calendarEventId'>>, zone: string, news: BookingNews): OwnerEmail {
  const name = clip(b.guestName, 80)
  const first = clip(firstName(b.guestName), 40)
  const dayTime = (iso: string) => `${new Intl.DateTimeFormat('en-US', { timeZone: zone, weekday: 'long' }).format(Date.parse(iso))} at ${clock(iso, zone).replace(':00', '')}`
  const foot = b.guestEmail ? [`If you reply to this email, it goes to ${first}.`] : []
  const footLink = { label: 'Change what you’re emailed about', url: bookingTabUrl(b.workspaceId) }
  const calendar = { label: 'Open your calendar', url: calendarUrl(b.workspaceId) }
  if (news.kind === 'cancelled')
    return { subject: `${name} cancelled ${thing(b.title)}, ${dayTime(b.startsAt)}`, title: `${first} cancelled ${shortWhen(b.startsAt, zone)}`, paragraphs: [`${b.calendarEventId ? 'It’s off your calendar, and ' : ''}${long(b.startsAt, zone)}, ${span(b.startsAt, b.endsAt, zone)} is open again.`], button: calendar, foot, footLink }
  if (news.kind === 'moved')
    return { subject: `${name} moved ${thing(b.title)} to ${dayTime(b.startsAt)}`, title: `${first} moved to ${shortWhen(b.startsAt, zone)}`, paragraphs: [`It’s moved on your calendar: ${long(b.startsAt, zone)}, ${span(b.startsAt, b.endsAt, zone)}. ${shortWhen(news.fromIso, zone)} is open again.`], button: calendar, foot, footLink }
  const asks = b.state === 'requested'
  return {
    subject: `${name} ${asks ? 'asked for' : 'booked'} ${thing(b.title)}, ${dayTime(b.startsAt)}`,
    title: `${long(b.startsAt, zone)}, ${span(b.startsAt, b.endsAt, zone)}`,
    paragraphs: [asks ? `${name} asked for this on your website. It’s held, and waits for your yes.` : `${name} booked this on your website. It’s on your calendar.`],
    facts: [
      ...(b.video ? [['Where', 'Online'] as [string, string]] : b.location ? [['Where', b.location] as [string, string]] : []),
      ...(b.guestEmail ? [['Email', b.guestEmail] as [string, string]] : []),
      ...(b.guestPhone ? [['Phone', b.guestPhone] as [string, string]] : []),
      ...b.answers.slice(0, 10).map((a): [string, string] => [clip(a.label, 80), clip(a.answer, 280)]),
    ],
    button: asks ? { label: 'Read it and answer', url: `${appUrl()}/account` } : calendar,
    foot,
    footLink,
  }
}

const keyOf = (b: Pick<MeetingBooking, 'id' | 'rescheduleCount'>, news: BookingNews) => `site-booking:${b.id}:${news.kind}${news.kind === 'moved' ? `:${b.rescheduleCount}` : ''}`

/** One email about a booking, when it was made on a website. */
export async function tellSiteBooking(db: SupabaseClient, booking: MeetingBooking, news: BookingNews): Promise<void> {
  if (booking.source !== 'link') return
  try {
    const { data: row, error } = await db.from('customer_site_booking').select('site_id').eq('booking_id', booking.id).limit(1).maybeSingle<{ site_id: string }>()
    if (error) throw new Error(error.message)
    if (!row) return
    const { data: site, error: siteError } = await db.from('customer_site').select('booking_email').eq('id', row.site_id).maybeSingle<{ booking_email: boolean }>()
    if (siteError) throw new Error(siteError.message)
    const key = keyOf(booking, news)
    const owed: Owed = { workspaceId: booking.workspaceId, userId: booking.hostUserId, key, kind: `site_booking_${news.kind}`, email: bookingEmail(booking, await hostZone(db, booking), news), replyTo: booking.guestEmail, thread: `site-booking-${booking.id}` }
    const off = site?.booking_email === false
    if ((await oweOwnerEmail(db, owed, { off })) && !off) await sendOwedEmails(db, key)
  } catch (err) {
    console.warn(`[sites] owner not emailed about booking ${booking.id}:`, err instanceof Error ? err.message : err)
  }
}
export const tellSiteBooked = (db: SupabaseClient, booking: MeetingBooking) => tellSiteBooking(db, booking, { kind: 'booked' })

const CALENDARS = { google: ['Google', 'Google Calendar'], microsoft: ['Microsoft', 'Outlook'] } as const

/** The owner's calendar needs signing in again: one email for each time that happens. True when it does. */
export async function tellSignedOut(db: SupabaseClient, seen: CustomerSite): Promise<boolean> {
  const site = await withOwner(db, seen)
  const calendar = await ownerCalendar(db, site)
  if (!calendar?.endedAt) return false
  const key = `site-calendar:${site.id}:${calendar.id}:${Date.parse(calendar.endedAt)}`
  const [who, what] = CALENDARS[calendar.provider]
  const { data } = await db.from('business_profile').select('time_zone').eq('workspace_id', site.workspaceId).maybeSingle<{ time_zone: string | null }>()
  const at = data?.time_zone ? ` at ${clock(calendar.endedAt, data.time_zone)}` : ''
  const email: OwnerEmail = {
    subject: 'Your website can’t see your calendar',
    title: `Sign in to ${what} again`,
    paragraphs: [`${who} ended the connection${at}. Until you sign in, your Book page asks people which days suit them, so nobody gets a time you can’t keep.`, 'What’s booked already stays as it is.'],
    button: { label: 'Sign in again', url: SIGN_IN() },
    foot: ['The times come back by themselves after that.'],
  }
  if (await oweOwnerEmail(db, { workspaceId: site.workspaceId, userId: site.ownerUserId, key, kind: 'site_calendar', email })) await sendOwedEmails(db, key)
  return true
}

/** Nothing free for a month: one email, the first time. */
export async function tellFull(db: SupabaseClient, seen: CustomerSite, link: Pick<BookingLink, 'id' | 'title'>, until: string): Promise<void> {
  const site = await withOwner(db, seen)
  const key = `site-full:${site.id}:${link.id}`
  const email: OwnerEmail = {
    subject: `Your website has no free times left for ${thing(link.title).replace(/^an? /, '')}`,
    title: `Every time is taken until ${dateWords(until)}`,
    paragraphs: ['Your Book page now asks people which days suit them, and each one lands in Leads.', 'If you want to take more, open more hours for it. The page shows them within a minute.'],
    button: { label: 'Open more hours', url: bookingTabUrl(site.workspaceId) },
    foot: ['You’re told this once. Your website shows times again by itself when one is free.'],
  }
  if (await oweOwnerEmail(db, { workspaceId: site.workspaceId, userId: site.ownerUserId, key, kind: 'site_full', email })) await sendOwedEmails(db, key)
}

/**
 * The cron's pass: emails that didn't go are tried again, a booking whose
 * email was never noted (a server that stopped in between) gets it now, a
 * customer's cancellation too, and
 * the owner of a site hears about a calendar that signed out even when nobody
 * opens the page.
 */
export async function bookingEmailsPass(db: SupabaseClient, now = Date.now()): Promise<{ sent: number; found: number; signedOut: number }> {
  let found = 0
  const { data: posts, error } = await db.from('customer_site_booking').select('booking_id').gte('created_at', new Date(now - 86_400_000).toISOString()).order('created_at', { ascending: false }).limit(200)
  if (error) throw new Error(`site bookings not read: ${error.message}`)
  const ids = ((posts ?? []) as Array<{ booking_id: string }>).map((p) => p.booking_id)
  if (ids.length) {
    const { data: told, error: toldError } = await db.from('owner_email').select('once_key').in('once_key', ids.map((id) => `site-booking:${id}:booked`))
    if (toldError) throw new Error(`owner emails not read: ${toldError.message}`)
    const have = new Set(((told ?? []) as Array<{ once_key: string }>).map((t) => t.once_key))
    const missing = ids.filter((id) => !have.has(`site-booking:${id}:booked`))
    if (missing.length) {
      const { data: rows, error: rowsError } = await db.from('meeting_booking').select(BOOKING_COLUMNS).in('id', missing).in('state', ['requested', 'confirmed'])
      if (rowsError) throw new Error(`bookings not read: ${rowsError.message}`)
      for (const row of (rows ?? []) as unknown as BookingRow[]) {
        await tellSiteBooked(db, toBooking(row))
        found++
      }
    }
  }
  // Two minutes old at least: a cancellation the calendar refuses is taken back.
  const { data: gone, error: goneError } = await db.from('meeting_booking').select(BOOKING_COLUMNS).eq('source', 'link').eq('state', 'cancelled').eq('cancelled_by', 'guest').gte('cancelled_at', new Date(now - 86_400_000).toISOString()).lt('cancelled_at', new Date(now - 120_000).toISOString()).limit(200)
  if (goneError) throw new Error(`cancelled bookings not read: ${goneError.message}`)
  const cancelled = ((gone ?? []) as unknown as BookingRow[]).map(toBooking)
  if (cancelled.length) {
    const { data: told, error: toldError } = await db.from('owner_email').select('once_key').in('once_key', cancelled.map((b) => keyOf(b, { kind: 'cancelled' })))
    if (toldError) throw new Error(`owner emails not read: ${toldError.message}`)
    const have = new Set(((told ?? []) as Array<{ once_key: string }>).map((t) => t.once_key))
    for (const b of cancelled) if (!have.has(keyOf(b, { kind: 'cancelled' }))) await tellSiteBooking(db, b, { kind: 'cancelled' })
  }
  let signedOut = 0
  const { data: ended, error: endedError } = await db.from('connected_account').select('user_id').eq('capability', 'calendar').eq('is_enabled', true).gte('reauth_required_at', new Date(now - 86_400_000).toISOString()).limit(200)
  if (endedError) throw new Error(`calendars not read: ${endedError.message}`)
  const owners = [...new Set(((ended ?? []) as Array<{ user_id: string }>).map((r) => r.user_id))]
  if (owners.length) {
    const { data: sites, error: sitesError } = await db.from('customer_site').select('id').in('owner_user_id', owners).eq('status', 'online').limit(200)
    if (sitesError) throw new Error(`websites not read: ${sitesError.message}`)
    for (const { id } of (sites ?? []) as Array<{ id: string }>) {
      const at = await onlineBooking(db, id)
      if (at && (await tellSignedOut(db, at.site).catch(() => false))) signedOut++
    }
  }
  return { sent: await sendOwedEmails(db, null, { now: () => now }), found, signedOut }
}
