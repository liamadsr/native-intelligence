/** The rows of customers' own websites (migration 755). Service role only; the routes check the person first. */
import { createHash } from 'node:crypto'
import type { SupabaseClient } from '@supabase/supabase-js'
import { getBusinessProfile } from '@/lib/customers/store'
import { canonicalJson } from '@/lib/safety/approvals'
import type { Known } from './check-facts'
import { safetyStop } from './check-safety'
import { SITE_LIMITS, type CustomerSite, type SaidYes, type SiteContent, type SitePhoto, type SiteStatus, type SiteVersion, type Told } from './types'

export const SITES_BUCKET = 'customer-sites'

const SITE = 'id, workspace_id, owner_user_id, status, address, origin, told, draft, draft_hash, change, making, stop, live_version_id, retry, approval_id, created_at, updated_at'
const VERSION = 'id, site_id, number, title, content, content_hash, said_yes, online_at, created_at'
const PHOTO = 'id, site_id, path, width, height, color, note, created_at'

type Row = Record<string, unknown>
const toSite = (r: Row): CustomerSite => ({
  id: r.id as string,
  workspaceId: r.workspace_id as string,
  // Null once that person's account is gone: withOwner finds who is there now.
  ownerUserId: (r.owner_user_id as string | null) ?? '',
  status: r.status as SiteStatus,
  address: r.address as string,
  origin: r.origin === 'copy' ? 'copy' : 'new',
  told: (r.told as Told[] | null) ?? [],
  draft: (r.draft as SiteContent | null) ?? null,
  draftHash: (r.draft_hash as string | null) ?? null,
  change: (r.change as CustomerSite['change']) ?? null,
  making: (r.making as CustomerSite['making']) ?? null,
  liveVersionId: (r.live_version_id as string | null) ?? null,
  retry: (r.retry as CustomerSite['retry']) ?? null,
  approvalId: (r.approval_id as string | null) ?? null,
  stop: (r.stop as CustomerSite['stop']) ?? null,
  createdAt: r.created_at as string,
  updatedAt: r.updated_at as string,
})
const toVersion = (r: Row): SiteVersion => ({
  id: r.id as string,
  siteId: r.site_id as string,
  number: r.number as number,
  title: r.title as string,
  content: r.content as SiteContent,
  contentHash: r.content_hash as string,
  saidYes: r.said_yes as SaidYes,
  onlineAt: (r.online_at as string | null) ?? null,
  createdAt: r.created_at as string,
})
const toPhoto = (r: Row): SitePhoto => ({
  id: r.id as string,
  siteId: r.site_id as string,
  path: r.path as string,
  width: r.width as number,
  height: r.height as number,
  color: (r.color as string | null) ?? null,
  note: (r.note as string | null) ?? null,
  createdAt: r.created_at as string,
})

/** One version of the words, whatever order its keys are in: what a yes belongs to. */
export const contentHash = (content: SiteContent): string => createHash('sha256').update(canonicalJson(content)).digest('hex')

const fail = (what: string, error: { message: string }) => new Error(`${what}: ${error.message}`)

export async function getSite(db: SupabaseClient, workspaceId: string): Promise<CustomerSite | null> {
  const { data, error } = await db.from('customer_site').select(SITE).eq('workspace_id', workspaceId).maybeSingle()
  if (error) throw fail('website read failed', error)
  return data ? toSite(data as unknown as Row) : null
}
export async function getSiteById(db: SupabaseClient, id: string): Promise<CustomerSite | null> {
  const { data, error } = await db.from('customer_site').select(SITE).eq('id', id).maybeSingle()
  if (error) throw fail('website read failed', error)
  return data ? toSite(data as unknown as Row) : null
}
export async function getSiteByAddress(db: SupabaseClient, address: string): Promise<CustomerSite | null> {
  const { data, error } = await db.from('customer_site').select(SITE).eq('address', address).maybeSingle()
  if (error) throw fail('website read failed', error)
  return data ? toSite(data as unknown as Row) : null
}

