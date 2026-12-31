// Server-only: moving people to a new price, and the emails our terms promise
// (30 days before a price goes up, and before a yearly plan renews). Run by the
// daily cron (/api/cron/billing-notices), and right after an admin's save.
import type { SupabaseClient } from '@supabase/supabase-js'
import type Stripe from 'stripe'
import { sendEmail } from '@/lib/email'
import { appUrl } from '@/lib/app-url'
import { money, priceLine, type PlanInterval } from './plans'
import { subscriptionPeriod, subscriptionPriceId, syncUserPlan, upsertSubscriptionFromStripe } from './subscription-sync'

const DAY = 86_400_000
/** How long before a higher price somebody is told. */
export const NOTICE_DAYS = 30
/** A higher price goes in this close to the renewal it starts at, so what they see until then is what they pay. */
const APPLY_WITHIN_DAYS = 3
/** A run after a save must answer the admin: the cron does the rest. */
const PER_RUN = 100

const longDate = (iso: string) => new Date(iso).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' })

function email(title: string, lines: string[]): { subject: string; html: string; text: string } {
  const url = `${appUrl()}/account/settings/billing`
  const all = [...lines, 'You can change plan or stop any time in Settings, Billing.']
  return {
    subject: title,
    text: `${all.join('\n\n')}\n\n${url}`,
    html: `
      <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; max-width: 480px; margin: 0 auto; padding: 40px 20px;">
        <h2 style="margin: 0 0 16px;">${escapeHtml(title)}</h2>
        ${all.map((l) => `<p style="color: #555; line-height: 1.6;">${escapeHtml(l)}</p>`).join('\n        ')}
        <a href="${url}" style="display: inline-block; margin: 24px 0; padding: 12px 24px; background: #000; color: #fff; text-decoration: none; border-radius: 6px; font-weight: 500;">Open Billing</a>
      </div>`,
  }
}
const escapeHtml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

async function mail(service: SupabaseClient, userId: string, message: ReturnType<typeof email>): Promise<boolean> {
  const { data } = await service.auth.admin.getUserById(userId)
  const to = data?.user?.email
  if (!to) return false
  const { error } = await sendEmail({ to, ...message })
  if (error) console.error('[billing-notices] email not sent:', error.message)
  return !error
}

/** The renewal a higher price starts at: the first one 30 days or more after they were told. Null when the next one is too soon. */
export function startsAtNextRenewal(notifiedAt: string, periodEnd: string): boolean {
  return new Date(periodEnd).getTime() >= new Date(notifiedAt).getTime() + NOTICE_DAYS * DAY
}

interface MoveRow {
  id: string
  user_id: string
  stripe_subscription_id: string
  goes_up: boolean
  notified_at: string | null
  from: { stripe_price_id: string | null; amount_cents: number }
  to: { stripe_price_id: string | null; amount_cents: number; interval: PlanInterval; plan: { display_name: string } }
}

/** Take every open price move one step on: tell, or move, or drop one that no longer applies. Safe to run as often as wanted. */
export async function runPriceMoves(service: SupabaseClient, stripe: Stripe, now: Date = new Date()): Promise<{ told: number; moved: number; dropped: number; failed: number }> {
  const result = { told: 0, moved: 0, dropped: 0, failed: 0 }
  const { data, error } = await service
    .from('plan_price_moves')
    .select(
      'id, user_id, stripe_subscription_id, goes_up, notified_at, from:plan_prices!plan_price_moves_from_price_id_fkey(stripe_price_id, amount_cents), to:plan_prices!plan_price_moves_to_price_id_fkey(stripe_price_id, amount_cents, interval, plan:ai_plan_definitions(display_name))',
    )
    .is('done_at', null)
    .is('canceled_at', null)
    // Not told yet first, then those told longest ago.
    .order('notified_at', { ascending: true, nullsFirst: true })
    .limit(1000)
  if (error) throw new Error(`plan_price_moves: ${error.message}`)

  const mark = async (id: string, fields: Record<string, string>) => {
    const { error: e } = await service.from('plan_price_moves').update(fields).eq('id', id)
    if (e) throw new Error(`plan_price_moves: ${e.message}`)
  }

  let calls = 0
  for (const move of (data ?? []) as unknown as MoveRow[]) {
    if (calls >= PER_RUN) break
    try {
      if (!move.to.stripe_price_id) continue
      calls += 1
      const sub = await stripe.subscriptions.retrieve(move.stripe_subscription_id)
      const price = subscriptionPriceId(sub)
      if (price === move.to.stripe_price_id) {
        await mark(move.id, { done_at: now.toISOString() })
        continue
      }
      // Stopped, stopping, or on another plan by now: their choice stands.
      if (sub.status === 'canceled' || sub.cancel_at_period_end || price !== move.from.stripe_price_id) {
        await mark(move.id, { canceled_at: now.toISOString() })
        result.dropped += 1
        continue
      }
      // A change of their own is waiting, or a payment is: look again tomorrow.
      if (sub.schedule || (sub.status !== 'active' && sub.status !== 'trialing')) continue

      const end = subscriptionPeriod(sub).end
      if (move.goes_up) {
        if (!end) continue
        if (!move.notified_at) {
          const { plan, interval, amount_cents } = move.to
          const sent = await mail(
            service,
            move.user_id,
            email(`The price of ${plan.display_name} is changing`, [
              `You pay ${priceLine(move.from.amount_cents, interval)} for ${plan.display_name} today. From your first bill after ${longDate(new Date(now.getTime() + NOTICE_DAYS * DAY).toISOString())} it will be ${priceLine(amount_cents, interval)}.`,
            ]),
          )
          if (!sent) {
            result.failed += 1
            continue
          }
          await mark(move.id, { notified_at: now.toISOString() })
          result.told += 1
          continue
        }
        const soon = new Date(end).getTime() - now.getTime() <= APPLY_WITHIN_DAYS * DAY
        if (!soon || !startsAtNextRenewal(move.notified_at, end)) continue
      }
      // No proration: today's period stays as it was paid, the next bill has the new price.
      const updated = await stripe.subscriptions.update(sub.id, { items: [{ id: sub.items.data[0].id, price: move.to.stripe_price_id }], proration_behavior: 'none' })
      await upsertSubscriptionFromStripe(service, move.user_id, updated)
      await syncUserPlan(service, move.user_id)
      await mark(move.id, { done_at: now.toISOString() })
      result.moved += 1
    } catch (err) {
      result.failed += 1
      console.error(`[billing-notices] price move ${move.id} failed:`, err instanceof Error ? err.message : err)
    }
  }
  return result
}

