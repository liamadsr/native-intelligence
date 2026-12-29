import type { SupabaseClient } from '@supabase/supabase-js'
import { getWorkspaceEmailAccountIds, readableWorkspaceEmailAccounts } from './account-scope'

/**
 * The mailboxes a Mail list shows, from its request's own parameters:
 * `accountIds` (the mailboxes picked in Mail's title) and `readable=1` (a mail
 * card: only the person's ENABLED mailboxes here). The thread list and the
 * folders' counts both ask this, so the number beside Inbox is always about
 * the mail the list can show.
 */
export async function listedEmailAccountIds(
  supabase: SupabaseClient,
  userId: string,
  workspaceId: string,
  searchParams: URLSearchParams,
): Promise<string[]> {
  const picked = searchParams.get('accountIds')?.split(',').filter(Boolean)
  const ids = picked ?? (await getWorkspaceEmailAccountIds(supabase, userId, workspaceId))
  if (searchParams.get('readable') !== '1') return ids
  const readable = new Set((await readableWorkspaceEmailAccounts(userId, workspaceId)).map((a) => a.id))
  return ids.filter((id) => readable.has(id))
}
