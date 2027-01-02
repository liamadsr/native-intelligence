/**
 * What the Visitors page shows. Everyone in the workspace sees the numbers
 * and visits without a name; a name only who may see that contact; and what
 * somebody wrote only who may read the website's chats. Every read names its
 * website, which was looked up by the workspace. Server only.
 */
import { castOf } from '@/lib/site-chat/names'
import { siteFor, type Who } from '@/lib/site-chat/people'
import { siteOf, type Db } from '@/lib/site-chat/store'
import { siteVisitsOn } from '@/lib/site-chat/switch'
import { DEFAULT_LOOK, isHere, type SiteChat } from '@/lib/site-chat/types'
import { leadOfContact } from '@/lib/leads/store'
import { monthlySessions } from '@/lib/seo/google/analytics'
import { getSearchConsolePerformance } from '@/lib/seo/google/search-console'
import { analyticsWorks } from '@/lib/seo/google/source'
import { readSource } from '@/lib/seo/google/store'
import { getKeep } from '@/lib/website-forms/store'
import { MANAGES_SITE, roleOf } from '@/lib/website/start'
import { getLiveSite } from '@/lib/website/store'
import { dayIn, dayPlus, startOf } from './days'
import { flushVisits, forgetDeleted } from './queue'
import { arrivedWords, sourceName } from './sources'
import { VISITS, type Counted, type Did, type NowRow, type Range, type SourceView, type Touch, type VisitRow, type VisitStep, type VisitView, type VisitorsState, type VisitorsView, type YearCounted } from './types'
import { countryName, firstOf, mainTouch, touchWords, visitWords, whoWords, type Said } from './words'

interface Row {
  id: string
  visitor: string
  started_at: string
  last_seen_at: string
  source: string
  town: string | null
  region: string | null
  country: string | null
  device: string
  device_name: string | null
  seconds: number
  pages: number
  last_path: string | null
  last_title: string | null
  top_title: string | null
  top_seconds: number
  before_count: number
  before_source: string | null
  before_at: string | null
  touched: Touch[]
  touched_at: string | null
  thread_id: string | null
  entry_id: string | null
  booking_id: string | null
  contact_id: string | null
}
const ROW = 'id, visitor, started_at, last_seen_at, source, town, region, country, device, device_name, seconds, pages, last_path, last_title, top_title, top_seconds, before_count, before_source, before_at, touched, touched_at, thread_id, entry_id, booking_id, contact_id'

const said = (r: Row, names: ReadonlyMap<string, string>): Said => ({
  name: (r.contact_id && names.get(r.contact_id)) || null,
  town: r.town,
  region: r.region,
  country: r.country,
  source: r.source,
  seconds: r.seconds,
  pages: r.pages,
  lastPath: r.last_path,
  lastTitle: r.last_title ?? r.last_path,
  topTitle: r.top_title,
  topSeconds: r.top_seconds,
  before: r.before_count,
  beforeSource: r.before_source,
  beforeAt: r.before_at,
  touched: r.touched,
})

async function rows<T = Row>(q: PromiseLike<{ data: unknown; error: { message: string } | null }>, what = 'site_visit'): Promise<T[]> {
  const { data, error } = await q
  if (error) throw new Error(`${what} read failed: ${error.message}`)
  return (data ?? []) as T[]
}
async function rpc<T>(db: Db, name: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await db.rpc(name, args)
  if (error) throw new Error(`${name} failed: ${error.message}`)
  return data as T
}

/** Names of the contacts this member may see. */
export async function namesFor(db: Db, who: Who, ids: Array<string | null>): Promise<Map<string, string>> {
  const list = [...new Set(ids.filter((v): v is string => !!v))]
  if (!list.length) return new Map()
  const got = await rpc<Array<{ id: string; name: string | null }> | null>(db, 'site_visit_names', { p_workspace: who.workspaceId, p_user: who.userId, p_contacts: list })
  return new Map((got ?? []).flatMap((c) => (c.name?.trim() ? [[c.id, c.name.trim()] as const] : [])))
}

