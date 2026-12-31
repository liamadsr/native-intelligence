/**
 * GET /api/cron/lead-nudge — tell people about leads nobody has answered
 * (src/lib/leads/notify.ts, migration 743): one reminder once a lead has
 * waited past the workspace's time (2 hours unless changed), and the "new
 * lead" notices that came in outside its hours. Each is claimed on the lead's
 * row, so an overlapping run tells nobody twice. It messages the workspace's
 * own people only, never a lead.
 *
 * It also sends the texts about customers' calls held over the quiet hours, and
 * closes calls whose line dropped (src/lib/customer-calls/after.ts).
 */
import { NextResponse, type NextRequest } from 'next/server'
import { requireCronSecret } from '@/lib/api-auth'
import { getServiceClient } from '@/lib/admin'
import { customerCallPass } from '@/lib/customer-calls/after'
import { leadNudgePass } from '@/lib/leads/notify'

export const maxDuration = 60

export async function GET(request: NextRequest) {
  const denied = requireCronSecret(request)
  if (denied) return denied
  try {
    const db = getServiceClient()
    // Calls first: a lead made here is told by their text, not twice.
    const calls = await customerCallPass(db)
    return NextResponse.json({ ok: true, calls, ...(await leadNudgePass(db)) })
  } catch (e) {
    return NextResponse.json({ ok: false, error: e instanceof Error ? e.message : String(e) }, { status: 500 })
  }
}
