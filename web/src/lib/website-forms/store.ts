/**
 * website_keep, website_form and website_form_entry (migration 763), on the
 * service client. Every read and write names its workspace, except the public
 * link's lookup, which is by the link's hash. Reads throw on a failed query.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { hashCode, newCode, openCode, sealCode } from './link'
import { FORM_MAKERS, FORM_STATES, PARTS, type Answer, type FormMaker, type FormState, type QuestionMap, type WebsiteForm, type WebsiteKeep, type WebsiteLook } from './types'

type Svc = SupabaseClient
type Row = Record<string, unknown>

const FORM_FIELDS =
  'id, workspace_id, created_by, name, maker, state, allowed_origins, page_url, file_path, change_id, mail_from, mail_subject, questions, questions_checked_at, entries, last_entry_at, last_test_at, looked_at, gone_at, told_at, created_at'
const ENTRY_FIELDS = 'id, workspace_id, form_id, received_at, answers, test, state, tries'
/** The most forms one workspace connects. */
export const FORMS_MAX = 20

const s = (v: unknown): string | null => (typeof v === 'string' && v ? v : null)

export function questionsOf(v: unknown): QuestionMap | null {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null
  return Object.fromEntries(PARTS.flatMap((p) => (typeof (v as Row)[p] === 'string' ? [[p, (v as Row)[p]]] : []))) as QuestionMap
}

function toForm(r: Row): WebsiteForm {
  return {
    id: String(r.id),
    workspaceId: String(r.workspace_id),
    createdBy: String(r.created_by),
    name: String(r.name),
    maker: (FORM_MAKERS as readonly string[]).includes(String(r.maker)) ? (r.maker as FormMaker) : 'other',
    state: (FORM_STATES as readonly string[]).includes(String(r.state)) ? (r.state as FormState) : 'stopped',
    allowedOrigins: Array.isArray(r.allowed_origins) ? (r.allowed_origins as string[]) : [],
    pageUrl: s(r.page_url),
    filePath: s(r.file_path),
    changeId: s(r.change_id),
    mailFrom: s(r.mail_from),
    mailSubject: s(r.mail_subject),
    questions: questionsOf(r.questions),
    questionsCheckedAt: s(r.questions_checked_at),
    entries: Number(r.entries ?? 0),
    lastEntryAt: s(r.last_entry_at),
    lastTestAt: s(r.last_test_at),
    lookedAt: s(r.looked_at),
    goneAt: s(r.gone_at),
    toldAt: s(r.told_at),
    createdAt: String(r.created_at),
  }
}

export interface FormEntry {
  id: string
  workspaceId: string
  formId: string
  receivedAt: string
  answers: Answer[]
  test: boolean
  state: string
  tries: number
}

export function answersOf(v: unknown): Answer[] {
  return Array.isArray(v) ? v.flatMap((a) => (a && typeof a.q === 'string' && typeof a.a === 'string' ? [{ q: a.q, a: a.a }] : [])) : []
}
const toEntry = (r: Row): FormEntry => ({
  id: String(r.id),
  workspaceId: String(r.workspace_id),
  formId: String(r.form_id),
  receivedAt: String(r.received_at),
  answers: answersOf(r.answers),
  test: r.test === true,
  state: String(r.state),
  tries: Number(r.tries ?? 0),
})

const fail = (what: string, error: { message: string } | null) => {
  if (error) throw new Error(`${what}: ${error.message}`)
}

// ── The website ──────────────────────────────────────────────────────────────

export async function getKeep(svc: Svc, workspaceId: string): Promise<WebsiteKeep | null> {
  const { data, error } = await svc.from('website_keep').select('workspace_id, url, look, looked_at').eq('workspace_id', workspaceId).maybeSingle()
  fail('website_keep read failed', error)
  if (!data) return null
  const r = data as Row
  const look = (r.look ?? {}) as Partial<WebsiteLook>
  return {
    workspaceId,
    url: String(r.url),
    look: { name: look.name ?? '', madeWith: look.madeWith ?? null, frame: look.frame === true, shop: look.shop === true, blog: look.blog === true, forms: Array.isArray(look.forms) ? look.forms : [] },
    lookedAt: String(r.looked_at),
  }
}

export async function saveKeep(svc: Svc, workspaceId: string, userId: string, url: string, look: WebsiteLook): Promise<void> {
  const now = new Date().toISOString()
  const { error } = await svc.from('website_keep').upsert({ workspace_id: workspaceId, url, look, looked_at: now, created_by: userId, updated_at: now }, { onConflict: 'workspace_id' })
  fail('website_keep write failed', error)
}