/** The website, for a member of its workspace. Null: nothing to see. */
export async function visitsSite(db: Db, who: Who): Promise<{ site: SiteChat; canChange: boolean } | null> {
  if (!siteVisitsOn(who.workspaceId)) return null
  const [site, role] = await Promise.all([siteOf(db, who.workspaceId), roleOf(db, who)])
  return site && role ? { site, canChange: MANAGES_SITE.has(role) } : null
}

const people = (db: Db, site: SiteChat) => db.from('site_visit').select(ROW).eq('site_id', site.id).is('robot', null)
// ── The figures ──────────────────────────────────────────────────────────────

/** Towns in the country most visitors are in; the rest of it, and the rest of the world. Pure. */
export function placesOf(list: ReadonlyArray<{ town: string | null; region: string | null; country: string | null; people: number }>): Counted['places'] {
  const by = new Map<string, number>()
  for (const p of list) if (p.country) by.set(p.country, (by.get(p.country) ?? 0) + p.people)
  const home = [...by].sort((a, b) => b[1] - a[1])[0]?.[0]
  if (!home) return []
  const towns = list.filter((p) => p.country === home && p.town)
  const top = towns.slice(0, 3).map((p) => ({ name: towns.some((o) => o !== p && o.town === p.town) && p.region ? `${p.town}, ${p.region}` : p.town!, people: p.people }))
  const shown = top.reduce((n, p) => n + p.people, 0)
  const rest = (by.get(home) ?? 0) - shown
  const other = [...by].reduce((n, [c, v]) => n + (c === home ? 0 : v), 0)
  return [...top, ...(rest > 0 ? [{ name: top.length ? `Elsewhere in ${countryName(home)}` : countryName(home).replace(/^the /, 'The '), people: rest }] : []), ...(other > 0 ? [{ name: 'Other countries', people: other }] : [])]
}

type Figures = Omit<Counted, 'places' | 'earlier' | 'sources'> & { sources: Counted['sources'] | null; places: Parameters<typeof placesOf>[0] }
async function countedFor(db: Db, site: SiteChat, from: string, to: string, source: string | null, now: number): Promise<Counted> {
  const length = Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000) + 1
  const before = { from: dayPlus(from, -length), to: dayPlus(from, -1) }
  // Only whole days that were all counted, and are all still kept, can be set beside these.
  const since = site.countingSince && dayIn(Date.parse(site.countingSince), site.timeZone)
  const comparable = !!since && since < before.from && before.from > dayPlus(to, -site.visitKeepDays)
  const ask = (a: string, b: string) => rpc<Figures>(db, 'site_visit_figures', { p_site: site.id, p_from: a, p_to: b, p_source: source })
  const [f, e] = await Promise.all([ask(from, to), comparable ? ask(before.from, before.to) : null])
  const lost = site.goneAt && site.seenAt ? dayIn(Date.parse(site.seenAt), site.timeZone) : null
  const first = since ?? from
  return {
    ...f,
    // A day before counting began isn't a day without visitors.
    days: f.days.map((d) => ({ ...d, missed: d.visits === 0 && (d.missed || d.day < first || (!!lost && d.day > lost) || (!site.counting && !!site.countingStoppedAt && d.day > dayIn(Date.parse(site.countingStoppedAt), site.timeZone))) })),
    sources: f.sources ?? [],
    places: placesOf(f.places),
    earlier: e && !e.days.some((d) => d.missed) ? { people: e.people, touched: e.touched } : null,
  }
}

// ── A year, by month ─────────────────────────────────────────────────────────

const HOUR = 3_600_000
const googleKept = new Map<string, { until: number; months: Promise<Map<string, number>> }>()
/** Months from Google Analytics, asked for once an hour. What fails is nothing, and is asked again in ten minutes. */
function googleMonths(db: Db, who: Who, property: string, from: string, to: string, now: number): Promise<Map<string, number>> {
  const key = `${who.workspaceId}:${property}:${from}:${to}`
  const have = googleKept.get(key)
  if (have && have.until > now) return have.months
  if (googleKept.size > 500) googleKept.clear()
  const entry = { until: now + HOUR, months: monthlySessions(db, who, from, to).catch((err) => {
    console.warn('[site-visits] Google Analytics gave no months:', err instanceof Error ? err.message : err)
    entry.until = now + 600_000
    return new Map<string, number>()
  }) }
  googleKept.set(key, entry)
  return entry.months
}

