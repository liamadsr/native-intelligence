/**
 * POST /api/cron/customer-sites/fill: puts every website on a host, from our
 * own database (src/lib/sites/move.ts). For moving to another host, and for a
 * host that lost its files. Not on a schedule: deploy/sites/fill.sh calls it.
 *
 * Body: { to: 'second' | 'current', after?: string }. The host is always one
 * from this app's own settings, never an address in the request.
 */
import { NextResponse, type NextRequest } from 'next/server'
import { z } from 'zod'
import { requireCronSecret } from '@/lib/api-auth'
import { getServiceClient } from '@/lib/admin'
import { hostingReady, hostOf } from '@/lib/sites/hosting'
import { fillHost } from '@/lib/sites/move'

export const maxDuration = 300
/** One answer stays well inside every timeout on the way; the script asks for the rest. */
const STRETCH_MS = 90_000

const Body = z.object({ to: z.enum(['second', 'current']), after: z.string().uuid().nullish() })

export async function POST(request: NextRequest) {
  const denied = requireCronSecret(request)
  if (denied) return denied
  const body = Body.safeParse(await request.json().catch(() => null))
  if (!body.success) return NextResponse.json({ ok: false, error: 'Say which host: "second" or "current".' }, { status: 400 })
  if (!hostingReady()) return NextResponse.json({ ok: false, error: 'Websites aren’t set up on this server yet.' }, { status: 409 })
  try {
    const host = hostOf(body.data.to)
    if (!host) return NextResponse.json({ ok: false, error: 'SITES_SECOND_HOST_URL is not set.' }, { status: 409 })
    const filled = await fillHost(getServiceClient(), host, { after: body.data.after, until: Date.now() + STRETCH_MS })
    const waiting = async (which: 'current' | 'second') => hostOf(which)?.waiting().catch(() => null) ?? null
    return NextResponse.json({ ok: true, ...filled, waiting: { current: await waiting('current'), second: await waiting('second') } })
  } catch (e) {
    console.error('[sites] host not filled:', e instanceof Error ? e.message : e)
    return NextResponse.json({ ok: false, error: 'failed' }, { status: 500 })
  }
}