export async function dropKeep(svc: Svc, workspaceId: string): Promise<void> {
  const { error } = await svc.from('website_keep').delete().eq('workspace_id', workspaceId)
  fail('website_keep delete failed', error)
}

// ── Its forms ────────────────────────────────────────────────────────────────

export interface NewForm {
  workspaceId: string
  createdBy: string
  name: string
  maker: FormMaker
  state?: FormState
  allowedOrigins?: string[]
  pageUrl?: string | null
  filePath?: string | null
  mailFrom?: string | null
  mailSubject?: string | null
}

/** A form with a link of its own. No other form's link is touched. */
export async function addForm(svc: Svc, f: NewForm): Promise<{ form: WebsiteForm; code: string }> {
  const code = newCode()
  const { data, error } = await svc
    .from('website_form')
    .insert({
      workspace_id: f.workspaceId,
      created_by: f.createdBy,
      name: f.name.slice(0, 120),
      maker: f.maker,
      state: f.state ?? 'waiting',
      link_hash: hashCode(code),
      link_encrypted: sealCode(code),
      allowed_origins: (f.allowedOrigins ?? []).slice(0, 10),
      page_url: f.pageUrl ?? null,
      file_path: f.filePath ?? null,
      mail_from: f.mailFrom ?? null,
      mail_subject: f.mailSubject ?? null,
    })
    .select(FORM_FIELDS)
    .single()
  fail('website_form insert failed', error)
  return { form: toForm(data as Row), code }
}

export async function listForms(svc: Svc, workspaceId: string): Promise<WebsiteForm[]> {
  const { data, error } = await svc.from('website_form').select(FORM_FIELDS).eq('workspace_id', workspaceId).neq('state', 'removed').order('created_at').limit(FORMS_MAX * 2)
  fail('website_form read failed', error)
  return ((data ?? []) as Row[]).map(toForm)
}

export async function getForm(svc: Svc, workspaceId: string, formId: string): Promise<WebsiteForm | null> {
  const { data, error } = await svc.from('website_form').select(FORM_FIELDS).eq('workspace_id', workspaceId).eq('id', formId).neq('state', 'removed').maybeSingle()
  fail('website_form read failed', error)
  return data ? toForm(data as Row) : null
}

export async function findFormByCode(svc: Svc, code: string): Promise<WebsiteForm | null> {
  const { data, error } = await svc.from('website_form').select(FORM_FIELDS).eq('link_hash', hashCode(code)).neq('state', 'removed').maybeSingle()
  fail('website_form read failed', error)
  return data ? toForm(data as Row) : null
}

/** The form's link, for its own page. */
export async function codeOf(svc: Svc, workspaceId: string, formId: string): Promise<string | null> {
  const { data, error } = await svc.from('website_form').select('link_encrypted').eq('workspace_id', workspaceId).eq('id', formId).neq('state', 'removed').maybeSingle()
  fail('website_form read failed', error)
  return data ? openCode(String((data as Row).link_encrypted)) : null
}

export type FormPatch = Partial<{
  name: string
  maker: FormMaker
  state: FormState
  questions: QuestionMap
  questions_checked_at: string
  allowed_origins: string[]
  page_url: string | null
  change_id: string | null
  looked_at: string
  gone_at: string | null
  told_at: string | null
}>

export async function updateForm(svc: Svc, workspaceId: string, formId: string, patch: FormPatch): Promise<void> {
  const { error } = await svc.from('website_form').update({ ...patch, updated_at: new Date().toISOString() }).eq('workspace_id', workspaceId).eq('id', formId)
  fail('website_form update failed', error)
}

// ── What came through them ───────────────────────────────────────────────────

/** Entries a form took since a time (the hourly cap). */
export async function countEntries(svc: Svc, formId: string, since: string, opts: { test?: boolean } = {}): Promise<number> {
  let q = svc.from('website_form_entry').select('id', { count: 'exact', head: true }).eq('form_id', formId).gte('received_at', since)
  if (opts.test !== undefined) q = q.eq('test', opts.test)
  const { count, error } = await q
  fail('website_form_entry count failed', error)
  return count ?? 0
}