const whole = (n: number) => n.toLocaleString('en-US')
/** The busiest and the quietest whole months: what the numbers say, and no reason for it. Pure. */
export function stoodOut(months: YearCounted['months'], top: ReadonlyMap<string, string>, thisMonth: string, since: string): YearCounted['stoodOut'] {
  const full = months.filter((m) => m.month !== thisMonth && (m.google || m.month !== since) && m.visits > 0)
  if (full.length < 3) return []
  const by = [...full].sort((a, b) => b.visits - a.visits)
  const [most, least] = [by[0], by.at(-1)!]
  if (most.visits === least.visits) return []
  const from = top.get(most.month)
  return [
    { month: most.month, title: 'Your busiest month', line: `${whole(most.visits)} visits${from && !most.google ? `. ${from === 'direct' ? 'Most people typed your address' : `Most came from ${sourceName(from)}`}` : ''}` },
    { month: least.month, title: 'The quiet one', line: `${whole(least.visits)} visits` },
  ]
}
async function yearFor(db: Db, who: Who, site: SiteChat, property: string | null, now: number): Promise<YearCounted> {
  const today = dayIn(now, site.timeZone)
  const thisMonth = today.slice(0, 7)
  const start = new Date(Date.UTC(Number(today.slice(0, 4)), Number(today.slice(5, 7)) - 12, 1)).toISOString().slice(0, 10)
  const since = dayIn(Date.parse(site.countingSince ?? new Date(now).toISOString()), site.timeZone)
  const got = await rpc<{ typical: number | null; touched: number; months: Array<{ month: string; visits: number }> | null; sources: Array<{ month: string; key: string }> }>(db, 'site_visit_months', { p_site: site.id, p_from: start, p_today: today })
  const google = property && since > start ? await googleMonths(db, who, property, start, dayPlus(since, -1), now) : new Map<string, number>()
  const ours = new Map((got.months ?? []).map((m) => [m.month, m.visits]))
  const months = Array.from({ length: 12 }, (_, i) => new Date(Date.UTC(Number(start.slice(0, 4)), Number(start.slice(5, 7)) - 1 + i, 1)).toISOString().slice(0, 7)).map((month) => ({ month, visits: (ours.get(month) ?? 0) + (google.get(month) ?? 0), google: (google.get(month) ?? 0) > 0 && !(ours.get(month) ?? 0) }))
  // Months from before there was anything to count are left out, not drawn as empty ones.
  const firstAt = months.findIndex((m) => m.visits > 0 || m.month >= since.slice(0, 7))
  const shown = months.slice(Math.max(0, firstAt))
  return {
    visits: shown.reduce((n, m) => n + m.visits, 0),
    touched: got.touched,
    typical: got.typical,
    months: shown,
    since: since.slice(0, 7),
    stoodOut: stoodOut(shown, new Map(got.sources.map((s) => [s.month, s.key])), thisMonth, since.slice(0, 7)),
  }
}

// ── The page ─────────────────────────────────────────────────────────────────

export const spanOf = (range: Range, today: string): { from: string; to: string } => ({ from: dayPlus(today, range === 'week' ? -6 : -29), to: today })

