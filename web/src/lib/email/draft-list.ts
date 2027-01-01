/**
 * A person's email drafts in one workspace, newest first: the read behind GET
 * /api/account/email/drafts and the iPhone widget's count
 * (src/lib/widget/snapshot.ts), so both see the same ones. Fenced on the
 * person and the workspace in the query itself: the widget reads it on the
 * service client, where no RLS does it.
 */
import type { SupabaseClient } from '@supabase/supabase-js'

/** At most this many are read at once. */
export const EMAIL_DRAFTS_MAX = 100

export function listEmailDrafts(
  supabase: SupabaseClient,
  args: { workspaceId: string; userId: string; /** One status, or 'all'. */ status: string; limit: number; columns: string },
) {
  let query = supabase.from('email_draft').select(args.columns).eq('workspace_id', args.workspaceId).eq('user_id', args.userId)
  if (args.status !== 'all') query = query.eq('status', args.status)
  return query.order('created_at', { ascending: false }).limit(args.limit)
}
