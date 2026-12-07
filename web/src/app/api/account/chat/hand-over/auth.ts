/**
 * The two checks every hand-over route makes, as api/account/chat/eve-persist
 * does: a signed-in person (requireWorkspace), and a chat-run token
 * (x-chat-run-token, the one the chat's mint gave) that is theirs and is the
 * person's own chat (src/lib/chat/app-message-hand-over.ts handOverClaimsOk).
 * Tenancy then comes from the token alone; the conversation is checked
 * against it in the lib.
 */
import type { NextRequest } from 'next/server'
import { requireWorkspace } from '@/lib/api-auth'
import { forbidden, unauthorized } from '@/lib/api-errors'
import { extractChatRunToken, verifyChatRunToken, type ChatRunTokenClaims } from '@/lib/chat/chat-run-token'
import { handOverClaimsOk } from '@/lib/chat/app-message-hand-over'

export async function handOverAuth(request: NextRequest): Promise<ChatRunTokenClaims | Response> {
  const auth = await requireWorkspace()
  if (auth instanceof Response) return auth
  const claims = verifyChatRunToken(extractChatRunToken(request))
  if (!claims) return unauthorized('invalid or expired run token')
  if (claims.userId !== auth.user.id) return forbidden('run token does not belong to the authenticated user')
  if (!handOverClaimsOk(claims)) return forbidden('run token is not for your own chat with your agent')
  return claims
}
