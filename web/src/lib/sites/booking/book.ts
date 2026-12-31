/**
 * A visitor books a time on a customer's website (POST
 * /api/sites/booking/book, from the websites' host). It is the owner's
 * booking link that is booked (src/lib/booking-links/book.ts bookFromLink):
 * the time is read live again and the database refuses a second booking of
 * one hour, so two people at once get one booking and one "just taken".
 *
 * A post has an id made from its own words. The booking's id is chosen and
 * written beside it first (customer_site_booking), so the same form sent
 * twice, at once or later, is one booking.
 *
 * Limits: the public booking page's (public.ts), with the visitor's scrambled
 * address in place of the computer's, since every visitor comes from our
 * host. Past one, the page asks for days. Server only.
 */
import { randomUUID } from 'node:crypto'
import type { SupabaseClient } from '@supabase/supabase-js'
import { z } from 'zod'
import { dayKey, localDate } from '@/lib/availability/zone'
import { bookFromLink, readGuest, readGuestAnswers, type LinkBookingDeps } from '@/lib/booking-links/book'
import { countClientAttempts, countGuestBookings, countLinkAttempts, recordLinkAttempt } from '@/lib/booking-links/store'
import { ANSWER_MAX, LINK_ATTEMPTS_HOURLY_CAP, LINK_CLIENT_HOURLY_CAP, LINK_GUEST_DAILY_CAP, LINK_QUESTIONS_MAX } from '@/lib/booking-links/types'
import { hostZone } from '@/lib/time-offers/manage'
import { getBooking } from '@/lib/time-offers/store'
import type { MeetingBooking } from '@/lib/time-offers/types'
import { onlineBooking } from './offer'
import { tellSiteBooked } from './owner'
import { timesFor, type TimesDeps } from './times'
import type { BookAnswer, Booked, BookPost } from './wire'

export const BookPostSchema: z.ZodType<BookPost> = z.object({
  id: z.string().regex(/^[0-9a-f]{32}$/),
  siteId: z.string().uuid(),
  visitor: z.string().regex(/^[0-9a-f]{32}$/).nullable(),
  what: z.string().uuid(),
  start: z.string().datetime(),
  name: z.string().max(200),
  email: z.string().max(320),
  phone: z.string().max(60),
  answers: z.record(z.string().max(80), z.string().max(ANSWER_MAX * 4)).refine((a) => Object.keys(a).length <= LINK_QUESTIONS_MAX),
})
export const TimesPostSchema = z.object({ siteId: z.string().uuid(), what: z.string().uuid().optional(), week: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional() })

const HOUR_MS = 3_600_000
const LIVE = new Set<MeetingBooking['state']>(['requested', 'booking', 'confirmed'])

export interface BookDeps extends TimesDeps {
  book?: LinkBookingDeps
  tell?: typeof tellSiteBooked
}

export async function bookedOf(db: SupabaseClient, b: MeetingBooking, change: string | null): Promise<Booked> {
  const pending = b.state === 'booking'
  return { ...(pending ? { pending } : {}), title: b.title, start: b.startsAt, end: b.endsAt, zone: await hostZone(db, b), place: b.location, video: b.video, name: b.guestName, email: b.guestEmail ?? '', asked: b.state === 'requested', change }
}

interface Claim {
  id: string
  booking_id: string
}
/** The booking this post makes: chosen by the first of its copies, and again only once that booking is over. */
async function claimBooking(db: SupabaseClient, site: { id: string; workspaceId: string }, post: BookPost): Promise<Claim> {
  for (let i = 0; i < 4; i++) {
    const { data: have, error } = await db.from('customer_site_booking').select('id, booking_id').eq('site_id', site.id).eq('post_id', post.id).maybeSingle<Claim>()
    if (error) throw new Error(`booking post not read: ${error.message}`)
    if (have) {
      const booking = await getBooking(db, have.booking_id)
      if (!booking || LIVE.has(booking.state)) return have
      const next = randomUUID()
      const { data, error: swapError } = await db.from('customer_site_booking').update({ booking_id: next }).eq('id', have.id).eq('booking_id', have.booking_id).select('id, booking_id')
      if (swapError) throw new Error(`booking post not renewed: ${swapError.message}`)
      if ((data as Claim[] | null)?.length) return { id: have.id, booking_id: next }
      continue
    }
    const { data, error: insertError } = await db.from('customer_site_booking').insert({ site_id: site.id, workspace_id: site.workspaceId, post_id: post.id, link_id: post.what, booking_id: randomUUID() }).select('id, booking_id').single<Claim>()
    if (data) return data
    if (insertError?.code !== '23505') throw new Error(`booking post not kept: ${insertError?.message ?? 'no row'}`)
  }
  throw new Error('the booking post kept changing')
}

