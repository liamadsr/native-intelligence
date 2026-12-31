import { NextResponse, type NextRequest } from 'next/server'
import { apiError, badRequest, serverError } from '@/lib/api-errors'
import { requireSiteBooking } from '@/lib/website-booking/api'
import { callItOff, moveIt, sendOffer, siteBookingById, takeBoth, tellFromHere, viewOf, type ActionResult } from '@/lib/website-booking/pickup'

export const maxDuration = 60

/**
 * What the owner does with a website's booking:
 *   { action: 'move', start }      also the other time for one of two people
 *   { action: 'call_off' }
 *   { action: 'take_both' }
 *   { action: 'send_offer', text } the written email, from their own mailbox
 *   { action: 'tell_from_here' }   the website sends no email; answers a draft
 */
export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }): Promise<Response> {
  const found = await requireSiteBooking((await params).id)
  if (found instanceof Response) return found
  const body = (await request.json().catch(() => null)) as { action?: unknown; start?: unknown; text?: unknown } | null
  const act = { db: found.db, row: found.row, userId: found.userId }
  try {
    let out: ActionResult
    if (body?.action === 'move' && typeof body.start === 'string') out = await moveIt(act, body.start)
    else if (body?.action === 'call_off') out = await callItOff(act)
    else if (body?.action === 'take_both') out = await takeBoth(act)
    else if (body?.action === 'send_offer' && typeof body.text === 'string') out = await sendOffer(act, body.text)
    else if (body?.action === 'tell_from_here') out = await tellFromHere(act)
    else return badRequest('Unknown action')
    if (!out.ok) return apiError(out.error, { status: out.status })
    const now = await siteBookingById(found.db, found.workspaceId, found.row.id)
    return NextResponse.json({ booking: now ? await viewOf(found.db, now, true) : null, ...(out.draft ? { draft: out.draft } : {}) })
  } catch (err) {
    console.error(`[website-booking] ${String(body?.action)} failed: ${err instanceof Error ? err.message : String(err)}`)
    return serverError('Something went wrong. Look at the booking before you try again')
  }
}
