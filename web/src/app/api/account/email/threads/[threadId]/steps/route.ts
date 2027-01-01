import { NextResponse, type NextRequest } from 'next/server'
import { getServiceClient } from '@/lib/admin'
import { badRequest, serverError } from '@/lib/api-errors'
import { stepsForReply } from '@/lib/email/find-steps'
import { requireMailLanes } from '@/lib/email/mail-lanes-auth'
import { claimSteps, finishSteps, isPre753Error, leaveStep, readSettled, stepForPage, type StepRow } from '@/lib/email/step-store'
import { parseStepIds } from '@/lib/email/steps'

export const maxDuration = 60

/**
 * POST /api/account/email/threads/[threadId]/steps
 *   { draft, account?, zone? }   what this reply promises, read once a text → { steps }
 *   {}                    what the last send here did → { steps }
 *   { retry: id }         a step that didn't work, done now → { steps }
 *   { leave: id }         that step is left as it is
 *
 * Nothing is done here but `retry`, which the person presses. The steps done
 * with a Send run in the send's own route.
 */
export async function POST(request: NextRequest, { params }: { params: Promise<{ threadId: string }> }) {
  const auth = await requireMailLanes()
  if (auth instanceof Response) return auth
  const { user, workspaceId } = auth
  const { threadId } = await params
  const body = (await request.json().catch(() => null)) as { draft?: unknown; account?: unknown; zone?: unknown; retry?: unknown; leave?: unknown } | null
  if (!body || (body.account != null && typeof body.account !== 'string') || (body.draft !== undefined && typeof body.draft !== 'string')) return badRequest('draft must be the reply’s id')
  const db = getServiceClient()
  const scope = { userId: user.id, workspaceId, threadId }
  const page = (rows: StepRow[]) => NextResponse.json({ steps: rows.map((r) => stepForPage(r)) })
  try {
    if (body.retry !== undefined || body.leave !== undefined) {
      const ids = parseStepIds([body.retry ?? body.leave])
      if (!ids) return badRequest('Not a step')
      if (body.retry !== undefined) {
        const { rows, steps } = await claimSteps(db, scope, ids, ['failed'])
        return NextResponse.json({ steps: rows.length ? await finishSteps(db, scope, rows) : steps })
      }
      await leaveStep(db, scope, ids[0])
      return NextResponse.json({ steps: [] })
    }
    return page(body.draft ? await stepsForReply(db, scope, { draftId: body.draft as string, accountId: (body.account as string | undefined) ?? null, timeZone: typeof body.zone === 'string' ? body.zone : null }) : await readSettled(db, scope))
  } catch (err) {
    // Before 753, or the read failed: a reply is only sent.
    if (isPre753Error(err as { code?: string; message?: string })) return NextResponse.json({ steps: [] })
    console.warn('[mail-steps] not read:', err instanceof Error ? err.message : err)
    return serverError()
  }
}
