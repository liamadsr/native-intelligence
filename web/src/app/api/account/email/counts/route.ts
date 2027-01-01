import { createClient } from '@/lib/supabase/server'
import { getServiceClient } from '@/lib/admin'
import { getCurrentWorkspaceId } from '@/lib/workspace'
import { listedEmailAccountIds } from '@/lib/email/listed-accounts'
import { heldThreadCount } from '@/lib/email/held-threads'
import { mailLanesOn } from '@/lib/email/mail-lanes-flag'
import { waitingCount } from '@/lib/email/return-store'
import { NextResponse, type NextRequest } from 'next/server'

export async function GET(request: NextRequest) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const workspaceId = await getCurrentWorkspaceId()
  if (!workspaceId) return NextResponse.json({ error: 'No workspace' }, { status: 400 })

  // The mailboxes the list beside these counts shows, by the list's own
  // parameters (`readable`, `accountIds`): a linked mailbox that is turned off
  // was counted but never listed. (Self-heals an empty junction, as the list.)
  const scopedAccountIds = await listedEmailAccountIds(
    supabase,
    user.id,
    workspaceId,
    new URL(request.url).searchParams,
  )

  if (scopedAccountIds.length === 0) {
    return NextResponse.json({
      inbox_unread: 0, inbox_total: 0, starred: 0, sent: 0,
      drafts: 0, spam: 0, trash: 0, needs_reply: 0,
    })
  }

  // get_email_folder_counts is a SECURITY DEFINER RPC revoked from the
  // authenticated role (migration 193) — call it on the service client. The
  // user + workspace + account scope above are already server-verified, and
  // p_user_id pins the RPC to this user's rows.
  const { data, error } = await getServiceClient().rpc('get_email_folder_counts', {
    p_user_id: user.id,
    p_workspace_id: workspaceId,
    p_account_ids: scopedAccountIds,
  })

  if (error) {
    console.error('get_email_folder_counts error:', error)
    return NextResponse.json({ error: error.message }, { status: 500 })
  }

  // "To review": the threads held beside a reply draft (src/lib/email/hold.ts).
  // Snoozed: for the menu, whose numbers show while Mail isn't open.
  const [review, snoozed] = await Promise.all([
    heldThreadCount(supabase, user.id, workspaceId),
    mailLanesOn() ? waitingCount(getServiceClient(), { userId: user.id, workspaceId, accountIds: scopedAccountIds }) : undefined,
  ])
  if (data) return NextResponse.json({ ...(data as Record<string, unknown>), review, snoozed })

  return NextResponse.json({
    review,
    snoozed,
    inbox_unread: 0,
    inbox_total: 0,
    starred: 0,
    sent: 0,
    drafts: 0,
    spam: 0,
    trash: 0,
    needs_reply: 0,
  })
}
