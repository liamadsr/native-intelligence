/**
 * Emails owed to a business's owner (migration 762, owner_email). Each has a
 * key, and one key is one email: the row is made first, claimed before it is
 * sent, and sent with its own id as the mail service's idempotency key, so
 * a retry, a second server or a cron run beside a request never sends a
 * second. A send that fails is tried again by the pass. Server only.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { sendEmail, type AppEmail } from '@/lib/email'
import { emailHtml, emailText, type OwnerEmail } from './owner-email'

/** Asked for again this often, a send that keeps failing is let go. */
export const OWNER_EMAIL_TRIES = 10
const CLAIM_MS = 10 * 60_000
/** News this old is no news. */
const AGE_MS = 3 * 86_400_000

export interface Owed {
  workspaceId: string
  userId: string
  /** What it is about, whole: `site-booking:<id>:booked`. */
  key: string
  kind: string
  email: OwnerEmail
  /** Who an answer goes to. */
  replyTo?: string | null
  /** Emails with the same one stand together in a mail app. */
  thread?: string
}
interface Detail {
  email: OwnerEmail
  replyTo?: string
  thread?: string
}
interface Row {
  id: string
  user_id: string
  detail: Detail
  attempts: number
}

export interface OutboxDeps {
  send?: (email: AppEmail, options: { idempotencyKey: string }) => Promise<{ error: { message: string } | null }>
  address?: (userId: string) => Promise<string | null>
  now?: () => number
}

const addressOf = (db: SupabaseClient) => async (userId: string) => {
  const { data, error } = await db.auth.admin.getUserById(userId)
  if (error) throw new Error(`owner not read: ${error.message}`)
  return data.user?.email ?? null
}

/** Notes one down. False: it was noted before. `off`: the owner turned these off, and turning them on again later sends no old ones. */
export async function oweOwnerEmail(db: SupabaseClient, owed: Owed, opts: { off?: boolean; now?: () => number } = {}): Promise<boolean> {
  const detail: Detail | Record<string, never> = opts.off ? {} : { email: owed.email, ...(owed.replyTo ? { replyTo: owed.replyTo } : {}), ...(owed.thread ? { thread: owed.thread } : {}) }
  const { error } = await db.from('owner_email').insert({ workspace_id: owed.workspaceId, user_id: owed.userId, once_key: owed.key, kind: owed.kind, detail, attempts: 0, claimed_at: null, sent_at: null, dropped_at: opts.off ? new Date((opts.now ?? Date.now)()).toISOString() : null })
  if (error?.code === '23505') return false
  if (error) throw new Error(`owner email not kept: ${error.message}`)
  return true
}

/** Sends what is owed: one key's, or all that wait. Never throws for one that fails. */
export async function sendOwedEmails(db: SupabaseClient, only: string | null = null, deps: OutboxDeps = {}): Promise<number> {
  const now = (deps.now ?? Date.now)()
  let q = db.from('owner_email').select('id').is('sent_at', null).is('dropped_at', null).lt('attempts', OWNER_EMAIL_TRIES).gte('created_at', new Date(now - AGE_MS).toISOString())
  if (only) q = q.eq('once_key', only)
  const { data, error } = await q.order('created_at', { ascending: true }).limit(50)
  if (error) throw new Error(`owner emails not read: ${error.message}`)
  let sent = 0
  for (const { id } of (data ?? []) as Array<{ id: string }>) if (await sendOne(db, id, now, deps)) sent++
  return sent
}

async function sendOne(db: SupabaseClient, id: string, now: number, deps: OutboxDeps): Promise<boolean> {
  const at = new Date(now).toISOString()
  // Two plain updates: free, or held by a run that died.
  const take = () => db.from('owner_email').update({ claimed_at: at }).eq('id', id).is('sent_at', null).is('dropped_at', null)
  let row: Row | undefined
  for (const query of [take().is('claimed_at', null), take().lt('claimed_at', new Date(now - CLAIM_MS).toISOString())]) {
    const { data, error } = await query.select('id, user_id, detail, attempts')
    if (error) {
      console.warn('[owner-email] not claimed:', error.message)
      return false
    }
    row = (data as Row[] | null)?.[0]
    if (row) break
  }
  if (!row) return false
  const settle = async (patch: Record<string, unknown>) => {
    const { error } = await db.from('owner_email').update(patch).eq('id', id)
    if (error) console.warn('[owner-email] not settled:', error.message)
  }
  try {
    const { email, replyTo, thread } = row.detail
    const to = await (deps.address ?? addressOf(db))(row.user_id)
    if (!to) {
      await settle({ dropped_at: at, detail: {} })
      return false
    }
    const { error } = await (deps.send ?? sendEmail)({ to, subject: email.subject, html: emailHtml(email), text: emailText(email), ...(replyTo ? { replyTo } : {}), ...(thread ? { headers: { References: `<${thread}@owner-email>` } } : {}) }, { idempotencyKey: `owner-email-${id}` })
    if (error) throw new Error(error.message)
    // The customer's words were only kept to send them.
    await settle({ sent_at: new Date((deps.now ?? Date.now)()).toISOString(), detail: {} })
    return true
  } catch (err) {
    console.warn('[owner-email] not sent, tried again later:', err instanceof Error ? err.message.slice(0, 160) : 'unknown')
    await settle({ claimed_at: null, attempts: row.attempts + 1 })
    return false
  }
}
