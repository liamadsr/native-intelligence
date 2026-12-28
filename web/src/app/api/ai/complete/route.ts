import { surfaceModel } from '@/lib/ai/model-defaults'
import { getCurrentWorkspaceId } from '@/lib/workspace'
import { authenticateUser } from '@/lib/ai/auth'
import { usageOnPlan } from '@/lib/chatgpt/plan-route'
import { ownAgentUtilityResponse, routeModelTimeoutMs, streamUtilityResponse } from '@/lib/eve/utility/stream-route'
import { badRequest } from '@/lib/api-errors'
import { getServiceClient } from '@/lib/supabase/service'
import { UTILITY_KIND_SPECS, resolveUtilityRoute } from '@/lib/eve/utility/spec'

export const maxDuration = 120

/** The budget of a streamed answer on our models, from the request's start. */
const STREAMED_BUDGET_MS = 60_000
/**
 * On the person's own coding agent, which has to start first: half of it is
 * the agent's, and the rest keeps our models' usual time when it isn't done.
 */
const OWN_AGENT_BUDGET_MS = 90_000

export async function POST(req: Request) {
  // The eve session's timer starts only after the pre-work below; its budget
  // is measured from here so a streamed answer ends within STREAMED_BUDGET_MS.
  const routeStartedAt = Date.now()
  try {
    const { user } = await authenticateUser(req)
    // Opted in to the ChatGPT free tier: a free user's completion runs on their plan.
    const chatgptPlan = await usageOnPlan(user.id)

    const body = (await req.json()) as { context?: unknown } | null
    const context = body?.context

    // A non-empty STRING only. The value becomes the eve task message, which
    // also accepts UserContent — an array of file parts from a browser body
    // would otherwise reach the utility agent as a multimodal message (and
    // provision its sandbox to stage the bytes). Only server-built messages
    // (reference ingest) may carry file parts.
    if (typeof context !== 'string' || context.length === 0) {
      return badRequest('context is required')
    }

    // Streams from the eve utility agent, on the drafting surface's fixed
    // model (SURFACE_MODELS: nobody picks a model). The workspace rides the
    // token (tenancy for the run), when the request resolves one.
    const workspaceId = await getCurrentWorkspaceId()
    const model = surfaceModel('drafting')

    // The person set drafts to their own Claude Code, Codex or Copilot, and
    // their computer can take it now: it writes this too, whole. Every other
    // setting keeps the fast streamed answer below.
    if (!chatgptPlan) {
      const route = await resolveUtilityRoute('note_continuation', getServiceClient(), workspaceId, user.id)
      if (route.ownAgent) {
        return await ownAgentUtilityResponse({ userId: user.id, feature: 'ai_complete', prompt: context, kind: 'note_continuation', workspaceId, timeoutMs: OWN_AGENT_BUDGET_MS, signal: req.signal })
      }
    }

    // `await`, so a session that cannot start lands in the catch below.
    return await streamUtilityResponse({
      userId: user.id,
      chatgptPlan,
      feature: 'ai_complete',
      model,
      prompt: context,
      kind: 'note_continuation',
      workspaceId,
      timeoutMs: routeModelTimeoutMs(
        UTILITY_KIND_SPECS.note_continuation.timeoutMs,
        routeStartedAt,
        STREAMED_BUDGET_MS,
      ),
    })
  } catch (error) {
    if (error instanceof Response) return error

    console.error('AI complete error:', error)
    return new Response(
      JSON.stringify({ error: 'Completion failed' }),
      { status: 500, headers: { 'Content-Type': 'application/json' } },
    )
  }
}
