/**
 * The person's message typed in the app's chat, handed to their own Claude
 * Code as a home turn (src/lib/chat/app-message-hand-over.ts). The chat
 * calls it in place of an eve turn when its mint said `handOver`.
 *
 *   POST { messageId, parts, ctx? }  → writes the message into the home thread (as
 *     the chat's own write would, marked handed over) and asks for the turn.
 *     Idempotent on messageId. 409 NOT_MAIN_AGENT for any conversation but
 *     the person's home thread, 409 NOT_OWN_AGENT when the job isn't set to
 *     Claude Code, Codex or GitHub Copilot, 400 NOT_TEXT / EMPTY for a message that can't be handed over, 409
 *     APP_MESSAGE_TURNS_OFF before migration 735 (src/lib/chat/app-message-ready.ts).
 *   GET ?messageId=  → { state }: queued, working, answered, quiet, or failed
 *     (with its error). The chat polls it while it waits.
 *
 * Auth: ./auth.ts (a signed-in person and their own chat's run token).
 */
import { NextResponse, type NextRequest } from 'next/server'
import { apiError, badRequest, serverError } from '@/lib/api-errors'
import { getServiceClient } from '@/lib/admin'
import { appMessageTurnStatus, handOverAppMessage, isAppMessageId, type HandOverRefusal } from '@/lib/chat/app-message-hand-over'
import { handOverAuth } from './auth'

export const dynamic = 'force-dynamic'

const REFUSAL: Record<HandOverRefusal, { status: number; code: string; message: string }> = {
  not_main_agent: { status: 409, code: 'NOT_MAIN_AGENT', message: 'Only your own chat with your agent is handed to your coding agent.' },
  not_own_agent: { status: 409, code: 'NOT_OWN_AGENT', message: 'Your agent’s messages aren’t set to your own coding agent.' },
  not_text: { status: 400, code: 'NOT_TEXT', message: 'Only a text message is handed to your coding agent.' },
  empty: { status: 400, code: 'EMPTY', message: 'The message is empty.' },
  conflict: { status: 409, code: 'MESSAGE_CONFLICT', message: 'Another message has this id.' },
  not_ready: { status: 409, code: 'APP_MESSAGE_TURNS_OFF', message: 'Messages typed here can’t go to your coding agent yet. Send it again to answer it here.' },
}

export async function POST(request: NextRequest) {
  const claims = await handOverAuth(request)
  if (claims instanceof Response) return claims
  let raw: unknown
  try {
    raw = await request.json()
  } catch {
    return badRequest('invalid JSON body')
  }
  const body = (raw && typeof raw === 'object' ? raw : {}) as { messageId?: unknown; parts?: unknown; ctx?: unknown }
  if (!isAppMessageId(body.messageId)) return badRequest('messageId required')
  try {
    const result = await handOverAppMessage(getServiceClient(), claims, { messageId: body.messageId, parts: body.parts, ctx: body.ctx })
    if (!result.ok) {
      const r = REFUSAL[result.refusal]
      return apiError(r.message, { status: r.status, code: r.code })
    }
    return NextResponse.json({ ok: true, written: result.written })
  } catch (err) {
    return serverError(err instanceof Error ? err.message : 'hand-over failed')
  }
}

export async function GET(request: NextRequest) {
  const claims = await handOverAuth(request)
  if (claims instanceof Response) return claims
  const messageId = request.nextUrl.searchParams.get('messageId')
  if (!isAppMessageId(messageId)) return badRequest('messageId required')
  try {
    return NextResponse.json(await appMessageTurnStatus(getServiceClient(), claims, messageId))
  } catch (err) {
    return serverError(err instanceof Error ? err.message : 'status read failed')
  }
}
