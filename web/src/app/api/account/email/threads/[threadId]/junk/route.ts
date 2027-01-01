import { NextResponse, type NextRequest } from 'next/server'
import { getServiceClient } from '@/lib/admin'
import { apiError, serverError } from '@/lib/api-errors'
import { notJunk } from '@/lib/email/junk'
import { requireMailLanes } from '@/lib/email/mail-lanes-auth'

/** DELETE /api/account/email/threads/[threadId]/junk: the person says this email isn't junk. It goes back to the inbox and loses its mark. */
export async function DELETE(_request: NextRequest, { params }: { params: Promise<{ threadId: string }> }) {
  const auth = await requireMailLanes()
  if (auth instanceof Response) return auth
  const { threadId } = await params
  try {
    const done = await notJunk(getServiceClient(), { userId: auth.user.id, workspaceId: auth.workspaceId, threadId })
    return done.ok ? NextResponse.json({ ok: true }) : apiError(done.error ?? 'This email is no longer in your mailbox.', { status: 409, code: 'NOT_MOVED' })
  } catch (err) {
    console.warn('[mail-junk] not brought back:', err instanceof Error ? err.message : err)
    return serverError()
  }
}
