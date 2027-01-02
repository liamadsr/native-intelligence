/**
 * What was heard in the last two seconds, written at once. Kept on
 * `globalThis`, because each route of the app has its own copy of a module.
 * A server that stops loses two seconds at most; the page says its time again
 * half a minute later. Server only.
 */
import type { Db } from '@/lib/site-chat/store'
import type { SiteChat } from '@/lib/site-chat/types'
import { VISITS, type Did } from './types'

export interface NewVisit {
  id: string
  workspace_id: string
  site_id: string
  visitor: string
  at: string
  source: string
  campaign: string | null
  town: string | null
  region: string | null
  country: string | null
  device: string
  device_name: string
  first_path: string
  /** They came from a page of this same website: a tab left open, and gone on with. */
  again: boolean
}
export interface HeardView {
  visit_id: string
  site_id: string
  view_key: string
  path: string
  title: string | null
  at: string
  heard: string
  seconds: number
  did: Did[]
}
export interface DayMore {
  workspace_id: string
  site_id: string
  day: string
  kind: 'all' | 'source' | 'page'
  key?: string
  label?: string | null
  visits?: number
  touched?: number
  left_out?: number
}

export interface Heard {
  start: number
  at: number
  views: Set<string>
}

interface State {
  sites: Map<string, { site: SiteChat | null; until: number }>
  /** The minute the next two are about. */
  minute: number
  senders: Map<string, number>
  opened: Map<string, number>
  visitors: Map<string, { visit: string; at: number }>
  /** The visits going on: when each began, was last heard from, and the pages it has. */
  heard: Map<string, Heard>
  /** Per website and day, the pages and sources that the totals have from visitors we keep no visit of. */
  keys: Map<string, { day: string; keys: Set<string> }>
  days: Map<string, { day: string; views: number }>
  visits: NewVisit[]
  views: Map<string, HeardView>
  more: DayMore[]
  fast: Set<string>
  timer: ReturnType<typeof setTimeout> | null
  writing: Promise<void>
}
const fresh = (): State => ({ sites: new Map(), minute: 0, senders: new Map(), opened: new Map(), visitors: new Map(), heard: new Map(), keys: new Map(), days: new Map(), visits: [], views: new Map(), more: [], fast: new Set(), timer: null, writing: Promise.resolve() })
const held = globalThis as unknown as { __niVisits?: State }
export const state = (): State => (held.__niVisits ??= fresh())
export function forgetVisits(): void {
  if (held.__niVisits?.timer) clearTimeout(held.__niVisits.timer)
  delete held.__niVisits
}

/** Visits that were just deleted: whoever is on the website now starts a new one with their next page. All of the website's, or only `ids`. */
export function forgetDeleted(siteId: string, ids?: readonly string[]): void {
  const s = state()
  for (const [who, { visit }] of s.visitors)
    if (who.startsWith(`${siteId}:`) && (!ids || ids.includes(visit))) {
      s.visitors.delete(who)
      s.heard.delete(visit)
    }
  for (const id of ids ?? []) s.heard.delete(id)
}

type Failed = { code?: string; message: string } | null
/** Something in the rows themselves (a value it can't take), and not the database being away. */
const isInRows = (error: NonNullable<Failed>) => /^2[23]/.test(error.code ?? '')
/**
 * Everybody's rows go in one write, so one that can't be written must not cost
 * the others: the lot is halved until that one is alone. Where the database is
 * away it is asked once more. Returns what was lost.
 */
async function writeAll<T>(rows: T[], write: (rows: T[]) => PromiseLike<{ error: Failed }>, again = true): Promise<T[]> {
  const error: Failed = rows.length ? await Promise.resolve(write(rows)).then((r) => r.error, (err: unknown) => ({ message: err instanceof Error ? err.message : String(err) })) : null
  if (!error) return []
  if (isInRows(error) && rows.length > 1) {
    const half = rows.length >> 1
    return [...(await writeAll(rows.slice(0, half), write, again)), ...(await writeAll(rows.slice(half), write, again))]
  }
  if (!isInRows(error) && again) return writeAll(rows, write, false)
  console.error(`[site-visits] ${rows.length} not written:`, error.code ?? '', error.message.slice(0, 200))
  return rows
}

/** Writes what is waiting now: before something is tied to a visit that may not be there yet. */
export function flushVisits(db: Db): Promise<void> {
  const s = state()
  if (s.timer) clearTimeout(s.timer)
  s.timer = null
  const { visits, views, more, fast } = s
  if (!visits.length && !views.size && !more.length && !fast.size) return s.writing
  Object.assign(s, { visits: [], views: new Map(), more: [], fast: new Set() } satisfies Partial<State>)
  const write = async () => {
    // A visit and its pages stay together.
    const each = new Map<string, { visit: NewVisit[]; views: HeardView[] }>()
    const of = (id: string) => each.get(id) ?? each.set(id, { visit: [], views: [] }).get(id)!
    for (const v of visits) of(v.id).visit.push(v)
    for (const v of views.values()) of(v.visit_id).views.push(v)
    const lost = await writeAll([...each], (part) => db.rpc('site_visit_write', { p_visits: part.flatMap(([, v]) => v.visit), p_views: part.flatMap(([, v]) => v.views) }))
    // Nothing more can be added to a visit that isn't there: whoever it was starts another.
    const gone = new Set(lost.flatMap(([id, v]) => (v.visit.length ? [id] : [])))
    for (const id of gone) s.heard.delete(id)
    if (gone.size) for (const [who, { visit }] of s.visitors) if (gone.has(visit)) s.visitors.delete(who)
    await writeAll(more, (part) => db.rpc('site_day_add', { p_rows: part }))
    if (fast.size) await writeAll([...fast], (part) => db.from('site_visit').update({ robot: 'fast' }).in('id', part))
  }
  // One after the other: a page is never written before its visit.
  return (s.writing = s.writing.then(write).catch((err) => console.error('[site-visits] not written:', err instanceof Error ? err.message : err)))
}

export function queue(db: Db) {
  const s = state()
  const soon = () => {
    if (s.timer) return
    s.timer = setTimeout(() => void flushVisits(db), VISITS.flushMs)
    s.timer.unref?.()
  }
  return {
    visit: (v: NewVisit) => (s.visits.push(v), soon()),
    /** The same page heard again before it was written is one row: its longest time, and all it did. */
    view: (v: HeardView) => {
      const k = `${v.visit_id}:${v.view_key}`
      const had = s.views.get(k)
      s.views.set(k, had ? { ...had, title: v.title ?? had.title, heard: v.heard, seconds: Math.max(had.seconds, v.seconds), did: [...had.did, ...v.did].slice(0, 20) } : v)
      soon()
    },
    day: (d: DayMore) => (s.more.push(d), soon()),
    fast: (visit: string) => (s.fast.add(visit), soon()),
  }
}
