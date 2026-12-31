/** The Website page's Booking tab (src/lib/sites/booking). It is changed with POST /api/account/my-website. */
import { NextResponse } from 'next/server'
import { getServiceClient } from '@/lib/admin'
import { requireWorkspaceMember } from '@/lib/api-auth'
import { notFound, serverError } from '@/lib/api-errors'
import { readBookingView } from '@/lib/sites/booking/view'
import { getSite } from '@/lib/sites/store'

export async function GET(): Promise<Response> {
  const auth = await requireWorkspaceMember({ select: 'id' })
  if (auth instanceof Response) return auth
  try {
    const db = getServiceClient()
    const site = await getSite(db, auth.workspaceId)
    if (!site?.draft) return notFound('There’s no website yet.')
    return NextResponse.json(await readBookingView(db, site, auth.user.id), { headers: { 'cache-control': 'private, no-store' } })
  } catch (err) {
    console.error('[sites] booking read failed:', err instanceof Error ? err.message : err)
    return serverError('Booking didn’t load.')
  }
}
