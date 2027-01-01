/**
 * Replacing the number of an account made with a phone (Settings › Phone and
 * /new-number): allowed without a plan, because it is how they sign in, and
 * both the old number and their email are told, in case it wasn't them.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { signInAddress } from '@/lib/auth/sign-in-link'
import { sendEmail } from '@/lib/email'
import { escapeHtml } from '@/lib/email/plain-text-to-html'
import { sendSms } from '@/lib/twilio/client'
import { NUMBER_MOVED_TEXT } from './setup/words'
import { SEGMENT_USD, segmentsOf, spendTextSignup, textSignupOf } from './setup/store'
import { recordOutbound, unlinkedNumberOptedOut } from './store'

/** Whether a free account may be texted a code for a new number: one that signed up with a phone, while its allowance lasts. */
export async function mayMoveNumber(db: SupabaseClient, userId: string): Promise<boolean> {
  try {
    return !!(await textSignupOf(db, userId)) && (await spendTextSignup(db, null, 'text', SEGMENT_USD))
  } catch (err) {
    console.error('[number-moved] not checked:', err instanceof Error ? err.message : err)
    return false
  }
}

/** Never throws. Does nothing for an account that didn't sign up with a phone. */
export async function tellNumberMoved(db: SupabaseClient, args: { userId: string; from: string }, deps: { send?: typeof sendSms; mail?: typeof sendEmail } = {}): Promise<void> {
  try {
    if (!(await textSignupOf(db, args.userId))) return
    const address = await signInAddress(db, args.userId)
    if (address) {
      const words = 'The phone number on your Native Intelligence account was just changed. The old one no longer works for it. If this was you, there is nothing to do. If it was not, sign in with this email and change it back in Settings, Phone.'
      await (deps.mail ?? sendEmail)({
        to: address.email,
        subject: 'Your phone number was changed',
        text: words,
        html: `<div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; max-width: 480px; margin: 0 auto; padding: 40px 20px;"><p style="color: #333; line-height: 1.6;">${escapeHtml(words)}</p></div>`,
      })
    }
    if (await unlinkedNumberOptedOut(db, args.from)) return
    if (!(await spendTextSignup(db, null, 'text', segmentsOf(NUMBER_MOVED_TEXT) * SEGMENT_USD))) return
    const sent = await (deps.send ?? sendSms)(args.from, NUMBER_MOVED_TEXT)
    if (sent.ok) await recordOutbound(db, { phone: args.from, kind: 'notice', sid: sent.sid })
  } catch (err) {
    console.error('[number-moved] not told:', err instanceof Error ? err.message : err)
  }
}
