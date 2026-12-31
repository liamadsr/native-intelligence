/** The rows of bought addresses (migration 759). Service role only; the routes check the person first. */
import type { SupabaseClient } from '@supabase/supabase-js'
import type { OrderView, OrderWhy, Owner } from './types'

type Row = Record<string, unknown>
const text = (v: unknown) => (v as string | null | undefined) ?? null
const fail = (what: string, error: { message: string }) => new Error(`${what}: ${error.message}`)

export interface Order {
  id: string
  key: string
  kind: 'buy' | 'renew'
  workspaceId: string | null
  siteId: string | null
  userId: string | null
  name: string
  state: OrderView['state']
  why: OrderWhy | null
  cents: number
  renewCents: number
  owner: Owner
  renew: boolean
  paymentId: string | null
  card: string | null
  receiptUrl: string | null
  before: string | null
  askedAt: string | null
  seenAt: string | null
  createdAt: string
  updatedAt: string
}
const ORDER = 'id, key, kind, workspace_id, site_id, user_id, name, state, why, cents, renew_cents, owner, renew, payment_id, card, receipt_url, before, asked_at, seen_at, created_at, updated_at'
const toOrder = (r: Row): Order => ({
  id: r.id as string, key: r.key as string, kind: r.kind as Order['kind'], workspaceId: text(r.workspace_id), siteId: text(r.site_id), userId: text(r.user_id), name: r.name as string,
  state: r.state as Order['state'], why: text(r.why) as OrderWhy | null, cents: r.cents as number, renewCents: r.renew_cents as number, owner: (r.owner ?? {}) as Owner, renew: r.renew !== false,
  paymentId: text(r.payment_id), card: text(r.card), receiptUrl: text(r.receipt_url), before: text(r.before), askedAt: text(r.asked_at), seenAt: text(r.seen_at), createdAt: r.created_at as string, updatedAt: r.updated_at as string,
})
export type OrderPatch = Partial<{ state: Order['state']; why: OrderWhy | null; payment_id: string | null; card: string | null; receipt_url: string | null; asked_at: string | null; busy_until: string | null; seen_at: string }>

