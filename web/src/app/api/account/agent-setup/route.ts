import { NextResponse } from 'next/server'
import { getServiceClient } from '@/lib/admin'
import { requireWorkspace } from '@/lib/api-auth'
import { apiError, badRequest, serverError } from '@/lib/api-errors'
import { deviceTokenRefusal } from '@/lib/ai/jobs/route-helpers'
import { crossSiteRefusal } from '@/lib/security/same-origin'
import { emailSetupLink, readAgentSetup, retryHeldMessage, setUpAgentJobs } from '@/lib/agent-setup/server'

/**
 * A free account's agent (src/lib/agent-setup): GET where its setup stands
 * and whether a message waits for the Mac. POST `{ action }`:
 *   - `finish` with `deviceId`: the Mac said yes, so set every job to it;
 *   - `retry`: try the waiting message again now;
 *   - `email_link`: send the person the link to open on their Mac.
 * Asking the Mac itself is /api/account/local-models, as in Settings.
 */
export const dynamic = 'force-dynamic'

/** One link a minute for each person: a double press sends one. Per server process. */
const LINK_EVERY_MS = 60_000
const lastLink = new Map<string, number>()

export async function GET(request: Request) {
  const refused = deviceTokenRefusal(request)
  if (refused) return refused
  const auth = await requireWorkspace()
  if (auth instanceof Response) return auth
  try {
    return NextResponse.json(await readAgentSetup(getServiceClient(), auth.user, auth.workspaceId))
  } catch (err) {
    return serverError('Could not read your agent’s setup', err instanceof Error ? err.message : String(err))
  }
}

export async function POST(request: Request) {
  const refused = crossSiteRefusal(request) ?? deviceTokenRefusal(request)
  if (refused) return refused
  const auth = await requireWorkspace()
  if (auth instanceof Response) return auth
  const { user, workspaceId } = auth
  const body = (await request.json().catch(() => null)) as { action?: unknown; deviceId?: unknown } | null
  try {
    switch (body?.action) {
      case 'finish': {
        if (typeof body.deviceId !== 'string') return badRequest('deviceId is required.')
        const done = await setUpAgentJobs(getServiceClient(), user.id, body.deviceId)
        if (!done.ok) return apiError(done.message, { status: done.status, code: done.code })
        // A message sent before the setup was done is answered now. The setup stands either way: Try again is still there.
        await retryHeldMessage(getServiceClient(), user.id, workspaceId).catch((err) => console.warn('[agent-setup] waiting message not asked for again:', err instanceof Error ? err.message : err))
        return NextResponse.json({ ok: true })
      }
      case 'retry':
        return NextResponse.json({ ok: true, asked: await retryHeldMessage(getServiceClient(), user.id, workspaceId) })
      case 'email_link': {
        if (!user.email) return badRequest('Your account has no email address.')
        const now = Date.now()
        if (now - (lastLink.get(user.id) ?? 0) < LINK_EVERY_MS) return NextResponse.json({ ok: true })
        for (const [id, at] of lastLink) if (now - at >= LINK_EVERY_MS) lastLink.delete(id)
        lastLink.set(user.id, now)
        if (await emailSetupLink(user.email)) return NextResponse.json({ ok: true })
        lastLink.delete(user.id)
        return apiError('We couldn’t send the email. Try again.', { status: 502, code: 'EMAIL_FAILED' })
      }
      default:
        return badRequest('Unknown action.')
    }
  } catch (err) {
    return serverError('That didn’t work. Try again.', err instanceof Error ? err.message : String(err))
  }
}
