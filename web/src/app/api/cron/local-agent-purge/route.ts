import { NextResponse, type NextRequest } from 'next/server'
import { getServiceClient } from '@/lib/admin'
import { requireCronSecret } from '@/lib/api-auth'
import { purgeOldEvents } from '@/lib/local-agent/retention'
import { purgeOwnAgentTasks } from '@/lib/local-agent/own-agent-task'
import { reapStaleSessions } from '@/lib/local-agent/store'

export const maxDuration = 60

/**
 * GET /api/cron/local-agent-purge — daily: a local agent's transcript goes 30
 * days after the job's last activity (docs/plans/local-agents.md §6). The
 * rule, its bounds and what it never touches are in
 * src/lib/local-agent/retention.ts. First, the jobs left idle past their
 * time are reaped (store.ts reapStaleSessions), so a question nobody
 * answered stops reading as waiting on the person. Last, the short tasks handed
 * to a coding agent (own_agent_task, 741) go after a day.
 *
 * Schedule: daily from the server's cron at 03:40 UTC (vercel.json), GET with
 * `Authorization: Bearer ${CRON_SECRET}`.
 */
export async function GET(request: NextRequest) {
  const denied = requireCronSecret(request)
  if (denied) return denied

  const svc = getServiceClient()
  const stale = await reapStaleSessions(svc)
  console.info(`[local-agent-purge] reaped=${stale.reaped} ok=${stale.ok}`)
  const r = await purgeOldEvents(svc)
  console.info(
    `[local-agent-purge] deleted=${r.eventsDeleted} sessions=${r.sessionsPurged} kept=${r.sessionsKept} truncated=${r.truncated} ok=${r.ok}`,
  )
  const tasks = await purgeOwnAgentTasks(svc)
  console.info(`[local-agent-purge] tasks=${tasks.deleted} ok=${tasks.ok}`)
  const ok = r.ok && tasks.ok
  return NextResponse.json({ ...r, ok, tasksDeleted: tasks.deleted }, { status: ok ? 200 : 500 })
}
