/**
 * The two POST routes of "Waiting for a computer" (the Models page's
 * Activity tab): /api/account/ai-jobs/waits/[id]/run-now and /cancel. Server
 * only. Each is one conditional claim of the wait (waits.ts), so a double
 * click or the computer coming back at that moment answers 409, never runs
 * twice.
 */
import { NextResponse } from 'next/server'
import { getServiceClient } from '@/lib/admin'
import { requireUser } from '@/lib/api-auth'
import { apiError, badRequest, serverError } from '@/lib/api-errors'
import { crossSiteRefusal } from '@/lib/security/same-origin'
import { deviceTokenRefusal } from './route-helpers'
import { cancelWait, runWaitNow, type WaitActionResult } from './waits'

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export type WaitRouteParams = { params: Promise<{ id: string }> }

/** What a wait route answers: `{ ok, status, agentRunId? }`, or the shared error body with a code. */
export interface AiJobWaitActionResponse {
  ok: true
  status: string
  agentRunId?: string | null
}

export async function handleWaitAction(request: Request, { params }: WaitRouteParams, action: 'run_now' | 'cancel'): Promise<Response> {
  const crossSite = crossSiteRefusal(request)
  if (crossSite) return crossSite
  const refused = deviceTokenRefusal(request)
  if (refused) return refused
  const auth = await requireUser()
  if (auth instanceof Response) return auth
  const { id } = await params
  if (!UUID_RE.test(id)) return badRequest('That is not a wait.')
  let out: WaitActionResult & { agentRunId?: string | null }
  try {
    const svc = getServiceClient()
    out = action === 'cancel' ? await cancelWait(svc, { userId: auth.user.id, waitId: id }) : await runWaitNow(svc, { userId: auth.user.id, waitId: id })
  } catch (err) {
    return serverError(action === 'cancel' ? 'Could not cancel it' : 'Could not run it now', err instanceof Error ? err.message : String(err))
  }
  if (!out.ok) return apiError(out.message, { status: out.status, code: out.code })
  const body: AiJobWaitActionResponse = { ok: true, status: out.wait.status, ...(action === 'run_now' ? { agentRunId: out.agentRunId ?? null } : {}) }
  return NextResponse.json(body)
}
