import { NextResponse } from 'next/server'
import { isGrantedSubscriptionId, isNiStaff } from '@/lib/billing/access'
import type { BillingStatus } from '@/lib/billing/status'
import { openSignupOn, readMyFreeAccount } from '@/lib/billing/free-account.server'
import { billingUser } from '@/lib/billing/route'
import type { PlanInterval } from '@/lib/billing/plans'
import { getServiceClient } from '@/lib/supabase/service'
import { pickSubscriptionRow, type SubscriptionRow } from './pick-subscription'

type Row = SubscriptionRow & { plan_id: string | null; stripe_price_id: string | null; scheduled_stripe_price_id: string | null; paid_through: string | null }
interface PriceRow {
  stripe_price_id: string
  interval: PlanInterval
  amount_cents: number
  plan: { id: string; display_name: string }
}

/**
 * What Settings › Billing shows about one person. The AI is a share of the month,
 * never dollars. The plans themselves are not in here: they are the page's
 * (lib/billing/plans.server.ts).
 */
export async function GET() {
  const who = await billingUser()
  if ('response' in who) return who.response
  const { user, supabase } = who

  const [{ data: rows }, { data: userPlan }, { data: credits }, freeAccount, freeOpen] = await Promise.all([
    // All rows, not newest-first limit 1: a canceled row can be newer than an
    // active one, and granted + real Stripe rows coexist.
    supabase
      .from('subscriptions')
      .select('status, stripe_subscription_id, stripe_customer_id, current_period_start, current_period_end, cancel_at_period_end, created_at, plan_id, stripe_price_id, scheduled_stripe_price_id, paid_through')
      .eq('user_id', user.id),
    supabase
      .from('ai_user_plans')
      .select('current_period_cost_usd, usage_reset_date, held_back_usd, ai_plan_definitions(id, name, display_name, monthly_cost_limit_usd)')
      .eq('user_id', user.id)
      .maybeSingle(),
    supabase.from('ai_user_credits').select('balance_usd').eq('user_id', user.id).maybeSingle(),
    readMyFreeAccount(supabase),
    openSignupOn(),
  ])

  const picked = pickSubscriptionRow(rows as Row[] | null)
  const active = !!picked && (picked.status === 'active' || picked.status === 'trialing')
  const pastDue = !!picked && (picked.status === 'past_due' || picked.status === 'unpaid')
  const staff = isNiStaff(user.email)
  const prices = await pricesOf([picked?.stripe_price_id, picked?.scheduled_stripe_price_id])
  const price = prices.get(picked?.stripe_price_id ?? '')
  const next = active ? prices.get(picked?.scheduled_stripe_price_id ?? '') : undefined

  const def = userPlan?.ai_plan_definitions as unknown as
    | { id: string; name: string; display_name: string; monthly_cost_limit_usd: number | string | null }
    | null
    | undefined
  // Less what a move up in the middle of the month held back (migration 749).
  const limit = def?.monthly_cost_limit_usd == null ? null : Math.max(0, Number(def.monthly_cost_limit_usd) - Number(userPlan?.held_back_usd ?? 0))
  const used = Number(userPlan?.current_period_cost_usd ?? 0)
  // The counter starts again by itself on the first use after its date: until then
  // the old one is over. Except while the renewal isn't paid: then it still counts.
  const due = !!userPlan?.usage_reset_date && new Date(userPlan.usage_reset_date) <= new Date()
  const unpaid = pastDue || (active && !!picked.paid_through && new Date(picked.paid_through) <= new Date())
  const over = due && !unpaid

  const body: BillingStatus = {
    plan: {
      id: price?.plan.id ?? (active ? picked?.plan_id : null) ?? def?.id ?? null,
      name: def?.name ?? 'free',
      display_name: staff ? 'Staff' : (price?.plan.display_name ?? def?.display_name ?? 'Free'),
    },
    subscription:
      active || pastDue
        ? {
            status: picked!.status,
            cancel_at_period_end: !!picked!.cancel_at_period_end,
            current_period_end: picked!.current_period_end,
            has_stripe: !isGrantedSubscriptionId(picked!.stripe_subscription_id),
            interval: price?.interval ?? null,
            amount: price?.amount_cents ?? null,
            next: next ? { plan_id: next.plan.id, plan_name: next.plan.display_name, interval: next.interval, amount: next.amount_cents } : null,
          }
        : null,
    usage: {
      percent: limit === null || limit <= 0 ? null : over ? 0 : Math.min(100, Math.round((used / limit) * 100)),
      waits_for_payment: due && unpaid,
      resets_at: userPlan?.usage_reset_date ? new Date(userPlan.usage_reset_date as string).toISOString() : null,
    },
    // The free account (migration 746): no card, no end date, their own agent.
    // False for everyone else, and while a subscription wins over it.
    free_account: freeAccount && !active && !staff,
    free_open: freeOpen || freeAccount,
    staff,
    credits: { balance_usd: Number(credits?.balance_usd ?? 0) },
  }
  return NextResponse.json(body)
}

/** The prices with these Stripe ids, retired ones included: somebody may still pay one. */
async function pricesOf(ids: (string | null | undefined)[]): Promise<Map<string, PriceRow>> {
  const wanted = ids.filter((id): id is string => !!id)
  if (!wanted.length) return new Map()
  const { data, error } = await getServiceClient()
    .from('plan_prices')
    .select('stripe_price_id, interval, amount_cents, plan:ai_plan_definitions!inner(id, display_name)')
    .in('stripe_price_id', wanted)
  if (error) console.error('[billing/status] plan_prices:', error.message)
  return new Map(((data ?? []) as unknown as PriceRow[]).map((p) => [p.stripe_price_id, p]))
}
