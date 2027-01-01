// Server-only: the Stripe side of moving between plans, stopping and staying.
import type { SupabaseClient } from '@supabase/supabase-js'
import type Stripe from 'stripe'
import { pickSubscriptionRow, type SubscriptionRow } from '@/app/api/billing/status/pick-subscription'
import { isGrantedSubscriptionId } from './access'
import { moveDirection, type MovePreview, type PlanPrice } from './change-plan'
import type { PlanInterval } from './plans'
import { SUBSCRIPTION_EXPAND, subscriptionPeriod, upsertSubscriptionFromStripe, syncUserPlan } from './subscription-sync'

/** Something to tell the person, in their words. */
export class BillingError extends Error {
  constructor(
    message: string,
    readonly status = 400,
  ) {
    super(message)
  }
}

export interface SellablePrice extends PlanPrice {
  planName: string
  stripePriceId: string
  trialDays: number
}

/**
 * The price somebody asked for by plan and interval. Never from the browser: it
 * sends the plan and month or year, and the amount and the Stripe price are read here.
 */
export async function sellablePrice(service: SupabaseClient, planId: unknown, interval: unknown): Promise<SellablePrice> {
  if (typeof planId !== 'string' || !/^[0-9a-f-]{36}$/i.test(planId) || (interval !== 'month' && interval !== 'year')) {
    throw new BillingError('Choose a plan first.')
  }
  const { data, error } = await service
    .from('plan_prices')
    .select('amount_cents, stripe_price_id, plan:ai_plan_definitions!inner(id, display_name, purchase_action, is_visible, trial_days, monthly_cost_limit_usd)')
    .eq('plan_id', planId)
    .eq('interval', interval)
    .eq('active', true)
    .maybeSingle()
  if (error) throw new Error(`plan_prices: ${error.message}`)
  const plan = data?.plan as unknown as
    | { id: string; display_name: string; purchase_action: string; is_visible: boolean; trial_days: number; monthly_cost_limit_usd: number | string | null }
    | undefined
  if (!data || !plan || plan.purchase_action !== 'plan' || !plan.is_visible) throw new BillingError('That plan isn’t for sale any more. Reload the page to see the plans.', 409)
  // Shown before it was made in Stripe (the admin page says so and makes it).
  if (!data.stripe_price_id) throw new BillingError(`${plan.display_name} can’t be bought just yet. Try again a little later.`, 409)
  return {
    planId: plan.id,
    planName: plan.display_name,
    interval,
    amount: data.amount_cents,
    stripePriceId: data.stripe_price_id,
    trialDays: plan.trial_days,
    aiLimit: plan.monthly_cost_limit_usd === null ? null : Number(plan.monthly_cost_limit_usd),
  }
}

type Row = SubscriptionRow & { stripe_price_id: string | null; scheduled_stripe_price_id: string | null }

/** The subscription this person pays for in Stripe, or an answer why there is none to change. */
export async function paidSubscription(service: SupabaseClient, userId: string, opts: { pastDue?: boolean } = {}): Promise<Row> {
  const { data, error } = await service
    .from('subscriptions')
    .select('status, stripe_subscription_id, stripe_customer_id, current_period_start, current_period_end, cancel_at_period_end, created_at, stripe_price_id, scheduled_stripe_price_id')
    .eq('user_id', userId)
  if (error) throw new Error(`subscriptions: ${error.message}`)
  const row = pickSubscriptionRow((data ?? []).filter((r) => !isGrantedSubscriptionId(r.stripe_subscription_id)) as Row[])
  if (row && (row.status === 'past_due' || row.status === 'unpaid')) {
    if (opts.pastDue) return row
    throw new BillingError('Your last payment didn’t go through. Update your card first.', 409)
  }
  if (!row || (row.status !== 'active' && row.status !== 'trialing')) throw new BillingError('You don’t have a paid plan yet. Choose one first.', 409)
  return row
}

