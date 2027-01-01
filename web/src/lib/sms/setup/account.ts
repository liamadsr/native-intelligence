/**
 * Making an account from a phone number (the home page's code, or the link a
 * text gets), and the first text it is sent.
 *
 * A place is claimed first (claim_text_signup, migration 764: fifty a day, the
 * day's money, one account a month per number), and given back when the account
 * isn't made. The account is a free one, or it isn't made at all.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { startFreeAccount } from '@/lib/billing/free-account.server'
import { mintConnectLink } from '@/lib/links/oauth-link'
import { DEFAULT_ASSISTANT_NAME } from '@/lib/voice/assistant-name'
import { createPhoneAccount, removeHalfMadeAccount, type PhoneAccount } from '../signup-account'
import { firstName } from './read'
import { scheduleReminder } from './events'
import { sendSetupText, textSignupOf } from './store'
import { helloText, thanksText } from './words'

export type MakeAccountResult = { ok: true; account: PhoneAccount } | { ok: false; reason: 'off' | 'full' | 'recent' | 'failed' }

export interface MakeAccountDeps {
  create?: typeof createPhoneAccount
  startFree?: typeof startFreeAccount
  remove?: typeof removeHalfMadeAccount
}

/** Never throws. */
export async function makeTextAccount(
  db: SupabaseClient,
  args: { phone: string; source: 'home' | 'text'; consentVersion: string; ownerName: string | null; businessName: string | null; said: string | null; nowMs: number },
  deps: MakeAccountDeps = {},
): Promise<MakeAccountResult> {
  let claimId: string | null = null
  let made: PhoneAccount | null = null
  try {
    const { data, error } = await db.rpc('claim_text_signup', { p_phone: args.phone, p_source: args.source })
    if (error) throw new Error(`place not claimed: ${error.message}`)
    const claim = (Array.isArray(data) ? data[0] : data) as { id: string | null; reason: string } | null
    if (!claim?.id) {
      const reason = claim?.reason
      if (reason === 'full') console.warn('[text-setup] ALERT the day’s sign-ups by text are used up')
      return { ok: false, reason: reason === 'off' || reason === 'full' || reason === 'recent' ? reason : 'failed' }
    }
    claimId = claim.id
    const created = await (deps.create ?? createPhoneAccount)(db, args)
    if (!created.ok) throw new Error(created.error)
    made = created.account
    // They named both already: what's left is connecting their mail.
    const named = !!args.businessName
    const { error: rowError } = await db
      .from('text_signup')
      .update({ user_id: made.userId, workspace_id: made.workspaceId, owner_name: args.ownerName, step: named ? 'connect' : 'hello', step_at: new Date(args.nowMs).toISOString() })
      .eq('id', claimId)
    if (rowError) throw new Error(`text_signup not tied to the account: ${rowError.message}`)
    if (!(await (deps.startFree ?? startFreeAccount)(made.userId))) throw new Error('no free account')
    return { ok: true, account: made }
  } catch (err) {
    console.error('[text-setup] ALERT account not made:', err instanceof Error ? err.message : err)
    if (made) await (deps.remove ?? removeHalfMadeAccount)(db, made.userId)
    if (claimId) {
      // The row may already carry the account just removed (its delete emptied it again).
      await db.from('text_signup').update({ user_id: null, step: 'hello' }).eq('id', claimId).then(() => {}, () => {})
      await db.rpc('release_text_signup', { p_id: claimId }).then(() => {}, () => {})
    }
    return { ok: false, reason: 'failed' }
  }
}

/** Save what they are called, where the app shows it. Best effort. */
export async function saveNames(db: SupabaseClient, who: { userId: string; workspaceId: string }, names: { name: string | null; business: string | null }): Promise<void> {
  try {
    if (names.business) await db.from('workspace').update({ name: names.business }).eq('id', who.workspaceId)
    if (names.name) {
      await db.from('member').update({ display_name: names.name }).eq('user_id', who.userId).eq('workspace_id', who.workspaceId)
      await db.auth.admin.updateUserById(who.userId, { user_metadata: { full_name: names.name } })
    }
  } catch (err) {
    console.warn('[text-setup] names not saved:', err instanceof Error ? err.message : err)
  }
}

export type WelcomeDeps = { send?: Parameters<typeof sendSetupText>[4]; mint?: typeof mintConnectLink; remind?: typeof scheduleReminder }

/**
 * The first text. From the home page: who this is, and one question (no link
 * before their first reply). From a text: they have written twice already, so
 * it is the thanks and the link. Never throws.
 */
export async function welcomeTextAccount(db: SupabaseClient, account: PhoneAccount, args: { origin: string }, deps: WelcomeDeps = {}): Promise<boolean> {
  try {
    const signup = await textSignupOf(db, account.userId)
    if (!signup) return false
    if (signup.step === 'hello') return await sendSetupText(db, signup, helloText(DEFAULT_ASSISTANT_NAME), `hello-${signup.id}-${Date.now()}`, deps.send)
    const link = await (deps.mint ?? mintConnectLink)(db, { userId: account.userId, workspaceId: account.workspaceId, provider: 'google', origin: args.origin })
    if (!link.ok) throw new Error(link.error)
    await saveNames(db, signup, { name: signup.ownerName, business: null })
    const sent = await sendSetupText(db, signup, thanksText(firstName(signup.ownerName), link.url), `thanks-${signup.id}`, deps.send)
    await (deps.remind ?? scheduleReminder)(signup.userId, signup.phone)
    return sent
  } catch (err) {
    console.warn('[text-setup] welcome not sent:', err instanceof Error ? err.message : err)
    return false
  }
}

/** "Nothing on your phone? Text me again": the first text once more, while it is unanswered; once a minute, three times in all. */
export async function helloAgain(db: SupabaseClient, userId: string, deps: { send?: Parameters<typeof sendSetupText>[4]; now?: () => number } = {}): Promise<boolean> {
  const now = (deps.now ?? Date.now)()
  const signup = await textSignupOf(db, userId)
  if (signup?.step !== 'hello') return false
  const { data, error } = await db.from('sms_message').select('created_at').eq('phone_e164', signup.phone).eq('direction', 'out').eq('kind', 'setup').gte('created_at', signup.stepAt).order('created_at', { ascending: false }).limit(3)
  if (error) throw new Error(`sms_message read failed: ${error.message}`)
  const sent = (data ?? []) as Array<{ created_at: string }>
  if (sent.length >= 3 || (sent[0] && now - Date.parse(sent[0].created_at) < 60_000)) return false
  return sendSetupText(db, signup, helloText(DEFAULT_ASSISTANT_NAME), `hello-${signup.id}-${now}`, deps.send)
}
