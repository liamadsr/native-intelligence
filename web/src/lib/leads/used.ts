import type { SupabaseClient } from '@supabase/supabase-js'

/** The person answered one of the workspace's texts: that is using it. Never throws. */
export async function noteWorkspaceUsed(db: SupabaseClient, workspaceId: string): Promise<void> {
  const now = new Date().toISOString()
  const { error } = await db.from('lead_workspace').upsert({ workspace_id: workspaceId, last_used_at: now, updated_at: now }, { onConflict: 'workspace_id' })
  if (error) console.error('[leads] use not noted:', error.message)
}
