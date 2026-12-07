/**
 * GET /api/internal/local-model/v1/ready
 *
 * INTERNAL-ONLY. Asked before each step on the person's computer's model:
 * where the step runs.
 *   - The work agent (agents/work-agent/lib/local-model.ts
 *     localAwareModelEvents), for a run dispatched to a computer
 *     (src/lib/ai/jobs/local-route.ts localStepReadiness): `{ where: 'local'
 *     | 'ours' }` or `{ where: 'refused', reason }`; a run that has already
 *     fallen back has no computer and gets `ours`.
 *   - The chat agent (agents/chat-agent/lib/chat-model.ts), for a
 *     conversation turn: the setting and the computer are read again
 *     (local-model-caller.ts chatCaller), and the answer is `local` when the
 *     computer is ready, else `ours`. Never refused: a turn already under
 *     way is answered rather than dropped (decideConversationLocal).
 *   - The live agent (agents/live-agent/agent.ts), for a meeting's turn
 *     signed to a computer: `local` when it is ready, else `ours`, the same
 *     way.
 * Auth: the agent's own secret and run token (local-model-caller.ts).
 */
import { getServiceClient } from '@/lib/admin'
import { resolveJob } from '@/lib/ai/jobs/resolve'
import { localStepReadiness } from '@/lib/ai/jobs/local-route'
import { localModelCallerFrom } from '@/lib/local-agent/local-model-caller'
import { deviceReady, readDeviceModel } from '@/lib/local-agent/local-model-calls'
import { AGENT_RUN_SECRET_HEADER } from '@/lib/agent-run/agent-run-token'
import { CHAT_RUN_SECRET_HEADER } from '@/lib/chat/chat-run-token'
import { LIVE_AGENT_SECRET_HEADER } from '@/lib/live-agent/live-agent-run-token'

export const dynamic = 'force-dynamic'

export async function GET(request: Request) {
  if (!request.headers.has(AGENT_RUN_SECRET_HEADER) && !request.headers.has(CHAT_RUN_SECRET_HEADER) && !request.headers.has(LIVE_AGENT_SECRET_HEADER)) {
    return Response.json({ error: 'unauthorized' }, { status: 401 })
  }
  const caller = await localModelCallerFrom(request)
  if (!caller) return Response.json({ where: 'ours' })
  const svc = getServiceClient()
  if (caller.family === 'chat' || caller.family === 'live') {
    // The job's own model, as the completions route reads it: a computer with
    // no model of its own picked is still ready for a job that names one.
    const resolved = await resolveJob(caller.jobKey, { userId: caller.userId, supabase: svc }).catch(() => null)
    const own = resolved?.engine === 'local' && resolved.deviceId === caller.deviceId ? (resolved.localModel ?? null) : null
    const device = await readDeviceModel(svc, caller.userId, caller.deviceId, Date.now(), own).catch(() => null)
    // A meeting's turn has no grace of its own: once Meetings is moved off this computer, its next step is ours.
    if (caller.family === 'live' && !(resolved?.engine === 'local' && resolved.deviceId === caller.deviceId)) return Response.json({ where: 'ours' })
    return Response.json({ where: deviceReady(device) ? 'local' : 'ours' })
  }
  if (caller.subject.kind !== 'agent_run') return Response.json({ where: 'ours' })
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