async function currentPrice(service: SupabaseClient, sub: Stripe.Subscription): Promise<PlanPrice> {
  const price = sub.items.data[0].price
  const { data } = await service
    .from('plan_prices')
    .select('plan_id, interval, amount_cents, plan:ai_plan_definitions!inner(monthly_cost_limit_usd)')
    .eq('stripe_price_id', price.id)
    .maybeSingle()
  const limit = (data?.plan as unknown as { monthly_cost_limit_usd: number | string | null } | undefined)?.monthly_cost_limit_usd ?? null
  return {
    planId: data?.plan_id ?? '',
    interval: data?.interval ?? (price.recurring?.interval === 'year' ? 'year' : 'month'),
    amount: data?.amount_cents ?? price.unit_amount ?? 0,
    aiLimit: limit === null ? null : Number(limit),
  }
}


function addInterval(from: Date, interval: PlanInterval): Date {
  const to = new Date(from)
  const day = to.getUTCDate()
  to.setUTCMonth(to.getUTCMonth() + (interval === 'year' ? 12 : 1))
  // January 31 and a month is the last day of February, as Stripe has it.
  if (to.getUTCDate() !== day) to.setUTCDate(0)
  return to
}

const upItems = (sub: Stripe.Subscription, price: string) => [{ id: sub.items.data[0].id, price, quantity: 1 }]

/** What a move does, before anybody says yes. The money comes from Stripe's own preview. */
export async function previewMove(service: SupabaseClient, stripe: Stripe, userId: string, target: SellablePrice): Promise<MovePreview> {
  const row = await paidSubscription(service, userId)
  const sub = await stripe.subscriptions.retrieve(row.stripe_subscription_id)
  const from = await currentPrice(service, sub)
  const direction = moveDirection(from, target)
  if (direction === 'same') throw new BillingError(`You’re already on ${target.planName}.`, 409)
  const periodEnd = subscriptionPeriod(sub).end
  const base = { plan: { id: target.planId, name: target.planName }, interval: target.interval, amount: target.amount }
  if (direction === 'down') return { ...base, direction, today: null, prorationDate: null, date: periodEnd, moreAi: false }

  const prorationDate = Math.floor(Date.now() / 1000)
  const invoice = await stripe.invoices.createPreview({
    customer: typeof sub.customer === 'string' ? sub.customer : sub.customer.id,
    subscription: sub.id,
    subscription_details: { items: upItems(sub, target.stripePriceId), proration_behavior: 'always_invoice', proration_date: prorationDate },
  })
  // Another interval starts a new period today; the same one keeps its dates.
  const next = from.interval === target.interval && periodEnd ? periodEnd : addInterval(new Date(prorationDate * 1000), target.interval).toISOString()
  return { ...base, direction, today: invoice.amount_due, prorationDate, date: next, moreAi: from.aiLimit !== null && target.aiLimit !== null && target.aiLimit > from.aiLimit }
}

/** A window's preview is good for this long: after it the amount is worked out again. */
const PREVIEW_SECONDS = 30 * 60

/**
 * Move. Up: at once, charging what the preview said. The plan changes only when
 * the payment goes through: a card that needs the person sends them to Stripe's
 * page for it (`url`), and until then they keep what they have. Down: a schedule
 * in Stripe for the end of the paid period, and nothing is charged or given back.
 */
