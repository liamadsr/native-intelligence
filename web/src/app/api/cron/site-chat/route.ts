/** GET /api/cron/site-chat: website chats nobody finished, and, once an hour, the websites themselves (src/lib/site-chat/sweep.ts). */
import { NextResponse, type NextRequest } from 'next/server'
import { requireCronSecret } from '@/lib/api-auth'
import { getServiceClient } from '@/lib/admin'
import { lookPass, sweep } from '@/lib/site-chat/sweep'

export const maxDuration = 300

export async function GET(request: NextRequest) {
  const denied = requireCronSecret(request)
  if (denied) return denied
  // Nobody has it: nothing to read, and the tables may not be there yet.
  if (!process.env.SITE_CHAT_WORKSPACES?.trim()) return NextResponse.json({ ok: true, off: true })
  try {
    const db = getServiceClient()
    const swept = await sweep(db)
    const looked = new Date().getUTCMinutes() < 5 ? await lookPass(db) : null
    return NextResponse.json({ ok: true, ...swept, looked })
  } catch (e) {
    return NextResponse.json({ ok: false, error: e instanceof Error ? e.message : String(e) }, { status: 500 })
  }
}
