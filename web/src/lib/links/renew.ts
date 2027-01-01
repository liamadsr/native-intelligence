/**
 * "Text me a new one" on a texted link that ran out: the same link again, to
 * the account's own verified number and nowhere else. Only while the scripted
 * setup runs (its texts are paid from the person's allowance); anybody else
 * texts their agent for one.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { onFreeAccount } from '@/lib/billing/free-account.server'
import { customersLinkText, connectMailText, mailProviderOf } from '@/lib/sms/setup/words'
import { sendSetupText, textSignupOf } from '@/lib/sms/setup/store'
import { createOneTimeLink, isLinkToken, linkTokenHash } from './one-time'
import { parseOAuthConnectPayload } from './oauth-link'

const WEEK_MS = 7 * 24 * 60 * 60_000
const HOUR_MS = 60 * 60_000
export const RENEWALS_PER_HOUR = 5

interface Old {
  purpose: string
  user_id: string
  workspace_id: string
  payload: Record<string, unknown> | null
  created_at: string
}

async function oldLink(db: SupabaseClient, token: unknown, now: number): Promise<Old | null> {
  if (!isLinkToken(token)) return null
  const { data, error } = await db.from('one_time_link').select('purpose, user_id, workspace_id, payload, created_at').eq('token_hash', linkTokenHash(token)).maybeSingle<Old>()
  if (error) throw new Error(`one_time_link read failed: ${error.message}`)
  if (!data || (data.purpose !== 'oauth_connect' && data.purpose !== 'customer_list') || Date.parse(data.created_at) < now - WEEK_MS) return null
  return data
}

/** Whether the page offers it. Never throws. */
export async function mayRenew(db: SupabaseClient, token: unknown, now: number = Date.now()): Promise<boolean> {
  try {
    const old = await oldLink(db, token, now)
    if (!old) return false
    const signup = await textSignupOf(db, old.user_id)
    return !!signup && signup.step !== 'ended' && (await onFreeAccount(old.user_id))
  } catch {
    return false
  }
}

/** Never throws. */
export async function renewLink(db: SupabaseClient, token: unknown, args: { origin: string; now?: number }, send: typeof sendSetupText = sendSetupText): Promise<boolean> {
  const now = args.now ?? Date.now()
  try {
    const old = (await mayRenew(db, token, now)) ? await oldLink(db, token, now) : null
    const signup = old && (await textSignupOf(db, old.user_id))
    if (!old || !signup) return false
    const { count, error } = await db.from('one_time_link').select('id', { count: 'exact', head: true }).eq('user_id', old.user_id).gte('created_at', new Date(now - HOUR_MS).toISOString())
    if (error || (count ?? 0) >= RENEWALS_PER_HOUR) return false
    const payload = old.purpose === 'oauth_connect' ? parseOAuthConnectPayload(old.payload ?? {}) : null
    if (old.purpose === 'oauth_connect' && !payload) return false
    const link = await createOneTimeLink(db, { purpose: payload ? 'oauth_connect' : 'customer_list', userId: old.user_id, workspaceId: old.workspace_id, payload: payload ? { ...payload } : {}, origin: args.origin })
    if (!link.ok) return false
    const mail = payload?.capabilities.includes('email') ? mailProviderOf(payload.provider) : null
    const text = mail ? connectMailText(mail, link.url) : customersLinkText(!payload ? 'list' : payload.provider === 'hubspot' ? 'hubspot' : 'google_contacts', link.url)
    return await send(db, signup, text, `renew-${signup.id}-${now}`)
  } catch (err) {
    console.warn('[links] not renewed:', err instanceof Error ? err.message : err)
    return false
  }
}