/** Tell everyone whose yearly plan renews within 30 days what it will cost. Once a renewal. */
export async function remindYearlyRenewals(service: SupabaseClient, now: Date = new Date()): Promise<{ reminded: number; failed: number }> {
  const result = { reminded: 0, failed: 0 }
  const [{ data: prices, error }, { data: subs, error: subsError }] = await Promise.all([
    service.from('plan_prices').select('id, stripe_price_id, amount_cents, interval, plan:ai_plan_definitions(display_name)').not('stripe_price_id', 'is', null),
    service
      .from('subscriptions')
      .select('user_id, stripe_subscription_id, stripe_price_id, scheduled_stripe_price_id, current_period_end, renewal_reminded_for')
      .eq('status', 'active')
      .eq('cancel_at_period_end', false)
      .gt('current_period_end', now.toISOString())
      .lte('current_period_end', new Date(now.getTime() + NOTICE_DAYS * DAY).toISOString())
      .not('stripe_price_id', 'is', null)
      .limit(1000),
  ])
  if (error || subsError) throw new Error(`renewals: ${(error ?? subsError)!.message}`)
  const byId = new Map(((prices ?? []) as unknown as { id: string; stripe_price_id: string; amount_cents: number; interval: PlanInterval; plan: { display_name: string } }[]).map((p) => [p.stripe_price_id, p]))

  for (const sub of subs ?? []) {
    const price = byId.get(sub.stripe_price_id)
    if (price?.interval !== 'year') continue
    if (sub.renewal_reminded_for && new Date(sub.renewal_reminded_for).getTime() === new Date(sub.current_period_end).getTime()) continue
    // What the renewal charges: a move of theirs, or a new price they were told about.
    let next = byId.get(sub.scheduled_stripe_price_id ?? '') ?? price
    if (next === price) {
      const { data: move } = await service
        .from('plan_price_moves')
        .select('to_price_id, notified_at')
        .eq('stripe_subscription_id', sub.stripe_subscription_id)
        .is('done_at', null)
        .is('canceled_at', null)
        .not('notified_at', 'is', null)
        .limit(1)
        .maybeSingle()
      if (move?.notified_at && startsAtNextRenewal(move.notified_at, sub.current_period_end)) next = [...byId.values()].find((p) => p.id === move.to_price_id) ?? price
    }
    const day = longDate(sub.current_period_end)
    const sent = await mail(
      service,
      sub.user_id,
      email(`Your ${price.plan.display_name} plan renews on ${day}`, [
        `Your year of ${price.plan.display_name} ends on ${day}. We’ll charge your card ${money(next.amount_cents)} that day${next === price ? ' for another year' : `, for ${next.plan.display_name} at ${priceLine(next.amount_cents, next.interval)}`}.`,
      ]),
    )
    if (!sent) {
      result.failed += 1
      continue
    }
    await service.from('subscriptions').update({ renewal_reminded_for: sub.current_period_end }).eq('stripe_subscription_id', sub.stripe_subscription_id)
    result.reminded += 1
  }
  return result
}
