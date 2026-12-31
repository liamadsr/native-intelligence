import { NextResponse } from 'next/server'
import { getServiceClient } from '@/lib/admin'
import { requireUser } from '@/lib/api-auth'
import { badRequest } from '@/lib/api-errors'
import { deviceTokenRefusal } from '@/lib/ai/jobs/route-helpers'
import { parseBackgroundAgentChange, parseLocalModelChange, parseServerForJobs, requestBackgroundAgent, requestLocalModelChange } from '@/lib/local-agent/local-models'
import { errorResponse } from '@/lib/local-agent/http'
import { crossSiteRefusal } from '@/lib/security/same-origin'

/**
 * POST /api/account/local-models `{ deviceId, server, model }` — ASK one of
 * the person's computers to change the local model its agent runs on
 * (src/lib/local-agent/local-models.ts). Nothing changes here: the computer
 * shows a native confirm naming the server's address and the model, and only
 * the person's yes there writes. Answers the request (`pending`); follow it
 * at /api/account/local-models/<id>.
 *
 * `{ deviceId, backgroundAgent: { worker, allow } }` (phase 5) asks the
 * computer instead to allow (or stop) one coding agent running background
 * jobs there: Claude Code, Codex or GitHub Copilot (any other: 409
 * AGENT_NOT_ALLOWED, with the sentence why), on a computer whose app says
 * `backgroundJobs` (else 409 APP_TOO_OLD) and, for a yes for Codex or GitHub
 * Copilot, is recent enough to start it restricted (else 409 APP_TOO_OLD). The same: only the person's yes there counts.
 *
 * `{ deviceId, serverForJobs: { server, jobs } }` asks the computer to let
 * jobs use one model server's models (`jobs: true`: its confirm) or to stop
 * (`false`: no confirm), on a computer whose app says `localModelPerJob`
 * (else 409 APP_TOO_OLD).
 */
export async function POST(request: Request) {
  const crossSite = crossSiteRefusal(request)
  if (crossSite) return crossSite
  const refused = deviceTokenRefusal(request)
  if (refused) return refused
  const auth = await requireUser()
  if (auth instanceof Response) return auth
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null
  if (!body || typeof body.deviceId !== 'string') return badRequest('deviceId is required.')
  try {
    if (body.backgroundAgent !== undefined) {
      const change = parseBackgroundAgentChange(body.backgroundAgent)
      const view = await requestBackgroundAgent(getServiceClient(), auth.user.id, body.deviceId, change)
      return NextResponse.json({ request: view })
    }
    const change = body.serverForJobs !== undefined ? parseServerForJobs(body.serverForJobs) : parseLocalModelChange(body)
    const view = await requestLocalModelChange(getServiceClient(), auth.user.id, body.deviceId, change)
    return NextResponse.json({ request: view })
  } catch (err) {
    return errorResponse(err, 'local model request')
  }
}