/** `open`: this name is being bought or renewed already. */
export async function insertOrder(db: SupabaseClient, row: { key: string; kind: Order['kind']; workspace_id: string | null; site_id: string | null; user_id: string | null; name: string; cents: number; renew_cents: number; owner: Owner; renew: boolean; agreement?: string; agreed_at?: string; before?: string; asked_at: string }): Promise<Order | 'open'> {
  const { data, error } = await db.from('customer_domain_order').insert(row).select(ORDER).single()
  if (error?.code === '23505') return 'open'
  if (error || !data) throw fail('order not saved', error ?? { message: 'no row' })
  return toOrder(data as unknown as Row)
}
export async function orderByKey(db: SupabaseClient, key: string): Promise<Order | null> {
  const { data, error } = await db.from('customer_domain_order').select(ORDER).eq('key', key).maybeSingle()
  if (error) throw fail('order read failed', error)
  return data ? toOrder(data as unknown as Row) : null
}
export async function getOrder(db: SupabaseClient, id: string): Promise<Order | null> {
  const { data, error } = await db.from('customer_domain_order').select(ORDER).eq('id', id).maybeSingle()
  if (error) throw fail('order read failed', error)
  return data ? toOrder(data as unknown as Row) : null
}
/** Only an order still in `from` changes, so two runs never both end it. */
export async function updateOrder(db: SupabaseClient, order: Pick<Order, 'id' | 'state'>, patch: OrderPatch): Promise<Order | null> {
  const { data, error } = await db.from('customer_domain_order').update({ ...patch, updated_at: new Date().toISOString() }).eq('id', order.id).eq('state', order.state).select(ORDER).maybeSingle()
  if (error) throw fail('order not saved', error)
  return data ? toOrder(data as unknown as Row) : null
}
/** Longer than the slowest answers of the card and the seller together, so nobody takes over from a worker that is still waiting. */
export const CLAIM_MS = 10 * 60_000
/** One worker at a time. False: somebody is at it. */
export async function claimRow(db: SupabaseClient, table: 'customer_domain_order' | 'customer_domain', key: string, now: number, ms = CLAIM_MS): Promise<boolean> {
  const id = table === 'customer_domain' ? 'name' : 'id'
  // Not an `or` on the update: PostgREST can test that once more on the changed row, and says nothing was claimed.
  const seen = await db.from(table).select('busy_until').eq(id, key).maybeSingle<{ busy_until: string | null }>()
  if (seen.error) throw fail('row not claimed', seen.error)
  if (!seen.data || (seen.data.busy_until && Date.parse(seen.data.busy_until) >= now)) return false
  const change = db.from(table).update({ busy_until: new Date(now + ms).toISOString() }).eq(id, key)
  const { data, error } = await (seen.data.busy_until ? change.eq('busy_until', seen.data.busy_until) : change.is('busy_until', null)).select(id)
  if (error) throw fail('row not claimed', error)
  return !!data?.length
}
export async function freeRow(db: SupabaseClient, table: 'customer_domain_order' | 'customer_domain', key: string): Promise<void> {
  const { error } = await db.from(table).update({ busy_until: null }).eq(table === 'customer_domain' ? 'name' : 'id', key)
  if (error) console.warn('[domains] row not freed:', error.message)
}
export async function openOrders(db: SupabaseClient, limit = 50): Promise<string[]> {
  const { data, error } = await db.from('customer_domain_order').select('id').in('state', ['holding', 'registering']).order('updated_at').limit(limit)
  if (error) throw fail('orders read failed', error)
  return ((data ?? []) as Array<{ id: string }>).map((r) => r.id)
}
/** The purchase the page speaks of: under way, or ended in a way they haven't closed. */
export async function lastBuy(db: SupabaseClient, workspaceId: string): Promise<Order | null> {
  const { data, error } = await db.from('customer_domain_order').select(ORDER).eq('workspace_id', workspaceId).eq('kind', 'buy').order('created_at', { ascending: false }).limit(1).maybeSingle()
  if (error) throw fail('order read failed', error)
  return data ? toOrder(data as unknown as Row) : null
}
export async function lastPaid(db: SupabaseClient, name: string): Promise<Order | null> {
  const { data, error } = await db.from('customer_domain_order').select(ORDER).eq('name', name).eq('state', 'done').order('created_at', { ascending: false }).limit(1).maybeSingle()
  if (error) throw fail('order read failed', error)
  return data ? toOrder(data as unknown as Row) : null
}
/** Purchases since then that got as far as the seller: what the daily limit counts. */
export async function countBought(db: SupabaseClient, sinceIso: string, workspaceId?: string): Promise<number> {
  const all = db.from('customer_domain_order').select('id', { count: 'exact', head: true }).eq('kind', 'buy').in('state', ['holding', 'registering', 'done']).gte('created_at', sinceIso)
  const { count, error } = await (workspaceId ? all.eq('workspace_id', workspaceId) : all)
  if (error) throw fail('orders count failed', error)
  return count ?? 0
}

/** Every press since then, however it ended. */
export async function countTried(db: SupabaseClient, sinceIso: string, workspaceId: string): Promise<number> {
  const { count, error } = await db.from('customer_domain_order').select('id', { count: 'exact', head: true }).eq('kind', 'buy').eq('workspace_id', workspaceId).gte('created_at', sinceIso)
  if (error) throw fail('orders count failed', error)
  return count ?? 0
}

export interface Held {
  name: string
  workspaceId: string | null
  siteId: string | null
  userId: string | null
  owner: Owner
  registeredAt: string
  expiresAt: string
  renewCents: number
  askedCents: number | null
  renew: boolean
  renewWhy: OrderWhy | null
  card: string | null
  confirmBy: string | null
  confirmedAt: string | null
  lockedUntil: string | null
  leavingUntil: string | null
  leftAt: string | null
  connectedAt: string | null
  told: Record<string, string>
  retryAt: string | null
  nextCheckAt: string | null
}
const HELD = 'name, workspace_id, site_id, user_id, owner, registered_at, expires_at, renew_cents, asked_cents, renew, renew_why, card, confirm_by, confirmed_at, locked_until, leaving_until, left_at, connected_at, told, retry_at, next_check_at'
const toHeld = (r: Row): Held => ({
  name: r.name as string, workspaceId: text(r.workspace_id), siteId: text(r.site_id), userId: text(r.user_id), owner: (r.owner ?? {}) as Owner, registeredAt: r.registered_at as string, expiresAt: r.expires_at as string,
  renewCents: r.renew_cents as number, askedCents: (r.asked_cents as number | null) ?? null, renew: r.renew !== false, renewWhy: text(r.renew_why) as OrderWhy | null, card: text(r.card), confirmBy: text(r.confirm_by), confirmedAt: text(r.confirmed_at),
  lockedUntil: text(r.locked_until), leavingUntil: text(r.leaving_until), leftAt: text(r.left_at), connectedAt: text(r.connected_at), told: (r.told ?? {}) as Record<string, string>, retryAt: text(r.retry_at), nextCheckAt: text(r.next_check_at),
})
export type HeldPatch = Partial<{ owner: Owner; expires_at: string; renew_cents: number; asked_cents: number | null; renew: boolean; renew_why: OrderWhy | null; card: string | null; user_id: string; confirm_by: string | null; confirmed_at: string | null; locked_until: string | null; leaving_until: string | null; left_at: string; connected_at: string | null; told: Record<string, string>; retry_at: string; busy_until: string | null; next_check_at: string }>

