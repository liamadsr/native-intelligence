/** The audit's two checks after the crawl (src/lib/inngest/seo-audit-functions.ts). Best effort: a failure is logged, and the audit goes on without that part. */
import type { SupabaseClient } from '@supabase/supabase-js'
import 'server-only'
import type { CrawlFetch } from '../audit/fetch'
import { checkReaders, readRobotsTxt } from '../audit/readers'
import { getSiteAudit } from '../audit/queries'
import { fixList } from './list'
import { checkQuestions, type QuestionsDeps } from './questions'
import { auditSite } from './site'
import { saveReaders } from './store'

type Args = { auditId: string; workspaceId: string }

async function enter(svc: SupabaseClient, args: Args, phase: 'readers' | 'questions'): Promise<{ startUrl: string; origin: string; startedBy: string | null } | null> {
  const { data, error } = await svc.from('seo_audit').update({ phase, updated_at: new Date().toISOString() }).eq('id', args.auditId).eq('workspace_id', args.workspaceId).eq('status', 'running').select('start_url, origin, started_by').maybeSingle()
  if (error) throw new Error(error.message)
  const row = data as { start_url: string; origin: string; started_by: string | null } | null
  return row ? { startUrl: row.start_url, origin: row.origin, startedBy: row.started_by } : null
}

export async function checkAuditReaders(svc: SupabaseClient, args: Args, deps: { fetch?: CrawlFetch } = {}): Promise<{ checked: number }> {
  try {
    const audit = await enter(svc, args, 'readers')
    if (!audit) return { checked: 0 }
    const at = await auditSite(svc, args.workspaceId, audit.startUrl)
    const robotsText = await readRobotsTxt(audit.origin, deps)
    const checks = await checkReaders({ origin: audit.origin, robotsText, visit: at.own }, deps)
    await saveReaders(svc, { id: args.auditId, workspaceId: args.workspaceId }, checks)
    return { checked: checks.length }
  } catch (err) {
    console.error('[seo-audit] readers check left out:', err instanceof Error ? err.message : err)
    return { checked: 0 }
  }
}

export async function checkAuditQuestions(svc: SupabaseClient, args: Args, deps: QuestionsDeps = {}): Promise<{ open: number; answered: number }> {
  try {
    const audit = await enter(svc, args, 'questions')
    if (!audit?.startedBy) return { open: 0, answered: 0 }
    const at = await auditSite(svc, args.workspaceId, audit.startUrl)
    if (!at.own) return { open: 0, answered: 0 }
    return await checkQuestions(svc, { workspaceId: args.workspaceId, userId: audit.startedBy }, { id: args.auditId, host: at.host }, deps)
  } catch (err) {
    console.error('[seo-audit] questions check left out:', err instanceof Error ? err.message : err)
    return { open: 0, answered: 0 }
  }
}

/** How many things the list has to fix, kept for the list of checks. */
export async function countToFix(svc: SupabaseClient, args: Args): Promise<number | null> {
  try {
    const audit = await getSiteAudit(svc, args.workspaceId, args.auditId)
    if (audit?.status !== 'completed') return null
    const list = await fixList(svc, { workspaceId: args.workspaceId, userId: audit.started_by ?? '' }, audit)
    const n = list.rows.filter((r) => r.group !== 'small').length
    const { error } = await svc.from('seo_audit').update({ to_fix: n }).eq('id', args.auditId).eq('workspace_id', args.workspaceId)
    if (error) throw new Error(error.message)
    return n
  } catch (err) {
    console.error('[seo-audit] could not count the list:', err instanceof Error ? err.message : err)
    return null
  }
}
