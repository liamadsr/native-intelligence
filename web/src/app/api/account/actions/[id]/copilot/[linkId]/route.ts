import { NextResponse } from 'next/server'
import { requireWorkspace } from '@/lib/api-auth'
import { serverError } from '@/lib/api-errors'
import { COPILOT_PROVIDER } from '@/lib/tasks/copilot-push'

/**
 * DELETE /api/account/actions/[id]/copilot/[linkId] — Unlink the action from
 * its Copilot issue.
 *
 * Native Intelligence's side ONLY, like the trackers' unlinks: the GitHub issue,
 * Copilot's work on it and its pull request are left as they are. Stopping
 * Copilot is done on GitHub, where the person can see what they are stopping.
 * The pull requests already linked to the action stay linked.
 */
export async function DELETE(
  _request: Request,
  { params }: { params: Promise<{ id: string; linkId: string }> },
) {
  const { id: actionId, linkId } = await params
  const auth = await requireWorkspace()
  if (auth instanceof Response) return auth
  const { supabase, workspaceId } = auth

  const { error } = await supabase
    .from('action_external_task')
    .delete()
    .eq('id', linkId)
    .eq('action_id', actionId)
    .eq('provider', COPILOT_PROVIDER)
    .eq('workspace_id', workspaceId)
  if (error) return serverError(error.message)

  return NextResponse.json({ success: true })
}
