/** POST /api/sites/booking/times: a week of open times for a website's Book page, asked by the websites' host with its key. A calendar that can't be read answers `ask`, never a time. */
import { NextResponse, type NextRequest } from 'next/server'
import { getServiceClient } from '@/lib/admin'
import { apiError, serverError, unauthorized } from '@/lib/api-errors'
import { TimesPostSchema } from '@/lib/sites/booking/book'
import { bookingTimes } from '@/lib/sites/booking/times'
import { fromSitesHost } from '@/lib/sites/host-key'

export const maxDuration = 30

export async function POST(request: NextRequest): Promise<Response> {
  if (!fromSitesHost(request)) return unauthorized()
  const parsed = TimesPostSchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) return apiError('That can’t be read.', { status: 422 })
  try {
    return NextResponse.json(await bookingTimes(getServiceClient(), parsed.data), { headers: { 'cache-control': 'no-store' } })
  } catch (err) {
    console.error('[sites] times failed:', err instanceof Error ? err.message : err)
    return serverError()
  }
}
