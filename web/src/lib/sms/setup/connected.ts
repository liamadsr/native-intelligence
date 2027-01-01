/**
 * What the scripted setup does when something its links asked for connects
 * (confirmTextConnect, src/lib/links/oauth-link.ts), or a customer list comes in.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { onFreeAccount } from '@/lib/billing/free-account.server'
import { appOrigin } from '@/lib/twilio/config'
import { planMessage } from './conversation'
import { requestSetupJob } from './events'
import { moveSetup, sendSetupText, textSignupOf } from './store'
import * as words from './words'

export interface SetupConnectedDeps {
  free?: (userId: string) => Promise<boolean>
  text?: typeof sendSetupText
  job?: typeof requestSetupJob
  price?: () => Promise<string | null>
}

/**
 * Make a Google address they connected the one they sign in with, when they
 * have none: Google has checked it is theirs. Another provider's may be any
 * address typed into an account, so that one proves itself by a link first
 * (src/lib/auth/sign-in-link.ts). An address another account has is left alone.
 */
export async function adoptSignInEmail(db: SupabaseClient, userId: string, email: string): Promise<boolean> {
  const { data, error } = await db.auth.admin.getUserById(userId)
  if (error || !data.user || data.user.email) return false
  const { error: updateError } = await db.auth.admin.updateUserById(userId, { email: email.toLowerCase(), email_confirm: true })
  if (updateError) console.info('[text-setup] address not taken as the sign-in one:', updateError.code ?? updateError.message)
  return !updateError
}

/** True when this conversation has answered for the connect, so the usual confirmation isn't texted. */
export async function setupConnected(
  db: SupabaseClient,
  args: { userId: string; provider: string; capabilities: readonly string[]; email: string | null; first: boolean; failed?: boolean },
  deps: SetupConnectedDeps = {},
): Promise<boolean> {
  const signup = await textSignupOf(db, args.userId)
  if (!signup || !(await (deps.free ?? onFreeAccount)(args.userId))) return false
  // The calendar after the mail, or something that didn't connect: the page says so.
  if (args.failed) return true
  const text = deps.text ?? sendSetupText

  if (args.capabilities.includes('email') && args.email?.includes('@') && !args.email.endsWith('@unknown')) {
    const { data, error } = await db.rpc('claim_first_look', { p_user: args.userId, p_mailbox: args.email })
    if (error) throw new Error(`first look not claimed: ${error.message}`)
    if (data !== 'used' && args.provider === 'google') await adoptSignInEmail(db, args.userId, args.email)
    if (data === 'claimed') {
      await text(db, signup, words.READING_TEXT, `reading-${signup.id}`)
      await (deps.job ?? requestSetupJob)(args.userId, { kind: 'look' }, signup.id)
    } else if (data === 'used' && (await moveSetup(db, signup.id, ['hello', 'connect'], 'ended'))) {
      await text(db, signup, `${words.MAILBOX_USED_TEXT}\n\n${await planMessage(signup, appOrigin(), deps.price)}`, `used-${signup.id}`)
    }
    return true
  }

  if (args.capabilities.some((c) => c === 'contacts' || c === 'crm') && (await moveSetup(db, signup.id, ['customers'], 'ended'))) {
    await text(db, signup, `${words.CONTACTS_COMING_TEXT}\n\n${await planMessage(signup, appOrigin(), deps.price)}`, `customers-${signup.id}`)
  }
  return true
}

/** Their customer file is in. Never throws: the list is saved either way. */
export async function customerListIn(db: SupabaseClient, userId: string, count: number, deps: SetupConnectedDeps = {}): Promise<void> {
  try {
    const signup = await textSignupOf(db, userId)
    if (!signup || !(await (deps.free ?? onFreeAccount)(userId))) return
    const ends = await moveSetup(db, signup.id, ['customers'], 'ended')
    const said = words.listInText(count)
    await (deps.text ?? sendSetupText)(db, signup, ends ? `${said}\n\n${await planMessage(signup, appOrigin(), deps.price)}` : said, `list-${signup.id}-${Date.now()}`)
  } catch (err) {
    console.warn('[text-setup] list not confirmed by text:', err instanceof Error ? err.message : err)
  }
}