/** Written once: what is there already stays, so a second run changes nothing. */
export async function insertHeld(db: SupabaseClient, row: { name: string; workspace_id: string | null; site_id: string | null; user_id: string | null; seller: string; registered_at: string; renew_cents: number; expires_at: string } & Omit<HeldPatch, 'user_id'>): Promise<Held> {
  const { error } = await db.from('customer_domain').insert(row)
  if (error && error.code !== '23505') throw fail('address not saved', error)
  const have = await getHeld(db, row.name)
  if (!have) throw new Error('address not saved: no row')
  if (!have.leftAt) return have
  // It was ours once, moved away, ran out, and is bought again: a new life for the row.
  const { data, error: again } = await db.from('customer_domain').update({ ...row, asked_cents: null, renew_why: null, confirmed_at: null, leaving_until: null, left_at: null, connected_at: null, told: {} }).eq('name', row.name).select(HELD).single()
  if (again || !data) throw fail('address not saved', again ?? { message: 'no row' })
  return toHeld(data as unknown as Row)
}
export async function getHeld(db: SupabaseClient, name: string): Promise<Held | null> {
  const { data, error } = await db.from('customer_domain').select(HELD).eq('name', name).maybeSingle()
  if (error) throw fail('address read failed', error)
  return data ? toHeld(data as unknown as Row) : null
}
/** Whether `www.` and this name was bought here, and still is in our account. */
export const boughtHere = async (db: SupabaseClient, host: string): Promise<boolean> => {
  const held = await getHeld(db, host.replace(/^www\./, ''))
  return !!held && !held.leftAt
}
/** The newest address a business has from us. */
export async function heldOf(db: SupabaseClient, workspaceId: string): Promise<Held | null> {
  const { data, error } = await db.from('customer_domain').select(HELD).eq('workspace_id', workspaceId).is('left_at', null).order('registered_at', { ascending: false }).limit(1).maybeSingle()
  if (error) throw fail('address read failed', error)
  return data ? toHeld(data as unknown as Row) : null
}
export async function updateHeld(db: SupabaseClient, name: string, patch: HeldPatch): Promise<Held | null> {
  const { data, error } = await db.from('customer_domain').update({ ...patch, updated_at: new Date().toISOString() }).eq('name', name).select(HELD).maybeSingle()
  if (error) throw fail('address not saved', error)
  return data ? toHeld(data as unknown as Row) : null
}
/** When to look again, unless the owner asked for a look while this one was going on. */
export async function lookedAt(db: SupabaseClient, name: string, seen: string | null, next: string): Promise<void> {
  const change = db.from('customer_domain').update({ next_check_at: next }).eq('name', name)
  const { error } = await (seen ? change.eq('next_check_at', seen) : change.is('next_check_at', null))
  if (error) console.warn('[domains] next look not saved:', error.message)
  await freeRow(db, 'customer_domain', name)
}
export async function heldDue(db: SupabaseClient, nowIso: string, limit = 50): Promise<string[]> {
  const { data, error } = await db.from('customer_domain').select('name').is('left_at', null).lte('next_check_at', nowIso).order('next_check_at').limit(limit)
  if (error) throw fail('addresses read failed', error)
  return ((data ?? []) as Array<{ name: string }>).map((r) => r.name)
}
