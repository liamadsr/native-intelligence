import type { SupabaseClient } from '@supabase/supabase-js'
import 'server-only'
import { updateChange } from '@/lib/website/store'

/** A batch that couldn't be prepared: failed in words the page shows, and the website is free for the next change. */
export async function failFixes(svc: SupabaseClient, at: { workspaceId: string; changeId: string }, reason: string): Promise<void> {
  await updateChange(svc, at.workspaceId, at.changeId, { state: 'failed', error: reason }, ['preparing'])
}
