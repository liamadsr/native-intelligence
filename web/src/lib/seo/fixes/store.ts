/**
 * The fix list's own tables (migration 767), over the service-role client.
 * Every function takes the workspace and touches only its rows; the routes
 * check the person first.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import 'server-only'
import type { ReaderCheck } from '../audit/reader-names'
import type { FixKind, FixPage, FixState } from './types'

export type Svc = SupabaseClient

export interface FixRecord {
  id: string
  workspaceId: string
  host: string
  auditId: string | null
  changeId: string | null
  carrierChangeId: string | null
  kind: FixKind
  position: number
  state: FixState
  byOwner: boolean
  pages: FixPage[]
  commitSha: string | null
  diff: string | null
  reason: string | null
  checkedAt: string | null
  fixedAt: string | null
  lookAgainAt: string | null
  movedAt: string | null
  misses: number
  createdAt: string
}

const FIELDS = 'id, workspace_id, host, audit_id, change_id, carrier_change_id, kind, position, state, by_owner, pages, commit_sha, diff, reason, checked_at, fixed_at, look_again_at, moved_at, misses, created_at'

interface Row {
  id: string
  workspace_id: string
  host: string
  audit_id: string | null
  change_id: string | null
  carrier_change_id: string | null
  kind: string
  position: number
  state: string
  by_owner: boolean
  pages: FixPage[] | null
  commit_sha: string | null
  diff: string | null
  reason: string | null
  checked_at: string | null
  fixed_at: string | null
  look_again_at: string | null
  moved_at: string | null
  misses: number
  created_at: string
}

const toFix = (r: Row): FixRecord => ({
  id: r.id,
  workspaceId: r.workspace_id,
  host: r.host,
  auditId: r.audit_id,
  changeId: r.change_id,
  carrierChangeId: r.carrier_change_id,
  kind: r.kind as FixKind,
  position: r.position,
  state: r.state as FixState,
  byOwner: r.by_owner,
  pages: Array.isArray(r.pages) ? r.pages : [],
  commitSha: r.commit_sha,
  diff: r.diff,
  reason: r.reason,
  checkedAt: r.checked_at,
  fixedAt: r.fixed_at,
  lookAgainAt: r.look_again_at,
  movedAt: r.moved_at,
  misses: r.misses,
  createdAt: r.created_at,
})

function must(what: string, error: { message: string } | null): void {
  if (error) throw new Error(`${what} failed: ${error.message}`)
}

export interface NewFix {
  workspaceId: string
  host: string
  auditId: string | null
  changeId: string | null
  kind: FixKind
  position: number
  state?: FixState
  byOwner?: boolean
  pages: FixPage[]
  createdBy: string | null
  checkedAt?: string | null
  fixedAt?: string | null
}

export async function insertFixes(svc: Svc, fixes: readonly NewFix[]): Promise<FixRecord[]> {
  if (!fixes.length) return []
  const { data, error } = await svc
    .from('seo_fix')
    .insert(
      fixes.map((f) => ({
        workspace_id: f.workspaceId,
        host: f.host,
        audit_id: f.auditId,
        change_id: f.changeId,
        carrier_change_id: f.changeId,
        kind: f.kind,
        position: f.position,
        state: f.state ?? 'preparing',
        by_owner: f.byOwner ?? false,
        pages: f.pages,
        created_by: f.createdBy,
        checked_at: f.checkedAt ?? null,
        fixed_at: f.fixedAt ?? null,
      })),
    )
    .select(FIELDS)
  must('seo_fix insert', error)
  return ((data ?? []) as Row[]).map(toFix)
}

export type FixPatch = Partial<{
  change_id: string | null
  carrier_change_id: string | null
  state: FixState
  pages: FixPage[]
  commit_sha: string | null
  diff: string | null
  reason: string | null
  checked_at: string | null
  fixed_at: string | null
  look_again_at: string | null
  moved_at: string | null
  misses: number
}>

export async function updateFix(svc: Svc, workspaceId: string, id: string, patch: FixPatch, from?: readonly FixState[]): Promise<boolean> {
  let q = svc
    .from('seo_fix')
    .update({ ...patch, ...(patch.reason ? { reason: patch.reason.slice(0, 600) } : {}), ...(patch.diff ? { diff: patch.diff.slice(0, 8000) } : {}), updated_at: new Date().toISOString() })
    .eq('id', id)
    .eq('workspace_id', workspaceId)
  if (from?.length) q = q.in('state', [...from])
  const { data, error } = await q.select('id')
  must('seo_fix update', error)
  return (data ?? []).length > 0
}

const NO_TABLE = new Set(['42P01', 'PGRST205'])

/** A change's fixes; `carried` also finds those whose lines it merged when a later change only built them again. */
export async function fixesOfChange(svc: Svc, workspaceId: string, changeId: string, carried = false): Promise<FixRecord[]> {
  const q = svc.from('seo_fix').select(FIELDS).eq('workspace_id', workspaceId)
  const { data, error } = await (carried ? q.or(`change_id.eq.${changeId},carrier_change_id.eq.${changeId}`) : q.eq('change_id', changeId)).order('position')
  // Before migration 767 no change carries fixes, and every website change still asks.
  if (error && NO_TABLE.has((error as { code?: string }).code ?? '')) return []
  must('seo_fix read', error)
  return ((data ?? []) as Row[]).map(toFix)
}

