/** "Report this page": what visitors and owners write to us about a site. Read by our admins only. */
import type { SupabaseClient } from '@supabase/supabase-js'
import { z } from 'zod'
import { siteUrl } from './hosting'
import { getSiteById } from './store'
import type { SiteStatus } from './types'

export const REPORT_REASONS = { pretends: 'It pretends to be someone else', money: 'It asks for money or a password', false: 'What it says isn’t true', other: 'Something else' } as const
export const ReportSchema = z.object({
  site: z.string().uuid(),
  reason: z.enum(['pretends', 'money', 'false', 'other']),
  words: z.string().trim().max(1000).optional(),
  contact: z.string().trim().max(200).optional(),
})
/** Reports kept for one site in a day: a hundred of the same say no more than ten. */
const PER_DAY = 20

export async function addReport(db: SupabaseClient, r: z.infer<typeof ReportSchema>): Promise<boolean> {
  const site = await getSiteById(db, r.site)
  if (!site) return false
  const { count, error } = await db.from('customer_site_report').select('id', { count: 'exact', head: true }).eq('site_id', site.id).eq('from_who', 'visitor').gte('created_at', new Date(Date.now() - 86_400_000).toISOString())
  if (error) throw new Error(`report not counted: ${error.message}`)
  if ((count ?? 0) >= PER_DAY) return true
  const { error: failed } = await db.from('customer_site_report').insert({ site_id: site.id, version_id: site.liveVersionId, from_who: 'visitor', reason: r.reason, words: r.words || null, contact: r.contact || null })
  if (failed) throw new Error(`report not kept: ${failed.message}`)
  return true
}

export interface AdminSite {
  id: string
  name: string
  url: string
  status: SiteStatus
  takenDownReason: string | null
  updatedAt: string
  reports: Array<{ id: string; from: 'visitor' | 'owner'; reason: string; words: string | null; contact: string | null; at: string }>
}

/** Every customer's site for our admins: those with an open report first. */
export async function sitesForAdmins(db: SupabaseClient): Promise<AdminSite[]> {
  const COLUMNS = 'id, address, status, taken_down_reason, updated_at, name:draft->>name'
  const reports = await db.from('customer_site_report').select('id, site_id, from_who, reason, words, contact, created_at').is('settled_at', null).order('created_at', { ascending: false }).limit(500)
  // A reported site is always on the list, however long ago it changed.
  const reported = [...new Set(((reports.data ?? []) as Array<{ site_id: string }>).map((r) => r.site_id))].slice(0, 200)
  const [recent, named] = await Promise.all([
    db.from('customer_site').select(COLUMNS).order('updated_at', { ascending: false }).limit(500),
    reported.length ? db.from('customer_site').select(COLUMNS).in('id', reported) : Promise.resolve({ data: [], error: null }),
  ])
  const failed = reports.error ?? recent.error ?? named.error
  if (failed) throw new Error(`sites read failed: ${failed.message}`)
  const byId = new Map(([...(named.data ?? []), ...(recent.data ?? [])] as Array<{ id: string }>).map((s) => [s.id, s]))
  const words = REPORT_REASONS as Record<string, string>
  return ([...byId.values()] as Array<{ id: string; address: string; status: SiteStatus; taken_down_reason: string | null; updated_at: string; name: string | null }>)
    .map((s) => ({
      id: s.id,
      name: s.name ?? s.address,
      url: siteUrl(s.address),
      status: s.status,
      takenDownReason: s.taken_down_reason,
      updatedAt: s.updated_at,
      reports: ((reports.data ?? []) as Array<{ id: string; site_id: string; from_who: 'visitor' | 'owner'; reason: string; words: string | null; contact: string | null; created_at: string }>)
        .filter((r) => r.site_id === s.id)
        .map((r) => ({ id: r.id, from: r.from_who, reason: words[r.reason] ?? r.reason, words: r.words, contact: r.contact, at: r.created_at })),
    }))
    .sort((a, b) => Number(b.reports.length > 0) - Number(a.reports.length > 0))
}

export async function settleReports(db: SupabaseClient, siteId: string): Promise<void> {
  const { error } = await db.from('customer_site_report').update({ settled_at: new Date().toISOString() }).eq('site_id', siteId).is('settled_at', null)
  if (error) throw new Error(`reports not settled: ${error.message}`)
}
