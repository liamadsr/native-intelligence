/** GET /api/cron/site-chat: website chats nobody finished, and, once an hour, the websites themselves (src/lib/site-chat/sweep.ts). */
import { NextResponse, type NextRequest } from 'next/server'
import { requireCronSecret } from '@/lib/api-auth'
import { getServiceClient } from '@/lib/admin'
import { sitesWhere } from '@/lib/site-chat/store'
import { lookPass, sweep } from '@/lib/site-chat/sweep'
import { visitsPass } from '@/lib/site-visits/sweep'

export const maxDuration = 300

export async function GET(request: NextRequest) {
  const denied = requireCronSecret(request)
  if (denied) return denied
  // Nobody has it: nothing to read, and the tables may not be there yet.
  if (!process.env.SITE_CHAT_WORKSPACES?.trim()) return NextResponse.json({ ok: true, off: true })
  try {
    const db = getServiceClient()
    const swept = await sweep(db)
    const hourly = new Date().getUTCMinutes() < 5
    const looked = hourly ? await lookPass(db) : null
    // Their visitors too, where they are counted (src/lib/site-visits/sweep.ts).
    const visits = process.env.SITE_VISITS_WORKSPACES?.trim() ? await visitsPass(db, [...(await sitesWhere(db, 'on')), ...(await sitesWhere(db, 'off')), ...(await sitesWhere(db, 'setup'))], { hourly }) : null
    return NextResponse.json({ ok: true, ...swept, looked, visits })
  } catch (e) {
    return NextResponse.json({ ok: false, error: e instanceof Error ? e.message : String(e) }, { status: 500 })
  }
}
