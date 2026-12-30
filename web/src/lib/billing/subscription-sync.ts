import type { SupabaseClient } from '@supabase/supabase-js'
import type Stripe from 'stripe'
import * as Sentry from '@sentry/nextjs'

/**
 * Mirror of the Stripe webhook's subscription handling
 * (supabase/functions/stripe-webhook/index.ts), for the one moment the app
 * cannot wait on a webhook: the redirect back from Checkout. The user is
 * standing on /account/start-trial; if the trial row is not in `subscriptions`
 * yet they would be bounced straight back to the wall. So the confirm route
 * writes the same row the webhook will — the upsert is keyed on
 * stripe_subscription_id, so whichever lands second is a no-op.
 *
 * WHICH PLAN a subscription is on comes from its Stripe price. Nobody here looks
 * a plan up: write `stripe_price_id`, and the database finds the plan in
 * plan_prices, old prices included (migration 749's trigger).
 */

/** The Stripe price a subscription is on. */
export function subscriptionPriceId(sub: Stripe.Subscription): string | null {
  return sub.items?.data?.[0]?.price?.id ?? null
}

export function subscriptionPeriod(sub: Stripe.Subscription): { start: string | null; end: string | null } {
  const legacy = sub as unknown as { current_period_start?: number | null; current_period_end?: number | null }
  const item = sub.items?.data?.[0] as unknown as
    | { current_period_start?: number | null; current_period_end?: number | null }
    | undefined
  const start = legacy.current_period_start ?? item?.current_period_start ?? null
  const end = legacy.current_period_end ?? item?.current_period_end ?? null
  return {
    start: start ? new Date(start * 1000).toISOString() : null,
    end: end ? new Date(end * 1000).toISOString() : null,
  }
}

/**
 * The end of the period `invoice` paid for, when that is the period the
 * subscription is in: `paid_through` (migration 749), which opens a new month of
 * AI. Nothing otherwise, and then the column is left alone: a bill that is still
 * open, or one that only pays the difference of a move up. That one gives back the
 * old plan's time up to the same day; a renewal, or a month that became a year
 * (which Stripe calls a proration too), has nothing to give back that far.
 */
export function paidThrough(sub: Stripe.Subscription, invoice: Stripe.Invoice | string | null | undefined = sub.latest_invoice): { paid_through?: string } {
  if (!invoice || typeof invoice === 'string' || invoice.status !== 'paid') return {}
  const { end } = subscriptionPeriod(sub)
  const lines = (invoice.lines?.data ?? []).filter((line) => line.period.end * 1000 === Date.parse(end ?? ''))
  const pays = lines.some((line) => !line.parent?.subscription_item_details?.proration) || (lines.length > 0 && lines.every((line) => line.amount > 0))
  return pays && end ? { paid_through: end } : {}
}

/** What to read with a subscription for upsertSubscriptionFromStripe: the move that waits, and the last bill. */
export const SUBSCRIPTION_EXPAND = ['schedule', 'latest_invoice']

export async function upsertSubscriptionFromStripe(
  service: SupabaseClient,
  userId: string,
  sub: Stripe.Subscription,
): Promise<{ error: string | null }> {
  const period = subscriptionPeriod(sub)
  const { error } = await service.from('subscriptions').upsert(
    {
      user_id: userId,
      stripe_subscription_id: sub.id,
      stripe_customer_id: typeof sub.customer === 'string' ? sub.customer : sub.customer?.id ?? null,
      status: sub.status,
      current_period_start: period.start,
      current_period_end: period.end,
      cancel_at_period_end: sub.cancel_at_period_end,
      ...subscriptionPriceFields(sub),
      ...paidThrough(sub),
    },
    { onConflict: 'stripe_subscription_id' },
  )
  if (!error) await reportUnknownPrice(service, sub)
  return { error: error?.message ?? null }
}

/**
 * The columns that say what a subscription is on, and what it moves to later.
 * The move is read from the schedule, so read the subscription with
 * `expand: ['schedule']`; a schedule that is only an id leaves that column alone.
 */
export function subscriptionPriceFields(sub: Stripe.Subscription): { stripe_price_id?: string; scheduled_stripe_price_id?: string | null } {
  const price = subscriptionPriceId(sub)
  const fields = price ? { stripe_price_id: price } : {}
  if (typeof sub.schedule === 'string') return fields
  const next = sub.schedule?.status === 'active' ? sub.schedule.phases.find((p) => p.start_date > Date.now() / 1000)?.items[0]?.price : null
  return { ...fields, scheduled_stripe_price_id: (typeof next === 'string' ? next : next?.id) ?? null }
}

/** A Stripe price that is no plan's: the person keeps the plan they had, and we hear about it. */
export async function reportUnknownPrice(service: SupabaseClient, sub: Stripe.Subscription): Promise<boolean> {
  const price = subscriptionPriceId(sub)
  if (!price) return false
  const { data, error } = await service.from('plan_prices').select('id').eq('stripe_price_id', price).maybeSingle()
  if (error || data) return false
  console.error(`[billing] subscription ${sub.id} is on a Stripe price no plan has: ${price}`)
  Sentry.captureMessage(`[billing] a subscription is on a Stripe price no plan has: ${price} (${sub.id})`, 'warning')
  return true
}

/**
 * Write the plan a person's subscriptions give them now to ai_user_plans, or the
 * free plan when none does (sync_user_plan, migration 749).
 */
export async function syncUserPlan(service: SupabaseClient, userId: string): Promise<void> {
  const { error } = await service.rpc('sync_user_plan', { p_user_id: userId })
  if (error) console.error(`[billing] sync_user_plan failed for ${userId}:`, error.message)
}
