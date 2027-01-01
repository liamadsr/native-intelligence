/**
 * Signing in by a link we email ourselves (one_time_link, purpose 'sign_in').
 * Two uses:
 *
 *   the second check   a number whose account has an email connected: the code
 *                      they typed isn't enough (numbers get handed on), so the
 *                      link goes to that email (../sms/phone-web-code.ts).
 *   a lost number      they know the email, not the phone any more.
 *
 * The sign-in server's own email link can't do it: somebody who signed up with
 * a phone may only have a connected mailbox, which that server doesn't know,
 * and asking it about an unknown address makes a new account.
 *
 * Whoever asks is told the same thing whether or not there is an account.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { sendEmail } from '@/lib/email'
import { escapeHtml } from '@/lib/email/plain-text-to-html'
import { createOneTimeLink, type OneTimeLink } from '@/lib/links/one-time'
import { signInPayload } from '@/lib/links/purposes'
import { adoptSignInEmail } from '@/lib/sms/setup/connected'
import { isLentEmail, startSessionFor } from './phone-session'

/** Links one account is sent: three an hour, ten a day. */
export const SIGN_IN_LINKS_PER_HOUR = 3
export const SIGN_IN_LINKS_PER_DAY = 10
const HOUR_MS = 60 * 60_000

/** Where an account's link may go: its sign-in address, or else the mailbox it connected (one that is switched off counts too: the code alone mustn't open that account). */
export async function signInAddress(db: SupabaseClient, userId: string): Promise<{ email: string; google: boolean } | null> {
  const { data, error } = await db.auth.admin.getUserById(userId)
  if (error) throw new Error(`account read failed: ${error.message}`)
  const own = data.user?.email
  if (own && !isLentEmail(own)) return { email: own, google: true }
  const { data: accounts, error: mailError } = await db
    .from('connected_account')
    .select('account_email')
    .eq('user_id', userId)
    .eq('capability', 'email')
    .order('created_at', { ascending: false })
    .limit(1)
  if (mailError) throw new Error(`connected_account read failed: ${mailError.message}`)
  const email = (accounts as Array<{ account_email: string | null }> | null)?.[0]?.account_email
  // Not the address they sign in with, so Google's sign-in would open another account: the link only.
  return email?.includes('@') && !email.endsWith('@unknown') ? { email, google: false } : null
}

export interface SignInLinkDeps {
  mail?: typeof sendEmail
  now?: () => number
}

/** Email an account its link. False when it wasn't sent. Never throws. */
export async function sendSignInLink(db: SupabaseClient, args: { userId: string; next: string; origin: string; to?: string }, deps: SignInLinkDeps = {}): Promise<boolean> {
  const now = (deps.now ?? Date.now)()
  try {
    const email = args.to ?? (await signInAddress(db, args.userId))?.email
    if (!email) return false
    const { data: member } = await db.from('member').select('workspace_id').eq('user_id', args.userId).limit(1).maybeSingle<{ workspace_id: string }>()
    if (!member) return false
    const count = async (sinceMs: number) => {
      const { count: n, error } = await db.from('one_time_link').select('id', { count: 'exact', head: true }).eq('user_id', args.userId).eq('purpose', 'sign_in').gte('created_at', new Date(sinceMs).toISOString())
      if (error) throw new Error(error.message)
      return n ?? 0
    }
    if ((await count(now - HOUR_MS)) >= SIGN_IN_LINKS_PER_HOUR || (await count(now - 24 * HOUR_MS)) >= SIGN_IN_LINKS_PER_DAY) return false
    const link = await createOneTimeLink(db, { purpose: 'sign_in', userId: args.userId, workspaceId: member.workspace_id, payload: { email, next: args.next }, origin: args.origin })
    if (!link.ok) throw new Error(link.error)
    const words = `Open this link to sign in to Native Intelligence. It works once, for 15 minutes. If you didn't ask for it, you can leave it: nobody gets in without it.`
    const { error } = await (deps.mail ?? sendEmail)({
      to: email,
      subject: 'Your sign-in link for Native Intelligence',
      text: `${words}\n\n${link.url}`,
      html: `<div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; max-width: 480px; margin: 0 auto; padding: 40px 20px;"><p style="color: #333; line-height: 1.6;">${escapeHtml(words)}</p><p><a href="${escapeHtml(link.url)}" style="display: inline-block; padding: 12px 24px; border-radius: 999px; background: #0d0d0d; color: #fff; text-decoration: none;">Sign in</a></p></div>`,
    })
    return !error
  } catch (err) {
    console.error('[sign-in-link] not sent:', err instanceof Error ? err.message : err)
    return false
  }
}

/** For somebody who only knows their email. Says nothing about whether it has an account. */
export async function sendLostNumberLink(db: SupabaseClient, args: { email: string; origin: string }, deps: SignInLinkDeps = {}): Promise<void> {
  const email = args.email.trim().toLowerCase()
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) return
  const { data, error } = await db.rpc('account_for_sign_in_link', { p_email: email })
  if (error) {
    console.error('[sign-in-link] ALERT account not looked up:', error.message)
    return
  }
  if (typeof data === 'string') await sendSignInLink(db, { userId: data, next: '/new-number', origin: args.origin, to: email }, deps)
}

/** The link was opened and its button pressed: whoever did it reads that mailbox. Where to go next, or null. Never throws. */
export async function openSignInLink(service: SupabaseClient, browser: Pick<SupabaseClient, 'auth'>, link: OneTimeLink): Promise<string | null> {
  const payload = signInPayload(link)
  if (!payload) return null
  // It has just been proved theirs, so from now on it is how they sign in (an account without an address only).
  await adoptSignInEmail(service, link.userId, payload.email).catch(() => false)
  return (await startSessionFor(service, browser, link.userId)) ? payload.next : null
}