/** The website's fixes, newest first: enough for the list, what holds and what came back. */
export async function fixesOfHost(svc: Svc, workspaceId: string, host: string, limit = 300): Promise<FixRecord[]> {
  const { data, error } = await svc.from('seo_fix').select(FIELDS).eq('workspace_id', workspaceId).eq('host', host).order('created_at', { ascending: false }).order('position').limit(limit)
  must('seo_fix read', error)
  return ((data ?? []) as Row[]).map(toFix)
}

// ── Ignored ──────────────────────────────────────────────────────────────────

export interface IgnoredFinding {
  key: string
  kind: string
  url: string
  at: string
}

export async function ignoredOf(svc: Svc, workspaceId: string, host: string): Promise<IgnoredFinding[]> {
  const { data, error } = await svc.from('seo_finding_ignore').select('finding_key, kind, page_url, created_at').eq('workspace_id', workspaceId).eq('host', host).order('created_at', { ascending: false }).limit(1000)
  must('seo_finding_ignore read', error)
  return ((data ?? []) as Array<{ finding_key: string; kind: string; page_url: string; created_at: string }>).map((r) => ({ key: r.finding_key, kind: r.kind, url: r.page_url, at: r.created_at }))
}

export async function ignoreFindings(svc: Svc, args: { workspaceId: string; host: string; userId: string; findings: ReadonlyArray<{ key: string; kind: string; url: string }> }): Promise<void> {
  if (!args.findings.length) return
  const { error } = await svc.from('seo_finding_ignore').upsert(
    args.findings.map((f) => ({ workspace_id: args.workspaceId, host: args.host, finding_key: f.key, kind: f.kind, page_url: f.url.slice(0, 2048), ignored_by: args.userId })),
    { onConflict: 'workspace_id,host,finding_key' },
  )
  must('seo_finding_ignore write', error)
}

export async function unignore(svc: Svc, workspaceId: string, host: string, keys: readonly string[]): Promise<void> {
  const { error } = await svc.from('seo_finding_ignore').delete().eq('workspace_id', workspaceId).eq('host', host).in('finding_key', [...keys])
  must('seo_finding_ignore delete', error)
}

// ── Readers ──────────────────────────────────────────────────────────────────

export async function saveReaders(svc: Svc, audit: { id: string; workspaceId: string }, checks: readonly ReaderCheck[]): Promise<void> {
  const { error } = await svc.from('seo_reader_check').upsert(
    checks.map((c) => ({ audit_id: audit.id, workspace_id: audit.workspaceId, bot: c.bot, robots_allowed: c.robotsAllowed, robots_lines: c.robotsLines, outcome: c.outcome, status_code: c.statusCode, checked_at: new Date().toISOString() })),
    { onConflict: 'audit_id,bot' },
  )
  must('seo_reader_check write', error)
}

/**
 * Dealt with since a check read the site: seen fixed after it, or online and
 * only not showing yet. A check well after the last look that still finds the
 * problem wins over "not yet". Pure.
 */
export function dealtWith(f: Pick<FixRecord, 'state' | 'fixedAt' | 'checkedAt' | 'lookAgainAt'>, checkedAt: string): boolean {
  if (f.state === 'fixed') return !!f.fixedAt && f.fixedAt > checkedAt
  if (f.state !== 'not_showing') return false
  const until = f.lookAgainAt ?? f.checkedAt
  return !until || Date.parse(checkedAt) <= Date.parse(until) + 3_600_000
}

export async function readersOf(svc: Svc, workspaceId: string, auditId: string): Promise<ReaderCheck[]> {
  const { data, error } = await svc.from('seo_reader_check').select('bot, robots_allowed, robots_lines, outcome, status_code').eq('workspace_id', workspaceId).eq('audit_id', auditId)
  must('seo_reader_check read', error)
  return ((data ?? []) as Array<{ bot: string; robots_allowed: boolean; robots_lines: string | null; outcome: ReaderCheck['outcome']; status_code: number | null }>).map((r) => ({
    bot: r.bot,
    robotsAllowed: r.robots_allowed,
    robotsLines: r.robots_lines,
    outcome: r.outcome,
    statusCode: r.status_code,
  }))
}

