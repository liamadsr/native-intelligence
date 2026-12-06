import { handleWaitAction, type WaitRouteParams } from '@/lib/ai/jobs/wait-routes'

/**
 * POST /api/account/ai-jobs/waits/[id]/cancel — stop waiting: the job that
 * waits for one of the person's computers ends. 409 when it isn't waiting any
 * more (a double click) or the computer just took it (src/lib/ai/jobs/waits.ts
 * cancelWait).
 */
export async function POST(request: Request, ctx: WaitRouteParams) {
  return handleWaitAction(request, ctx, 'cancel')
}
