/** The rows of customers' own addresses (migration 758). Service role only; the routes check the person first. */
import type { SupabaseClient } from '@supabase/supabase-js'
import type { SeenLines } from './dns'
import type { DomainState, DomainWhy } from './types'

export interface OwnDomain {
  siteId: string
  createdBy: string | null
  host: string
  bare: string | null
  state: DomainState
  why: DomainWhy | null
  proofCode: string | null
  provedAt: string | null
  registrar: string | null
  linesAt: string | null
  expiresAt: string | null
  seen: SeenLines | null
  mail: string[] | null
  certificateId: string | null
  links: Record<string, string | null>
  changed: Array<{ title: string; lines: string[] }> | null
  toldHost: string | null
  brokenAt: string | null
  saidStopAt: string | null
  checkedAt: string | null
  onAt: string | null
  createdAt: string
}
type Row = Record<string, unknown>
const DOMAIN = 'site_id, created_by, broken_at, said_stop_at, host, bare, state, why, proof_code, proved_at, registrar, lines_at, expires_at, seen, mail, certificate_id, links, changed, told_host, checked_at, on_at, created_at'
const text = (v: unknown) => (v as string | null | undefined) ?? null
const toDomain = (r: Row): OwnDomain => ({
  siteId: r.site_id as string,
  createdBy: text(r.created_by),
  host: r.host as string,
  bare: text(r.bare),
  state: r.state as DomainState,
  why: text(r.why) as DomainWhy | null,
  proofCode: text(r.proof_code),
  provedAt: text(r.proved_at),
  registrar: text(r.registrar),
  linesAt: text(r.lines_at),
  expiresAt: text(r.expires_at),
  seen: r.seen && Array.isArray((r.seen as Partial<SeenLines>).cname) ? (r.seen as SeenLines) : null,
  mail: (r.mail as string[] | null) ?? null,
  certificateId: text(r.certificate_id),
  links: (r.links as Record<string, string | null> | null) ?? {},
  changed: (r.changed as OwnDomain['changed']) ?? null,
  toldHost: text(r.told_host),
  brokenAt: text(r.broken_at),
  saidStopAt: text(r.said_stop_at),
  checkedAt: text(r.checked_at),
  onAt: text(r.on_at),
  createdAt: r.created_at as string,
})
const fail = (what: string, error: { message: string }) => new Error(`${what}: ${error.message}`)
export type DomainPatch = Partial<{ state: DomainState; why: DomainWhy | null; proof_code: string | null; proved_at: string | null; registrar: string | null; lines_at: string | null; expires_at: string | null; seen: SeenLines; mail: string[]; certificate_id: string | null; links: Record<string, string | null>; changed: OwnDomain['changed']; told_host: string | null; checked_at: string; next_check_at: string | null; on_at: string | null; broken_at: string | null; said_stop_at: string }>

export async function getDomainOf(db: SupabaseClient, siteId: string): Promise<OwnDomain | null> {
  const { data, error } = await db.from('customer_site_domain').select(DOMAIN).eq('site_id', siteId).maybeSingle()
  if (error) throw fail('own address read failed', error)
  return data ? toDomain(data as unknown as Row) : null
}
/** The sites that ask for a name, or have it. */
export async function askedFor(db: SupabaseClient, host: string): Promise<OwnDomain[]> {
  const { data, error } = await db.from('customer_site_domain').select(DOMAIN).eq('host', host).limit(20)
  if (error) throw fail('own address read failed', error)
  return ((data ?? []) as unknown as Row[]).map(toDomain)
}
export async function insertDomain(db: SupabaseClient, row: { siteId: string; userId: string; host: string; bare: string | null } & DomainPatch): Promise<OwnDomain> {
  const { siteId, userId, ...rest } = row
  const { data, error } = await db.from('customer_site_domain').insert({ site_id: siteId, created_by: userId, ...rest }).select(DOMAIN).single()
  if (error || !data) throw fail('own address not saved', error ?? { message: 'no row' })
  return toDomain(data as unknown as Row)
}
/** Null: it was removed or replaced meanwhile. `taken`: another site has this name now. */
export async function updateDomain(db: SupabaseClient, domain: Pick<OwnDomain, 'siteId' | 'host'>, patch: DomainPatch): Promise<OwnDomain | null | 'taken'> {
  const { data, error } = await db.from('customer_site_domain').update({ ...patch, updated_at: new Date().toISOString() }).eq('site_id', domain.siteId).eq('host', domain.host).select(DOMAIN).maybeSingle()
  if (error?.code === '23505') return 'taken'
  if (error) throw fail('own address not saved', error)
  return data ? toDomain(data as unknown as Row) : null
}
export async function deleteDomain(db: SupabaseClient, domain: Pick<OwnDomain, 'siteId' | 'host'>): Promise<void> {
  const { error } = await db.from('customer_site_domain').delete().eq('site_id', domain.siteId).eq('host', domain.host)
  if (error) throw fail('own address not removed', error)
}
export async function domainsDue(db: SupabaseClient, nowIso: string, limit = 60): Promise<string[]> {
  const { data, error } = await db.from('customer_site_domain').select('site_id').lte('next_check_at', nowIso).order('next_check_at').limit(limit)
  if (error) throw fail('own addresses read failed', error)
  return ((data ?? []) as Array<{ site_id: string }>).map((r) => r.site_id)
}

export interface GoneName {
  host: string
  siteId: string
  bare: string | null
  certificateId: string | null
}
export async function goneNames(db: SupabaseClient): Promise<GoneName[]> {
  const { data, error } = await db.from('customer_site_domain_gone').select('host, site_id, bare, certificate_id').order('created_at').limit(100)
  if (error) throw fail('names read failed', error)
  return ((data ?? []) as Row[]).map((r) => ({ host: r.host as string, siteId: r.site_id as string, bare: text(r.bare), certificateId: text(r.certificate_id) }))
}
export async function forgetGone(db: SupabaseClient, gone: GoneName): Promise<void> {
  const { error } = await db.from('customer_site_domain_gone').delete().eq('host', gone.host).eq('site_id', gone.siteId)
  if (error) console.warn('[sites] name still noted:', error.message)
}
