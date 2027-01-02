/** The chat's two made-up businesses with their visitors counted, and the database's visit functions (migration 768) done simply in memory. The real ones run in migration-768.pglite.test.ts. */
import { world, type Tables, KEY, ORIGIN, NOW, SITE, WS } from '@/lib/site-chat/__tests__/fixtures'
import type { Db } from '@/lib/site-chat/store'
import { countVisit, type CountDeps } from '../count'
import { flushVisits, forgetVisits, type DayMore, type HeardView, type NewVisit } from '../queue'
import { forgetSecret } from '../token'

type Row = Record<string, unknown>
export const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1'
export const MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36'
export const HUDSON = { town: 'Hudson', region: 'New York', country: 'US' }
export const MAYA = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee'
/** Kept private by somebody: only Alex may know of her. */
export const PRIYA = 'ffffffff-ffff-4fff-8fff-ffffffffffff'

export function counted(over: { site?: Row; tables?: Tables } = {}) {
  forgetVisits()
  forgetSecret()
  const w = world({ site: { counting: true, counting_since: '2026-12-01T12:00:00Z', visit_keep_days: 90, seen_at: new Date(NOW).toISOString(), ...over.site }, tables: { site_visit: [], site_page_view: [], site_day: [], ...over.tables } })
  const calls: Array<[string, Row]> = []
  const names = new Map([[MAYA, { ws: WS, name: 'Maya Torres', only: null as string | null }], [PRIYA, { ws: WS, name: 'Priya Shah', only: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' }]])
  const was = w.db.rpc.bind(w.db) as unknown as (fn: string, a: Row) => Promise<unknown>
  const rpc = async (fn: string, a: Row) => {
    calls.push([fn, a])
    if (fn === 'site_visit_secret_of') return { data: 's'.repeat(43), error: null }
    if (fn === 'site_visit_write') {
      for (const v of a.p_visits as NewVisit[]) w.tables.site_visit.push({ ...v, started_at: v.at, last_seen_at: v.at, robot: null, seconds: 0, pages: 0, touched: [], before_count: 0, contact_id: null, thread_id: null, entry_id: null, booking_id: null, touched_at: null })
      for (const p of a.p_views as HeardView[]) {
        const visit = w.tables.site_visit.find((v) => v.id === p.visit_id && v.site_id === p.site_id)
        if (!visit) continue
        const had = w.tables.site_page_view.find((x) => x.visit_id === p.visit_id && x.view_key === p.view_key)
        if (had) Object.assign(had, { seconds: Math.max(had.seconds as number, p.seconds), did: [...(had.did as unknown[]), ...p.did] })
        else w.tables.site_page_view.push({ visit_id: p.visit_id, view_key: p.view_key, path: p.path, title: p.title, opened_at: p.at, seconds: p.seconds, did: p.did })
        const all = w.tables.site_page_view.filter((x) => x.visit_id === p.visit_id)
        Object.assign(visit, { last_seen_at: p.heard, last_path: p.path, last_title: p.title, pages: all.length, seconds: all.reduce((n, x) => n + (x.seconds as number), 0) })
      }
      return { data: null, error: null }
    }
    if (fn === 'site_day_add') return w.tables.site_day.push(...(a.p_rows as unknown as Row[])), { data: null, error: null }
    if (fn === 'site_visit_touch') {
      const v = w.tables.site_visit.find((x) => x.id === a.p_visit && x.site_id === a.p_site)
      if (v) Object.assign(v, { touched: [...new Set([...(v.touched as string[]), a.p_how])], touched_at: v.touched_at ?? a.p_at, thread_id: a.p_thread ?? v.thread_id, entry_id: a.p_entry ?? v.entry_id, booking_id: a.p_booking ?? v.booking_id })
      return { data: null, error: null }
    }
    if (fn === 'site_visit_names') return { data: (a.p_contacts as string[]).flatMap((id) => { const c = names.get(id); return c && c.ws === a.p_workspace && (!c.only || c.only === a.p_user) ? [{ id, name: c.name }] : [] }), error: null }
    if (fn === 'site_visit_name_them' || fn === 'site_day_settle') return { data: 0, error: null }
    if (fn === 'site_visit_figures') return { data: { people: 2, visits: 3, typical: 60, touched: 1, how: { chat: 1 }, only_visits: 0, left_out: 0, returning: 0, days: [], sources: [], pages: [], first: [], places: [], devices: [] }, error: null }
    return was(fn, a)
  }
  const db = Object.assign(w.db, { rpc }) as Db
  const days = () => w.tables.site_day as unknown as DayMore[]
  return { ...w, db, calls, days, flush: () => flushVisits(db) }
}

let keys = 0
/** A page of a website, open in somebody's browser. */
export function page(db: Db, over: { key?: string; origin?: string | null; ip?: string; browser?: string; deps?: CountDeps; headers?: Record<string, string> } = {}) {
  const k = `view${String(++keys).padStart(6, '0')}`
  const say = async (body: Row | string = {}) => {
    const headers: Record<string, string> = { 'content-type': 'text/plain', 'x-real-ip': over.ip ?? '203.0.113.7', 'user-agent': over.browser ?? IPHONE, ...over.headers }
    if (over.origin !== null) headers.origin = over.origin ?? ORIGIN
    const res = await countVisit(
      new Request(`https://app.example/api/site-visit/${over.key ?? KEY}`, { method: 'POST', headers, body: typeof body === 'string' ? body : JSON.stringify({ k, p: '/', t: 'Fernhill Studio', s: 0, ...body }) }),
      over.key ?? KEY,
      db,
      { on: () => true, now: () => Date.now(), place: () => HUDSON, hosting: () => false, ...over.deps },
    )
    return { status: res.status, headers: res.headers, body: (await res.json()) as { v?: string; only?: 1; stop?: 1 } }
  }
  return { k, say, open: (body: Row = {}) => say({ n: 1, r: '', ...body }) }
}

/** A visit as it is kept. */
export const visitRow = (id: string, over: Row = {}): Row => ({
  id, site_id: SITE, workspace_id: WS, visitor: 'a'.repeat(64), started_at: new Date(NOW - 600_000).toISOString(), last_seen_at: new Date(NOW - 300_000).toISOString(), source: 'google', campaign: null, ...HUDSON,
  device: 'phone', device_name: 'An iPhone', seconds: 120, pages: 2, last_path: '/weddings', last_title: 'Weddings', top_title: 'Weddings', top_seconds: 90, before_count: 0, before_source: null, before_at: null,
  touched: [], touched_at: null, thread_id: null, entry_id: null, booking_id: null, contact_id: null, robot: null, ...over,
})