export async function visitorsView(db: Db, who: Who, range: Range, now = Date.now()): Promise<VisitorsView> {
  const none: VisitorsView = { on: false, canChange: false, agent: 'Your agent', state: 'no_website', website: null, zone: 'UTC', since: null, stoppedAt: null, keepDays: 90, seenAt: null, gone: null, full: false, github: false, privacyUrl: null, google: null, now: { people: 0, waiting: 0 }, touchedRows: [], counted: null, year: null }
  if (!siteVisitsOn(who.workspaceId)) return none
  const [site, role, keep, code] = await Promise.all([siteOf(db, who.workspaceId), roleOf(db, who), getKeep(db, who.workspaceId), getLiveSite(db, who.workspaceId)])
  if (!role) return none
  const website = keep?.url ?? code?.siteUrl ?? null
  const canChange = MANAGES_SITE.has(role)
  const agent = (await castOf(db, site ?? { workspaceId: who.workspaceId, createdBy: who.userId, look: DEFAULT_LOOK })).agent
  const base: VisitorsView = { ...none, on: true, canChange, agent, website, github: !!code && code.connectedBy === who.userId && (!code.provider || code.provider === 'github'), state: website ? 'no_line' : 'no_website' }
  if (!site) return base
  const own = { ...base, zone: site.timeZone, since: site.countingSince, stoppedAt: site.counting ? null : site.countingStoppedAt, keepDays: site.visitKeepDays, seenAt: site.seenAt, privacyUrl: site.look.privacyUrl }
  const lineOn = site.state === 'on' || !!site.seenAt
  if (!site.countingSince) return { ...own, state: !website ? 'no_website' : !lineOn ? 'no_line' : site.countingAskedAt ? 'later' : 'ask' }

  const today = dayIn(now, site.timeZone)
  const any = await rows<{ day: string }>(db.from('site_day').select('day').eq('site_id', site.id).eq('kind', 'all').or('visits.gt.0,only_visits.gt.0').limit(1), 'site_day')
  const ever = any.length > 0 || (await rows<{ id: string }>(db.from('site_visit').select('id').eq('site_id', site.id).is('robot', null).limit(1))).length > 0
  const source = await readSource(db, who.workspaceId).catch(() => null)
  const google: VisitorsView['google'] = !source?.ga4_property_id ? null : (await analyticsWorks(db, who.workspaceId, source).catch(() => true)) ? 'on' : 'broken'
  const state: VisitorsState = !site.counting ? 'stopped' : ever ? 'on' : 'empty'
  const lost = (usual: number | null): VisitorsView['gone'] => (site.counting && site.goneAt ? { since: site.seenAt, usual, chat: site.state === 'on' } : null)
  if (!ever) return { ...own, google, state, gone: lost(null) }

  const span = spanOf(range, today)
  const [here, counted, year, touched] = await Promise.all([
    nowRows(db, who, site, now),
    range === 'year' ? null : countedFor(db, site, span.from, span.to, null, now),
    range === 'year' ? yearFor(db, who, site, source?.ga4_property_id ?? null, now) : null,
    range === 'year' ? [] : touchedList(db, who, site, startOf(span.from, site.timeZone), 4, now),
  ])
  const counts = counted?.days.filter((d) => !d.missed) ?? []
  return {
    ...own,
    google,
    state,
    full: site.visitsFullOn === today,
    gone: lost(counts.length ? Math.round(counts.reduce((n, d) => n + d.visits, 0) / counts.length) : null),
    now: { people: here.length, waiting: here.filter((h) => h.state === 'waiting').length },
    touchedRows: touched,
    counted,
    year,
  }
}

// ── Who is there, and who was ────────────────────────────────────────────────

const rowOf = (r: Row, names: ReadonlyMap<string, string>, zone: string, now: number, touch: boolean): VisitRow => {
  const s = said(r, names)
  const at = touch ? (r.touched_at ?? r.started_at) : r.started_at
  return { id: r.id, name: s.name, who: whoWords(s), line: touch ? touchWords(s, now, zone) : visitWords(s), touch: mainTouch(r.touched), at, day: dayIn(Date.parse(at), zone) }
}

