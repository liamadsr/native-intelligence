import { NextResponse } from 'next/server'
import { applyMove, previewMove, sellablePrice } from '@/lib/billing/change-plan.server'
import { billingFailure, billingUser } from '@/lib/billing/route'
import { getStripe } from '@/lib/stripe'
import { getServiceClient } from '@/lib/supabase/service'

/**
 * Move someone who pays to another plan, or between monthly and yearly.
 *
 * Body: { plan_id, interval }. Without `confirm` it changes nothing and answers
 * what would happen (MovePreview), the amount due today from Stripe's own preview.
 * With `confirm: true` it moves them; going up also takes `proration_date` from
 * the preview, so what is charged is what was shown.
 *
 * The answer to a confirmed move is { ok: true }, or { url } when the bank wants
 * the person: Stripe's page for that payment.
 */
export async function POST(request: Request) {
  const who = await billingUser()
  if ('response' in who) return who.response
  const body = (await request.json().catch(() => ({}))) as Record<string, unknown>
  try {
    const service = getServiceClient()
    const target = await sellablePrice(service, body.plan_id, body.interval)
    if (body.confirm !== true) return NextResponse.json(await previewMove(service, getStripe(), who.user.id, target))
    const { url } = await applyMove(service, getStripe(), who.user.id, target, body.proration_date)
    return NextResponse.json(url ? { url } : { ok: true })
  } catch (err) {
    return billingFailure(err, 'change')
  }
}
