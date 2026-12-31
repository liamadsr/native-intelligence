/**
 * GET /api/cron/customer-sites: customers' own websites (src/lib/sites,
 * migrations 755, 757, 758, 759 and 762). A yes whose upload failed is tried again, a line whose last
 * day has passed comes off the top, and form requests that came in at night
 * are texted in the morning, an old website that didn't answer is looked at
 * again, and so are the addresses customers own, those they bought here, and the owner's
 * emails about bookings. Each is claimed on its row, so an overlapping run
 * does nothing twice.
 */
import { NextResponse, type NextRequest } from 'next/server'
import { requireCronSecret } from '@/lib/api-auth'
import { getServiceClient } from '@/lib/admin'
import { tellWaitingRequests } from '@/lib/sites/form'
import { bookingEmailsPass } from '@/lib/sites/booking/owner'
import { heldPass } from '@/lib/sites/buy/held'
import { ordersPass } from '@/lib/sites/buy/order'
import { oldPass } from '@/lib/sites/old/bring'
import { ownPass } from '@/lib/sites/own/address'
import { sitesPass } from '@/lib/sites/publish'

export const maxDuration = 300

export async function GET(request: NextRequest) {
  const denied = requireCronSecret(request)
  if (denied) return denied
  try {
    const db = getServiceClient()
    const pass = await sitesPass(db)
    return NextResponse.json({ ok: true, ...pass, texted: await tellWaitingRequests(db), oldBack: await oldPass(db), own: await ownPass(db), orders: await ordersPass(db), bought: await heldPass(db), booking: await bookingEmailsPass(db) })
  } catch (e) {
    console.error('[sites] cron failed:', e instanceof Error ? e.message : e)
    return NextResponse.json({ ok: false, error: 'failed' }, { status: 500 })
  }
}
