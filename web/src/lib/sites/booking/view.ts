/** The Booking tab, and what it changes. Service role: the route checked the person and their workspace first. */
import type { SupabaseClient } from '@supabase/supabase-js'
import { z } from 'zod'
import { clockMinutes } from '@/lib/availability/zone'
import type { DayRange } from '@/lib/availability/engine'
import { readWorkingHours } from '@/lib/availability/schedule'
import { changeLink } from '@/lib/booking-links/links'
import { LINK_DEFAULTS, type BookingLink } from '@/lib/booking-links/types'
import { getBusinessProfile } from '@/lib/customers/store'
import { siteHostName, siteUrl } from '../hosting'
import { getVersion, withOwner } from '../store'
import { BOOK_BUTTON, SITE_LIMITS, type CustomerSite } from '../types'
import { changeBooking, type BookingChanged, type DraftDeps } from './draft'
import { ownerCalendar, possibleLinks, suggestLink, thingOf } from './offer'
import { thingLine } from './page'
import type { BookingAction, BookingView, ComingUp } from './view-types'

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
const hour = (hhmm: string) => {
  const m = clockMinutes(hhmm)
  const [h, min] = [Math.floor(m / 60), m % 60]
  return `${h % 12 || 12}${min ? `:${String(min).padStart(2, '0')}` : ''} ${h % 24 < 12 ? 'AM' : 'PM'}`
}
const ranges = (day: readonly DayRange[]) => day.map((r) => `${hour(r.start)} to ${hour(r.end)}`).join(' and ')

/** "Tuesday to Friday, 10 AM to 4 PM"; days with other hours are said on their own. Pure. */
export function hoursWords(week: ReadonlyArray<readonly DayRange[]>): string {
  // Monday first, as a week is read.
  const order = [1, 2, 3, 4, 5, 6, 0]
  const runs: Array<{ days: number[]; words: string }> = []
  for (const d of order) {
    const words = ranges(week[d] ?? [])
    const last = runs.at(-1)
    if (last && last.words === words) last.days.push(d)
    else runs.push({ days: [d], words })
  }
  const open = runs.filter((r) => r.words)
  if (!open.length) return 'No open hours'
  return open.map((r) => `${r.days.length > 1 ? `${DAYS[r.days[0]]} to ${DAYS[r.days.at(-1)!]}` : DAYS[r.days[0]]}, ${r.words}`).join('; ')
}
/** "At least a day ahead, and up to 30 days out." Pure. */
export function aheadWords(noticeMinutes: number, windowDays: number): string {
  const h = Math.round(noticeMinutes / 60)
  const notice = noticeMinutes < 60 ? (noticeMinutes ? `${noticeMinutes} minutes` : null) : h % 24 === 0 ? (h === 24 ? 'a day' : `${h / 24} days`) : h === 1 ? 'an hour' : `${h} hours`
  return `${notice ? `At least ${notice} ahead, and up` : 'Up'} to ${windowDays} days out`
}

async function comingUp(db: SupabaseClient, site: CustomerSite, now: Date): Promise<ComingUp[]> {
  const { data, error } = await db.from('meeting_booking').select('id, title, starts_at, ends_at, guest_name, state').eq('workspace_id', site.workspaceId).eq('host_user_id', site.ownerUserId).in('state', ['requested', 'booking', 'confirmed']).gte('ends_at', now.toISOString()).order('starts_at', { ascending: true }).limit(5)
  if (error) throw new Error(`bookings read failed: ${error.message}`)
  const rows = (data ?? []) as Array<{ id: string; title: string; starts_at: string; ends_at: string; guest_name: string; state: string }>
  if (!rows.length) return []
  const { data: made, error: madeError } = await db.from('customer_site_booking').select('booking_id').in('booking_id', rows.map((r) => r.id))
  if (madeError) throw new Error(`website bookings read failed: ${madeError.message}`)
  const onSite = new Set(((made ?? []) as Array<{ booking_id: string }>).map((m) => m.booking_id))
  return rows.map((r) => ({ id: r.id, title: r.title, start: r.starts_at, end: r.ends_at, name: r.guest_name, onSite: onSite.has(r.id), asked: r.state === 'requested' }))
}

