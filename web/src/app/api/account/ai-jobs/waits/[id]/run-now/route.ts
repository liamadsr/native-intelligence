import { handleWaitAction, type WaitRouteParams } from '@/lib/ai/jobs/wait-routes'

/**
 * POST /api/account/ai-jobs/waits/[id]/run-now — run a job that waits for
 * one of the person's computers on our models now (coding: a cloud coding
 * run in the project and environment its folder is linked to). 409 when it
 * isn't waiting any more (a double click), when the computer just took it,
 * or when nothing else can run it (src/lib/ai/jobs/waits.ts runWaitNow).
 */
export async function POST(request: Request, ctx: WaitRouteParams) {
  return handleWaitAction(request, ctx, 'run_now')
}
