/**
 * A browser session for an account that has only a phone number.
 *
 * The sign-in server makes a session from an email's one-time token and nothing
 * else we can use: its own phone codes need its phone provider, which is off
 * (our codes go out under our approved campaign, ../sms/phone-web-code.ts). So
 * the account is lent an address that can't exist (`<user id>@phone.invalid`;
 * RFC 2606 keeps .invalid out of the real world) for the moment it takes to
 * redeem one token, and clear_phone_session_email (migration 764) takes it away
 * again, whatever happened in between.
 *
 * Only ever for an account with no real address. Everybody else proves their
 * email too (the second check).
 */
import type { SupabaseClient } from '@supabase/supabase-js'

export const LENT_EMAIL_DOMAIN = 'phone.invalid'
export const lentEmail = (userId: string) => `${userId}@${LENT_EMAIL_DOMAIN}`
export const isLentEmail = (email: string | null | undefined): boolean => !!email && email.toLowerCase().endsWith(`@${LENT_EMAIL_DOMAIN}`)

/** `browser`: the client whose cookies the session lands in. Never throws. */
export async function startPhoneSession(service: SupabaseClient, browser: Pick<SupabaseClient, 'auth'>, userId: string): Promise<boolean> {
  const address = lentEmail(userId)
  let lent = false
  try {
    const { data: found, error } = await service.auth.admin.getUserById(userId)
    if (error || !found.user) return false
    if (found.user.email && !isLentEmail(found.user.email)) {
      console.error('[phone-session] refused: the account has an address')
      return false
    }
    lent = true
    const { error: lendError } = await service.auth.admin.updateUserById(userId, { email: address, email_confirm: true })
    if (lendError) throw new Error(`address not lent: ${lendError.message}`)
    const { data: link, error: linkError } = await service.auth.admin.generateLink({ type: 'magiclink', email: address })
    if (linkError || !link.properties?.hashed_token) throw new Error(`no token: ${linkError?.message ?? 'none'}`)
    // For an address nobody has, the server makes a NEW account and hands out its token.
    if (link.user?.id !== userId) {
      if (link.user?.id) await service.auth.admin.deleteUser(link.user.id)
      throw new Error('the token was for another account')
    }
    const { data, error: verifyError } = await browser.auth.verifyOtp({ token_hash: link.properties.hashed_token, type: 'magiclink' })
    if (verifyError || data.user?.id !== userId) throw new Error(`token refused: ${verifyError?.message ?? 'another account'}`)
    return true
  } catch (err) {
    console.error('[phone-session] ALERT no session:', err instanceof Error ? err.message : err)
    return false
  } finally {
    if (lent) {
      const { error } = await service.rpc('clear_phone_session_email', { p_user_id: userId })
      if (error) console.error('[phone-session] ALERT lent address not taken back:', error.message)
    }
  }
}

/**
 * A session for an account that has just been proved by its email: with its
 * own address, or the lent one when it has none. Never throws.
 */
export async function startSessionFor(service: SupabaseClient, browser: Pick<SupabaseClient, 'auth'>, userId: string): Promise<boolean> {
  try {
    const { data: found, error } = await service.auth.admin.getUserById(userId)
    if (error || !found.user) return false
    const email = found.user.email
    if (!email || isLentEmail(email)) return await startPhoneSession(service, browser, userId)
    const { data: link, error: linkError } = await service.auth.admin.generateLink({ type: 'magiclink', email })
    if (linkError || link.user?.id !== userId || !link.properties?.hashed_token) return false
    const { data, error: verifyError } = await browser.auth.verifyOtp({ token_hash: link.properties.hashed_token, type: 'magiclink' })
    return !verifyError && data.user?.id === userId
  } catch (err) {
    console.error('[phone-session] ALERT no session:', err instanceof Error ? err.message : err)
    return false
  }
}
