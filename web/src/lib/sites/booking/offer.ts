/**
 * What a website lets people book: its owner's own booking links
 * (src/lib/booking-links), and never a second calendar. A link is offered
 * when it is the site's owner's, with them as its one host, in the site's
 * workspace, on, and with no form in front (the Book page has one step). One
 * that was turned off or deleted since the version was made is left out when
 * a visitor asks. Server only.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { createLink, type LinkResult } from '@/lib/booking-links/links'
import type { CreateLinkInput } from '@/lib/booking-links/input'
import { listLinks } from '@/lib/booking-links/store'
import { LINK_LIMITS, LINK_TITLE_MAX, type BookingLink } from '@/lib/booking-links/types'
import { getBusinessProfile } from '@/lib/customers/store'
import type { BusinessProfile } from '@/lib/customers/types'
import { writableCalendarAccounts } from '@/lib/time-offers/host-calendar'
import { wordsStop } from '../check-safety'
import { getSiteById, getVersion, withOwner } from '../store'
import type { CustomerSite, SiteBooking, SiteContent } from '../types'
import type { BookThing } from './wire'

/** Whether this link can be on this person's website. Pure. */
export function canOffer(link: BookingLink, site: Pick<CustomerSite, 'workspaceId' | 'ownerUserId'>): boolean {
  return link.purpose === 'meeting' && link.workspaceId === site.workspaceId && link.ownerUserId === site.ownerUserId && link.hostMode === 'one' && link.hosts.length <= 1 && (link.hosts[0]?.userId ?? link.ownerUserId) === site.ownerUserId && !link.formId
}

/** Every link of the owner's that could be on the site, on or off. */
export async function possibleLinks(db: SupabaseClient, site: Pick<CustomerSite, 'workspaceId' | 'ownerUserId'>): Promise<BookingLink[]> {
  return (await listLinks(db, { workspaceId: site.workspaceId })).filter((l) => canOffer(l, site))
}

/** As visitors read it, or null when its words can't be on a website made here (../check-safety.ts). Pure. */
export function thingOf(link: BookingLink): BookThing | null {
  const video = link.video || link.callHere
  const place = video ? null : link.location?.trim() || null
  if (wordsStop([link.title, place ?? '', ...link.questions.map((q) => q.label)])) return null
  const description = link.description?.trim() || null
  return {
    id: link.id,
    title: link.title,
    minutes: link.durationMinutes,
    place,
    video,
    description: description && !wordsStop([description]) ? description : null,
    questions: link.questions.map((q) => ({ id: q.id, label: q.label, required: q.required, kind: q.kind })),
    asksFirst: link.askFirst,
  }
}

export interface Offered {
  link: BookingLink
  thing: BookThing
}
/** The version's links that can be booked now, in its order. */
export async function offeredNow(db: SupabaseClient, site: Pick<CustomerSite, 'workspaceId' | 'ownerUserId'>, booking: SiteBooking): Promise<Offered[]> {
  const links = new Map((await possibleLinks(db, site)).filter((l) => l.active).map((l) => [l.id, l]))
  return booking.links.flatMap((id) => {
    const link = links.get(id)
    const thing = link && thingOf(link)
    return link && thing ? [{ link, thing }] : []
  })
}

/** The Book page people see now: read from the version that is online, whatever the host says. Null: there is none. */
export async function onlineBooking(db: SupabaseClient, siteId: string): Promise<{ site: CustomerSite; content: SiteContent; offered: Offered[] } | null> {
  const seen = await getSiteById(db, siteId)
  if (!seen || seen.status !== 'online' || !seen.liveVersionId) return null
  const content = (await getVersion(db, seen.id, seen.liveVersionId))?.content
  if (!content?.booking) return null
  // Someone who left the business can't be booked through its website any more.
  const site = await withOwner(db, seen)
  return { site, content, offered: await offeredNow(db, site, content.booking) }
}

export interface OwnerCalendar {
  id: string
  provider: 'google' | 'microsoft'
  label: string
  /** When its sign-in ended, until they sign in again. */
  endedAt: string | null
}
/** The calendar the owner's bookings go to, or null when none is connected. */
export async function ownerCalendar(db: SupabaseClient, site: Pick<CustomerSite, 'workspaceId' | 'ownerUserId'>): Promise<OwnerCalendar | null> {
  if (!site.ownerUserId) return null
  const accounts = await writableCalendarAccounts(db, site.ownerUserId, site.workspaceId)
  if (!accounts.length) return null
  const { data, error } = await db.from('connected_account').select('id, reauth_required_at').in('id', accounts.map((a) => a.id))
  if (error) throw new Error(`calendar sign-in not read: ${error.message}`)
  const ended = new Map(((data ?? []) as Array<{ id: string; reauth_required_at: string | null }>).map((r) => [r.id, r.reauth_required_at]))
  // Every one of theirs is read before a time is offered, so one that needs a sign-in stops them all.
  const stopped = accounts.find((a) => ended.get(a.id))
  const one = stopped ?? accounts[0]
  return { ...one, endedAt: ended.get(one.id) ?? null }
}

const clamp = (n: number, [min, max]: readonly [number, number]) => Math.min(max, Math.max(min, Math.round(n)))
const upper = (s: string) => `${s.charAt(0).toUpperCase()}${s.slice(1)}`

/** The first thing to book, from what the business told us: its own word, length, hours and lead time, at its one place. Pure. */
export function suggestLink(profile: BusinessProfile | null, content: Pick<SiteContent, 'pages'> | null): CreateLinkInput {
  const places = content?.pages.flatMap((p) => p.blocks).flatMap((b) => (b.type === 'places' ? b.items : [])) ?? []
  const place = places.length === 1 ? (places[0].address?.text ?? null) : null
  const word = profile?.bookingKind?.trim()
  const title = upper(word && word.toLowerCase() !== 'job' ? word : 'appointment').slice(0, LINK_TITLE_MAX)
  const base = { title, video: false, ...(place ? { location: place.slice(0, 200) } : {}) }
  if (!profile) return { ...base, notice_minutes: 1440, window_days: 30 }
  const day = [{ start: profile.bookingStart.slice(0, 5), end: profile.bookingEnd.slice(0, 5) }]
  const weekly = profile.bookingWeekly ?? Array.from({ length: 7 }, (_, i) => (profile.bookingDays.includes(i) ? day : []))
  return {
    ...base,
    duration_minutes: clamp(profile.slotMinutes, LINK_LIMITS.durationMinutes),
    notice_minutes: clamp(profile.leadHours * 60, LINK_LIMITS.noticeMinutes),
    window_days: clamp(profile.horizonDays, LINK_LIMITS.windowDays),
    ...(weekly.some((d) => d.length) ? { weekly_hours: weekly.map((d) => d.map((r) => ({ start: r.start, end: r.end }))), ...(profile.timeZone ? { time_zone: profile.timeZone } : {}) } : {}),
  }
}

/** Makes that first link, for the site's owner: it opens their calendar, so only they (or their agent on their own turn) do this. */
export async function makeFirstLink(db: SupabaseClient, site: Pick<CustomerSite, 'workspaceId' | 'ownerUserId' | 'draft'>): Promise<LinkResult> {
  return createLink(db, { workspaceId: site.workspaceId, userId: site.ownerUserId }, suggestLink(await getBusinessProfile(db, site.workspaceId), site.draft))
}
