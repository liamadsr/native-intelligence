/**
 * Whose visit it was, when somebody gets in touch: the chat, a form and our
 * booking page each say so here. By the visit's own pass when the page could
 * hand it over, else by the same connection and browser in the last half hour.
 * Who it is comes later, when the chat, entry or booking has its contact: one
 * function in the database sets it, and the five-minute pass runs it again.
 *
 * Best effort, all of it: nobody's message, form or booking waits on, or fails
 * for, a visit. Server only.
 */
import { connectionOf } from '@/lib/site-chat/token'
import { siteOf, type Db } from '@/lib/site-chat/store'
import { siteVisitsOn } from '@/lib/site-chat/switch'
import type { SiteChat } from '@/lib/site-chat/types'
import { dayIn } from './days'
import { flushVisits, queue } from './queue'
import { readVisitPass, visitorOf } from './token'
import { VISITS, type Touch } from './types'

interface Tie {
  thread_id?: string
  entry_id?: string
  booking_id?: string
}

/** The visit going on in this browser, if there is one. */
async function visitHere(db: Db, site: SiteChat, headers: Headers, now: number): Promise<string | null> {
  const connection = connectionOf(headers)
  if (connection === 'unknown') return null
  const visitor = await visitorOf(db, site.id, { connection, browser: headers.get('user-agent') ?? '' }, now)
  const { data, error } = await db.from('site_visit').select('id').eq('site_id', site.id).eq('visitor', visitor).gte('last_seen_at', new Date(now - VISITS.quietMs).toISOString()).order('last_seen_at', { ascending: false }).limit(1)
  if (error) throw new Error(`site_visit read failed: ${error.message}`)
  return ((data ?? []) as Array<{ id: string }>)[0]?.id ?? null
}

/** They got in touch. `pass`: what the page handed over, if it did. Never throws. */
export async function touchVisit(db: Db, where: SiteChat | { workspaceId: string }, how: Touch, headers: Headers, pass: unknown, tie: Tie, now = Date.now()): Promise<void> {
  try {
    if (!siteVisitsOn(where.workspaceId)) return
    const site = 'id' in where ? where : await siteOf(db, where.workspaceId)
    if (!site?.counting) return
    await flushVisits(db)
    const id = readVisitPass(site.id, pass) ?? (await visitHere(db, site, headers, now))
    if (!id) {
      // A visitor we keep no visit of: that somebody wrote is all the day's totals get.
      if (pass === 'only') queue(db).day({ workspace_id: site.workspaceId, site_id: site.id, day: dayIn(now, site.timeZone), kind: 'all', touched: 1 })
      return
    }
    const { error } = await db.rpc('site_visit_touch', { p_site: site.id, p_visit: id, p_how: how, p_at: new Date(now).toISOString(), p_thread: tie.thread_id ?? null, p_entry: tie.entry_id ?? null, p_booking: tie.booking_id ?? null })
    if (error) throw new Error(`site_visit_touch failed: ${error.message}`)
  } catch (err) {
    console.error('[site-visits] a visit was not tied:', err instanceof Error ? err.message : err)
  }
}

/** Visits whose chat, entry or booking has a contact now get it, and so do that visitor's others. Never throws. */
export async function nameVisits(db: Db, workspaceId: string | null = null): Promise<number> {
  try {
    if (workspaceId && !siteVisitsOn(workspaceId)) return 0
    const { data, error } = await db.rpc('site_visit_name_them', { p_workspace: workspaceId })
    if (error) throw new Error(`site_visit_name_them failed: ${error.message}`)
    return Number(data ?? 0)
  } catch (err) {
    console.error('[site-visits] visits were not named:', err instanceof Error ? err.message : err)
    return 0
  }
}
