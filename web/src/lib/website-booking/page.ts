/** What the "Your website" page shows. Server only. */
import type { SupabaseClient } from '@supabase/supabase-js'
import { getJobLink } from '@/lib/booking-links/store'
import { bookingSetup, dayBounds, localDay, type BookingRules } from '@/lib/customers/slots'
import { ownerAddress } from './owner-email'
import { liveConnection } from './setup'
import type { Connection } from './store'
import { ALONE_HOURS, firstName, MISSES_SHOWN, whenWords, type SiteRules, type WebsiteConnectionView, type WebsiteLine, type WebsitePageView } from './types'

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']

const clockOf = (hhmm: string): string => {
  const [h, m] = hhmm.split(':').map(Number)
  return `${h % 12 || 12}${m ? `:${String(m).padStart(2, '0')}` : ''} ${h < 12 ? 'AM' : 'PM'}`
}

/** "Every day, 9 AM to 5 PM, an hour each. Up to 4 a day, calls included." Pure. */
export function hoursWords(r: BookingRules): string {
  const days = [...r.bookingDays].sort()
  const list = days.length === 7 ? 'Every day' : days.join() === '1,2,3,4,5' ? 'Monday to Friday' : days.map((d) => DAYS[d]).join(', ')
  const each = r.slotMinutes === 60 ? 'an hour each' : `${r.slotMinutes} minutes each`
  const hours = r.weekly ? 'at the hours you set' : `${clockOf(r.bookingStart)} to ${clockOf(r.bookingEnd)}`
  return `${list}, ${hours}, ${each}.${r.dailyCap ? ` Up to ${r.dailyCap} a day, calls included.` : ''}`
}

/** Where the website's own rules, which it goes by when it can't reach us, aren't the ones set here. Pure. */
export function ruleDifferences(site: SiteRules | undefined, here: BookingRules, timeZone: string): string[] {
  if (!site) return []
  const out: string[] = []
  const ahead = (minutes: number) => (minutes % 1440 === 0 ? `${minutes / 1440} days` : `${Math.round(minutes / 60)} hours`)
  if (site.time_zone !== timeZone) out.push(`its times are in ${site.time_zone}, yours in ${timeZone}`)
  if ([...site.days].sort().join() !== [...here.bookingDays].sort().join()) out.push('the days')
  if (site.minutes !== here.slotMinutes) out.push(`${site.minutes} minutes each there, ${here.slotMinutes} here`)
  if (!here.weekly && site.first !== here.bookingStart.slice(0, 5)) out.push(`it starts at ${clockOf(site.first)} there, ${clockOf(here.bookingStart)} here`)
  if (site.per_day !== here.dailyCap) out.push(`${site.per_day} a day there, ${here.dailyCap ?? 'no limit'} here`)
  if (site.notice_minutes !== here.leadHours * 60) out.push(`${ahead(site.notice_minutes)} ahead at the soonest there, ${ahead(here.leadHours * 60)} here`)
  if (site.window_days !== here.horizonDays) out.push(`${site.window_days} days out there, ${here.horizonDays} here`)
  return out
}

interface EventRow {
  id: string
  website_booking_id: string
  what: string
  who: 'customer' | 'owner' | null
  at: string
  detail: { from?: string; to?: string; with?: string | null; alone?: boolean }
}
interface BookingRow {
  id: string
  contact_id: string | null
  starts_at: string
  detail: { name?: string }
}

