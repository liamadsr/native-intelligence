import { NextResponse } from 'next/server'
import { apiError } from '@/lib/api-errors'
import { getPlans } from '@/lib/billing/plans.server'

/**
 * The plans and their prices, as the pricing page shows them (PlansData). Public.
 * Not cached outside the server: a price an admin saves shows on the next request.
 */
export async function GET() {
  const plans = await getPlans()
  if (!plans) return apiError('The plans can’t be read right now.', { status: 503 })
  return NextResponse.json(plans, { headers: { 'Cache-Control': 'no-store' } })
}
