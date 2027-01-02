/**
 * POST /api/site-visit/<key>: the website's own line says a page is open.
 * Public, so everything here is checked, in this order:
 *
 *   1. how often this sender asks, before anything is read;
 *   2. the key, that counting is on, and the address the page is on;
 *   3. robots: added to the day's "left out", and told to stop;
 *   4. where they are. In Europe, or with a browser that asks not to be
 *      tracked, or when we can't tell where: the day's totals, and no visit;
 *   5. otherwise their visit: the one they are on, or a new one.
 *
 * The page waits for none of it. What is written goes in batches every two
 * seconds (./queue.ts). No address and no browser's name is ever written, here
 * or in a log. Server only.
 */
import { randomUUID } from 'node:crypto'
import { connectionOf, hashConnection, isKey } from '@/lib/site-chat/token'
import { siteByKey, updateSite, type Db } from '@/lib/site-chat/store'
import { siteVisitsOn } from '@/lib/site-chat/switch'
import type { SiteChat } from '@/lib/site-chat/types'
import { deviceOf, isRobot } from './browser'
import { dayIn, startOf } from './days'
import { isHosting, placeOf, totalsOnly, type Place } from './places'
import { queue, state, type Heard } from './queue'
import { hostName, sourceOf } from './sources'
import { makeVisitPass, readVisitPass, visitorOf } from './token'
import { VISITS, type Did } from './types'

export interface CountDeps {
  on?: (workspaceId: string) => boolean
  now?: () => number
  place?: (ip: string) => Place
  hosting?: (ip: string) => boolean
}

const plain = (v: unknown, max: number): string | null =>
  typeof v === 'string'
    ? v
        .replace(/[\u0000-\u001f\u007f\u200b-\u200f\u2028-\u202e\u2066-\u2069]+/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, max)
        // Half an emoji, left by a cut: the database takes no such thing.
        .replace(/[\ud800-\udfff]/gu, '') || null
    : null