async function nowRows(db: Db, who: Who, site: SiteChat, now: number): Promise<NowRow[]> {
  const list = await rows(people(db, site).gte('last_seen_at', new Date(now - VISITS.nowMs).toISOString()).order('started_at').limit(200))
  const threads = list.flatMap((r) => r.thread_id ?? [])
  const [names, chats] = await Promise.all([
    namesFor(db, who, list.map((r) => r.contact_id)),
    threads.length ? rows<{ id: string; state: string; visitor_seen_at: string; visitor_left_at: string | null }>(db.from('site_chat_thread').select('id, state, visitor_seen_at, visitor_left_at').eq('workspace_id', who.workspaceId).in('id', threads), 'site_chat_thread') : [],
  ])
  const out = list.map((r): NowRow => {
    const s = said(r, names)
    const chat = chats.find((c) => c.id === r.thread_id)
    const near = r.town ?? r.region
    const on = r.device_name ?? 'A computer'
    const came = s.name ? `${on}${near ? ` near ${near}` : ''}` : `On ${on[0].toLowerCase()}${on.slice(1)}`
    return {
      id: r.id,
      name: s.name,
      who: whoWords(s),
      line: `${visitWords(s).split('. ')[0]}. ${came}.`,
      reading: s.lastTitle ?? 'Your website',
      seconds: Math.round((Date.parse(r.last_seen_at) - Date.parse(r.started_at)) / 1000),
      state: chat?.state === 'waiting' ? 'waiting' : chat && chat.state !== 'finished' && isHere({ visitorSeenAt: chat.visitor_seen_at, visitorLeftAt: chat.visitor_left_at } as never, now) ? 'chat' : null,
    }
  })
  return out.sort((a, b) => Number(b.state === 'waiting') - Number(a.state === 'waiting'))
}

/** One row for each person, from their latest. */
async function touchedList(db: Db, who: Who, site: SiteChat, from: string, limit: number, now: number): Promise<VisitRow[]> {
  const list = await rows(people(db, site).not('touched_at', 'is', null).gte('started_at', from).order('touched_at', { ascending: false }).limit(Math.min(1000, limit * 4)))
  const seen = new Set<string>()
  const each = list.filter((r) => !seen.has(r.contact_id ?? r.visitor) && seen.add(r.contact_id ?? r.visitor)).slice(0, limit)
  const names = await namesFor(db, who, each.map((r) => r.contact_id))
  return each.map((r) => rowOf(r, names, site.timeZone, now, true))
}

const LIST = 100
export async function visitList(db: Db, who: Who, opts: { range: Range; touched: boolean; before?: string | null }, now = Date.now()): Promise<{ rows: VisitRow[]; total: number; only: number; more: string | null; zone: string } | null> {
  const may = await visitsSite(db, who)
  if (!may) return null
  const { site } = may
  // Longer than we keep them is as long as we keep them.
  const from = startOf(spanOf(opts.range === 'week' ? 'week' : 'month', dayIn(now, site.timeZone)).from, site.timeZone)
  if (opts.touched) {
    const list = await touchedList(db, who, site, from, 250, now)
    return { rows: list, total: list.length, only: 0, more: null, zone: site.timeZone }
  }
  const { count, error } = await db.from('site_visit').select('id', { count: 'exact', head: true }).eq('site_id', site.id).is('robot', null).gte('started_at', from)
  if (error) throw new Error(`site_visit count failed: ${error.message}`)
  // Those counted without a visit of their own (Europe, a day over the limit).
  const only = (await rows<{ only_visits: number }>(db.from('site_day').select('only_visits').eq('site_id', site.id).eq('kind', 'all').gte('day', dayIn(Date.parse(from), site.timeZone)).gt('only_visits', 0), 'site_day')).reduce((n, d) => n + d.only_visits, 0)
  let q = people(db, site).gte('started_at', from).order('started_at', { ascending: false }).limit(LIST)
  if (opts.before) q = q.lt('started_at', opts.before)
  const list = await rows(q)
  const names = await namesFor(db, who, list.map((r) => r.contact_id))
  return { rows: list.map((r) => rowOf(r, names, site.timeZone, now, false)), total: count ?? list.length, only, more: list.length === LIST ? list.at(-1)!.started_at : null, zone: site.timeZone }
}

