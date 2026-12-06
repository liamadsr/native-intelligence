import { NextResponse } from 'next/server'
import { getServiceClient } from '@/lib/admin'
import { requireUser } from '@/lib/api-auth'
import { apiError, serverError } from '@/lib/api-errors'
import { deviceTokenRefusal } from '@/lib/ai/jobs/route-helpers'
import { readUsagePlan } from '@/lib/ai/jobs/store'
import { removeConnection } from '@/lib/chatgpt/connection'
import { crossSiteRefusal } from '@/lib/security/same-origin'

/**
 * DELETE /api/account/chatgpt-connection — disconnect the signed-in person's
 * ChatGPT plan (Settings › Models › Engines; docs/plans/models-and-jobs.md
 * phase 2). A paid account only: a free account runs on its plan and signs
 * in with it, so it has nothing to disconnect here. Connecting is
 * /auth/chatgpt?connect=1 (the same consent and token handling as the
 * sign-in). Jobs set to the plan run Auto, on our models, once it's gone.
 */
export async function DELETE(request: Request) {
  const crossSite = crossSiteRefusal(request)
  if (crossSite) return crossSite
  const refused = deviceTokenRefusal(request)
  if (refused) return refused
  const auth = await requireUser()
  if (auth instanceof Response) return auth
  const service = getServiceClient()
  const plan = await readUsagePlan(service, auth.user.id)
  if (plan !== 'paid') {
    return apiError('Only a paid account can disconnect its ChatGPT plan here.', { status: 403, code: 'PLAN_REQUIRED' })
  }
  try {
    const removed = await removeConnection(service, auth.user.id)
    return NextResponse.json({ removed })
  } catch (err) {
    return serverError('Could not disconnect your ChatGPT plan', err instanceof Error ? err.message : String(err))
  }
}
