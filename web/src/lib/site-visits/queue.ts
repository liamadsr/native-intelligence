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

interface State {
  sites: Map<string, { site: SiteChat | null; until: number }>
  /** The minute the next two are about. */
  minute: number
  senders: Map<string, number>
  opened: Map<string, number>
  visitors: Map<string, { visit: string; at: number }>
  days: Map<string, { day: string; views: number }>
  visits: NewVisit[]
  views: Map<string, HeardView>
  more: DayMore[]
  fast: Set<string>
  timer: ReturnType<typeof setTimeout> | null
  writing: Promise<void>
}
const fresh = (): State => ({ sites: new Map(), minute: 0, senders: new Map(), opened: new Map(), visitors: new Map(), days: new Map(), visits: [], views: new Map(), more: [], fast: new Set(), timer: null, writing: Promise.resolve() })
const held = globalThis as unknown as { __niVisits?: State }
export const state = (): State => (held.__niVisits ??= fresh())
export function forgetVisits(): void {
  if (held.__niVisits?.timer) clearTimeout(held.__niVisits.timer)
  delete held.__niVisits
}

/** Visits that were just deleted: whoever is on the website now starts a new one with their next page. All of the website's, or only `ids`. */
export function forgetDeleted(siteId: string, ids?: readonly string[]): void {
  const s = state()
  for (const [who, { visit }] of s.visitors) if (who.startsWith(`${siteId}:`) && (!ids || ids.includes(visit))) s.visitors.delete(who)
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
    const say = (what: string, error: { message: string } | null) => error && console.error(`[site-visits] ${what} not written:`, error.message)
    if (visits.length || views.size) say('visits', (await db.rpc('site_visit_write', { p_visits: visits, p_views: [...views.values()] })).error)
    if (more.length) say('totals', (await db.rpc('site_day_add', { p_rows: more })).error)
    if (fast.size) say('a robot', (await db.from('site_visit').update({ robot: 'fast' }).in('id', [...fast])).error)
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