/** Entries since a time that made no lead: nobody to answer, never read, or leads from forms switched off. */
export async function countLost(svc: Svc, formId: string, since: string): Promise<number> {
  const { count, error } = await svc.from('website_form_entry').select('id', { count: 'exact', head: true }).eq('form_id', formId).eq('test', false).in('state', ['nobody', 'failed', 'off']).gte('received_at', since)
  fail('website_form_entry count failed', error)
  return count ?? 0
}

/** Stores one entry. Null when it is already there: the same entry sent again. */
export async function storeEntry(svc: Svc, form: Pick<WebsiteForm, 'id' | 'workspaceId'>, key: string, yesterday: string | null, answers: Answer[], at: string, state: 'new' | 'nobody' = 'new'): Promise<string | null> {
  if (yesterday) {
    const { data, error } = await svc.from('website_form_entry').select('id').eq('form_id', form.id).eq('entry_key', yesterday).gte('received_at', new Date(Date.parse(at) - 86_400_000).toISOString()).limit(1)
    fail('website_form_entry read failed', error)
    if (((data ?? []) as unknown[]).length) return null
  }
  const { data, error } = await svc.from('website_form_entry').insert({ workspace_id: form.workspaceId, form_id: form.id, entry_key: key, received_at: at, answers, test: false, state, tries: 0 }).select('id').single()
  if (error?.code === '23505') return null
  fail('website_form_entry insert failed', error)
  return String((data as Row).id)
}

/** How long a reading may take before another may have it. */
export const READING_MS = 3 * 60_000
/** An entry that can't be read is tried again for this long. */
export const TRY_FOR_MS = 3 * 86_400_000

/** Takes an entry to read: one reader at a time, and one that died is taken over. */
export async function claimEntry(svc: Svc, entryId: string, now = Date.now()): Promise<FormEntry | null> {
  const { data: found, error } = await svc.from('website_form_entry').select(`${ENTRY_FIELDS}, read_at`).eq('id', entryId).maybeSingle()
  fail('website_form_entry read failed', error)
  const r = found as Row | null
  if (!r || (r.state !== 'new' && !(r.state === 'reading' && Date.parse(String(r.read_at ?? 0)) < now - READING_MS))) return null
  const { data, error: failed } = await svc
    .from('website_form_entry')
    .update({ state: 'reading', read_at: new Date(now).toISOString(), tries: Number(r.tries ?? 0) + 1 })
    .eq('id', entryId)
    .eq('state', String(r.state))
    .eq('tries', Number(r.tries ?? 0))
    .select(ENTRY_FIELDS)
  fail('website_form_entry claim failed', failed)
  const taken = ((data ?? []) as Row[])[0]
  return taken ? toEntry(taken) : null
}

/** The entry is settled. True for the one call that settled it. */
export async function settleEntry(svc: Svc, entryId: string, patch: { state: 'new' | 'read' | 'nobody' | 'off' | 'failed'; test?: boolean; contact_id?: string | null }): Promise<boolean> {
  const { data, error } = await svc.from('website_form_entry').update({ ...patch, read_at: new Date().toISOString() }).eq('id', entryId).eq('state', 'reading').select('id')
  fail('website_form_entry settle failed', error)
  return ((data ?? []) as unknown[]).length === 1
}

/** Entries nobody read: their event was lost, or their reader died. The longest untried first, so one that never works holds up no other. */
export async function unreadEntries(svc: Svc, before: string, limit = 50): Promise<string[]> {
  const { data, error } = await svc.from('website_form_entry').select('id').in('state', ['new', 'reading']).lt('received_at', before).order('read_at', { ascending: true, nullsFirst: true }).limit(limit)
  fail('website_form_entry read failed', error)
  return ((data ?? []) as Array<{ id: string }>).map((e) => e.id)
}

/** The newest entries of one form. */
export async function recentEntries(svc: Svc, workspaceId: string, formId: string, opts: { test?: boolean; limit?: number } = {}): Promise<FormEntry[]> {
  let q = svc.from('website_form_entry').select(ENTRY_FIELDS).eq('workspace_id', workspaceId).eq('form_id', formId)
  if (opts.test !== undefined) q = q.eq('test', opts.test)
  const { data, error } = await q.order('received_at', { ascending: false }).limit(opts.limit ?? 1)
  fail('website_form_entry read failed', error)
  return ((data ?? []) as Row[]).map(toEntry)
}

export async function tookEntry(svc: Svc, formId: string, at: string, test: boolean): Promise<void> {
  const { error } = await svc.rpc('website_form_took', { p_form_id: formId, p_at: at, p_test: test })
  fail('website_form_took failed', error)
}
