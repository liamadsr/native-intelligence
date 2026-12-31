/** The rows of old websites being brought in (migration 757). Service role only; the routes check the person first. */
import type { SupabaseClient } from '@supabase/supabase-js'
import { SITES_BUCKET } from '../store'
import { pageLine } from './found'
import type { OldFound, OldPage, OldPageData, OldPageState, OldSite, OldState, ProofKind } from './types'

const OLD = 'id, site_id, created_by, url, host, state, look, found, chosen, run_id, started_at, retry_at, tries, code, created_at, updated_at'
type Row = Record<string, unknown>
const toOld = (r: Row): OldSite & { updatedAt: string } => ({
  id: r.id as string,
  siteId: r.site_id as string,
  createdBy: (r.created_by as string | null) ?? null,
  url: r.url as string,
  host: r.host as string,
  state: r.state as OldState,
  look: r.look as OldSite['look'],
  found: (r.found as OldFound | null) ?? null,
  chosen: (r.chosen as OldSite['chosen']) ?? null,
  runId: (r.run_id as string | null) ?? null,
  startedAt: (r.started_at as string | null) ?? null,
  retryAt: (r.retry_at as string | null) ?? null,
  tries: (r.tries as number | null) ?? 0,
  code: (r.code as OldSite['code']) ?? null,
  createdAt: r.created_at as string,
  updatedAt: r.updated_at as string,
})
const fail = (what: string, error: { message: string }) => new Error(`${what}: ${error.message}`)

export async function getOld(db: SupabaseClient, id: string): Promise<(OldSite & { updatedAt: string }) | null> {
  const { data, error } = await db.from('customer_site_import').select(OLD).eq('id', id).maybeSingle()
  if (error) throw fail('old website read failed', error)
  return data ? toOld(data as unknown as Row) : null
}
/** The old website a site is looking at now: the newest one, unless it was put aside or used. */
export async function currentOld(db: SupabaseClient, siteId: string): Promise<(OldSite & { updatedAt: string }) | null> {
  const { data, error } = await db.from('customer_site_import').select(OLD).eq('site_id', siteId).order('created_at', { ascending: false }).limit(1).maybeSingle()
  if (error) throw fail('old website read failed', error)
  const old = data ? toOld(data as unknown as Row) : null
  return old && old.state !== 'aside' && old.state !== 'used' ? old : null
}
export async function robotsOf(db: SupabaseClient, id: string): Promise<string | null> {
  const { data, error } = await db.from('customer_site_import').select('robots').eq('id', id).maybeSingle<{ robots: string | null }>()
  if (error) throw fail('robots read failed', error)
  return data?.robots ?? null
}

export async function insertOld(db: SupabaseClient, row: { siteId: string; userId: string; url: string; host: string; state: OldState; look: OldSite['look']; robots: string | null; retryAt: string | null; pages: ReadonlyArray<Pick<OldPage, 'url' | 'title' | 'state' | 'kind' | 'data'>> }): Promise<OldSite> {
  const { data, error } = await db
    .from('customer_site_import')
    .insert({ site_id: row.siteId, created_by: row.userId, url: row.url, host: row.host, state: row.state, look: row.look, robots: row.robots, retry_at: row.retryAt })
    .select(OLD)
    .single()
  if (error || !data) throw fail('old website not saved', error ?? { message: 'no row' })
  const old = toOld(data as unknown as Row)
  await addPages(db, old.id, 0, row.pages)
  return old
}
export async function addPages(db: SupabaseClient, importId: string, from: number, pages: ReadonlyArray<Pick<OldPage, 'url' | 'title' | 'state' | 'kind' | 'data'>>): Promise<void> {
  if (!pages.length) return
  const { error } = await db.from('customer_site_import_page').upsert(
    pages.map((p, i) => ({ import_id: importId, n: from + i, url: p.url, title: p.title.slice(0, 200), state: p.state, kind: p.kind, line: pageLine(p).slice(0, 200), data: p.data, read_at: p.data ? new Date().toISOString() : null })),
    { onConflict: 'import_id,url', ignoreDuplicates: true },
  )
  if (error) throw fail('old pages not saved', error)
}
export async function savePage(db: SupabaseClient, importId: string, n: number, patch: { title?: string; state: OldPageState; data: OldPageData | null }): Promise<void> {
  const { error } = await db.from('customer_site_import_page').update({ ...patch, line: pageLine({ ...patch, kind: 'page' }).slice(0, 200), ...(patch.title === undefined ? {} : { title: patch.title.slice(0, 200) }), read_at: new Date().toISOString() }).eq('import_id', importId).eq('n', n)
  if (error) throw fail('old page not saved', error)
}
export async function listPages(db: SupabaseClient, importId: string): Promise<OldPage[]> {
  const { data, error } = await db.from('customer_site_import_page').select('n, url, title, state, kind, data').eq('import_id', importId).order('n', { ascending: true }).limit(1000)
  if (error) throw fail('old pages read failed', error)
  return (data ?? []) as unknown as OldPage[]
}

/** The pages without their words: what the screen asks for every few seconds. */
export async function listTitles(db: SupabaseClient, importId: string): Promise<Array<{ title: string; state: OldPageState; kind: OldPage['kind']; line: string }>> {
  const { data, error } = await db.from('customer_site_import_page').select('title, state, kind, line').eq('import_id', importId).neq('state', 'left').order('n', { ascending: true }).limit(200)
  if (error) throw fail('old pages read failed', error)
  return (data ?? []) as unknown as Array<{ title: string; state: OldPageState; kind: OldPage['kind']; line: string }>
}