/** One thing that happened, as a line. Pure. */
export function eventWords(e: Pick<EventRow, 'what' | 'who' | 'detail'>, b: Pick<BookingRow, 'starts_at' | 'detail'>, timeZone: string, own = false): string {
  const name = own ? firstName(b.detail.name ?? 'They') : (b.detail.name ?? 'Someone')
  const first = firstName(name)
  const when = (iso: string | undefined) => (iso ? whenWords(iso, timeZone, true) : 'another time')
  switch (e.what) {
    case 'booked':
      return `${name} booked ${when(b.starts_at)}${e.detail.alone ? ', while your website couldn’t reach your calendar' : ''}`
    case 'waiting':
      return `${name} asked for ${when(b.starts_at)}`
    case 'confirmed':
      return `${first}’s time was free, and is on your calendar`
    case 'clash':
      return `${first}’s time was taken${e.detail.with ? ` by ${e.detail.with}` : ''}`
    case 'moved':
      return e.who === 'owner' ? `You moved ${own ? 'it' : name} from ${when(e.detail.from)} to ${when(e.detail.to)}` : `${name} moved it from ${when(e.detail.from)} to ${when(e.detail.to)}`
    case 'cancelled':
      return e.who === 'owner' ? `You called ${own ? 'it off' : `off ${name}`}` : `${name} cancelled`
    case 'emailed_booked':
      return `Your website emailed ${first} the booking`
    case 'emailed_moved':
      return `Your website emailed ${first} the new time`
    default:
      return `Your website emailed ${first} that it’s cancelled`
  }
}

export async function linesOf(db: SupabaseClient, of: { connectionId?: string; bookingId?: string }, timeZone: string, max: number): Promise<WebsiteLine[]> {
  let query = db.from('website_booking_event').select('id, website_booking_id, what, who, at, detail')
  query = of.bookingId ? query.eq('website_booking_id', of.bookingId) : query.eq('connection_id', of.connectionId!)
  const { data, error } = await query.order('at', { ascending: false }).limit(max)
  if (error) throw new Error(`website_booking_event read failed: ${error.message}`)
  const events = (data ?? []) as EventRow[]
  if (!events.length) return []
  const found = await db.from('website_booking').select('id, contact_id, starts_at, detail').in('id', [...new Set(events.map((e) => e.website_booking_id))])
  if (found.error) throw new Error(`website_booking read failed: ${found.error.message}`)
  const bookings = new Map(((found.data ?? []) as BookingRow[]).map((b) => [b.id, b]))
  return events.flatMap((e) => {
    const b = bookings.get(e.website_booking_id)
    return b ? [{ id: e.id, at: e.at, words: eventWords(e, b, timeZone, !!of.bookingId), contact_id: b.contact_id }] : []
  })
}

export async function readWebsitePage(db: SupabaseClient, who: { workspaceId: string; canEdit: boolean; viewer: SupabaseClient }, now = Date.now()): Promise<WebsitePageView> {
  const link = await getJobLink(db, who.workspaceId)
  if (!link) return { can_edit: who.canEdit, link: null, connection: null }
  const { rules, timeZone } = await bookingSetup(db, { workspaceId: who.workspaceId, ownerUserId: link.ownerUserId })
  const c = await liveConnection(db, who.workspaceId)
  return {
    can_edit: who.canEdit,
    link: { id: link.id, title: link.title || rules.bookingKind, hours: hoursWords(rules), per_day: rules.dailyCap ?? null },
    connection: c ? await forViewer(await viewOf(db, c, rules, timeZone, now), who) : null,
  }
}

/** Names and times only of customers this person may see, asked with their own client; the owner's address only for who may change it. */
async function forViewer(view: WebsiteConnectionView, who: { workspaceId: string; canEdit: boolean; viewer: SupabaseClient }): Promise<WebsiteConnectionView> {
  const ids = [...new Set([...view.lately, ...view.unheard].flatMap((l) => (l.contact_id ? [l.contact_id] : [])))]
  const { data, error } = ids.length ? await who.viewer.from('contact').select('id').eq('workspace_id', who.workspaceId).in('id', ids) : { data: [], error: null }
  if (error) throw new Error(`contact read failed: ${error.message}`)
  const seen = new Set(((data ?? []) as Array<{ id: string }>).map((r) => r.id))
  const may = (l: { contact_id: string | null }) => (l.contact_id ? seen.has(l.contact_id) : who.canEdit)
  return { ...view, lately: view.lately.filter(may), unheard: view.unheard.filter(may), owner_email: who.canEdit ? view.owner_email : null }
}