export async function nowView(db: Db, who: Who, now = Date.now()): Promise<{ here: NowRow[]; earlier: VisitRow[]; zone: string } | null> {
  const may = await visitsSite(db, who)
  if (!may) return null
  const { site } = may
  // Whoever has just come shows at once, not with the next batch.
  await flushVisits(db)
  const [here, gone] = await Promise.all([
    nowRows(db, who, site, now),
    rows(people(db, site).gte('started_at', startOf(dayIn(now, site.timeZone), site.timeZone)).lt('last_seen_at', new Date(now - VISITS.nowMs).toISOString()).order('started_at', { ascending: false }).limit(20)),
  ])
  const names = await namesFor(db, who, gone.map((r) => r.contact_id))
  return { here, earlier: gone.map((r) => rowOf(r, names, site.timeZone, now, false)), zone: site.timeZone }
}

export async function sourceView(db: Db, who: Who, key: string, range: Range, now = Date.now(), deps: { search?: typeof getSearchConsolePerformance } = {}): Promise<SourceView | null> {
  const may = await visitsSite(db, who)
  if (!may) return null
  const { site } = may
  const span = spanOf(range, dayIn(now, site.timeZone))
  const [counted, all, words] = await Promise.all([
    countedFor(db, site, span.from, span.to, key, now),
    rpc<Figures>(db, 'site_visit_figures', { p_site: site.id, p_from: span.from, p_to: span.to, p_source: null }),
    key === 'google' ? searchWords(db, who, span, deps.search ?? getSearchConsolePerformance) : null,
  ])
  return { key, ...span, counted, everyone: all.typical, words }
}
async function searchWords(db: Db, who: Who, span: { from: string; to: string }, search: typeof getSearchConsolePerformance): Promise<SourceView['words']> {
  const source = await readSource(db, who.workspaceId).catch(() => null)
  if (!source?.sc_site_url) return null
  try {
    const got = await search(db, who, { dimensions: ['query'], start_date: span.from, end_date: span.to, row_limit: 5, data_state: 'all' })
    return got.rows.map((r) => ({ words: r.keys[0], shown: r.impressions, clicks: r.clicks }))
  } catch (err) {
    console.warn('[site-visits] Search Console gave no words:', err instanceof Error ? err.message : err)
    return null
  }
}

// ── One person's visits ──────────────────────────────────────────────────────

interface PageView {
  visit_id: string
  path: string
  title: string | null
  opened_at: string
  seconds: number
  did: Did[]
}
const cut = (v: string, n: number) => (v.length > n ? `${v.slice(0, n - 1).trimEnd()}…` : v)

