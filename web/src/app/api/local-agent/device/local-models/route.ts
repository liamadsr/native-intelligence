/**
 * POST /api/local-agent/device/local-models — the computer's answer to a
 * local-model change Settings asked for (models-and-jobs phase 2, migration
 * 731). The relay posts it after `local_models_request_change`: the person's
 * yes or no in the native confirm on that computer, or why it couldn't ask.
 *
 * Body: { deviceId, requestId, outcome: 'confirmed' | 'declined' | 'failed', message? }.
 * Only a request handed to this person's computer is answered.
 */
import { NextResponse } from 'next/server'
import { badRequest } from '@/lib/api-errors'
import { getServiceClient } from '@/lib/supabase/service'
import { answerLocalModelRequest } from '@/lib/local-agent/local-models'
import { errorResponse, readJsonBody, requireLocalAgentUser } from '@/lib/local-agent/http'
import { crossSiteRefusal } from '@/lib/security/same-origin'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export async function POST(request: Request) {
  const crossSite = crossSiteRefusal(request)
  if (crossSite) return crossSite
  const auth = await requireLocalAgentUser(request)
  if (auth instanceof Response) return auth
  const body = await readJsonBody(request)
  if (body instanceof Response) return body
  const b = (body ?? {}) as Record<string, unknown>
  if (typeof b.deviceId !== 'string' || !UUID.test(b.deviceId)) return badRequest('deviceId must be a uuid')
  if (typeof b.requestId !== 'string' || !UUID.test(b.requestId)) return badRequest('requestId must be a uuid')
  if (b.outcome !== 'confirmed' && b.outcome !== 'declined' && b.outcome !== 'failed') return badRequest('outcome must be confirmed, declined or failed')
  const message = typeof b.message === 'string' ? b.message : null
  try {
    await answerLocalModelRequest(getServiceClient(), auth.user.id, b.deviceId, b.requestId, b.outcome, message)
    return NextResponse.json({ ok: true })
  } catch (err) {
    return errorResponse(err, 'local model answer')
  }
}
