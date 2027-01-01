import { NextResponse, type NextRequest } from 'next/server'
import { isTimeZone } from '@/lib/time-offers/display'
import { requireWidgetKey, widgetFailure } from '@/lib/widget/request'
import { readWidgetSnapshot } from '@/lib/widget/snapshot'

/**
 * GET /api/widget?tz=America/New_York with the widget's key: everything the
 * iPhone widget shows (src/lib/widget/snapshot.ts). A zone we don't know
 * falls back to the person's own, then UTC.
 */
export async function GET(request: NextRequest) {
  const auth = await requireWidgetKey(request)
  if (auth instanceof Response) return auth
  const asked = request.nextUrl.searchParams.get('tz')
  const timeZone = [asked, auth.caller.timeZone].find(isTimeZone) ?? 'UTC'
  try {
    return NextResponse.json(await readWidgetSnapshot(auth.svc, auth.caller, { timeZone }), { headers: { 'Cache-Control': 'no-store' } })
  } catch (err) {
    return widgetFailure('read', err)
  }
}