export async function applyMove(
  service: SupabaseClient,
  stripe: Stripe,
  userId: string,
  target: SellablePrice,
  prorationDate: unknown,
): Promise<{ url: string | null }> {
  const row = await paidSubscription(service, userId)
  let sub = await stripe.subscriptions.retrieve(row.stripe_subscription_id)
  const direction = moveDirection(await currentPrice(service, sub), target)
  if (direction === 'same') throw new BillingError(`You’re already on ${target.planName}.`, 409)

  if (direction === 'down') {
    await releaseSchedule(stripe, sub)
    if (sub.cancel_at_period_end) await stripe.subscriptions.update(sub.id, { cancel_at_period_end: false })
    await scheduleMove(stripe, sub.id, target.stripePriceId, target.interval)
    await record(service, stripe, userId, sub.id)
    return { url: null }
  }

  const now = Math.floor(Date.now() / 1000)
  if (typeof prorationDate !== 'number' || !Number.isInteger(prorationDate) || prorationDate > now || prorationDate < now - PREVIEW_SECONDS) {
    throw new BillingError('That took a while, so the amount may have changed. Open it again to see today’s.', 409)
  }
  // A move down or a stop that was waiting goes only when the payment succeeds. A
  // payment left open on Stripe's page couldn't bring it back, so then it is all or
  // nothing: a refusal changes nothing.
  const waiting = await releaseSchedule(stripe, sub)
  const allOrNothing = waiting !== null || sub.cancel_at_period_end
  try {
    sub = await stripe.subscriptions.update(sub.id, {
      items: upItems(sub, target.stripePriceId),
      proration_behavior: 'always_invoice',
      proration_date: prorationDate,
      payment_behavior: allOrNothing ? 'error_if_incomplete' : 'pending_if_incomplete',
      expand: ['latest_invoice'],
    })
  } catch (err) {
    if (waiting) await scheduleMove(stripe, sub.id, waiting.price, waiting.interval)
    if ((err as { code?: string }).code === 'subscription_payment_intent_requires_action') {
      throw new BillingError('Your bank wants to confirm this payment. Press Keep on your plan first, then move again.', 402)
    }
    throw err
  }
  if (sub.pending_update) {
    const invoice = sub.latest_invoice as Stripe.Invoice | null
    if (!invoice?.hosted_invoice_url) throw new BillingError('Your card was declined. Update it, then try again.', 402)
    return { url: invoice.hosted_invoice_url }
  }
  if (sub.cancel_at_period_end) await stripe.subscriptions.update(sub.id, { cancel_at_period_end: false })
  await record(service, stripe, userId, sub.id)
  return { url: null }
}

/** Stop at the end of what has been paid for. After a failed payment that is now, and Stripe stops trying the card. */
export async function stopPlan(service: SupabaseClient, stripe: Stripe, userId: string): Promise<void> {
  await paidSubscription(service, userId, { pastDue: true })
  // Every one they pay for: with two, stopping one would leave the other charging.
  const { data, error } = await service.from('subscriptions').select('status, stripe_subscription_id').eq('user_id', userId).in('status', ['active', 'trialing', 'past_due', 'unpaid'])
  if (error) throw new Error(`subscriptions: ${error.message}`)
  for (const row of (data ?? []).filter((r) => !isGrantedSubscriptionId(r.stripe_subscription_id))) {
    await releaseSchedule(stripe, await stripe.subscriptions.retrieve(row.stripe_subscription_id))
    if (row.status === 'active' || row.status === 'trialing') await stripe.subscriptions.update(row.stripe_subscription_id, { cancel_at_period_end: true })
    else await stripe.subscriptions.cancel(row.stripe_subscription_id)
    await record(service, stripe, userId, row.stripe_subscription_id)
  }
}

/** Stay after all: takes back a stop, or a move down that is waiting. */
export async function keepPlan(service: SupabaseClient, stripe: Stripe, userId: string): Promise<void> {
  const row = await paidSubscription(service, userId)
  const sub = await stripe.subscriptions.retrieve(row.stripe_subscription_id)
  await releaseSchedule(stripe, sub)
  if (sub.cancel_at_period_end) await stripe.subscriptions.update(sub.id, { cancel_at_period_end: false })
  await record(service, stripe, userId, sub.id)
}

/**
 * The Stripe customer a person pays as, made once, and safe to start a checkout
 * for: checkouts they left open are closed, so two tabs can't become two
 * subscriptions, and one Stripe already has that we didn't know of is recorded.
 */
