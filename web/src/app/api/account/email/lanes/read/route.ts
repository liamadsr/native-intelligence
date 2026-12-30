import { NextResponse, type NextRequest } from 'next/server'
import { getServiceClient } from '@/lib/admin'
import { requireMailLanes } from '@/lib/email/mail-lanes-auth'
import { listedEmailAccountIds } from '@/lib/email/listed-accounts'
import { sortMail } from '@/lib/email/sort-mail'

export const maxDuration = 120

/**
 * POST → { sorted, left, skipped? }: reads what is in Needs you and has no
 * line yet (mail from before lanes, or that arrived while the app couldn't
 * read it), a couple of dozen at a time. The page asks again while some are left.
 */
export async function POST(request: NextRequest) {
  const auth = await requireMailLanes()
  if (auth instanceof Response) return auth
  const { supabase, user, workspaceId } = auth
  const params = new URL(request.url).searchParams
  const accountIds = await listedEmailAccountIds(supabase, user.id, workspaceId, params)
  return NextResponse.json(await sortMail(getServiceClient(), { userId: user.id, workspaceId, accountIds }))
}
