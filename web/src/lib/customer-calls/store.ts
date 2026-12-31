/**
 * Customers' calls as rows (migration 756 customer_call) and the answering
 * settings (workspace.settings.calls). The server writes both; a call's row is
 * read by whoever sees its contact. Server only.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { hashJoinToken, newJoinToken } from '@/lib/meeting-agent/dial-out'
import { zonedTime } from '@/lib/customers/slots'
import { localDate } from '@/lib/availability/zone'
import { CALL_COLUMNS, callSettingsFrom, type CallDetails, type CallKind, type CallOutcome, type CallRow, type CallSettings, type CallTurn } from './types'

/** A ringing or live row older than this lost its call without a word from us. */
export const STALE_CALL_MS = 15 * 60_000
/** A call that rings longer than this is no longer on its way to the agent (someone hung up while it rang). */
const RINGING_MS = 60_000

/** Throws on a failed read: a call must never be answered on default rules by mistake. */
export async function readCallSettings(db: SupabaseClient, workspaceId: string): Promise<CallSettings> {
  const { data, error } = await db.from('workspace').select('settings').eq('id', workspaceId).maybeSingle<{ settings: unknown }>()
  if (error) throw new Error(`workspace read failed: ${error.message}`)
  // The limit on a day is the job link's: calls, the website, the booking page and bookings added by hand share it.
  const link = await db.from('booking_link').select('daily_cap').eq('workspace_id', workspaceId).eq('purpose', 'job').maybeSingle<{ daily_cap: number | null }>()
  if (link.error) throw new Error(`booking_link read failed: ${link.error.message}`)
  const settings = callSettingsFrom(data?.settings)
  return link.data?.daily_cap ? { ...settings, per_day: link.data.daily_cap } : settings
}

/** The most jobs a day, for every way in (the job link's daily_cap). Throws on a failed write. */
export async function writeJobsPerDay(db: SupabaseClient, workspaceId: string, perDay: number): Promise<void> {
  const { error } = await db.from('booking_link').update({ daily_cap: perDay, updated_at: new Date().toISOString() }).eq('workspace_id', workspaceId).eq('purpose', 'job')
  if (error) throw new Error(`booking_link update failed: ${error.message}`)
}

/** Write the calls settings and nothing else of the workspace's. False when the writer may not. Throws on a failed read or write. */
export async function writeCallSettings(db: SupabaseClient, workspaceId: string, next: CallSettings): Promise<boolean> {
  const { data, error } = await db.from('workspace').select('settings').eq('id', workspaceId).maybeSingle<{ settings: Record<string, unknown> | null }>()
  if (error) throw new Error(error.message)
  const saved = await db.from('workspace').update({ settings: { ...(data?.settings ?? {}), calls: next } }).eq('id', workspaceId).select('id')
  if (saved.error) throw new Error(saved.error.message)
  return !!saved.data?.length
}

/**
 * The answering number is the customers' alone: once a business has set its
 * calls up, its own people's texts neither come from it nor reach their agent
 * on it. Never throws: when it can't be read, `unknown` (a sender says true,
 * so an owner's text never leaves from the customers' number by mistake).
 */
export async function answersCustomers(db: SupabaseClient, workspaceId: string, unknown = false): Promise<boolean> {
  try {
    const s = await readCallSettings(db, workspaceId)
    return s.on || s.forwarding
  } catch {
    return unknown
  }
}

const row = (data: unknown) => data as CallRow

export interface NewCall {
  workspaceId: string
  userId: string
  kind: CallKind
  callSid: string | null
  phone: string | null
  contactId?: string | null
}

/**
 * The call's row and its one-time token (only the hash is kept). The same call
 * told twice (Twilio asked again) is the same row, with a fresh token while it
 * still rings. Throws on a failed write.
 */
export async function openCall(db: SupabaseClient, call: NewCall): Promise<{ id: string; token: string; again: boolean; state: CallRow['state'] }> {
  const { token, hash } = newJoinToken()
  const { data, error } = await db
    .from('customer_call')
    .insert({ workspace_id: call.workspaceId, user_id: call.userId, kind: call.kind, call_sid: call.callSid, caller_phone: call.phone, contact_id: call.contactId ?? null, token_hash: hash })
    .select('id')
    .single<{ id: string }>()
  if (data) return { id: data.id, token, again: false, state: 'ringing' }
  if (error?.code !== '23505' || !call.callSid) throw new Error(`customer_call insert failed: ${error?.message ?? 'no row'}`)
  const { data: had, error: readError } = await db.from('customer_call').select('id, state').eq('call_sid', call.callSid).single<{ id: string; state: CallRow['state'] }>()
  if (readError || !had) throw new Error(`customer_call read failed: ${readError?.message ?? 'no row'}`)
  if (had.state === 'ringing') await db.from('customer_call').update({ token_hash: hash }).eq('id', had.id).eq('state', 'ringing')
  return { id: had.id, token, again: true, state: had.state }
}

