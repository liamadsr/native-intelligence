import { NextResponse } from 'next/server'
import { apiError, serverError } from '@/lib/api-errors'
import { requireConnection } from '@/lib/website-booking/api'
import { readWebsitePage } from '@/lib/website-booking/page'
import { comingBookings, turnOff, turnOn } from '@/lib/website-booking/setup'

export const maxDuration = 120

const failed = (what: string, err: unknown) => {
  console.error(`[website-booking] ${what} failed: ${err instanceof Error ? err.message : String(err)}`)
  return serverError('Something went wrong. Try again in a minute')
}

/** What the website already has booked, before it is turned on. Changes nothing. */
export async function GET(): Promise<Response> {
  const found = await requireConnection()
  if (found instanceof Response) return found
  try {
    const { ok, ...rest } = await comingBookings(found.db, found.connection)
    return ok ? NextResponse.json(rest) : apiError((rest as { error: string }).error, { status: (rest as { status: number }).status })
  } catch (err) {
    return failed('coming bookings', err)
  }
}

/** Turns it on: those bookings go onto the calendar first. */
export async function POST(): Promise<Response> {
  const found = await requireConnection()
  if (found instanceof Response) return found
  try {
    const on = await turnOn(found.db, found.connection)
    if (!on.ok) return apiError(on.error, { status: on.status })
    return NextResponse.json({ copied: on.copied, page: await readWebsitePage(found.db, { workspaceId: found.workspaceId, canEdit: true, viewer: found.viewer }) })
  } catch (err) {
    return failed('turning on', err)
  }
}

/** Turns it off: the website goes back to its own list of times. */
export async function DELETE(): Promise<Response> {
  const found = await requireConnection()
  if (found instanceof Response) return found
  try {
    await turnOff(found.db, found.connection, false)
    return NextResponse.json({ page: await readWebsitePage(found.db, { workspaceId: found.workspaceId, canEdit: true, viewer: found.viewer }) })
  } catch (err) {
    return failed('turning off', err)
  }
}
