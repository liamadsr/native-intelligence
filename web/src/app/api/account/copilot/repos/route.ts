import { NextResponse } from 'next/server'
import { requireWorkspaceMember } from '@/lib/api-auth'
import { serverError } from '@/lib/api-errors'
import { storedGithubToken } from '@/lib/oauth/github-token'
import { getServiceClient } from '@/lib/supabase/service'
import { workspaceRepos } from '@/lib/tasks/copilot-push'

/**
 * GET /api/account/copilot/repos — what the Copilot compose form offers: the
 * workspace's repositories (Settings › a team › GitHub › Repositories) and
 * whether the caller has a GitHub sign-in to assign Copilot with. Whether
 * Copilot can work on a repository is GitHub's answer at push time, not here:
 * asking for every repository on every open would be a GitHub call per row.
 */
export async function GET() {
  const auth = await requireWorkspaceMember()
  if (auth instanceof Response) return auth
  try {
    const [repos, token] = await Promise.all([
      workspaceRepos(auth.supabase, auth.workspaceId),
      storedGithubToken(getServiceClient(), auth.user.id),
    ])
    return NextResponse.json({ repos, connected: !!token })
  } catch (err) {
    console.error('[copilot] repos read failed:', err)
    return serverError()
  }
}
