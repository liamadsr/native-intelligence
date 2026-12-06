/**
 * GET /api/internal/local-model/v1/ready
 *
 * INTERNAL-ONLY. Asked by the work agent before each step of a run on the
 * person's computer's model (agents/work-agent/lib/local-model.ts
 * localAwareModelEvents): where the step runs (src/lib/ai/jobs/local-route.ts
 * localStepReadiness). `{ where: 'local' | 'ours' }` or `{ where: 'refused',
 * reason }`. Auth: the work agent's secret and run token, for a run
 * dispatched to a computer (local-model-caller.ts); a run that has already
 * fallen back has no computer and gets `ours`.
 */
import { getServiceClient } from '@/lib/admin'
import { resolveJob } from '@/lib/ai/jobs/resolve'
import { localStepReadiness } from '@/lib/ai/jobs/local-route'
import { localModelCallerFrom } from '@/lib/local-agent/local-model-caller'
import { AGENT_RUN_SECRET_HEADER } from '@/lib/agent-run/agent-run-token'

export const dynamic = 'force-dynamic'

export async function GET(request: Request) {
  if (!request.headers.has(AGENT_RUN_SECRET_HEADER)) return Response.json({ error: 'unauthorized' }, { status: 401 })
  const caller = await localModelCallerFrom(request)
  if (!caller || caller.subject.kind !== 'agent_run') return Response.json({ where: 'ours' })
  const svc = getServiceClient()
  const resolved = await resolveJob(caller.jobKey, { userId: caller.userId, supabase: svc })
  const readiness = await localStepReadiness(svc, {
    userId: caller.userId,
    agentRunId: caller.subject.id,
    deviceId: caller.deviceId,
    jobKey: caller.jobKey,
    resolved,
  })
  return Response.json(readiness)
}
