import { NextResponse, type NextRequest } from 'next/server'
import { getServiceClient } from '@/lib/admin'
import { requireWorkspace } from '@/lib/api-auth'
import { badRequest, notFound, serverError } from '@/lib/api-errors'
import { readableWorkspaceEmailAccounts } from '@/lib/email/account-scope'
import { unsubscribeFromThread } from '@/lib/email/unsubscribe'
import type { UnsubscribeAnswer } from '@/lib/email/unsubscribe-offer'

// The sender's link gets 10 seconds to answer, after the mailbox has.
export const maxDuration = 30

/**
 * The open email's Unsubscribe button. The person's own tap is the yes (the
 * agent's unsubscribe_thread waits for an approval card instead). Held to the
 * way the button showed (`key`), from the email's own mailbox (`account`), and
 * refused for mail that looks like phishing. It never archives. Answers a
 * reason, never a provider's own error.
 */
export async function POST(request: NextRequest, { params }: { params: Promise<{ threadId: string }> }) {
  const auth = await requireWorkspace()
  if (auth instanceof Response) return auth
  const { user, workspaceId } = auth
  const { threadId } = await params

  const body = (await request.json().catch(() => null)) as { key?: unknown; account?: unknown } | null
  if (typeof body?.key !== 'string' || !/^[0-9a-f]{32}$/.test(body.key)) return badRequest('key is required')
  if (body.account != null && typeof body.account !== 'string') return badRequest('account must be a mailbox id')
  const accountId = body.account || null

  const answer = (a: UnsubscribeAnswer) => NextResponse.json(a)
  const admin = getServiceClient()

  if (accountId && !(await readableWorkspaceEmailAccounts(user.id, workspaceId, admin)).some((a) => a.id === accountId)) {
    return notFound('Mailbox not found')
  }

  // Every workspace's copy of the thread: a mark on any of them refuses, as for the agent's tool.
  const { data: marks, error } = await admin
    .from('email_thread_index')
    .select('trust')
    .eq('user_id', user.id)
    .eq('provider_thread_id', threadId)
  if (error) return serverError('Could not check the email')
  if ((marks ?? []).some((m) => m.trust === 'suspicious')) return answer({ ok: false, reason: 'suspicious' })

  const outcome = await unsubscribeFromThread(user.id, workspaceId, threadId, { pinnedOffer: body.key, accountId })
  if (outcome.ok) return answer({ ok: true, way: outcome.method, at: new Date().toISOString() })
  if (outcome.reason === 'refused') {
    console.warn(`[unsubscribe] refused (${outcome.cause})`)
    return answer({ ok: false, reason: outcome.cause, provider: outcome.mailbox?.provider, mailbox: outcome.mailbox?.email ?? null })
  }
  if (outcome.reason === 'changed' && outcome.offer) return answer({ ok: false, reason: 'changed', offer: outcome.offer })
  // `link_only` too: the page opens that link itself and never asks here.
  return answer({ ok: false, reason: 'nothing_offered' })
}
