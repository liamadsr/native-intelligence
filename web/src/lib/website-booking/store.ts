/**
 * The website connection's rows (migration 761). Service role only; every read
 * and write throws on a failure, so nothing unread is ever taken for "none".
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import type { BookingDetail, Practice, SiteRules } from './types'

export interface Connection {
  id: string
  workspace_id: string
  owner_user_id: string
  link_id: string
  host: string
  key_last4: string
  key_made_at: string
  secret_encrypted: string
  enabled: boolean
  enabled_at: string | null
  disconnected_at: string | null
  book_without_asking: boolean
  email_owner: boolean
  owner_email: string | null
  last_read_at: string | null
  last_ok_at: string | null
  checked_at: string | null
  misses: number
  failing_since: string | null
  emailed_until: string | null
  site: { mode?: 'watch' | 'on'; rules?: SiteRules }
  practice: (Partial<Practice> & { reference: string; until: string }) | null
}

const CONNECTION =
  'id, workspace_id, owner_user_id, link_id, host, key_last4, key_made_at, secret_encrypted, enabled, enabled_at, disconnected_at, book_without_asking, email_owner, owner_email, last_read_at, last_ok_at, checked_at, misses, failing_since, emailed_until, site, practice'

export interface SiteBooking {
  id: string
  workspace_id: string
  connection_id: string
  reference: string
  booking_id: string | null
  contact_id: string | null
  state: 'held' | 'released' | 'booked' | 'clash' | 'cancelled'
  starts_at: string
  ends_at: string
  hold_until: string | null
  came_by: 'web' | 'assistant'
  alone: boolean
  copied: boolean
  practice: boolean
  detail: Partial<BookingDetail>
  seq: number
  site_state: 'none' | 'pending' | 'waiting' | 'booked' | 'cancelling' | 'cancelled'
  site_starts_at: string | null
  site_seq: number
  seq_at: string
  site_seq_at: string
  clash: Record<string, unknown> | null
  created_at: string
  updated_at: string
}

const BOOKING =
  'id, workspace_id, connection_id, reference, booking_id, contact_id, state, starts_at, ends_at, hold_until, came_by, alone, copied, practice, detail, seq, site_state, site_starts_at, site_seq, seq_at, site_seq_at, clash, created_at, updated_at'

const must = <T>(what: string, r: { data: unknown; error: { message: string } | null }): T => {
  if (r.error) throw new Error(`${what} failed: ${r.error.message}`)
  return r.data as T
}

export async function connectionByKeyHash(db: SupabaseClient, hash: string): Promise<Connection | null> {
  return must('website_connection read', await db.from('website_connection').select(CONNECTION).eq('key_hash', hash).maybeSingle())
}

export async function connectionById(db: SupabaseClient, id: string): Promise<Connection | null> {
  return must('website_connection read', await db.from('website_connection').select(CONNECTION).eq('id', id).maybeSingle())
}

export async function patchConnection(db: SupabaseClient, id: string, patch: Partial<Connection>): Promise<void> {
  must('website_connection update', await db.from('website_connection').update({ ...patch, updated_at: new Date().toISOString() }).eq('id', id))
}

export async function siteBooking(db: SupabaseClient, connectionId: string, reference: string): Promise<SiteBooking | null> {
  return must('website_booking read', await db.from('website_booking').select(BOOKING).eq('connection_id', connectionId).eq('reference', reference).maybeSingle())
}

export async function patchSiteBooking(db: SupabaseClient, id: string, patch: Partial<SiteBooking>): Promise<void> {
  must('website_booking update', await db.from('website_booking').update({ ...patch, updated_at: new Date().toISOString() }).eq('id', id))
}

/** One more call of this kind, within its limit. */
export async function callAllowed(db: SupabaseClient, connectionId: string, kind: 'read' | 'write' | 'hold', cap: number, seconds: number): Promise<boolean> {
  return must<boolean>('website_request_allowed', await db.rpc('website_request_allowed', { p_connection: connectionId, p_kind: kind, p_cap: cap, p_seconds: seconds })) === true
}

/** What the website knows from here on; its number. */
export async function siteKnows(db: SupabaseClient, id: string, state: SiteBooking['site_state'], startsAt: string, seq: number | null = null): Promise<number> {
  return must<number | null>('website_booking_known', await db.rpc('website_booking_known', { p_id: id, p_state: state, p_starts_at: startsAt, p_seq: seq })) ?? 0
}

export type EventWhat = 'booked' | 'waiting' | 'confirmed' | 'clash' | 'moved' | 'cancelled' | 'emailed_booked' | 'emailed_moved' | 'emailed_cancelled'

/** A line of "What happened". The same thing told twice is one line. */
export async function noteEvent(db: SupabaseClient, row: Pick<SiteBooking, 'id' | 'connection_id'>, what: EventWhat, at: string, who: 'customer' | 'owner' | null, detail: Record<string, unknown> = {}): Promise<void> {
  must(
    'website_booking_event write',
    await db.from('website_booking_event').upsert({ website_booking_id: row.id, connection_id: row.connection_id, what, who, at, detail }, { onConflict: 'website_booking_id,what,at', ignoreDuplicates: true }),
  )
}

export type OwnerEmailKind = 'booked' | 'moved' | 'cancelled' | 'clash' | 'down' | 'back'

/** An email the owner is owed: once for each key, however often it is asked for. */
export async function oweEmail(db: SupabaseClient, owed: { connectionId: string; bookingRowId?: string | null; kind: OwnerEmailKind; onceKey: string; detail?: Record<string, unknown> }): Promise<void> {
  must(
    'website_owner_email write',
    await db
      .from('website_owner_email')
      .upsert({ connection_id: owed.connectionId, website_booking_id: owed.bookingRowId ?? null, kind: owed.kind, once_key: owed.onceKey, detail: owed.detail ?? {} }, { onConflict: 'once_key', ignoreDuplicates: true }),
  )
}

/** What the website had still to hear of a booking that never stood. */
export async function dropChanges(db: SupabaseClient, id: string): Promise<void> {
  must('website_change delete', await db.from('website_change').delete().eq('website_booking_id', id).is('delivered_at', null))
}

/** The website waits for our word on this one, at the time its customer has: write that word. */
export async function siteWaits(db: SupabaseClient, id: string, startsAt: string): Promise<void> {
  await patchSiteBooking(db, id, { site_state: 'pending', site_starts_at: startsAt })
  must('website_booking_compare', await db.rpc('website_booking_compare', { p_id: id }))
}
