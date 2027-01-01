import { NextResponse } from 'next/server'
import { CHOOSE_PLAN_PAGE } from '@/lib/billing/plans'
import { createClient } from '@/lib/supabase/server'
import { appOrigin } from '@/lib/twilio/config'

export const dynamic = 'force-dynamic'

/** GET /plan: the short address our texts carry for the plans. Signed out, sign in first, then back to them. */
export async function GET() {
  const { data } = await (await createClient()).auth.getUser()
  return NextResponse.redirect(`${appOrigin()}${data.user ? CHOOSE_PLAN_PAGE : `/login?redirect=${encodeURIComponent(CHOOSE_PLAN_PAGE)}`}`, 303)
}
