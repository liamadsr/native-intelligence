// Server-only: what the billing routes share.
import * as Sentry from '@sentry/nextjs'
import { apiError, serverError, unauthorized } from '@/lib/api-errors'
import { createClient } from '@/lib/supabase/server'
import { BillingError } from './change-plan.server'

/** The signed-in person, or the answer to send. */
export async function billingUser() {
  const supabase = await createClient()
  const {
    data: { user },
    error,
  } = await supabase.auth.getUser()
  return error || !user ? { response: unauthorized('Authentication required') } : { user, supabase }
}

/** Answer a failure: ours in the person's words, a declined card as such, and anything else without its details. */
export function billingFailure(err: unknown, where: string): Response {
  if (err instanceof BillingError) return apiError(err.message, { status: err.status })
  if ((err as { type?: string })?.type === 'StripeCardError') return apiError('Your card was declined. Update it, then try again.', { status: 402, code: 'CARD_DECLINED' })
  console.error(`[billing/${where}] failed:`, err)
  Sentry.captureException(err)
  return serverError('That didn’t work, and nothing was charged. Try again.')
}
