import { NextResponse, type NextRequest } from 'next/server'
import { getServiceClient } from '@/lib/admin'
import { notFound, serverError } from '@/lib/api-errors'
import { requireMailLanes } from '@/lib/email/mail-lanes-auth'
import { ownMailAddresses } from '@/lib/email/own-addresses'
import { readMailPerson } from '@/lib/email/mail-person'

/** GET /api/account/email/threads/[threadId]/person?account=: who the open email is with, from the workspace, as this person may see it. */
export async function GET(request: NextRequest, { params }: { params: Promise<{ threadId: string }> }) {
  const auth = await requireMailLanes()
  if (auth instanceof Response) return auth
  const { supabase, user, workspaceId } = auth
  const { threadId } = await params
  try {
    let q = supabase.from('email_thread_index').select('id, from_email, participant_emails').eq('user_id', user.id).eq('workspace_id', workspaceId).eq('provider_thread_id', threadId)
    const account = new URL(request.url).searchParams.get('account')
    if (account) q = q.eq('account_id', account)
    const { data, error } = await q.limit(1)
    if (error) throw new Error(error.message)
    const row = (data as Array<{ id: string; from_email: string | null; participant_emails: string[] | null }> | null)?.[0]
    if (!row) return notFound('Email not found')
    const own = await ownMailAddresses(getServiceClient(), user.id)
    const email = [row.from_email, ...(row.participant_emails ?? [])].map((e) => e?.trim().toLowerCase()).find((e) => e && !own.has(e)) ?? null
    return NextResponse.json(await readMailPerson(supabase, { workspaceId, email, indexId: row.id }))
  } catch (err) {
    console.error('[mail-person] not read:', err instanceof Error ? err.message : err)
    return serverError()
  }
}
