import { NextResponse, type NextRequest } from 'next/server'
import * as Sentry from '@sentry/nextjs'
import { requireCronSecret } from '@/lib/api-auth'
import { remindYearlyRenewals, runPriceMoves } from '@/lib/billing/notices.server'
import { getStripe } from '@/lib/stripe'
import { getServiceClient } from '@/lib/supabase/service'

/**
 * GET /api/cron/billing-notices, daily: move people to a new price an admin
 * asked to move them to (told 30 days ahead when it goes up), and remind yearly
 * payers before they renew. Each half runs whatever happens to the other.
 */
export async function GET(request: NextRequest) {
  const denied = requireCronSecret(request)
  if (denied) return denied
  const service = getServiceClient()
  const [moves, renewals] = await Promise.allSettled([(async () => runPriceMoves(service, getStripe()))(), remindYearlyRenewals(service)])
  for (const r of [moves, renewals]) {
    if (r.status === 'rejected') {
      console.error('[billing-notices] failed:', r.reason)
      Sentry.captureException(r.reason)
    }
  }
  const failed = moves.status === 'rejected' || renewals.status === 'rejected'
  return NextResponse.json(
    { success: !failed, moves: moves.status === 'fulfilled' ? moves.value : null, renewals: renewals.status === 'fulfilled' ? renewals.value : null },
    { status: failed ? 500 : 200 },
  )
}
