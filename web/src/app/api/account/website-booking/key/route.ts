import { NextResponse } from 'next/server'
import { serverError } from '@/lib/api-errors'
import { appUrl } from '@/lib/app-url'
import { requireConnection } from '@/lib/website-booking/api'
import { renewKey, setupSteps } from '@/lib/website-booking/setup'

/** A new key and signing secret, in this answer only. The old ones stop at once. */
export async function POST(): Promise<Response> {
  const found = await requireConnection()
  if (found instanceof Response) return found
  try {
    return NextResponse.json({ ...(await renewKey(found.db, found.connection)), steps: setupSteps(found.connection.host, appUrl()) }, { headers: { 'Cache-Control': 'no-store' } })
  } catch (err) {
    console.error(`[website-booking] new key failed: ${err instanceof Error ? err.message : String(err)}`)
    return serverError('Something went wrong. Try again in a minute')
  }
}