export async function bookOnSite(db: SupabaseClient, post: BookPost, deps: BookDeps = {}): Promise<BookAnswer> {
  const now = (deps.now ?? Date.now)()
  const at = await onlineBooking(db, post.siteId)
  if (!at) return { answer: 'off' }
  const { site, offered } = at
  const things = offered.map((o) => o.thing)
  const one = offered.find((o) => o.link.id === post.what)
  if (!one) return { answer: 'ask', things, what: null }
  const { link } = one
  const ask: BookAnswer = { answer: 'ask', things, what: link.id }

  const input = { start: post.start, name: post.name, email: post.email, phone: post.phone, answers: post.answers }
  // The time and the link to change it go to an email: without one there is no booking here, whatever else they left.
  if (!post.email.trim()) return { answer: 'fix', field: 'email', say: 'Add your email, so the time can reach you.' }
  const guest = readGuest(input)
  if (!guest.ok) return { answer: 'fix', field: guest.field ?? 'name', say: guest.message }
  const answers = readGuestAnswers(link, post.answers)
  if (!answers.ok) return { answer: 'fix', field: answers.field ?? 'name', say: answers.message }

  // The same form again, before any limit: they have their booking.
  const { data: sent, error } = await db.from('customer_site_booking').select('id, booking_id').eq('site_id', site.id).eq('post_id', post.id).maybeSingle<Claim>()
  if (error) throw new Error(`booking post not read: ${error.message}`)
  const theirs = async (bookingId: string) => {
    const b = await getBooking(db, bookingId)
    return b && LIVE.has(b.state) ? b : null
  }
  const before = sent && (await theirs(sent.booking_id))
  // The link to change it only goes out with the booking itself: this answer goes to whoever knows the same words.
  if (before) return { answer: 'ok', booked: await bookedOf(db, before, null) }

  const hour = new Date(now - HOUR_MS).toISOString()
  if (post.visitor && (await countClientAttempts(db, post.visitor, hour)) >= LINK_CLIENT_HOURLY_CAP) return ask
  if ((await countLinkAttempts(db, link.id, hour)) >= LINK_ATTEMPTS_HOURLY_CAP) return ask
  if ((await countGuestBookings(db, link.id, new Date(now - 24 * HOUR_MS).toISOString(), { email: guest.email, phone: guest.phone })) >= LINK_GUEST_DAILY_CAP) return ask
  await recordLinkAttempt(db, link.id, post.visitor)

  const claim = await claimBooking(db, site, post)
  const result = await bookFromLink(db, { link, input }, { now: deps.now, ...(deps.readTimes ? { readTimes: deps.readTimes } : {}), ...deps.book, newId: () => claim.booking_id })
  if (result.ok && result.booking.id === claim.booking_id) {
    if (result.booking.state === 'requested') await (deps.tell ?? tellSiteBooked)(db, result.booking)
    return { answer: 'ok', booked: await bookedOf(db, result.booking, result.already ? null : result.manageUrl) }
  }
  if (result.ok) {
    // This time is booked already under the same email or phone number: that booking stays as it was made.
    await db.from('customer_site_booking').delete().eq('id', claim.id).eq('booking_id', claim.booking_id)
    // The same email is theirs, in the words they typed now. A phone number alone may be anybody's: to them the time is
    // taken, and nothing of whoever has it is shown.
    if (guest.email && result.booking.guestEmail === guest.email) return { answer: 'ok', booked: { ...(await bookedOf(db, result.booking, null)), name: guest.name, email: guest.email } }
  }
  // A copy of this form, side by side, made it meanwhile.
  const made = result.ok ? null : await theirs(claim.booking_id)
  if (made) return { answer: 'ok', booked: await bookedOf(db, made, null) }
  if (!result.ok && result.code === 'BAD_INPUT' && result.field && result.field !== 'start') return { answer: 'fix', field: result.field, say: result.message }
  if (!result.ok && result.code !== 'SLOT_TAKEN') {
    // Their calendar couldn't be read, or won't take it: the owner hears that once, with the page asking for days meanwhile.
    if (result.code === 'UNAVAILABLE') await timesFor(db, at, { what: link.id }, deps)
    return ask
  }
  // That day's other times. Its date is the shop's: one side of midnight or the other, by the zone the week comes back in.
  const asked = (key: string) => timesFor(db, at, { what: link.id, week: key }, deps)
  let times = await asked(post.start.slice(0, 10))
  if (times.answer !== 'ok') return times
  const day = dayKey(localDate(Date.parse(post.start), times.zone))
  if (!times.days.some((d) => d.day === day)) times = await asked(day)
  return times.answer === 'ok' ? { answer: 'taken', day, times } : times
}
