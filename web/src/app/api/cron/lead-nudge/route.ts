/**
 * GET /api/cron/lead-nudge — tell people about leads nobody has answered
 * (src/lib/leads/notify.ts, migration 743): one reminder once a lead has
 * waited past the workspace's time (2 hours unless changed), and the "new
 * lead" notices that came in outside its hours. Each is claimed on the lead's
 * row, so an overlapping run tells nobody twice. It messages the workspace's
 * own people only, never a lead.
 */
import { NextResponse, type NextRequest } from 'next/server'
import { requireCronSecret } from '@/lib/api-auth'
import { getServiceClient } from '@/lib/admin'
import { leadNudgePass } from '@/lib/leads/notify'

export const maxDuration = 60

export async function GET(request: NextRequest) {
  const denied = requireCronSecret(request)
  if (denied) return denied
  try {
    return NextResponse.json({ ok: true, ...(await leadNudgePass(getServiceClient())) })
  } catch (e) {
    return NextResponse.json({ ok: false, error: e instanceof Error ? e.message : String(e) }, { status: 500 })
  }
}
