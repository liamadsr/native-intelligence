/**
 * The doors a business's own website calls, server to server, with its key
 * (docs/WEBSITE_BOOKING.md). Nothing of a request is logged: it holds a key
 * and a customer.
 */
import { after, type NextRequest, NextResponse } from 'next/server'
import { badRequest, notFound, serverError } from '@/lib/api-errors'
import { getServiceClient } from '@/lib/admin'
import { answerDoor, DOORS, type Door } from '@/lib/website-booking/doors'
import { bearerKey } from '@/lib/website-booking/keys'

export const dynamic = 'force-dynamic'

/** A booking of fifty lines is far under this. */
const BODY_MAX = 100_000

export async function POST(request: NextRequest, { params }: { params: Promise<{ door: string }> }) {
  const { door } = await params
  if (!(DOORS as readonly string[]).includes(door)) return notFound()
  if (Number(request.headers.get('content-length') ?? '0') > BODY_MAX) return badRequest('Too long')
  const text = await request.text()
  if (text.length > BODY_MAX) return badRequest('Too long')
  let body: unknown
  try {
    body = text ? JSON.parse(text) : {}
  } catch {
    return badRequest('Not JSON')
  }
  try {
    const answer = await answerDoor(getServiceClient(), door as Door, bearerKey(request.headers.get('authorization')), body, { later: (work) => after(work) })
    return NextResponse.json(answer.body, { status: answer.http, headers: { 'Cache-Control': 'no-store' } })
  } catch (err) {
    console.error(`[website-booking] ${door} failed: ${err instanceof Error ? err.message : String(err)}`)
    return serverError('Something went wrong')
  }
}
