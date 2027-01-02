/**
 * The visitors' part of the website chat's five-minute pass: visits that were
 * no person, names that came late and the days' totals. What is old enough to
 * go is apart from it, and goes wherever counting is off too. Every step is safe to repeat. Server only.
 */
import { siteVisitsOn } from '@/lib/site-chat/switch'
import type { Db } from '@/lib/site-chat/store'
import type { SiteChat } from '@/lib/site-chat/types'
import { dayIn, dayPlus } from './days'
import { nameVisits } from './link'

export async function visitsPass(db: Db, sites: readonly SiteChat[], deps: { now?: () => number; on?: (ws: string) => boolean; hourly?: boolean } = {}): Promise<{ robots: number; named: number; settled: number }> {
  const now = (deps.now ?? Date.now)()
  const out = { robots: 0, named: 0, settled: 0 }
  const mine = sites.filter((s) => s.countingSince && (deps.on ?? siteVisitsOn)(s.workspaceId))
  if (!mine.length) return out
  const ids = mine.map((s) => s.id)
  // Opened a page and never had it on a screen for a second: nobody was there.
  const quiet = await db.from('site_visit').update({ robot: 'no_time' }).in('site_id', ids).is('robot', null).eq('seconds', 0).eq('touched', '{}').lt('last_seen_at', new Date(now - 10 * 60_000).toISOString()).select('id')
  if (quiet.error) throw new Error(`site_visit update failed: ${quiet.error.message}`)
  out.robots = (quiet.data ?? []).length
  out.named = await nameVisits(db)

  for (const site of mine) {
    try {
      const today = dayIn(now, site.timeZone)
      // Yesterday and today each time; the days before only once an hour, for what came late.
      const days = deps.hourly ? [0, 1, 2, 3] : [0, 1]
      const since = dayIn(Date.parse(site.countingSince!), site.timeZone)
      const lost = site.goneAt && site.seenAt ? dayIn(Date.parse(site.seenAt), site.timeZone) : null
      const stopped = !site.counting && site.countingStoppedAt ? dayIn(Date.parse(site.countingStoppedAt), site.timeZone) : null
      for (const back of days) {
        const day = dayPlus(today, -back)
        if (day < since) continue
        const { error } = await db.rpc('site_day_settle', { p_site: site.id, p_day: day, p_missed: (!!lost && day > lost) || (!!stopped && day > stopped) })
        if (error) throw new Error(`site_day_settle failed: ${error.message}`)
        out.settled++
      }
    } catch (err) {
      console.error(`[site-visits] site=${site.id} the pass failed:`, err instanceof Error ? err.message : err)
    }
  }
  return out
}

/** Visits past the days their business keeps them, totals past two years, and the secret of a month that is over. Whatever the switches say: it was promised. */
export async function forgetOld(db: Db): Promise<number> {
  const { data, error } = await db.rpc('site_visit_forget', {})
  // Not there yet: the migration hasn't run, so there is nothing to forget.
  if (error && /PGRST202|42883/.test(error.code ?? '')) return 0
  if (error) throw new Error(`site_visit_forget failed: ${error.message}`)
  return Number(data ?? 0)
}
