import { NextResponse } from 'next/server'
import { apiError, badRequest } from '@/lib/api-errors'
import { getStripe, safeCheckoutOrigin } from '@/lib/stripe'
import { classifyBillingAccess } from '@/lib/billing/access'
import { checkoutBranding } from '@/lib/billing/checkout-branding'
import { customerForCheckout, sellablePrice } from '@/lib/billing/change-plan.server'
import { readMyFreeAccount } from '@/lib/billing/free-account.server'
import { billingFailure, billingUser } from '@/lib/billing/route'
import { getServiceClient } from '@/lib/supabase/service'
import type { SubscriptionRow } from '@/app/api/billing/status/pick-subscription'

/**
 * Start a Stripe Checkout for a plan.
 *
 * Body: { plan_id, interval: 'month' | 'year', return?: 'start-trial' | 'billing' }.
 * The browser says which plan and how often; the amount and the Stripe price are
 * read here (sellablePrice), so nobody can pay another one. `return` is where
 * Stripe sends the person back; the success URL carries the Checkout session id
 * so the page can confirm the subscription without waiting for the webhook.
 *
 * Somebody who already pays moves between plans in /api/billing/change instead.
 *
 * A plan may have a free trial (its `trial_days`, set on the admin page; none has
 * one today): then a first subscription starts with it, the card collected up
 * front. Whoever has subscribed before, or has a free account, is charged at once.
 */
export async function POST(request: Request) {
  const who = await billingUser()
  if ('response' in who) return who.response
  const { user, supabase } = who

  const body = ((await request.json().catch(() => null)) ?? {}) as Record<string, unknown>
  const back = body.return === 'start-trial' ? '/account/start-trial' : '/account/settings/billing'

  try {
    const { data: rows, error } = await supabase
      .from('subscriptions')
      .select('status, stripe_subscription_id, stripe_customer_id, current_period_start, current_period_end, cancel_at_period_end, created_at')
      .eq('user_id', user.id)
    // Unread, they could already be paying: never start a second subscription on a guess.
    if (error) throw new Error(`subscriptions: ${error.message}`)
    const access = classifyBillingAccess(rows as SubscriptionRow[] | null, { invitedByAdmin: false, email: user.email })
    if (access.staff || (access.allowed && access.hasStripe)) return badRequest('You already have a plan. Change it in Settings, Billing.')
    if (access.state === 'past_due' && access.hasStripe) {
      return apiError('Your last payment didn’t go through. Update your card first.', { status: 409 })
    }

    const service = getServiceClient()
    const price = await sellablePrice(service, body.plan_id, body.interval)
    const stripe = getStripe()
    const known = [...new Set((rows ?? []).flatMap((r) => r.stripe_customer_id ?? []))]
    const customer = await customerForCheckout(service, stripe, user, known)

    const origin = safeCheckoutOrigin(request.headers.get('origin'))
    const trial = price.trialDays > 0 && !access.hasUsedTrial && !(await readMyFreeAccount(supabase))
    const session = await stripe.checkout.sessions.create({
      mode: 'subscription',
      customer,
      branding_settings: checkoutBranding(),
      line_items: [{ price: price.stripePriceId, quantity: 1 }],
      success_url: `${origin}${back}?${back.endsWith('billing') ? 'upgraded=1&' : ''}session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${origin}${back}`,
      payment_method_collection: 'always',
      subscription_data: {
        metadata: { user_id: user.id },
        ...(trial
          ? { trial_period_days: price.trialDays, trial_settings: { end_behavior: { missing_payment_method: 'cancel' as const } } }
          : {}),
      },
      metadata: { user_id: user.id, trial: trial ? 'yes' : 'no' },
    })
    return NextResponse.json({ url: session.url, trial })
  } catch (err) {
    return billingFailure(err, 'checkout')
  }
}
