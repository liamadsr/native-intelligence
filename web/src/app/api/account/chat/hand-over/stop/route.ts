/**
 * POST /api/account/chat/hand-over/stop { messageId } — the chat's Stop for a
 * message handed to the person's own Claude Code
 * (src/lib/chat/app-message-hand-over.ts stopAppMessageTurn): the session
 * working on it is asked to stop, or a turn not yet taken is ended before it
 * runs. Answers { stopped: 'session' | 'queued' | 'none' }.
 * Auth: ../auth.ts.
 */
import { NextResponse, type NextRequest } from 'next/server'
import { badRequest, serverError } from '@/lib/api-errors'
import { getServiceClient } from '@/lib/admin'
import { isAppMessageId, stopAppMessageTurn } from '@/lib/chat/app-message-hand-over'
import { handOverAuth } from '../auth'

export const dynamic = 'force-dynamic'

export async function POST(request: NextRequest) {
  const claims = await handOverAuth(request)
  if (claims instanceof Response) return claims
  let raw: unknown
  try {
    raw = await request.json()
  } catch {
    return badRequest('invalid JSON body')
  }
  const messageId = (raw && typeof raw === 'object' ? (raw as { messageId?: unknown }).messageId : undefined) ?? null
  if (!isAppMessageId(messageId)) return badRequest('messageId required')
  try {
    return NextResponse.json(await stopAppMessageTurn(getServiceClient(), claims, messageId))
  } catch (err) {
    return serverError(err instanceof Error ? err.message : 'stop failed')
  }
}
