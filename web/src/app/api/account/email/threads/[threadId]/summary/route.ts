import { NextResponse, type NextRequest } from 'next/server'
import { getServiceClient } from '@/lib/admin'
import { badRequest } from '@/lib/api-errors'
import { requireMailLanes } from '@/lib/email/mail-lanes-auth'
import { summarizeThread } from '@/lib/email/thread-summary'

export const maxDuration = 45

/** POST /api/account/email/threads/[threadId]/summary { account? } → { summary: { settled, open } | null }: where a long thread stands. Kept nowhere. */
export async function POST(request: NextRequest, { params }: { params: Promise<{ threadId: string }> }) {
  const auth = await requireMailLanes()
  if (auth instanceof Response) return auth
  const { threadId } = await params
  const body = (await request.json().catch(() => null)) as { account?: unknown } | null
  if (body?.account != null && typeof body.account !== 'string') return badRequest('account must be an id')
  // Without it the thread reads as it is.
  const summary = await summarizeThread(getServiceClient(), { userId: auth.user.id, workspaceId: auth.workspaceId, threadId }, (body?.account as string | undefined) ?? null).catch((err) => {
    console.warn('[mail-summary] not written:', err instanceof Error ? err.message : err)
    return null
  })
  return NextResponse.json({ summary }, { headers: { 'Cache-Control': 'private, no-store' } })
}