/** The ringing call this token is for, now live on `sessionId`. The token works once. Throws on a failed write. */
export async function claimCall(db: SupabaseClient, token: string, sessionId: string): Promise<CallRow | null> {
  const { data, error } = await db
    .from('customer_call')
    .update({ state: 'live', session_id: sessionId, token_hash: null, updated_at: new Date().toISOString() })
    .eq('token_hash', hashJoinToken(token))
    .eq('state', 'ringing')
    .select(CALL_COLUMNS)
    .maybeSingle()
  if (error) throw new Error(`customer_call claim failed: ${error.message}`)
  return data ? row(data) : null
}

export async function readCall(db: SupabaseClient, id: string): Promise<CallRow | null> {
  const { data, error } = await db.from('customer_call').select(CALL_COLUMNS).eq('id', id).maybeSingle()
  if (error) throw new Error(`customer_call read failed: ${error.message}`)
  return data ? row(data) : null
}

export interface CallPatch {
  state?: CallRow['state']
  session_id?: string | null
  token_hash?: null
  kind?: CallKind
  outcome?: CallOutcome | null
  contact_id?: string | null
  booking_id?: string | null
  ended_at?: string
  seconds?: number
  turns?: CallTurn[]
  details?: CallDetails
  summary?: string | null
  alert_text?: string | null
  alert_due_at?: string | null
  alerted_at?: string | null
}

/** Change a call. With `from`, only while it is in one of those states, and with `session`, only while that voice has it; whether it was. Throws on a failed write. */
export async function patchCall(db: SupabaseClient, id: string, patch: CallPatch, from?: readonly CallRow['state'][], session?: string | null): Promise<boolean> {
  let query = db.from('customer_call').update({ ...patch, updated_at: new Date().toISOString() }).eq('id', id)
  if (from) query = query.in('state', [...from])
  if (session) query = query.eq('session_id', session)
  const { data, error } = await query.select('id')
  if (error) throw new Error(`customer_call update failed: ${error.message}`)
  return !!data?.length
}

/** Calls on the line now, and this caller's in the last hour. Throws on a failed read. */
export async function callLoad(db: SupabaseClient, workspaceId: string, phone: string | null, now: number): Promise<{ live: number; fromCaller: number }> {
  const since = (ms: number) => new Date(now - ms).toISOString()
  const inState = (state: CallRow['state'], ms: number) => db.from('customer_call').select('id', { count: 'exact', head: true }).eq('workspace_id', workspaceId).eq('state', state).gte('started_at', since(ms))
  const mine = phone ? db.from('customer_call').select('id', { count: 'exact', head: true }).eq('workspace_id', workspaceId).eq('caller_phone', phone).gte('started_at', since(3_600_000)) : null
  const [a, ringing, b] = await Promise.all([inState('live', STALE_CALL_MS), inState('ringing', RINGING_MS), mine])
  if (a.error) throw new Error(a.error.message)
  if (ringing.error) throw new Error(ringing.error.message)
  if (b?.error) throw new Error(b.error.message)
  return { live: (a.count ?? 0) + (ringing.count ?? 0), fromCaller: b?.count ?? 0 }
}

/** The first instant of this month on the business's clock. Pure. */
export function monthStart(now: number, timeZone: string): string {
  const d = localDate(now, timeZone)
  return new Date(zonedTime({ y: d.y, m: d.m, d: 1 }, '00:00', timeZone)).toISOString()
}

/** Minutes the agent spoke this month, each call rounded up as the phone company does. Throws on a failed read. */
export async function minutesUsed(db: SupabaseClient, workspaceId: string, sinceIso: string): Promise<number> {
  let total = 0
  for (let from = 0; ; from += 1000) {
    const { data, error } = await db.from('customer_call').select('seconds').eq('workspace_id', workspaceId).gte('started_at', sinceIso).gt('seconds', 0).order('id').range(from, from + 999)
    if (error) throw new Error(error.message)
    const rows = (data ?? []) as Array<{ seconds: number }>
    total += rows.reduce((n, r) => n + Math.ceil(r.seconds / 60), 0)
    if (rows.length < 1000) return total
  }
}
