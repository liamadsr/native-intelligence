import { NextResponse } from 'next/server'
import { serverError } from '@/lib/api-errors'
import { askForSync } from '@/lib/website-booking/hears'
import { requireConnection } from '@/lib/website-booking/api'

/** "Try again": one pass over the connection now, in its queue, so it never runs beside another. */
export async function POST(): Promise<Response> {
  const found = await requireConnection()
  if (found instanceof Response) return found
  try {
    await askForSync(found.connection.id)
    return NextResponse.json({ ok: true })
  } catch {
    return serverError('Something went wrong. Try again in a minute')
  }
}