/** A visit, and this person's others that we know of. By its own id, or by the chat they wrote in. */
export async function visitView(db: Db, who: Who, by: { id: string } | { thread: string }, now = Date.now()): Promise<VisitView | null> {
  const may = await visitsSite(db, who)
  if (!may) return null
  const { site } = may
  const [v] = await rows('id' in by ? db.from('site_visit').select(ROW).eq('site_id', site.id).eq('id', by.id).limit(1) : db.from('site_visit').select(ROW).eq('site_id', site.id).eq('thread_id', by.thread).order('started_at', { ascending: false }).limit(1))
  if (!v) return null
  const names = await namesFor(db, who, [v.contact_id])
  const name = (v.contact_id && names.get(v.contact_id)) || null
  // A contact kept private is nobody here: their other visits would say there is somebody.
  const others = people(db, site).neq('id', v.id).order('started_at', { ascending: false }).limit(20)
  const all = [v, ...(await rows(name ? others.eq('contact_id', v.contact_id!) : others.eq('visitor', v.visitor).is('contact_id', null)))].sort((a, b) => b.started_at.localeCompare(a.started_at))
  const ids = all.map((r) => r.id)
  const readsChats = !!(await siteFor(db, who))
  const pick = (k: 'thread_id' | 'entry_id' | 'booking_id') => all.flatMap((r) => r[k] ?? [])
  const [views, threads, messages, entries, bookings, lead] = await Promise.all([
    rows<PageView>(db.from('site_page_view').select('visit_id, path, title, opened_at, seconds, did').in('visit_id', ids).order('opened_at').limit(1000), 'site_page_view'),
    pick('thread_id').length ? rows<{ id: string; created_at: string }>(db.from('site_chat_thread').select('id, created_at').eq('workspace_id', who.workspaceId).in('id', pick('thread_id')), 'site_chat_thread') : [],
    readsChats && pick('thread_id').length ? rows<{ thread_id: string; body: string; created_at: string }>(db.from('site_chat_message').select('thread_id, body, created_at').eq('workspace_id', who.workspaceId).in('thread_id', pick('thread_id')).eq('author', 'visitor').order('id').limit(500), 'site_chat_message') : [],
    pick('entry_id').length ? rows<{ id: string; received_at: string; website_form: { name: string } | null }>(db.from('website_form_entry').select('id, received_at, website_form(name)').eq('workspace_id', who.workspaceId).in('id', pick('entry_id')), 'website_form_entry') : [],
    pick('booking_id').length ? rows<{ id: string; created_at: string; title: string | null; starts_at: string }>(db.from('meeting_booking').select('id, created_at, title, starts_at').eq('workspace_id', who.workspaceId).in('id', pick('booking_id')), 'meeting_booking') : [],
    name ? leadOfContact(db, v.contact_id!) : null,
  ])
  const zone = site.timeZone
  const they = name ? firstOf(name) : 'they'
  const days = new Map<string, VisitStep[]>()
  let own: VisitStep[] = []
  for (const r of all) {
    const live = now - Date.parse(r.last_seen_at) < VISITS.nowMs
    const mine = views.filter((p) => p.visit_id === r.id)
    const steps: VisitStep[] = [{ at: r.started_at, kind: 'came', source: r.source, title: arrivedWords(r.source), line: r.source === 'google' ? `Google doesn’t say what ${they} typed` : null, seconds: null, open: false }]
    const been = new Set<string>()
    mine.forEach((p, i) => {
      const title = p.title ?? p.path
      steps.push({ at: p.opened_at, kind: 'page', title: been.has(p.path) ? `${title}, again` : title, line: null, seconds: p.seconds, open: live && i === mine.length - 1 })
      been.add(p.path)
      const taps = p.did.filter((d) => d.what === 'called')
      if (taps[0]) steps.push({ at: taps[0].at, kind: 'called', title: 'Tapped your phone number', line: `Whether ${they} called, we can’t tell`, seconds: null, open: false })
      // A form that came here too is below, with its name.
      const sent = !r.entry_id && p.did.find((d) => d.what === 'form')
      if (sent) steps.push({ at: sent.at, kind: 'form', title: 'Sent a form', line: 'It went to your website, and not here', seconds: null, open: false })
    })
    const inVisit = (at: string) => at >= r.started_at && Date.parse(at) <= Date.parse(r.last_seen_at) + 60_000
    const thread = threads.find((t) => t.id === r.thread_id)
    if (thread) {
      const wrote = messages.find((m) => m.thread_id === thread.id && inVisit(m.created_at))
      steps.push({ at: wrote?.created_at ?? r.touched_at ?? r.started_at, kind: 'chat', title: inVisit(thread.created_at) ? 'Opened the chat' : 'Wrote in the chat again', line: wrote?.body ? `“${cut(wrote.body.replace(/\s+/g, ' '), 160)}”` : null, seconds: null, open: false })
    }
    const entry = entries.find((e) => e.id === r.entry_id)
    if (entry) steps.push({ at: entry.received_at, kind: 'form', title: 'Sent a form', line: entry.website_form?.name ?? null, seconds: null, open: false })
    const booking = bookings.find((b) => b.id === r.booking_id)
    if (booking) steps.push({ at: booking.created_at, kind: 'booked', title: 'Booked a time', line: new Intl.DateTimeFormat('en-US', { timeZone: zone, weekday: 'long', month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit' }).format(Date.parse(booking.starts_at)), seconds: null, open: false })
    const day = dayIn(Date.parse(r.started_at), zone)
    // Sorted within the visit; a page and how they came share a moment, and keep their order.
    steps.sort((a, b) => Date.parse(a.at) - Date.parse(b.at))
    if (r.id === v.id) own = steps
    days.set(day, [...steps, ...(days.get(day) ?? [])])
  }
  const here = now - Date.parse(v.last_seen_at) < VISITS.nowMs
  const before = all.find((r) => r.started_at < v.started_at)
  return {
    id: v.id,
    name,
    who: whoWords({ name, town: v.town, region: v.region, country: v.country }),
    reading: here ? (v.last_title ?? v.last_path) : null,
    lastAt: v.last_seen_at,
    source: v.source,
    pages: v.pages,
    seconds: v.seconds,
    near: v.town ?? v.region ?? (v.country ? countryName(v.country) : null),
    using: v.device_name,
    contactId: name ? v.contact_id : null,
    lead: !!lead,
    threadId: readsChats ? v.thread_id : null,
    // A contact this member may not see is no name to them, so it isn't told apart by this either.
    until: name ? null : new Date(Date.parse(v.started_at) + site.visitKeepDays * 86_400_000).toISOString(),
    zone,
    canDelete: may.canChange,
    own,
    before: before ? { at: before.started_at, source: before.source } : null,
    days: [...days].map(([day, steps]) => ({ day, steps })),
  }
}

// ── A contact's visits ───────────────────────────────────────────────────────

/** All we have of one person's visits, as a file they can be given. Null: not theirs to see. */
export async function contactVisits(db: Db, who: Who, contactId: string, now = Date.now()): Promise<{ count: number; latest: string | null; canDelete: boolean; text: string } | null> {
  const may = await visitsSite(db, who)
  if (!may) return null
  const name = (await namesFor(db, who, [contactId])).get(contactId)
  if (!name) return null
  const list = await rows<Row & { campaign: string | null }>(db.from('site_visit').select(`${ROW}, campaign`).eq('site_id', may.site.id).eq('contact_id', contactId).order('started_at', { ascending: false }).limit(1000))
  const views: PageView[] = []
  for (let i = 0; i < list.length; i += 50) views.push(...(await rows<PageView>(db.from('site_page_view').select('visit_id, path, title, opened_at, seconds, did').in('visit_id', list.slice(i, i + 50).map((r) => r.id)).order('opened_at').limit(1000), 'site_page_view')))
  const text = list
    .map((r) =>
      [
        `Visit, ${r.started_at} to ${r.last_seen_at}`,
        `Came from: ${sourceName(r.source)}${r.campaign ? ` (${r.campaign})` : ''}`,
        `Near: ${[r.town, r.region, r.country].filter(Boolean).join(', ') || 'not known'}`,
        `Using: ${r.device_name ?? r.device}`,
        ...views.filter((p) => p.visit_id === r.id).flatMap((p) => [`${p.opened_at}  ${p.title ?? ''} ${p.path} (${p.seconds} sec)`, ...p.did.map((d) => `${d.at}  ${d.what === 'called' ? 'Tapped the phone number' : 'Sent a form'}`)]),
        r.touched.length ? `Got in touch: ${r.touched.join(', ')}` : null,
      ].filter(Boolean).join('\n'),
    )
    .join('\n\n')
  return { count: list.length, latest: list[0]?.id ?? null, canDelete: may.canChange, text: `Visits of ${name} to the website, written ${new Date(now).toISOString()}\n\n${text}\n` }
}
export async function deleteContactVisits(db: Db, who: Who, contactId: string): Promise<number | null> {
  const may = await visitsSite(db, who)
  if (!may?.canChange || !(await namesFor(db, who, [contactId])).has(contactId)) return null
  await flushVisits(db)
  const gone = await rows<{ id: string }>(db.from('site_visit').delete().eq('site_id', may.site.id).eq('contact_id', contactId).select('id'))
  forgetDeleted(may.site.id, gone.map((r) => r.id))
  return gone.length
}
