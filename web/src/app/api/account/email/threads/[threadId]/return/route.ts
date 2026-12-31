import { NextResponse, type NextRequest } from 'next/server'
import { getServiceClient } from '@/lib/admin'
import { badRequest, notFound, serverError } from '@/lib/api-errors'
import { requireMailLanes } from '@/lib/email/mail-lanes-auth'
import { clearReturn, isPre752Error, ownAccountOf, readReturns, returnKey, setReturn } from '@/lib/email/return-store'
import { parseReturn, parseWas, returnWas } from '@/lib/email/returns'

/**
 * POST /api/account/email/threads/[threadId]/return
 *   { kind: 'snooze' | 'follow_up', until, sooner?, account? }   put it off, or ask for it back → { before }
 *   { undo: before, account? }                          as it was (null: nothing)
 *   { clear: true, account? }                           stop waiting → { before }
 */
export async function POST(request: NextRequest, { params }: { params: Promise<{ threadId: string }> }) {
  const auth = await requireMailLanes()
  if (auth instanceof Response) return auth
  const { user, workspaceId } = auth
  const { threadId } = await params
  const body = (await request.json().catch(() => null)) as { account?: unknown; undo?: unknown; clear?: unknown } | null
  if (!body || (body.account != null && typeof body.account !== 'string')) return badRequest('account must be a mailbox id')
  const undoing = 'undo' in body
  const was = undoing && body.undo !== null ? parseWas(body.undo) : null
  const next = undoing || body.clear === true ? was : parseReturn(body)
  if (!next && !(undoing ? body.undo === null : body.clear === true)) return badRequest('Pick a time that is still to come')

  const db = getServiceClient()
  try {
    const accountId = await ownAccountOf(db, user.id, threadId, (body.account as string | undefined) ?? null)
    if (!accountId) return notFound('Email not found')
    const ref = { userId: user.id, accountId, threadId }
    const row = (await readReturns(db, user.id)).get(returnKey({ account_id: accountId, provider_thread_id: threadId }))
    const before = row ? returnWas(row) : null
    if (!next) {
      await clearReturn(db, ref)
      return NextResponse.json({ before })
    }
    const { data } = await db
      .from('email_thread_index')
      .select('provider_message_id, last_message_at')
      .eq('user_id', user.id)
      .eq('workspace_id', workspaceId)
      .eq('account_id', accountId)
      .eq('provider_thread_id', threadId)
      .limit(1)
    const thread = (data as Array<{ provider_message_id: string | null; last_message_at: string | null }> | null)?.[0]
    if (!thread) return notFound('Email not found')
    // From the newest email the person could see: one that came in since is news, however late we hear of it.
    const { kind, until, sooner } = next
    await setReturn(db, ref, { kind, until, ...(kind === 'snooze' ? { sooner } : {}) }, was ?? { message_id: thread.provider_message_id, set_at: thread.last_message_at })
    return NextResponse.json({ before })
  } catch (err) {
    if (isPre752Error(err as { code?: string; message?: string })) return serverError('Snooze isn’t ready yet')
    console.error('[mail-return] not changed:', err instanceof Error ? err.message : err)
    return serverError()
  }
}
