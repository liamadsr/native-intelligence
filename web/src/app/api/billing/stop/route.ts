import { NextResponse } from 'next/server'
import { keepPlan, stopPlan } from '@/lib/billing/change-plan.server'
import { billingFailure, billingUser } from '@/lib/billing/route'
import { getStripe } from '@/lib/stripe'
import { getServiceClient } from '@/lib/supabase/service'

/** Stop paying at the end of the paid period. */
export async function POST() {
  const who = await billingUser()
  if ('response' in who) return who.response
  try {
    await stopPlan(getServiceClient(), getStripe(), who.user.id)
    return NextResponse.json({ ok: true })
  } catch (err) {
    return billingFailure(err, 'stop')
  }
}

/** Stay: takes back a stop, or a move to a smaller plan that is waiting. */
export async function DELETE() {
  const who = await billingUser()
  if ('response' in who) return who.response
  try {
    await keepPlan(getServiceClient(), getStripe(), who.user.id)
    return NextResponse.json({ ok: true })
  } catch (err) {
    return billingFailure(err, 'stop')
  }
}
