import { NextResponse } from 'next/server'
import { conflict, serverError } from '@/lib/api-errors'
import { requireConnection } from '@/lib/website-booking/api'
import { practiceBooking } from '@/lib/website-booking/setup'

export const maxDuration = 90

/** The practice booking, start to finish. It emails nobody and comes off the calendar again. */
export async function POST(): Promise<Response> {
  const found = await requireConnection()
  if (found instanceof Response) return found
  if (found.connection.enabled) return conflict('It is on already')
  try {
    return NextResponse.json({ practice: await practiceBooking(found.db, found.connection) })
  } catch (err) {
    console.error(`[website-booking] practice failed: ${err instanceof Error ? err.message : String(err)}`)
    return serverError('Something went wrong. Try again in a minute')
  }
}