// ── Questions ────────────────────────────────────────────────────────────────

export interface QuestionRecord {
  id: string
  question: string
  key: string
  source: 'messages' | 'calls' | 'google_profile' | 'search' | 'owner' | 'page'
  asked: number
  firstAt: string | null
  lastAt: string | null
  state: 'open' | 'answered' | 'skipped'
  pageUrl: string | null
  pageTitle: string | null
  pageQuote: string | null
  /** `for`: the person whose documents it is from; nobody else is shown it or can use it. Absent for the business's own facts. */
  note: { quote: string; title: string; where: string; for?: string } | null
  answer: string | null
  answerFrom: 'owner' | 'note' | null
  auditId: string | null
}

const QUESTION_FIELDS = 'id, question, question_key, source, asked_count, first_asked_at, last_asked_at, state, page_url, page_title, page_quote, note, answer, answer_from, last_audit_id'

type QuestionDbRow = {
  id: string
  question: string
  question_key: string
  source: QuestionRecord['source']
  asked_count: number
  first_asked_at: string | null
  last_asked_at: string | null
  state: QuestionRecord['state']
  page_url: string | null
  page_title: string | null
  page_quote: string | null
  note: QuestionRecord['note']
  answer: string | null
  answer_from: QuestionRecord['answerFrom']
  last_audit_id: string | null
}

const toQuestion = (r: QuestionDbRow): QuestionRecord => ({
  id: r.id,
  question: r.question,
  key: r.question_key,
  source: r.source,
  asked: r.asked_count,
  firstAt: r.first_asked_at,
  lastAt: r.last_asked_at,
  state: r.state,
  pageUrl: r.page_url,
  pageTitle: r.page_title,
  pageQuote: r.page_quote,
  note: r.note,
  answer: r.answer,
  answerFrom: r.answer_from,
  auditId: r.last_audit_id,
})

/** The same question, however it is typed. */
export function questionKey(question: string): string {
  return question.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim().slice(0, 300)
}

export async function questionsOf(svc: Svc, workspaceId: string, host: string): Promise<QuestionRecord[]> {
  const { data, error } = await svc.from('seo_question').select(QUESTION_FIELDS).eq('workspace_id', workspaceId).eq('host', host).order('asked_count', { ascending: false }).order('created_at').limit(60)
  must('seo_question read', error)
  return ((data ?? []) as QuestionDbRow[]).map(toQuestion)
}

export type QuestionWrite = {
  question: string
  source: QuestionRecord['source']
  asked: number
  firstAt: string | null
  lastAt: string | null
  state: 'open' | 'answered'
  pageUrl: string | null
  pageTitle: string | null
  pageQuote: string | null
  note: QuestionRecord['note']
}

/** This audit's questions, over what is there. One the person answered or skipped keeps their word. */
export async function saveQuestions(svc: Svc, args: { workspaceId: string; host: string; auditId: string | null }, found: readonly QuestionWrite[]): Promise<void> {
  if (!found.length) return
  const before = new Map((await questionsOf(svc, args.workspaceId, args.host)).map((q) => [q.key, q]))
  const seen = new Set<string>()
  const rows = found.flatMap((q) => {
    const key = questionKey(q.question)
    if (!key || seen.has(key)) return []
    seen.add(key)
    const old = before.get(key)
    return [{
      workspace_id: args.workspaceId,
      host: args.host,
      question: q.question.slice(0, 300),
      question_key: key,
      source: q.source,
      asked_count: q.asked,
      first_asked_at: q.firstAt,
      last_asked_at: q.lastAt,
      state: old?.state === 'skipped' ? 'skipped' : q.state,
      page_url: q.pageUrl,
      page_title: q.pageTitle?.slice(0, 300) ?? null,
      page_quote: q.pageQuote?.slice(0, 600) ?? null,
      note: q.note,
      last_audit_id: args.auditId,
      updated_at: new Date().toISOString(),
    }]
  })
  const { error } = await svc.from('seo_question').upsert(rows, { onConflict: 'workspace_id,host,question_key' })
  must('seo_question write', error)
}

export async function updateQuestion(
  svc: Svc,
  workspaceId: string,
  id: string,
  patch: Partial<{ state: 'open' | 'answered' | 'skipped'; answer: string | null; answer_from: 'owner' | 'note' | null; answered_by: string | null; answered_at: string | null; page_url: string | null; page_title: string | null; page_quote: string | null }>,
): Promise<QuestionRecord | null> {
  const { data, error } = await svc.from('seo_question').update({ ...patch, updated_at: new Date().toISOString() }).eq('id', id).eq('workspace_id', workspaceId).select(QUESTION_FIELDS).maybeSingle()
  must('seo_question update', error)
  return data ? toQuestion(data as QuestionDbRow) : null
}
