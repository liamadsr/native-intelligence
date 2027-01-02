import { NextResponse } from 'next/server'
import { getServiceClient } from '@/lib/admin'
import { requireWorkspaceMember } from '@/lib/api-auth'
import { apiError, badRequest, serverError } from '@/lib/api-errors'
import { SetupAction, setupAct, setupView } from '@/lib/site-chat/setup'
import { outcomeError } from '@/lib/website/http'

/** The chat's part of the Website page (src/lib/site-chat/setup.ts): GET what it shows, POST one action, answered with the page as it now is. */
export const maxDuration = 120

export async function GET() {
  const auth = await requireWorkspaceMember()
  if (auth instanceof Response) return auth
  try {
    return NextResponse.json(await setupView(getServiceClient(), { userId: auth.user.id, workspaceId: auth.workspaceId }))
  } catch (err) {
    console.error('[site-chat] the setup was not read:', err instanceof Error ? err.message : err)
    return serverError('The chat’s setup didn’t load just now.')
  }
}

export async function POST(request: Request) {
  const auth = await requireWorkspaceMember()
  if (auth instanceof Response) return auth
  const parsed = SetupAction.safeParse(await request.json().catch(() => null))
  if (!parsed.success) return badRequest('Something there can’t be saved. Check it and try again.')
  const who = { userId: auth.user.id, workspaceId: auth.workspaceId }
  try {
    const db = getServiceClient()
    const out = await setupAct(db, who, parsed.data)
    if (!out.ok) return 'outcome' in out ? outcomeError(out.outcome) : apiError(out.words, { status: out.status, code: 'NOT_DONE' })
    return NextResponse.json(await setupView(db, who))
  } catch (err) {
    console.error(`[site-chat] setup ${parsed.data.do} failed:`, err instanceof Error ? err.message : err)
    return serverError('That didn’t work just now. Try again in a moment.')
  }
}
