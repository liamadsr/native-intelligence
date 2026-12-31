import { NextResponse } from 'next/server'
import { serverError } from '@/lib/api-errors'
import { timesFor } from '@/lib/customer-calls/owner'
import { requireSiteBooking } from '@/lib/website-booking/api'
import { connectionById } from '@/lib/website-booking/store'

/** The open times a booking can move to: the ones the website shows too. */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }): Promise<Response> {
  const found = await requireSiteBooking((await params).id)
  if (found instanceof Response) return found
  try {
    const c = await connectionById(found.db, found.row.connection_id)
    return NextResponse.json(await timesFor(found.db, { workspace_id: found.workspaceId, user_id: c!.owner_user_id }))
  } catch (err) {
    console.error(`[website-booking] times failed: ${err instanceof Error ? err.message : String(err)}`)
    return serverError('Your calendar can’t be read right now')
  }
}
