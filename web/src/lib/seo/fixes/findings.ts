/** An audit's findings with their keys, and its pages' names. Reads only. */
import type { SupabaseClient } from '@supabase/supabase-js'
import 'server-only'
import { findingDetail, findingKey } from './keys'

/** The most findings a list is built from: far past what a person reads, and the counts stay true up to it. */
const FINDINGS_MAX = 5_000
const STEP = 1_000

export interface Finding {
  key: string
  type: string
  url: string
  details: Record<string, unknown>
}

export async function findingsOf(svc: SupabaseClient, workspaceId: string, auditId: string, types?: readonly string[]): Promise<Finding[]> {
  const out: Finding[] = []
  for (let from = 0; from < FINDINGS_MAX; from += STEP) {
    let q = svc.from('seo_audit_issue').select('issue_type, page_url, details').eq('workspace_id', workspaceId).eq('audit_id', auditId)
    if (types) q = q.in('issue_type', [...types])
    const { data, error } = await q.order('issue_type').order('page_url').order('id').range(from, from + STEP - 1)
    if (error) throw new Error(`seo_audit_issue read failed: ${error.message}`)
    const rows = (data ?? []) as Array<{ issue_type: string; page_url: string; details: Record<string, unknown> | null }>
    for (const r of rows) out.push({ key: findingKey(r.issue_type, r.page_url, findingDetail(r.issue_type, r.details)), type: r.issue_type, url: r.page_url, details: r.details ?? {} })
    if (rows.length < STEP) break
  }
  const seen = new Set<string>()
  return out.filter((f) => !seen.has(f.key) && !!seen.add(f.key))
}

export interface AuditPage {
  url: string
  title: string | null
  h1: string | null
  body: string | null
  status: number | null
  indexable: boolean
  words: number
  depth: number | null
}

export async function pagesOf(svc: SupabaseClient, workspaceId: string, auditId: string, withText = false): Promise<AuditPage[]> {
  const { data, error } = await svc
    .from('seo_audit_page')
    .select(`url, title, h1_text, status_code, is_indexable, word_count, crawl_depth${withText ? ', body_text' : ''}`)
    .eq('workspace_id', workspaceId)
    .eq('audit_id', auditId)
    .order('crawl_depth', { nullsFirst: false })
    .order('url')
    .limit(1000)
  if (error) throw new Error(`seo_audit_page read failed: ${error.message}`)
  return ((data ?? []) as unknown as Array<{ url: string; title: string | null; h1_text: string | null; body_text?: string | null; status_code: number | null; is_indexable: boolean; word_count: number; crawl_depth: number | null }>).map((p) => ({
    url: p.url,
    title: p.title,
    h1: p.h1_text,
    body: p.body_text ?? null,
    status: p.status_code,
    indexable: p.is_indexable,
    words: p.word_count,
    depth: p.crawl_depth,
  }))
}

export const isGood = (p: AuditPage) => p.status !== null && p.status >= 200 && p.status < 300