/** A page's path, as it is kept: nothing after it, and nothing that could be somebody's (a long number, a token, an email). */
export function pathOf(v: unknown): string | null {
  if (typeof v !== 'string' || !v.startsWith('/')) return null
  let path = v.split(/[?#]/)[0].replace(/\/{2,}/g, '/')
  try {
    path = decodeURI(path)
  } catch {
    // Kept as it came.
  }
  path = path.split('/').map((p) => (/@|%40/.test(p) || /^(?=.*\d)[A-Za-z0-9_-]{24,}$/.test(p) ? '…' : p)).join('/')
  path = plain(path, 300) ?? '/'
  return path.length > 1 ? path.replace(/\/$/, '') : path
}
/** The page's own part of its title, without the business's name. */
export function titleOf(v: unknown, path: string, business: string): string | null {
  if (path === '/') return 'Front page'
  const title = plain(v, 300)
  const name = business.toLowerCase()
  const part = title?.split(/\s+[|–—·»-]\s+/).map((p) => p.trim()).find((p) => p && p.toLowerCase() !== name) ?? title
  return plain(part, 160)
}

async function read(request: Request): Promise<Record<string, unknown> | null> {
  if (Number(request.headers.get('content-length') ?? 0) > VISITS.bytes) return null
  const reader = request.body?.getReader()
  const parts: Uint8Array[] = []
  let size = 0
  for (;;) {
    const next = await reader?.read()
    if (!next || next.done) break
    size += next.value.byteLength
    if (size > VISITS.bytes) {
      await reader?.cancel().catch(() => undefined)
      return null
    }
    parts.push(next.value)
  }
  try {
    const v: unknown = JSON.parse(Buffer.concat(parts).toString('utf8'))
    return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null
  } catch {
    return null
  }
}

const SITE_MS = 20_000
/** The website's row, kept a few seconds: a busy page asks for it all day. */
async function siteNow(db: Db, key: string, now: number): Promise<SiteChat | null> {
  const s = state()
  const have = s.sites.get(key)
  if (have && have.until > now) return have.site
  const site = await siteByKey(db, key)
  if (s.sites.size > 5_000) s.sites.clear()
  s.sites.set(key, { site, until: now + SITE_MS })
  return site
}

/** One more from this sender this minute; false past the limit. Kept in memory: an address is never written down. */
function often(sender: string, now: number): boolean {
  const s = state()
  const minute = Math.floor(now / 60_000)
  if (s.minute !== minute) {
    s.minute = minute
    s.senders.clear()
    s.opened.clear()
  }
  const n = (s.senders.get(sender) ?? 0) + 1
  s.senders.set(sender, n)
  return n <= VISITS.perMinute
}

/** The visit this browser is on, if it is on one. */
async function openVisit(db: Db, site: SiteChat, visitor: string, now: number): Promise<string | null> {
  const have = state().visitors.get(`${site.id}:${visitor}`)
  if (have && now - have.at < VISITS.quietMs) return have.visit
  const { data, error } = await db.from('site_visit').select('id, last_seen_at').eq('site_id', site.id).eq('visitor', visitor).gte('last_seen_at', new Date(now - VISITS.quietMs).toISOString()).order('last_seen_at', { ascending: false }).limit(1)
  if (error) throw new Error(`site_visit read failed: ${error.message}`)
  return ((data ?? []) as Array<{ id: string }>)[0]?.id ?? null
}

/** What is known of a visit that is still going on. Null: there is none by that id, or it has ended. */
async function goingOn(db: Db, site: SiteChat, visit: string | null, now: number): Promise<Heard | null> {
  if (!visit) return null
  const s = state()
  const have = s.heard.get(visit)
  if (have && now - have.at < VISITS.quietMs) return have
  const { data, error } = await db.from('site_visit').select('started_at, last_seen_at').eq('site_id', site.id).eq('id', visit).limit(1)
  if (error) throw new Error(`site_visit read failed: ${error.message}`)
  const row = ((data ?? []) as Array<{ started_at: string; last_seen_at: string }>)[0]
  if (!row || now - Date.parse(row.last_seen_at) >= VISITS.quietMs) return null
  const views = await db.from('site_page_view').select('view_key').eq('visit_id', visit).limit(VISITS.views)
  if (views.error) throw new Error(`site_page_view read failed: ${views.error.message}`)
  return remember(visit, { start: Date.parse(row.started_at), at: Date.parse(row.last_seen_at), views: new Set(((views.data ?? []) as Array<{ view_key: string }>).map((v) => v.view_key)) }, now)
}
function remember(visit: string, heard: Heard, now: number): Heard {
  const s = state()
  if (s.heard.size > 20_000) for (const [id, h] of s.heard) if (now - h.at >= VISITS.quietMs) s.heard.delete(id)
  if (s.heard.size > 20_000) s.heard.clear()
  s.heard.set(visit, heard)
  return heard
}

/** Whether a day's totals may have this page or source of somebody whose visit isn't kept: a made-up address each time would be a row each time. */
function mayAdd(site: SiteChat, day: string, kind: 'page' | 'source', key: string): boolean {
  const s = state()
  let had = s.keys.get(site.id)
  if (had?.day !== day) s.keys.set(site.id, (had = { day, keys: new Set() }))
  const k = `${kind}:${key}`
  if (!had.keys.has(k) && had.keys.size >= VISITS.keysPerDay) return false
  had.keys.add(k)
  return true
}

/** How many page views today, and whether there is still room to keep them one by one. */
async function room(db: Db, site: SiteChat, day: string, isNew: boolean): Promise<boolean> {
  if (!isNew) return true
  const s = state()
  let today = s.days.get(site.id)
  if (!today || today.day !== day) {
    const { count, error } = await db.from('site_page_view').select('id, site_visit!inner(site_id)', { count: 'exact', head: true }).eq('site_visit.site_id', site.id).gte('opened_at', startOf(day, site.timeZone))
    if (error) console.error('[site-visits] today’s pages were not counted:', error.message)
    today = { day, views: count ?? 0 }
    s.days.set(site.id, today)
  }
  today.views++
  if (today.views <= VISITS.viewsPerDay) return true
  if (site.visitsFullOn !== day) {
    site.visitsFullOn = day
    await updateSite(db, site.workspaceId, { visits_full_on: day }).catch(() => undefined)
  }
  return false
}

export async function countVisit(request: Request, key: string, db: Db, deps: CountDeps = {}): Promise<Response> {
  const now = (deps.now ?? Date.now)()
  const origin = request.headers.get('origin')?.toLowerCase() ?? null
  const answer = (status: number, body: Record<string, unknown> = {}) =>
    Response.json(body, { status, headers: { Vary: 'Origin', 'Cache-Control': 'no-store', // A refusal too: a page that can't read it goes on asking.
      ...(origin ? { 'Access-Control-Allow-Origin': origin } : {}) } })
  try {
    const connection = connectionOf(request.headers)
    if (!often(hashConnection('visits', connection), now)) return answer(429)
    const site = isKey(key) ? await siteNow(db, key, now) : null
    if (!site) return answer(404)
    if (!origin || !site.origins.includes(origin)) return answer(403)
    // The line is there for the chat alone: it isn't told off for asking.
    if (!site.counting || !(deps.on ?? siteVisitsOn)(site.workspaceId)) return answer(200, { stop: 1 })
    const body = await read(request)
    const path = pathOf(body?.p)
    const viewKey = typeof body?.k === 'string' && /^[A-Za-z0-9_-]{6,24}$/.test(body.k) ? body.k : null
    if (!body || !path || !viewKey) return answer(400)
    if (!site.seenAt || now - Date.parse(site.seenAt) > 3_600_000) {
      site.seenAt = new Date(now).toISOString()
      await updateSite(db, site.workspaceId, { seen_at: site.seenAt, gone_at: null, told_gone_at: null }).catch(() => undefined)
    }

    const at = new Date(now).toISOString()
    const day = dayIn(now, site.timeZone)
    const q = queue(db)
    const first = body.n === 1
    const total = { workspace_id: site.workspaceId, site_id: site.id, day }
    const name = request.headers.get('user-agent') ?? ''
    const ip = (request.headers.get('x-real-ip') ?? '').trim()
    if (isRobot(name) || body.w === 1 || (deps.hosting ?? isHosting)(ip)) {
      if (first) q.day({ ...total, kind: 'all', left_out: 1 })
      return answer(200, { stop: 1 })
    }

    const own = site.origins.flatMap((o) => hostName(new URL(o).host) ?? [])
    const link = (Array.isArray(body.u) ? body.u : []).map((v) => plain(v, 120))
    const source = sourceOf({ source: link[0], medium: link[1], referrer: typeof body.r === 'string' ? body.r.slice(0, 200) : null }, own)
    // A page that came from another page of this website is the same visit going on.
    const again = own.includes(hostName(body.r) ?? '')
    const title = titleOf(body.t, path, site.look.name)
    const did: Did[] = body.a === 'called' || body.a === 'form' ? [{ what: body.a, at }] : []
    const place = (deps.place ?? placeOf)(ip)
    const quiet = body.g === 1 || request.headers.get('sec-gpc') === '1' || totalsOnly(place.country)
    const s = state()
    // Every check below goes by what we have, never by what the page says is new.
    let visit = quiet ? null : readVisitPass(site.id, body.v)
    let heard = await goingOn(db, site, visit, now)
    const visitor = quiet || heard ? null : await visitorOf(db, site.id, { connection, browser: name }, now)
    if (visitor) heard = await goingOn(db, site, (visit = await openVisit(db, site, visitor, now)), now)
    const isNew = !heard?.views.has(viewKey)
    if (quiet || !(await room(db, site, day, isNew))) {
      if (first && !again) {
        q.day({ ...total, kind: 'all', visits: 1 })
        if (mayAdd(site, day, 'source', source)) q.day({ ...total, kind: 'source', key: source, visits: 1 })
      }
      if (first && mayAdd(site, day, 'page', path)) q.day({ ...total, kind: 'page', key: path, label: title, visits: 1 })
      if (did.length) q.day({ ...total, kind: 'all', touched: 1 })
      return answer(200, { only: 1 })
    }

    if (visitor) {
      if (!heard || !visit) {
        visit = randomUUID()
        heard = remember(visit, { start: now, at: now, views: new Set() }, now)
        const d = deviceOf(name)
        q.visit({ id: visit, workspace_id: site.workspaceId, site_id: site.id, visitor, at, source, campaign: link[2] ?? null, ...place, device: d.device, device_name: d.label, first_path: path, again })
      }
      if (s.visitors.size > 20_000) s.visitors.clear()
      s.visitors.set(`${site.id}:${visitor}`, { visit, at: now })
    }
    if (!heard || !visit) return answer(500)
    if (isNew) {
      if (heard.views.size >= VISITS.views) return answer(200, { stop: 1 })
      const n = (s.opened.get(visit) ?? 0) + 1
      s.opened.set(visit, n)
      if (n === VISITS.pagesPerMinute + 1) q.fast(visit)
      if (n > VISITS.pagesPerMinute) return answer(200, { stop: 1 })
    }
    heard.views.add(viewKey)
    heard.at = now
    // No page is read for longer than its visit has gone on, whatever it says.
    const most = Math.min(86_400, Math.round((now - heard.start) / 1000) + 5)
    const seconds = typeof body.s === 'number' && Number.isFinite(body.s) ? Math.min(most, Math.max(0, Math.round(body.s))) : 0
    // Opened when it says, by our clock: what the page says of the time isn't taken.
    q.view({ visit_id: visit, site_id: site.id, view_key: viewKey, path, title, at, heard: at, seconds, did })
    return answer(200, { v: makeVisitPass(site.id, visit) })
  } catch (err) {
    console.error('[site-visits] a visit was not counted:', err instanceof Error ? err.message : err)
    return answer(500)
  }
}
