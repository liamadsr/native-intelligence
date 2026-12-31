/**
 * GET /api/cron/website-forms: entries whose reading was lost are read, and,
 * once an hour, forms that went quiet are looked at (src/lib/website-forms).
 */
import { NextResponse, type NextRequest } from 'next/server'
import { requireCronSecret } from '@/lib/api-auth'
import { getServiceClient } from '@/lib/admin'
import { quietPass } from '@/lib/website-forms/quiet'
import { readLeftovers } from '@/lib/website-forms/read'

export const maxDuration = 300

export async function GET(request: NextRequest) {
  const denied = requireCronSecret(request)
  if (denied) return denied
  try {
    const db = getServiceClient()
    const hourly = new Date().getUTCMinutes() < 5
    const read = await readLeftovers(db)
    const quiet = hourly ? await quietPass(db) : null
    return NextResponse.json({ ok: true, read, quiet })
  } catch (e) {
    return NextResponse.json({ ok: false, error: e instanceof Error ? e.message : String(e) }, { status: 500 })
  }
}