/** "Fernhill Flowers" → `fernhill-flowers`. Pure. */
export function addressFrom(name: string): string {
  const base = name.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/['’]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 32).replace(/-+$/, '')
  return base.length >= 3 ? base : `site-${base || 'one'}`
}
const RESERVED = new Set(['www', 'app', 'api', 'mail', 'admin', 'support', 'help', 'login', 'account', 'accounts', 'secure', 'security', 'billing', 'payments', 'status', 'static', 'assets', 'cdn', 'host', 'native-intelligence', 'nativeintelligence', 'dial8', 'claude'])
/** Why an address can't be used, or null. Pure. */
export function addressRefused(address: string): string | null {
  if (!/^[a-z0-9]([a-z0-9-]{1,38}[a-z0-9])$/.test(address) || address.includes('--')) return 'Use 3 to 40 small letters, numbers and dashes.'
  if (RESERVED.has(address)) return 'That address is taken.'
  const stop = safetyStop({ v: 1, name: '', look: 'garden', accent: null, phone: null, notice: null, pages: [] }, address)
  return stop ? 'That address has another company’s name in it.' : null
}

/** The workspace's site, made when it has none. */
export async function ensureSite(db: SupabaseClient, args: { workspaceId: string; ownerUserId: string; name: string }): Promise<CustomerSite> {
  const have = await getSite(db, args.workspaceId)
  if (have) return have
  const wanted = addressFrom(args.name)
  const base = addressRefused(wanted) ? `site-${wanted.slice(0, 2)}${Math.random().toString(36).slice(2, 8)}` : wanted
  for (let i = 0; i < 6; i++) {
    const address = i === 0 ? base : `${base.slice(0, 34)}-${Math.random().toString(36).slice(2, 6)}`
    const { data, error } = await db.from('customer_site').insert({ workspace_id: args.workspaceId, owner_user_id: args.ownerUserId, address }).select(SITE).single()
    if (data) return toSite(data as unknown as Row)
    if (error?.code !== '23505') throw fail('website not made', error ?? { message: 'no row' })
    // Taken: by another shop's site (another address), or by this workspace's own, made a moment ago.
    const mine = await getSite(db, args.workspaceId)
    if (mine) return mine
  }
  throw new Error('No free address was found')
}

/** A run this old died: the page offers to start again. */
const MAKING_MAX_MS = 6 * 60_000
/** Whether a run is under way now; one that ended with a question or an error isn't. */
export const isMaking = (site: Pick<CustomerSite, 'making'>, now = Date.now()): boolean => !!site.making && !site.making.error && now - Date.parse(site.making.startedAt) < MAKING_MAX_MS

/**
 * The site with somebody who is in the workspace today: its owner while they
 * are, else the business's owner. A person who left hears nothing more about
 * its visitors, and their yes no longer counts.
 */
export async function withOwner(db: SupabaseClient, site: CustomerSite): Promise<CustomerSite> {
  const { data, error } = await db.from('member').select('user_id, role').eq('workspace_id', site.workspaceId).order('created_at', { ascending: true })
  if (error) throw fail('members read failed', error)
  const members = (data ?? []) as Array<{ user_id: string; role: string | null }>
  const here = (id: string | null | undefined) => (members.some((m) => m.user_id === id) ? id : null)
  if (here(site.ownerUserId)) return site
  const next = here((await getBusinessProfile(db, site.workspaceId))?.ownerUserId) ?? members.find((m) => m.role === 'owner')?.user_id
  if (!next) throw new Error('Nobody owns this website any more')
  return (await updateSite(db, site.id, { owner_user_id: next })) ?? { ...site, ownerUserId: next }
}

export interface SitePatch {
  owner_user_id?: string
  origin?: CustomerSite['origin']
  status?: SiteStatus
  address?: string
  told?: Told[]
  draft?: SiteContent | null
  change?: CustomerSite['change']
  making?: CustomerSite['making']
  stop?: CustomerSite['stop']
  live_version_id?: string | null
  live_notice_until?: string | null
  retry?: CustomerSite['retry']
  approval_id?: string | null
  publishing_at?: string | null
  taken_down_at?: string | null
  taken_down_reason?: string | null
}
/**
 * Writes a site; with `when`, only while it is still that way (else null: it
 * moved, and nothing was written). A draft always brings its own hash.
 */
export async function updateSite(db: SupabaseClient, id: string, patch: SitePatch, when: { status?: readonly SiteStatus[]; draftHash?: string | null; makingId?: string; publishingAt?: string } = {}): Promise<CustomerSite | null> {
  const row: Row = { ...patch, updated_at: new Date().toISOString() }
  if (patch.draft !== undefined) row.draft_hash = patch.draft ? contentHash(patch.draft) : null
  let q = db.from('customer_site').update(row).eq('id', id)
  if (when.status) q = q.in('status', [...when.status])
  if (when.draftHash !== undefined) q = when.draftHash === null ? q.is('draft_hash', null) : q.eq('draft_hash', when.draftHash)
  if (when.makingId) q = q.eq('making->>id', when.makingId)
  if (when.publishingAt) q = q.eq('publishing_at', when.publishingAt)
  const { data, error } = await q.select(SITE)
  if (error) throw fail('website not saved', error)
  const saved = (data as unknown as Row[] | null)?.[0]
  return saved ? toSite(saved) : null
}

/** Keeps what the owner said, newest last: the page's facts are checked against it. */
export async function addTold(db: SupabaseClient, site: CustomerSite, words: string, from?: string): Promise<CustomerSite> {
  const text = words.replace(/\s+\n/g, '\n').trim().slice(0, SITE_LIMITS.toldChars)
  if (!text || site.told.at(-1)?.text === text) return site
  return (await updateSite(db, site.id, { told: [...site.told, { text, at: new Date().toISOString(), ...(from ? { from } : {}) }].slice(-SITE_LIMITS.told) })) ?? site
}

export async function listVersions(db: SupabaseClient, siteId: string, limit = 30): Promise<SiteVersion[]> {
  const { data, error } = await db.from('customer_site_version').select(VERSION).eq('site_id', siteId).order('online_at', { ascending: false, nullsFirst: false }).limit(limit)
  if (error) throw fail('versions read failed', error)
  return ((data ?? []) as unknown as Row[]).map(toVersion)
}
export async function getVersion(db: SupabaseClient, siteId: string, id: string): Promise<SiteVersion | null> {
  const { data, error } = await db.from('customer_site_version').select(VERSION).eq('site_id', siteId).eq('id', id).maybeSingle()
  if (error) throw fail('version read failed', error)
  return data ? toVersion(data as unknown as Row) : null
}
/** The version with exactly these words, made when there is none. */
export async function versionOf(db: SupabaseClient, site: CustomerSite, content: SiteContent, args: { title: string; saidYes: SaidYes }): Promise<SiteVersion> {
  const hash = contentHash(content)
  for (let i = 0; i < 4; i++) {
    const { data: have, error } = await db.from('customer_site_version').select(VERSION).eq('site_id', site.id).eq('content_hash', hash).maybeSingle()
    if (error) throw fail('version read failed', error)
    if (have) return toVersion(have as unknown as Row)
    const { data: last } = await db.from('customer_site_version').select('number').eq('site_id', site.id).order('number', { ascending: false }).limit(1).maybeSingle<{ number: number }>()
    const made = await db
      .from('customer_site_version')
      .insert({ site_id: site.id, workspace_id: site.workspaceId, number: (last?.number ?? 0) + 1, title: args.title.slice(0, 120) || 'A change', content, content_hash: hash, said_yes: args.saidYes })
      .select(VERSION)
      .single()
    if (made.data) return toVersion(made.data as unknown as Row)
    if (made.error?.code !== '23505') throw fail('version not saved', made.error ?? { message: 'no row' })
  }
  throw new Error('The version kept changing while it was saved')
}

export async function listPhotos(db: SupabaseClient, siteId: string): Promise<SitePhoto[]> {
  const { data, error } = await db.from('customer_site_photo').select(PHOTO).eq('site_id', siteId).order('created_at', { ascending: true }).limit(SITE_LIMITS.photos + 5)
  if (error) throw fail('photos read failed', error)
  return ((data ?? []) as unknown as Row[]).map(toPhoto)
}

/** `failed`: a run of the model that made nothing. It counts for the day like one that did. */
/** `read`: an old website was read; `code`: a code was sent to show it is theirs. Both are counted for the day. */
export type SiteEventKind = 'read' | 'code' | 'failed' | 'made' | 'changed' | 'online' | 'offline' | 'taken_down' | 'put_back'
export async function recordSiteEvent(db: SupabaseClient, site: Pick<CustomerSite, 'id' | 'workspaceId'>, event: { kind: SiteEventKind; versionId?: string | null; userId?: string | null; saidYes?: SaidYes | null; tookMs?: number }): Promise<void> {
  const { error } = await db.from('customer_site_event').insert({
    site_id: site.id,
    workspace_id: site.workspaceId,
    kind: event.kind,
    version_id: event.versionId ?? null,
    user_id: event.userId ?? null,
    said_yes: event.saidYes ?? null,
    took_ms: event.tookMs === undefined ? null : Math.max(0, Math.round(event.tookMs)),
  })
  if (error) throw fail('website event not saved', error)
}
export async function countSiteEvents(db: SupabaseClient, siteId: string, kinds: readonly SiteEventKind[], sinceIso: string): Promise<number> {
  const { count, error } = await db.from('customer_site_event').select('id', { count: 'exact', head: true }).eq('site_id', siteId).in('kind', [...kinds]).gte('created_at', sinceIso)
  if (error) throw fail('website events read failed', error)
  return count ?? 0
}

export interface Business {
  name: string
  /** The owner set the name in their profile; without one it is only the workspace's. */
  nameKnown: boolean
  known: Known
  timeZone: string
}
/**
 * What we know about the business: its profile (name, and what customers may
 * be told) and the owner's own words about the site. Its booking hours are
 * left out: when someone can be booked isn't when the door is open.
 */
export async function businessOf(db: SupabaseClient, workspaceId: string, told: readonly Told[]): Promise<Business> {
  const [profile, { data: workspace }] = await Promise.all([getBusinessProfile(db, workspaceId), db.from('workspace').select('name').eq('id', workspaceId).maybeSingle<{ name: string | null }>()])
  const name = (profile?.businessName ?? workspace?.name ?? '').replace(/['’]s workspace$/i, '').trim() || 'My business'
  return {
    name: name.slice(0, 80),
    nameKnown: !!profile?.businessName?.trim(),
    known: { profile: [name, profile?.customerFacts ?? ''].filter(Boolean).join('\n'), owner: told.map((t) => t.text).join('\n') },
    timeZone: profile?.timeZone || 'UTC',
  }
}
/** Today where the business is, as YYYY-MM-DD. */
export function todayIn(timeZone: string, now = new Date()): string {
  try {
    return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now)
  } catch {
    return now.toISOString().slice(0, 10)
  }
}
