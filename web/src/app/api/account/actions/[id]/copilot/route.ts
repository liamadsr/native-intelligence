import { NextResponse } from 'next/server'
import { requireWorkspace } from '@/lib/api-auth'
import { serverError } from '@/lib/api-errors'
import { readOverridesBody } from '@/lib/tasks/push-overrides'
import {
  COPILOT_PROVIDER,
  parseCopilotOverrides,
  pushActionToCopilot,
  refreshCopilotLink,
  type CopilotTaskLink,
} from '@/lib/tasks/copilot-push'

/**
 * GET /api/account/actions/[id]/copilot — the action's Copilot issue, if it
 * was handed to Copilot. `?refresh=1` first reads the issue and its pull
 * requests from GitHub with the caller's own sign-in (refreshCopilotLink), so
 * the answer carries where Copilot is and links its pull request to the
 * action; a refresh that can't reach GitHub still answers the stored row,
 * with `refresh_error`.
 */
export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params
  const auth = await requireWorkspace()
  if (auth instanceof Response) return auth
  const { supabase, user, workspaceId } = auth

  const { data: tasks, error } = await supabase
    .from('action_external_task')
    .select('*')
    .eq('action_id', id)
    .eq('provider', COPILOT_PROVIDER)
    .eq('workspace_id', workspaceId)
    .order('created_at', { ascending: false })
  if (error) return serverError(error.message)

  const refresh = new URL(request.url).searchParams.get('refresh') === '1'
  const link = (tasks ?? [])[0] as CopilotTaskLink | undefined
  if (!refresh || !link) return NextResponse.json({ tasks: tasks ?? [] })

  const refreshed = await refreshCopilotLink({ link, workspaceId, userId: user.id, supabase })
  if (!refreshed.ok) {
    return NextResponse.json({ tasks: tasks ?? [], refresh_error: { code: refreshed.code, error: refreshed.error } })
  }
  return NextResponse.json({ tasks: [refreshed.link], pulls: refreshed.pulls })
}

/**
 * POST /api/account/actions/[id]/copilot — make a GitHub issue from the action
 * in one of the workspace's repositories, assigned to Copilot's coding agent.
 *
 * Body: optional `{ overrides?: { repo_full_name?, base_branch?, instructions?, title? } }`.
 * Without a repository the workspace's only one is used. Coded failures, the
 * same shape as the trackers' routes so the "Push to…" menu stays generic:
 *   409 `already_linked`      — already handed to Copilot (the link rides along)
 *   400 `not_connected`       — the caller has no GitHub sign-in
 *   400 `not_configured`      — no repository added, or several and none picked
 *   400 `repo_not_allowed`    — the picked repository isn't the workspace's
 *   400 `reconnect_required`  — GitHub refused the caller's sign-in
 *   400 `copilot_unavailable` — Copilot's coding agent can't work there for them
 *   400 `push_failed`         — GitHub's own trouble, a rate limit, or a repository it can't find
 */
export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id: actionId } = await params
  const auth = await requireWorkspace()
  if (auth instanceof Response) return auth
  const { supabase, user, workspaceId } = auth

  const body = await readOverridesBody(request)
  if (!body.ok) return NextResponse.json({ error: body.error }, { status: 400 })
  const parsed = parseCopilotOverrides(body.value)
  if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 })

  try {
    const result = await pushActionToCopilot({
      actionId,
      workspaceId,
      userId: user.id,
      supabase,
      ...(parsed.value ? { overrides: parsed.value } : {}),
    })

    if (!result.ok) {
      if (result.code === 'action_not_found') {
        return NextResponse.json({ error: result.error }, { status: 404 })
      }
      if (result.code === 'unauthorized') {
        return NextResponse.json({ error: result.error, code: 'reconnect_required' }, { status: 400 })
      }
      return NextResponse.json({ error: result.error, code: result.code }, { status: 400 })
    }

    if (!result.created) {
      return NextResponse.json(
        { error: 'This action is already assigned to Copilot', code: 'already_linked', task: result.link },
        { status: 409 },
      )
    }
    return NextResponse.json({ task: result.link }, { status: 201 })
  } catch (err) {
    console.error('[copilot] push failed:', err)
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Failed to assign to Copilot' },
      { status: 500 },
    )
  }
}