async function viewOf(db: SupabaseClient, c: Connection, rules: BookingRules, timeZone: string, now: number): Promise<WebsiteConnectionView> {
  const monthStart = dayBounds(`${localDay(now, timeZone).slice(0, 7)}-01T12:00:00Z`, timeZone).start
  const [count, lately, waiting, email] = await Promise.all([
    db.from('website_booking').select('id', { count: 'exact', head: true }).eq('connection_id', c.id).eq('practice', false).eq('copied', false).not('booking_id', 'is', null).gte('created_at', monthStart),
    linesOf(db, { connectionId: c.id }, timeZone, 8),
    db.from('website_change').select('website_booking_id, state, starts_at, news, tell').eq('connection_id', c.id).eq('tell', true).is('delivered_at', null).limit(20),
    ownerAddress(db, c).catch(() => null),
  ])
  if (count.error) throw new Error(`website_booking count failed: ${count.error.message}`)
  if (waiting.error) throw new Error(`website_change read failed: ${waiting.error.message}`)
  const changes = (waiting.data ?? []) as Array<{ website_booking_id: string; state: 'booked' | 'cancelled'; starts_at: string; news: ChangeNews }>
  const { data: rows } = changes.length ? await db.from('website_booking').select('id, contact_id, detail, site_state, site_starts_at').in('id', changes.map((w) => w.website_booking_id)) : { data: [] }
  const byId = new Map(((rows ?? []) as Array<{ id: string; contact_id: string | null; detail: { name?: string }; site_state: string; site_starts_at: string | null }>).map((r) => [r.id, r]))
  const failing = c.misses >= MISSES_SHOWN
  return {
    id: c.id,
    host: c.host.replace(/^www\./, ''),
    enabled: c.enabled,
    status: failing ? 'not_answering' : c.last_ok_at ? 'working' : 'waiting',
    last_read_at: c.last_read_at,
    last_ok_at: c.last_ok_at,
    failing_since: failing ? c.failing_since : null,
    alone_until: failing && c.failing_since ? new Date(Date.parse(c.failing_since) + ALONE_HOURS * 3_600_000).toISOString() : null,
    book_without_asking: c.book_without_asking,
    email_owner: c.email_owner,
    owner_email: email,
    key_last4: c.key_last4,
    key_made_at: c.key_made_at,
    booked: { count: count.count ?? 0, month: new Intl.DateTimeFormat('en-US', { timeZone, month: 'long' }).format(now) },
    lately,
    unheard: changes.flatMap((w) => {
      const b = byId.get(w.website_booking_id)
      return b ? [{ booking_id: w.website_booking_id, contact_id: b.contact_id, name: b.detail.name ?? 'A customer', what: changeKind(w, b), when: whenWords(w.starts_at, timeZone) }] : []
    }),
    practice: c.practice?.state ? { state: c.practice.state, at: c.practice.at ?? '', start: c.practice.start ?? null, moved_to: c.practice.moved_to ?? null, error: c.practice.error ?? null } : null,
    differs: ruleDifferences(c.site.rules, rules, timeZone),
    site_mode: c.site.mode ?? null,
  }
}

type ChangeNews = 'booked' | 'moved' | 'cancelled' | null

/** Which email the website owes for a change. Pure. */
export function changeKind(change: { state: 'booked' | 'cancelled'; starts_at: string; news?: ChangeNews }, row: { site_state: string; site_starts_at: string | null }): 'booked' | 'moved' | 'cancelled' {
  if (change.news) return change.news
  if (change.state === 'cancelled') return 'cancelled'
  const unconfirmed = row.site_state === 'pending' || row.site_state === 'waiting'
  return unconfirmed && !!row.site_starts_at && Date.parse(row.site_starts_at) === Date.parse(change.starts_at) ? 'booked' : 'moved'
}

