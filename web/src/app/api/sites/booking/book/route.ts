/** POST /api/sites/booking/book: a visitor books a time, handed over by the websites' host with its key. The same post twice is one booking (src/lib/sites/booking/book.ts). */
import { NextResponse, type NextRequest } from 'next/server'
import { getServiceClient } from '@/lib/admin'
import { apiError, serverError, unauthorized } from '@/lib/api-errors'
import { bookOnSite, BookPostSchema } from '@/lib/sites/booking/book'
import { fromSitesHost } from '@/lib/sites/host-key'

export const maxDuration = 90

export async function POST(request: NextRequest): Promise<Response> {
  if (!fromSitesHost(request)) return unauthorized()
  const parsed = BookPostSchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) return apiError('That booking can’t be read.', { status: 422 })
  try {
    return NextResponse.json(await bookOnSite(getServiceClient(), parsed.data), { headers: { 'cache-control': 'no-store' } })
  } catch (err) {
    console.error('[sites] booking failed:', err instanceof Error ? err.message : err)
    return serverError()
  }
}
