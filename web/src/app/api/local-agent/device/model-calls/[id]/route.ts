/**
 * POST /api/local-agent/device/model-calls/<id> — the computer's side of a
 * server job's model call (docs/plans/models-and-jobs.md phase 4, migration
 * 733). The relay, told by its pending poll (or the doorbell) that a call
 * waits:
 *   { deviceId, action: 'claim' }            → { request } (the cleaned chat request), or 409;
 *   { deviceId, action: 'answer', reply }    → the model's answer, as it gave it (≤ 1 MiB);
 *   { deviceId, action: 'fail', reason }     → why the computer couldn't run it.
 * Only a call queued for this person's computer, by this person's job, is
 * claimed or answered. The app checks the answer before any of it is used
 * (local-model-wire.ts checkChatReply): it is untrusted.
 */
import { NextResponse } from 'next/server'
import { badRequest, conflict } from '@/lib/api-errors'
import { getServiceClient } from '@/lib/supabase/service'
import { errorResponse, requireLocalAgentUser } from '@/lib/local-agent/http'
import { answerLocalCall, claimLocalCall } from '@/lib/local-agent/local-model-calls'
import { MAX_LOCAL_REPLY_BYTES } from '@/lib/local-agent/local-model-wire'
import { crossSiteRefusal } from '@/lib/security/same-origin'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export async function POST(request: Request, ctx: { params: Promise<{ id: string }> }) {
  const crossSite = crossSiteRefusal(request)
  if (crossSite) return crossSite
  const auth = await requireLocalAgentUser(request)
  if (auth instanceof Response) return auth
  const { id } = await ctx.params
  if (!UUID.test(id)) return badRequest('call id must be a uuid')
  const raw = await request.text().catch(() => null)
  if (raw === null) return badRequest('Invalid body')
  // The answer is capped where it is stored (733); a bigger one is refused here, whole.
  if (Buffer.byteLength(raw, 'utf8') > MAX_LOCAL_REPLY_BYTES + 4_096) {
    return NextResponse.json({ error: 'The answer is too large.', code: 'REPLY_TOO_LARGE' }, { status: 413 })
  }
  let b: Record<string, unknown>
  try {
    const parsed = JSON.parse(raw) as unknown
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return badRequest('Expected a JSON object')
    b = parsed as Record<string, unknown>
  } catch {
    return badRequest('Invalid JSON')
  }
  if (typeof b.deviceId !== 'string' || !UUID.test(b.deviceId)) return badRequest('deviceId must be a uuid')
  const svc = getServiceClient()
  try {
    if (b.action === 'claim') {
      const claimed = await claimLocalCall(svc, auth.user.id, b.deviceId, id)
      if (!claimed) return conflict('This call is not waiting for this computer.', undefined, 'NOT_PENDING')
      return NextResponse.json({ request: claimed.request })
    }
    if (b.action === 'answer') {
      if (!b.reply || typeof b.reply !== 'object' || Array.isArray(b.reply)) return badRequest('reply must be an object')
      const ok = await answerLocalCall(svc, auth.user.id, b.deviceId, id, { reply: b.reply })
      return ok ? NextResponse.json({ ok: true }) : conflict('This call is not this computer’s to answer.', undefined, 'NOT_CLAIMED')
    }
    if (b.action === 'fail') {
      const reason = typeof b.reason === 'string' && b.reason.trim() ? b.reason.trim() : 'Your computer couldn’t run the model.'
      const ok = await answerLocalCall(svc, auth.user.id, b.deviceId, id, { reason })
      return ok ? NextResponse.json({ ok: true }) : conflict('This call is not this computer’s to answer.', undefined, 'NOT_CLAIMED')
    }
    return badRequest('action must be claim, answer or fail')
  } catch (err) {
    return errorResponse(err, 'local model call')
  }
}