export async function readBookingView(db: SupabaseClient, seen: CustomerSite, userId: string, deps: { address?: (id: string) => Promise<string | null>; now?: () => Date } = {}): Promise<BookingView> {
  const site = await withOwner(db, seen)
  const who = { workspaceId: site.workspaceId, userId: site.ownerUserId }
  const address = deps.address ?? (async (id: string) => (await db.auth.admin.getUserById(id)).data.user?.email ?? null)
  const [live, links, calendar, profile, working, coming, email, flag] = await Promise.all([
    site.status === 'online' && site.liveVersionId ? getVersion(db, site.id, site.liveVersionId) : null,
    possibleLinks(db, site),
    ownerCalendar(db, site),
    getBusinessProfile(db, site.workspaceId),
    readWorkingHours(db, who),
    comingUp(db, site, deps.now?.() ?? new Date()),
    address(site.ownerUserId).catch(() => null),
    db.from('customer_site').select('booking_email').eq('id', site.id).maybeSingle<{ booking_email: boolean }>(),
  ])
  if (flag.error) throw new Error(`website read failed: ${flag.error.message}`)
  const picked = site.draft?.booking?.links ?? []
  const at = (id: string) => (picked.includes(id) ? picked.indexOf(id) : SITE_LIMITS.bookable)
  const weekOf = (l: Pick<BookingLink, 'weeklyHours'>) => l.weeklyHours ?? working.weekly
  const first = suggestLink(profile, site.draft)
  // Their other meetings and their address are theirs: a colleague sees what came in on the website.
  const mine = site.ownerUserId === userId
  const lead = links.find((l) => picked.includes(l.id)) ?? links.find((l) => l.active)
  const firstWeek = first.weekly_hours ?? working.weekly
  return {
    live: !!live?.content.booking,
    on: !!site.draft?.booking,
    button: site.draft?.booking?.button ?? BOOK_BUTTON,
    host: `${siteHostName(site.address)}/book`,
    url: `${siteUrl(site.address)}/book`,
    mine,
    calendar: calendar && { state: calendar.endedAt ? 'signed_out' : 'ready', provider: calendar.provider, label: calendar.label },
    things: [...links].sort((a, b) => at(a.id) - at(b.id)).map((l) => {
      const thing = thingOf(l)
      return { id: l.id, title: l.title, line: `${thingLine({ minutes: l.durationMinutes, place: l.location, video: l.video || l.callHere })}, ${hoursWords(weekOf(l))}`, on: picked.includes(l.id), asksFirst: l.askFirst, blocked: !thing ? 'words' : l.active ? null : 'off' }
    }),
    first: links.some((l) => l.active && thingOf(l)) ? null : { title: first.title, line: thingLine({ minutes: first.duration_minutes ?? LINK_DEFAULTS.durationMinutes, place: first.location ?? null, video: false }) },
    hours: hoursWords(lead ? weekOf(lead) : firstWeek),
    ahead: lead ? aheadWords(lead.noticeMinutes, lead.windowDays) : aheadWords(first.notice_minutes ?? LINK_DEFAULTS.noticeMinutes, first.window_days ?? LINK_DEFAULTS.windowDays),
    zone: (lead?.weeklyHours ? lead.timeZone : null) ?? working.timeZone,
    email: { address: mine ? email : null, on: flag.data?.booking_email !== false },
    coming: coming.filter((c) => mine || c.onSite),
  }
}

const ids = z.array(z.string().uuid()).min(1).max(SITE_LIMITS.bookable)
export const BookingActionBody: z.ZodType<BookingAction> = z.discriminatedUnion('do', [
  z.object({ do: z.literal('on'), links: ids.optional() }),
  z.object({ do: z.literal('off') }),
  z.object({ do: z.literal('links'), links: ids }),
  z.object({ do: z.literal('email'), on: z.boolean() }),
  z.object({ do: z.literal('ask_first'), on: z.boolean() }),
])

/** One press on the tab. */
export async function actOnBooking(db: SupabaseClient, site: CustomerSite, userId: string, action: BookingAction, deps: DraftDeps = {}): Promise<BookingChanged> {
  switch (action.do) {
    case 'on':
    case 'links':
      return changeBooking(db, site, { links: action.links }, { userId }, deps)
    case 'off':
      return changeBooking(db, site, { links: null }, { userId, pressed: true }, deps)
    case 'email': {
      const { error } = await db.from('customer_site').update({ booking_email: action.on }).eq('id', site.id)
      if (error) throw new Error(`website not saved: ${error.message}`)
      return { ok: true, site, online: false }
    }
    case 'ask_first': {
      // The links' own setting, so it holds wherever they are booked. Who may change a link is the link's rule.
      const mine = await possibleLinks(db, await withOwner(db, site))
      for (const link of mine.filter((l) => site.draft?.booking?.links.includes(l.id) && l.askFirst !== action.on)) {
        const out = await changeLink(db, { workspaceId: site.workspaceId, userId }, link.id, { ask_first: action.on })
        if (!out.ok) return { ok: false, error: out.message }
      }
      return { ok: true, site, online: false }
    }
  }
}