export async function customerForCheckout(service: SupabaseClient, stripe: Stripe, user: { id: string; email?: string }, known: string[]): Promise<string> {
  const customers = new Set(known)
  if (!customers.size && user.email) {
    const { data } = await stripe.customers.list({ email: user.email, limit: 100 })
    for (const c of data) if (c.metadata?.supabase_user_id === user.id) customers.add(c.id)
  }
  if (!customers.size) {
    // The key makes two clicks at the same moment one customer.
    const made = await stripe.customers.create({ email: user.email, metadata: { supabase_user_id: user.id } }, { idempotencyKey: `customer-${user.id}-${user.email ?? ''}` })
    return made.id
  }
  for (const customer of customers) {
    // Close first, then look: a checkout paid in between shows up as a subscription.
    const open = await stripe.checkout.sessions.list({ customer, status: 'open', limit: 100 })
    for (const s of open.data) if (s.mode === 'subscription') await stripe.checkout.sessions.expire(s.id).catch(() => {})
    const { data: subs } = await stripe.subscriptions.list({ customer, limit: 100, expand: SUBSCRIPTION_EXPAND.map((e) => `data.${e}`) })
    const live = subs.find((s) => ['active', 'trialing', 'past_due', 'unpaid'].includes(s.status))
    if (live) {
      await upsertSubscriptionFromStripe(service, user.id, live)
      await syncUserPlan(service, user.id)
      throw new BillingError(live.status === 'active' || live.status === 'trialing' ? 'You already have a plan. Change it in Settings, Billing.' : 'Your last payment didn’t go through. Update your card first.', 409)
    }
  }
  return [...customers][0]
}

/** Let go of a schedule, saying what it was going to do when that hadn't happened yet. */
export async function releaseSchedule(stripe: Stripe, sub: Stripe.Subscription): Promise<{ price: string; interval: PlanInterval } | null> {
  if (!sub.schedule) return null
  const schedule = typeof sub.schedule === 'string' ? await stripe.subscriptionSchedules.retrieve(sub.schedule) : sub.schedule
  if (schedule.status !== 'active' && schedule.status !== 'not_started') return null
  const next = schedule.phases.find((p) => p.start_date > Math.floor(Date.now() / 1000))
  await stripe.subscriptionSchedules.release(schedule.id)
  const price = next?.items[0]?.price
  const id = typeof price === 'string' ? price : price?.id
  if (!id) return null
  const full = await stripe.prices.retrieve(id)
  return { price: id, interval: full.recurring?.interval === 'year' ? 'year' : 'month' }
}

async function scheduleMove(stripe: Stripe, subscriptionId: string, price: string, interval: PlanInterval): Promise<void> {
  const schedule = await stripe.subscriptionSchedules.create({ from_subscription: subscriptionId })
  const now = schedule.phases[0]
  try {
    await stripe.subscriptionSchedules.update(schedule.id, {
      end_behavior: 'release',
      proration_behavior: 'none',
      phases: [
        {
          items: now.items.map((i) => ({ price: typeof i.price === 'string' ? i.price : i.price.id, quantity: i.quantity ?? 1 })),
          start_date: now.start_date,
          end_date: now.end_date,
          proration_behavior: 'none',
        },
        { items: [{ price, quantity: 1 }], duration: { interval, interval_count: 1 }, proration_behavior: 'none' },
      ],
    })
  } catch (err) {
    await stripe.subscriptionSchedules.release(schedule.id).catch(() => {})
    throw err
  }
}

/** Write what Stripe has now, without waiting for its webhook: the page is read again right after. */
async function record(service: SupabaseClient, stripe: Stripe, userId: string, subscriptionId: string): Promise<void> {
  const { error } = await upsertSubscriptionFromStripe(service, userId, await stripe.subscriptions.retrieve(subscriptionId, { expand: SUBSCRIPTION_EXPAND }))
  if (error) console.error('[billing] could not record the change; the webhook will:', error)
  await syncUserPlan(service, userId)
}