export interface OldPatch {
  state?: OldState
  look?: OldSite['look']
  found?: OldFound | null
  chosen?: OldSite['chosen']
  run_id?: string | null
  started_at?: string | null
  retry_at?: string | null
  tries?: number
  robots?: string | null
  url?: string
  host?: string
  code?: OldSite['code']
}
/** Writes it, only while it is still that way (else null: it moved, and nothing was written). */
export async function updateOld(db: SupabaseClient, id: string, patch: OldPatch, when: { runId?: string; states?: readonly OldState[]; updatedAt?: string } = {}): Promise<(OldSite & { updatedAt: string }) | null> {
  // Always later than the one it is written over, also within a millisecond: that is how two edits at once are told apart.
  const at = Math.max(Date.now(), when.updatedAt ? Date.parse(when.updatedAt) + 1 : 0)
  let q = db.from('customer_site_import').update({ ...patch, updated_at: new Date(at).toISOString() }).eq('id', id)
  if (when.runId) q = q.eq('run_id', when.runId)
  if (when.states) q = q.in('state', [...when.states])
  if (when.updatedAt) q = q.eq('updated_at', when.updatedAt)
  const { data, error } = await q.select(OLD)
  if (error) throw fail('old website not saved', error)
  const saved = (data as unknown as Row[] | null)?.[0]
  return saved ? toOld(saved) : null
}
/** Changes what was found, on top of what it is by then: two quick ticks both stay. */
export async function editFound(db: SupabaseClient, id: string, edit: (found: OldFound) => OldFound | null): Promise<OldSite | null> {
  for (let i = 0; i < 6; i++) {
    const old = await getOld(db, id)
    if (old?.state !== 'found' || !old.found) return null
    const next = edit(old.found)
    if (!next) return null
    const saved = await updateOld(db, id, { found: next }, { updatedAt: old.updatedAt, states: ['found'] })
    if (saved) return saved
  }
  return null
}

/** The words of a run's sort, ready again: at most this many websites that didn't answer at once. */
export async function oldToRetry(db: SupabaseClient, nowIso: string): Promise<OldSite[]> {
  const { data, error } = await db.from('customer_site_import').select(OLD).eq('state', 'down').lt('retry_at', nowIso).order('retry_at').limit(20)
  if (error) throw fail('old websites read failed', error)
  return ((data ?? []) as unknown as Row[]).map(toOld)
}

// ── Whose it is ──────────────────────────────────────────────────────────────

export interface Proof {
  domain: string
  kind: ProofKind
}
export async function listProofs(db: SupabaseClient, siteId: string): Promise<Proof[]> {
  const { data, error } = await db.from('customer_site_proof').select('domain, kind').eq('site_id', siteId).limit(50)
  if (error) throw fail('proofs read failed', error)
  return (data ?? []) as unknown as Proof[]
}
export async function addProof(db: SupabaseClient, siteId: string, proof: Proof & { userId: string }): Promise<void> {
  const { error } = await db.from('customer_site_proof').upsert({ site_id: siteId, domain: proof.domain, kind: proof.kind, user_id: proof.userId }, { onConflict: 'site_id,domain', ignoreDuplicates: true })
  if (error) throw fail('proof not saved', error)
}
const bare = (host: string) => host.toLowerCase().replace(/^www\./, '').replace(/\.$/, '')
/** The proof that covers a host: the domain itself, or one it is under. Pure. */
export const proofOf = (proofs: readonly Proof[], host: string): Proof | null => proofs.find((p) => bare(host) === bare(p.domain) || bare(host).endsWith(`.${bare(p.domain)}`)) ?? null

// ── Its photos ───────────────────────────────────────────────────────────────

/** Files in the site's own folder, so deleting the site deletes them too. */
export const oldPhotoPath = (siteId: string, importId: string, n: number) => `${siteId}/old-${importId}-${n}.webp`

/** Which old website a photo came from, by its file; null for the owner's own. */
export const oldIdOf = (path: string): string | null => /\/old-([0-9a-f-]{36})-\d+\.webp$/.exec(path)?.[1] ?? null

/** Of these old websites, those nobody showed are theirs: nothing of them may reach a page made from something else. */
export async function unproven(db: SupabaseClient, siteId: string, ids: ReadonlyArray<string | null | undefined>, but?: string): Promise<Set<string>> {
  const out = new Set<string>()
  const ask = new Set(ids.filter((id): id is string => !!id && id !== but))
  if (!ask.size) return out
  const proofs = await listProofs(db, siteId)
  for (const id of ask) {
    const old = await getOld(db, id)
    if (!old || !proofOf(proofs, old.host)) out.add(id)
  }
  return out
}

/** Photos of an old website that no website here uses. */
export async function dropOldPhotos(db: SupabaseClient, old: Pick<OldSite, 'siteId' | 'found'>): Promise<void> {
  const paths = old.found?.photos.map((p) => p.path) ?? []
  if (!paths.length) return
  const { data, error } = await db.from('customer_site_photo').select('path').eq('site_id', old.siteId).limit(200)
  if (error) throw fail('photos read failed', error)
  const used = new Set(((data ?? []) as Array<{ path: string }>).map((p) => p.path))
  const gone = paths.filter((p) => !used.has(p))
  if (gone.length) await db.storage.from(SITES_BUCKET).remove(gone)
}
