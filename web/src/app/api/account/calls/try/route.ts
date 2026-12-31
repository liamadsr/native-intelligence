import { after } from 'next/server'
import { requireWorkspaceMember } from '@/lib/api-auth'
import { apiError, badRequest, forbidden, serverError } from '@/lib/api-errors'
import { trackLiveCall } from '@/lib/calls/in-flight'
import { liveApiKey, openBrowserSession } from '@/lib/calls/live-api'
import { runCustomerCall } from '@/lib/customer-calls/bridge'
import { isAdmin } from '@/lib/customer-calls/owner'
import { customerSessionConfig } from '@/lib/customer-calls/session'
import { readCallSetup, sessionOf } from '@/lib/customer-calls/setup'
import { claimCall, openCall, patchCall } from '@/lib/customer-calls/store'
import { cantTry } from '@/lib/customer-calls/voice'
import { businessOwnerUserId } from '@/lib/customers/store'
import { getServiceClient } from '@/lib/supabase/service'

export const dynamic = 'force-dynamic'

const WHY: Record<string, string> = {
  busy: 'Too many calls are going on. Try again in a minute.',
  no_seat: 'Answering calls needs a paid seat.',
  no_minutes: "This month's minutes are used.",
}

/**
 * POST { sdp }: talk to the agent from the browser as a customer would
 * ("Try a call"). The same session, rules and bridge as a real call, marked a
 * test: no contact, no lead, nothing on the calendar, no text.
 */
export async function POST(request: Request): Promise<Response> {
  const auth = await requireWorkspaceMember({ select: 'id, role' })
  if (auth instanceof Response) return auth
  if (!isAdmin(auth.member.role)) return forbidden('Only the workspace owner or an admin can try a call')
  const apiKey = liveApiKey()
  if (!apiKey) return apiError("Calls aren't set up here yet.", { status: 503, code: 'NOT_CONFIGURED' })
  const body = (await request.json().catch(() => null)) as { sdp?: unknown } | null
  if (typeof body?.sdp !== 'string' || !body.sdp.startsWith('v=0') || body.sdp.length > 20_000) return badRequest('No voice connection was offered')
  const db = getServiceClient()
  const { workspaceId } = auth
  let callId: string | null = null
  try {
    const ownerUserId = await businessOwnerUserId(db, workspaceId)
    if (!ownerUserId) return badRequest('This workspace has no owner to answer for')
    const setup = await readCallSetup(db, { workspaceId, ownerUserId })
    const why = await cantTry(db, { settings: setup.settings, workspaceId, ownerUserId, now: Date.now() })
    if (why) return apiError(WHY[why] ?? "That can't start right now.", { status: 409, code: why.toUpperCase() })
    const opened = await openCall(db, { workspaceId, userId: ownerUserId, kind: 'test', callSid: null, phone: null })
    callId = opened.id
    const live = await openBrowserSession(body.sdp, customerSessionConfig(sessionOf(setup)), { apiKey })
    if (!live.ok) {
      console.error(`[calls-try] session refused: ${live.code ?? live.status}`)
      await patchCall(db, opened.id, { state: 'ended', ended_at: new Date().toISOString() })
      return serverError("The call couldn't start. Try again in a minute.")
    }
    const call = await claimCall(db, opened.token, live.sessionId)
    if (!call) throw new Error('the call was gone')
    after(async () => {
      try {
        await trackLiveCall(live.sessionId, 'customer', () => runCustomerCall({ sessionId: live.sessionId, call, setup, apiKey }, { supabase: db }))
      } catch (err) {
        console.error(`[calls-try] bridge failed call=${call.id}: ${err instanceof Error ? err.message : String(err)}`)
        await patchCall(db, call.id, { state: 'ended', ended_at: new Date().toISOString() }).catch(() => false)
      }
    })
    return Response.json({ call_id: call.id, sdp: live.answer })
  } catch (err) {
    console.error('[calls-try] failed:', err instanceof Error ? err.message : err)
    if (callId) await patchCall(db, callId, { state: 'ended', ended_at: new Date().toISOString() }).catch(() => false)
    return serverError("The call couldn't start. Try again in a minute.")
  }
}
