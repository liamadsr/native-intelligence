import { NextResponse } from 'next/server'
import { apiError, badRequest, serverError } from '@/lib/api-errors'
import { bookCallJob, cancelCallBooking, fixCallBooking, itemsOf, moveCallBooking, requireCall, tellCustomer, timesFor, type FixResult } from '@/lib/customer-calls/owner'

type Params = { params: Promise<{ callId: string }> }

/** GET → { time_zone, days: [{ day, label, times: [{ start, end, label }] }] }: open times to move or book to. */
export async function GET(_request: Request, { params }: Params): Promise<Response> {
  const auth = await requireCall((await params).callId)
  if (auth instanceof Response) return auth
  try {
    return NextResponse.json(await timesFor(auth.db, auth.call))
  } catch (err) {
    console.error('[calls-booking] times failed:', err instanceof Error ? err.message : err)
    return apiError("Your calendar couldn't be read just now. Try again in a minute.", { status: 503, code: 'CALENDAR_UNAVAILABLE' })
  }
}

/**
 * POST { action }: 'move' { start } · 'cancel' · 'fix' { name?, address?, items? } ·
 * 'book' { start } (a job left for the owner) · 'text' { body } · 'told'.
 * Only 'text' reaches the customer.
 */
export async function POST(request: Request, { params }: Params): Promise<Response> {
  const auth = await requireCall((await params).callId)
  if (auth instanceof Response) return auth
  const { db, call, userId } = auth
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null
  const start = typeof body?.start === 'string' ? body.start : ''
  const line = (v: unknown, max: number) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) || null : null)
  try {
    let done: FixResult
    switch (body?.action) {
      case 'move':
        done = await moveCallBooking(db, { userId, call, start })
        break
      case 'cancel':
        done = await cancelCallBooking(db, { userId, call })
        break
      case 'fix': {
        const items = body.items === undefined ? null : itemsOf(body.items)
        if (body.items !== undefined && !items) return badRequest('Say what it is and how many')
        done = await fixCallBooking(db, { call, fix: { name: line(body.name, 80), address: line(body.address, 200), items } })
        break
      }
      case 'book':
        done = await bookCallJob(db, { call, start })
        break
      case 'text': {
        const words = line(body.body, 480)
        if (!words) return badRequest('Write what to tell them')
        done = await tellCustomer(db, { call, body: words })
        break
      }
      case 'told':
        done = await tellCustomer(db, { call, body: null })
        break
      default:
        return badRequest('Unknown action')
    }
    return done.ok ? NextResponse.json({ ok: true }) : apiError(done.error, { status: 409, code: done.code })
  } catch (err) {
    console.error('[calls-booking] failed:', err instanceof Error ? err.message : err)
    return serverError("That couldn't be saved. Try again.")
  }
}
