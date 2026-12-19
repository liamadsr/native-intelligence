import type { SupabaseClient } from '@supabase/supabase-js'
import { appUrl } from '@/lib/app-url'
import { REPO_RE } from '@/lib/github/reviews'
import { GithubError, type GithubFailure } from '@/lib/github/reviews-server'
import {
  closeOrphanedIssue,
  copilotAvailability,
  createCopilotIssue,
  readCopilotIssue,
  type CopilotIssueStatus,
  type CopilotPull,
} from '@/lib/integrations/github-copilot-api'
import { beginStateFor, doneStateFor, movedByHandSince, reviewStateFor } from '@/lib/actions/agent-finish'
import { move, otherOpenLinks, stepAllowed, teamStates, type Step } from '@/lib/github/pr-automation'
import { storedGithubToken } from '@/lib/oauth/github-token'
import { getServiceClient } from '@/lib/supabase/service'
import type { OverrideParseResult } from './push-overrides'

/**
 * Hand ONE Native Intelligence action to GitHub Copilot's cloud agent, and keep
 * the action told what became of it.
 *
 * The push makes a GitHub issue from the action in one of the workspace's own
 * repositories (workspace_github_repo, the list Settings › GitHub keeps for the
 * pull-request automation) and assigns it to Copilot in the same call
 * (github-copilot-api.ts). Copilot then opens a pull request of its own.
 *
 * The same three surfaces as the trackers' pushes (jira-push.ts and its
 * siblings): the "Push to…" menu, through POST /api/account/actions/[id]/copilot;
 * the chat tool `push_action_to_copilot`; and its MCP twin. One link row per
 * action in `action_external_task` (provider `copilot`, migration 738):
 *   external_scope  the repository, lower case (`owner/name`)
 *   external_id     the issue number
 *   external_state_label  where Copilot is ("Copilot is working", "Draft PR #12", …)
 *   completed       Copilot's pull request merged (never Copilot's own word, nor a closed issue)
 * Idempotency is the trackers' model: a pre-check, backed by UNIQUE
 * (action_id, provider); the loser of a race takes Copilot off the issue it
 * just made and closes it as not planned.
 *
 * GitHub is reached with the person's OWN GitHub sign-in, never a shared one:
 * GitHub only lets a user token assign Copilot, and the work then shows as
 * theirs. Copilot runs on their own Copilot plan.
 *
 * What follows the push is refreshCopilotLink: it reads the issue and the pull
 * requests working it, writes the state onto the link row, and links each pull
 * request to the action (action_github_pr), where the action panel's pull
 * request list, the Reviews page and the existing automation find it. The
 * GitHub webhook does the same the moment Copilot opens one
 * (linkCopilotPullFromWebhook). Both move the action with the pull request
 * (moveCopilotAction): in progress while Copilot works in its draft, in
 * review once it is finished, done only when the pull request is merged.
 */

export const COPILOT_PROVIDER = 'copilot'

export type CopilotPushFailureCode =
  | 'action_not_found'
  /** No GitHub sign-in for this person. */
  | 'not_connected'
  /** No repository to push into (none added, or several and none picked). */
  | 'not_configured'
  /** The picked repository isn't one this workspace added. */
  | 'repo_not_allowed'
  /** GitHub refused the person's sign-in. */
  | 'unauthorized'
  /** Copilot's cloud agent can't take issues on that repository for this person. */
  | 'copilot_unavailable'
  /** GitHub's own trouble, a rate limit, or a repository GitHub can't find. */
  | 'push_failed'

export interface CopilotTaskLink {
  id: string
  action_id: string
  provider: string
  /** The issue number, as text (action_external_task.external_id). */
  external_id: string
  /** The repository, `owner/name`, lower case. */
  external_scope?: string | null
  external_url: string | null
  external_title: string | null
  external_state_label?: string | null
  completed: boolean
  created_at?: string
  last_synced_at?: string | null
}

export type CopilotPushResult =
  | { ok: true; link: CopilotTaskLink; created: boolean }
  | { ok: false; code: CopilotPushFailureCode; error: string }

/** The compose panel's one-shot choices. Absent = the workspace's only repository and its default branch. */
export interface CopilotPushOverrides {
  /** `owner/name` of one of the workspace's repositories. */
  repo_full_name?: string
  /** The branch Copilot starts from. */
  base_branch?: string
  /** Extra guidance for Copilot, sent as the assignment's custom instructions. */
  instructions?: string
  /** The issue title, in place of the action's own. */
  title?: string
}

const OVERRIDE_KEYS = new Set(['repo_full_name', 'base_branch', 'instructions', 'title'])
const BRANCH_RE = /^[A-Za-z0-9._/-]{1,200}$/
const MAX_INSTRUCTIONS = 4000
const MAX_TITLE = 256

/**
 * Validate the override body, on the same rules as the trackers' parsers
 * (push-overrides.ts): an unknown key is refused, absent or empty folds to
 * undefined.
 */
export function parseCopilotOverrides(raw: unknown): OverrideParseResult<CopilotPushOverrides | undefined> {
  if (raw === undefined || raw === null) return { ok: true, value: undefined }
  if (typeof raw !== 'object' || Array.isArray(raw)) return { ok: false, error: '`overrides` must be an object' }
  const record = raw as Record<string, unknown>
  const unknown = Object.keys(record).filter((key) => !OVERRIDE_KEYS.has(key))
  if (unknown.length > 0) return { ok: false, error: `Unknown override field(s): ${unknown.join(', ')}` }

  const out: CopilotPushOverrides = {}
  const text = (key: keyof CopilotPushOverrides): string | null | { error: string } => {
    const value = record[key]
    if (value === undefined || value === null) return null
    if (typeof value !== 'string') return { error: `\`${key}\` must be a string` }
    const trimmed = value.trim()
    return trimmed.length > 0 ? trimmed : null
  }

  const repo = text('repo_full_name')
  if (repo && typeof repo === 'object') return { ok: false, ...repo }
  if (repo) {
    const cleaned = repo.replace(/^https:\/\/github\.com\//i, '').replace(/\.git$/i, '').replace(/\/$/, '')
    if (!REPO_RE.test(cleaned)) return { ok: false, error: '`repo_full_name` must be owner/name' }
    out.repo_full_name = cleaned.toLowerCase()
  }

  const branch = text('base_branch')
  if (branch && typeof branch === 'object') return { ok: false, ...branch }
  if (branch) {
    if (!BRANCH_RE.test(branch) || branch.includes('..')) return { ok: false, error: '`base_branch` is not a branch name' }
    out.base_branch = branch
  }

  const instructions = text('instructions')
  if (instructions && typeof instructions === 'object') return { ok: false, ...instructions }
  if (instructions) {
    if (instructions.length > MAX_INSTRUCTIONS) return { ok: false, error: `\`instructions\` is longer than ${MAX_INSTRUCTIONS} characters` }
    out.instructions = instructions
  }

  const title = text('title')
  if (title && typeof title === 'object') return { ok: false, ...title }
  if (title) {
    if (title.length > MAX_TITLE) return { ok: false, error: `\`title\` is longer than ${MAX_TITLE} characters` }
    out.title = title
  }

  return { ok: true, value: Object.keys(out).length > 0 ? out : undefined }
}

/**
 * The workspace's repositories, lower case, as Settings › GitHub keeps them.
 * Throws when they can't be read, so a failed read never passes for "none added".
 */
export async function workspaceRepos(supabase: SupabaseClient, workspaceId: string): Promise<string[]> {
  const { data, error } = await supabase
    .from('workspace_github_repo')
    .select('repo_full_name')
    .eq('workspace_id', workspaceId)
    .order('repo_full_name', { ascending: true })
  if (error) throw new Error(`Could not read the workspace's repositories: ${error.message}`)
  return ((data ?? []) as Array<{ repo_full_name: string }>).map((r) => r.repo_full_name.toLowerCase())
}

/** Deep link to the action, the same shape every outbound reference uses. */
export function actionDeepLink(actionId: string): string {
  return `${appUrl()}/account?action=${actionId}`
}

/**
 * The issue title: the action's own title, without its identifier. GitHub
 * issues are public on a public repository, and the webhook links any pull
 * request naming an identifier to the action of that name in every workspace
 * with GitHub (the "ENG-42" rule), so the identifier stays out. The link is
 * the issue number on action_external_task. Pure.
 */
export function copilotIssueTitle(action: { title: string | null }, override?: string): string {
  if (override?.trim()) return override.trim()
  return action.title?.trim() || 'Untitled action'
}

/** The issue body: the action's description, then the way back, with no identifier (as the title). Pure. */
export function copilotIssueBody(action: { id: string; description: string | null }): string {
  const parts: string[] = []
  const description = action.description?.trim()
  if (description) parts.push(description)
  parts.push(`---\nAssigned to Copilot from [this action in Native Intelligence](${actionDeepLink(action.id)}).`)
  return parts.join('\n\n')
}

function failureFor(why: GithubFailure, repo: string): { ok: false; code: CopilotPushFailureCode; error: string } {
  if (why === 'unauthorized' || why === 'not_connected') {
    return { ok: false, code: 'unauthorized', error: 'Reconnect GitHub to continue' }
  }
  if (why === 'not_found') {
    return {
      ok: false,
      code: 'push_failed',
      error:
        `GitHub won't let your account create issues in ${repo}. Check that you can push to it, ` +
        "and that its organization allows Native Intelligence's GitHub app.",
    }
  }
  if (why === 'rate_limited') {
    return { ok: false, code: 'push_failed', error: 'GitHub is rate-limiting requests; try again in a minute' }
  }
  return { ok: false, code: 'push_failed', error: 'GitHub could not create the issue just now' }
}

interface PushArgs {
  actionId: string
  workspaceId: string
  /** auth.users id of the person pushing: whose GitHub sign-in is used. */
  userId: string
  /** Caller's client: RLS-scoped from a route, service-role from MCP. */
  supabase: SupabaseClient
  overrides?: CopilotPushOverrides
  /** Tests only. */
  fetchImpl?: typeof fetch
  /** Tests only: the token reader (defaults to the person's stored GitHub token). */
  readToken?: (userId: string) => Promise<string | null>
}

async function defaultReadToken(userId: string): Promise<string | null> {
  return storedGithubToken(getServiceClient(), userId)
}

export async function pushActionToCopilot(args: PushArgs): Promise<CopilotPushResult> {
  const { actionId, workspaceId, userId, supabase, overrides } = args
  const fetchImpl = args.fetchImpl ?? fetch
  const readToken = args.readToken ?? defaultReadToken

  // 1. The action, in this workspace.
  const { data: actionData } = await supabase
    .from('actions')
    .select('id, identifier, title, description')
    .eq('id', actionId)
    .eq('workspace_id', workspaceId)
    .maybeSingle()
  if (!actionData) return { ok: false, code: 'action_not_found', error: 'Action not found' }
  const action = actionData as { id: string; identifier: string | null; title: string | null; description: string | null }

  // 2. Already handed to Copilot? The existing link, never a second issue.
  const { data: existing } = await supabase
    .from('action_external_task')
    .select('*')
    .eq('action_id', actionId)
    .eq('provider', COPILOT_PROVIDER)
    .order('created_at', { ascending: true })
    .limit(1)
    .maybeSingle()
  if (existing) return { ok: true, link: existing as CopilotTaskLink, created: false }

  // 3. Where: one of the workspace's own repositories.
  const repos = await workspaceRepos(supabase, workspaceId)
  if (repos.length === 0) {
    return {
      ok: false,
      code: 'not_configured',
      error: 'Add a repository in Settings › Connectors › GitHub first',
    }
  }
  let repo: string
  if (overrides?.repo_full_name) {
    if (!repos.includes(overrides.repo_full_name)) {
      return {
        ok: false,
        code: 'repo_not_allowed',
        error: `${overrides.repo_full_name} isn't one of this workspace's repositories`,
      }
    }
    repo = overrides.repo_full_name
  } else if (repos.length === 1) {
    repo = repos[0]
  } else {
    return {
      ok: false,
      code: 'not_configured',
      error: `Pick a repository: ${repos.join(', ')}`,
    }
  }

  // 4. Whose: the person's own GitHub sign-in.
  const token = await readToken(userId)
  if (!token) return { ok: false, code: 'not_connected', error: 'Connect GitHub in Settings › Connectors first' }

  // 5. Can Copilot take it there? Asked first so the person hears why, rather
  //    than GitHub's 422 on the create.
  try {
    const availability = await copilotAvailability(token, repo, fetchImpl)
    if (!availability.available) {
      return {
        ok: false,
        code: 'copilot_unavailable',
        error:
          `Copilot's coding agent isn't available on ${repo} for your GitHub account. ` +
          'It needs a paid Copilot plan, and the repository owner has to allow it.',
      }
    }
  } catch (err) {
    if (err instanceof GithubError) return failureFor(err.why, repo)
    throw err
  }

  // 6. The issue, assigned to Copilot.
  const title = copilotIssueTitle(action, overrides?.title)
  let issue
  try {
    issue = await createCopilotIssue(
      token,
      {
        repoFullName: repo,
        title,
        body: copilotIssueBody(action),
        baseBranch: overrides?.base_branch ?? null,
        customInstructions: overrides?.instructions ?? null,
      },
      fetchImpl,
    )
  } catch (err) {
    if (err instanceof GithubError) return failureFor(err.why, repo)
    throw err
  }

  // 7. GitHub drops an assignee the caller may not set, without an error, so the
  //    issue can exist with Copilot not on it. That is no hand-off: take the
  //    issue back and say so, rather than report a success Copilot never sees.
  if (!issue.copilotAssigned) {
    await closeOrphanedIssue(token, repo, issue.number, fetchImpl)
    return {
      ok: false,
      code: 'copilot_unavailable',
      error:
        `GitHub created the issue in ${repo} but didn't assign it to Copilot, so it was closed again. ` +
        'Your account needs push access to the repository and a paid Copilot plan.',
    }
  }

  // 8. The link.
  const { data: inserted, error: insertError } = await supabase
    .from('action_external_task')
    .insert({
      workspace_id: workspaceId,
      action_id: actionId,
      provider: COPILOT_PROVIDER,
      external_id: String(issue.number),
      external_scope: repo,
      external_url: issue.url,
      external_title: issue.title || title,
      external_state_label: 'Copilot is working',
      completed: false,
      created_by: userId,
      last_synced_at: new Date().toISOString(),
    })
    .select()
    .single()

  if (insertError) {
    if ((insertError as { code?: string }).code === '23505') {
      const { data: raced } = await supabase
        .from('action_external_task')
        .select('*')
        .eq('action_id', actionId)
        .eq('provider', COPILOT_PROVIDER)
        .order('created_at', { ascending: true })
        .limit(1)
        .maybeSingle()
      if (raced) {
        const winner = raced as CopilotTaskLink
        if (winner.external_id !== String(issue.number) || winner.external_scope !== repo) {
          await closeOrphanedIssue(token, repo, issue.number, fetchImpl)
        }
        console.warn(`[copilot-push] lost the link race for action ${actionId}; kept issue ${winner.external_scope}#${winner.external_id}.`)
        return { ok: true, link: winner, created: false }
      }
    }
    // The link could not be kept (migration 738 not applied, the database
    // down): Copilot would otherwise work an issue nothing points to, and a
    // retry would make a second one. Take it back first.
    await closeOrphanedIssue(token, repo, issue.number, fetchImpl)
    throw new Error(insertError.message)
  }

  return { ok: true, link: inserted as CopilotTaskLink, created: true }
}

// ---------------------------------------------------------------------------
// Where Copilot is
// ---------------------------------------------------------------------------

/**
 * One line on where the work stands, and whether it is done. Done means
 * Copilot's pull request was merged, and nothing else: Copilot saying it has
 * finished, or the issue being closed, leaves the review to the person. Pure.
 */
export function copilotStateOf(status: CopilotIssueStatus): { label: string; completed: boolean } {
  const merged = status.pulls.find((p) => p.state === 'merged')
  if (merged) return { label: `Merged in #${merged.number}`, completed: true }
  if (status.state === 'closed') {
    const done = status.stateReason !== 'NOT_PLANNED' && status.stateReason !== 'DUPLICATE'
    return { label: done ? 'Issue closed' : 'Issue closed, not planned', completed: false }
  }
  const open = status.pulls.find((p) => p.state === 'open')
  if (open) {
    if (!open.draft) return { label: `PR #${open.number} ready for review`, completed: false }
    if (open.reviewRequested) return { label: `PR #${open.number} waits for your review`, completed: false }
    return { label: `Copilot is working in draft PR #${open.number}`, completed: false }
  }
  if (status.pulls.length > 0) return { label: `PR #${status.pulls[0].number} closed`, completed: false }
  return { label: status.copilotAssigned ? 'Copilot is working' : 'Not assigned to Copilot', completed: false }
}

// ---------------------------------------------------------------------------
// The action follows Copilot's pull request
// ---------------------------------------------------------------------------

/**
 * The step Copilot's pull request asks of its action. Pure.
 *   a draft Copilot is still working in        → begin  (in progress, only from Backlog/Todo)
 *   out of draft, or a review asked for          → review (the team's review state)
 *   merged                                       → done   (the team's first completed state)
 * A pull request closed without a merge moves nothing.
 */
export function copilotStepFor(pull: Pick<CopilotPull, 'state' | 'draft' | 'reviewRequested'>): 'begin' | 'review' | 'done' | null {
  if (pull.state === 'merged') return 'done'
  if (pull.state !== 'open') return null
  return !pull.draft || pull.reviewRequested ? 'review' : 'begin'
}

/**
 * Move the action a Copilot issue was made from as its pull request moves
 * (copilotStepFor), with the PR automation's own guards (pr-automation.ts):
 * forward only (begin < review < done), never out of a state a person closed
 * it in, never after a person moved it by hand since the last automatic
 * move, and done only once no other open pull request linked to the action
 * holds it. It runs for the action's Copilot link alone, so the team's
 * identifier automation switch doesn't fence it: assigning Copilot is the ask.
 * The move is the person's who handed the action to Copilot. SERVICE client.
 * Never throws; answers whether the action moved.
 */
export async function moveCopilotAction(
  svc: SupabaseClient,
  args: { workspaceId: string; actionId: string; repoFullName: string; pull: Pick<CopilotPull, 'number' | 'state' | 'draft' | 'reviewRequested'> },
): Promise<boolean> {
  try {
    const step = copilotStepFor(args.pull)
    if (!step) return false
    const { data: linkData } = await svc
      .from('action_github_pr')
      .select('id, auto_step, status_before_id, auto_moved_at')
      .eq('action_id', args.actionId)
      .eq('repo_full_name', args.repoFullName)
      .eq('pr_number', args.pull.number)
      .maybeSingle()
    const link = linkData as { id: string; auto_step: Step | null; status_before_id: string | null; auto_moved_at: string | null } | null
    if (!link || !stepAllowed(link.auto_step, step)) return false

    const [{ data: actionData }, { data: handoff }] = await Promise.all([
      svc.from('actions').select('id, workspace_id, team_id, status_id').eq('id', args.actionId).eq('workspace_id', args.workspaceId).maybeSingle(),
      svc.from('action_external_task').select('created_by').eq('action_id', args.actionId).eq('provider', COPILOT_PROVIDER).maybeSingle(),
    ])
    const action = actionData as { id: string; workspace_id: string; team_id: string | null; status_id: string | null } | null
    const actor = (handoff as { created_by?: string | null } | null)?.created_by
    if (!action || !actor) return false

    const states = await teamStates(svc, action.team_id)
    const current = states.find((s) => s.id === action.status_id)
    // A person closed it (Done or Canceled): never reopened or moved from here.
    if (current && (current.category === 'completed' || current.category === 'canceled')) return false
    if (link.auto_moved_at && (await movedByHandSince(svc, action.id, link.auto_moved_at))) return false

    let target: string | null = null
    if (step === 'begin') target = beginStateFor(states, action.status_id)
    else if (step === 'review') target = reviewStateFor(states, action.status_id)
    else target = (await otherOpenLinks(svc, action.id, { repoFullName: args.repoFullName, number: args.pull.number })) ? null : doneStateFor(states)
    // Done waits while another open pull request holds the action: the step
    // isn't taken, so the merge is tried again on the next refresh.
    if (step === 'done' && !target) return false

    const to = await move(svc, action, target, actor)
    await svc
      .from('action_github_pr')
      .update({
        auto_step: step,
        status_before_id: link.status_before_id ?? action.status_id,
        ...(to ? { auto_moved_at: new Date().toISOString() } : {}),
      })
      .eq('id', link.id)
    return !!to
  } catch (err) {
    console.warn('[copilot-push] could not move the action:', err instanceof Error ? err.message : err)
    return false
  }
}

export type CopilotRefreshResult =
  | { ok: true; link: CopilotTaskLink; pulls: CopilotPull[] }
  | { ok: false; code: 'not_connected' | 'unauthorized' | 'unavailable' | 'not_found'; error: string }

/**
 * Read the issue from GitHub with the person's sign-in, write where it stands
 * onto the link row, and link each pull request working it to the action.
 * Writes go through the caller's client (the link and action_github_pr rows
 * admit any workspace member). Never throws.
 */
export async function refreshCopilotLink(args: {
  link: CopilotTaskLink & { workspace_id?: string }
  workspaceId: string
  userId: string
  supabase: SupabaseClient
  fetchImpl?: typeof fetch
  readToken?: (userId: string) => Promise<string | null>
  /** The client that moves the action (moveCopilotAction). Defaults to the service client. */
  service?: () => SupabaseClient
}): Promise<CopilotRefreshResult> {
  const { link, workspaceId, userId, supabase } = args
  const repo = link.external_scope
  const number = Number(link.external_id)
  if (!repo || !Number.isSafeInteger(number) || number <= 0) {
    return { ok: false, code: 'not_found', error: 'The link names no GitHub issue' }
  }
  try {
    // Only a repository this workspace added. Any member may write a link row,
    // and the read goes with the VIEWER's token, so a row naming some other
    // repository would have the viewer's access read it into the workspace.
    const repos = await workspaceRepos(supabase, workspaceId)
    if (!repos.includes(repo.toLowerCase())) {
      return { ok: false, code: 'not_found', error: `${repo} isn't one of this workspace's repositories` }
    }
    const token = await (args.readToken ?? defaultReadToken)(userId)
    if (!token) return { ok: false, code: 'not_connected', error: 'Connect GitHub to see where Copilot is' }

    let status: CopilotIssueStatus
    try {
      status = await readCopilotIssue(token, repo, number, args.fetchImpl ?? fetch)
    } catch (err) {
      if (err instanceof GithubError) {
        if (err.why === 'unauthorized' || err.why === 'not_connected') return { ok: false, code: 'unauthorized', error: 'Reconnect GitHub to continue' }
        if (err.why === 'not_found') return { ok: false, code: 'not_found', error: `GitHub can't find ${repo}#${number} for your account` }
        return { ok: false, code: 'unavailable', error: 'GitHub could not be read just now' }
      }
      throw err
    }

    const state = copilotStateOf(status)
    const now = new Date().toISOString()
    const { data: updated } = await supabase
      .from('action_external_task')
      .update({ external_state_label: state.label, completed: state.completed, last_synced_at: now })
      .eq('id', link.id)
      .eq('workspace_id', workspaceId)
      .select()
      .maybeSingle()

    const moving = status.pulls.filter((p) => copilotStepFor(p))
    const service = moving.length > 0 ? (args.service ?? getServiceClient)() : null
    for (const pull of status.pulls) {
      const linked = await linkPull(supabase, { workspaceId, actionId: link.action_id, repo, pull, now })
      // The action follows the pull request: in review once Copilot is
      // finished, done only when it is merged.
      if (linked && service && moving.includes(pull)) {
        await moveCopilotAction(service, { workspaceId, actionId: link.action_id, repoFullName: repoOfPullUrl(pull.url) ?? repo, pull })
      }
    }

    return {
      ok: true,
      link: (updated as CopilotTaskLink | null) ?? { ...link, external_state_label: state.label, completed: state.completed, last_synced_at: now },
      pulls: status.pulls,
    }
  } catch (err) {
    console.warn('[copilot-push] refresh failed:', err instanceof Error ? err.message : err)
    return { ok: false, code: 'unavailable', error: 'GitHub could not be read just now' }
  }
}

/** `Owner/Repo` from `https://github.com/Owner/Repo/pull/12`, or null. Pure. */
export function repoOfPullUrl(url: string): string | null {
  const m = /^https:\/\/github\.com\/([^/]+)\/([^/]+)\/pull\/\d+\/?$/.exec(url)
  return m ? `${m[1]}/${m[2]}` : null
}

async function linkPull(
  supabase: SupabaseClient,
  args: { workspaceId: string; actionId: string; repo: string; pull: Pick<CopilotPull, 'number' | 'url' | 'title' | 'state' | 'draft' | 'headBranch'>; now: string },
): Promise<boolean> {
  const { error } = await supabase.from('action_github_pr').upsert(
    {
      workspace_id: args.workspaceId,
      action_id: args.actionId,
      pr_url: args.pull.url,
      // GitHub's own spelling of the repository, from the pull request's URL:
      // the webhook's later updates match rows on the name as GitHub sends it.
      repo_full_name: repoOfPullUrl(args.pull.url) ?? args.repo,
      pr_number: args.pull.number,
      pr_title: args.pull.title || null,
      pr_state: args.pull.state,
      pr_draft: args.pull.draft,
      head_branch: args.pull.headBranch,
      // No created_by: an upsert would overwrite who first linked a pull
      // request that was already on the action.
      last_synced_at: args.now,
    },
    { onConflict: 'action_id,repo_full_name,pr_number' },
  )
  if (error) console.warn('[copilot-push] could not link pull request:', error.message)
  return !error
}

/**
 * The GitHub webhook's half: a pull request event in a repository, for a pull
 * request that works an issue handed to Copilot from an action (its body
 * closes the issue, or a refresh already linked it), links it to that action
 * at once and moves the action as copilotStepFor says, without waiting for a
 * refresh. Only a pull request Copilot itself authored, or one from the
 * repository's own people, counts. SERVICE client (the webhook's). Never
 * throws; answers how many links it wrote.
 */
export async function linkCopilotPullFromWebhook(
  service: SupabaseClient,
  event: {
    repoFullName: string
    issueNumbers: number[]
    pull: Pick<CopilotPull, 'number' | 'url' | 'title' | 'state' | 'draft' | 'headBranch' | 'reviewRequested'>
    authorIsCopilot: boolean
    authorAssociation: string | null
  },
): Promise<number> {
  try {
    const trusted = event.authorIsCopilot || ['OWNER', 'MEMBER', 'COLLABORATOR'].includes(event.authorAssociation ?? '')
    if (!trusted) return 0
    const repo = event.repoFullName.toLowerCase()
    const rows = new Map<string, { workspace_id: string; action_id: string }>()
    if (event.issueNumbers.length > 0) {
      const { data, error } = await service
        .from('action_external_task')
        .select('workspace_id, action_id, external_id')
        .eq('provider', COPILOT_PROVIDER)
        .eq('external_scope', repo)
        .in('external_id', event.issueNumbers.map(String))
      if (error) return 0
      for (const r of (data ?? []) as Array<{ workspace_id: string; action_id: string }>) rows.set(r.action_id, r)
    }
    // A pull request a refresh linked already (Copilot's draft before its body
    // closes the issue): its later events move the action too.
    const { data: prLinks, error: prError } = await service
      .from('action_github_pr')
      .select('action_id')
      .eq('repo_full_name', event.repoFullName)
      .eq('pr_number', event.pull.number)
    if (!prError && prLinks && prLinks.length > 0) {
      const ids = [...new Set((prLinks as Array<{ action_id: string }>).map((r) => r.action_id))].filter((id) => !rows.has(id))
      if (ids.length > 0) {
        const { data: handed } = await service
          .from('action_external_task')
          .select('workspace_id, action_id')
          .eq('provider', COPILOT_PROVIDER)
          .eq('external_scope', repo)
          .in('action_id', ids)
        for (const r of (handed ?? []) as Array<{ workspace_id: string; action_id: string }>) rows.set(r.action_id, r)
      }
    }
    if (rows.size === 0) return 0
    // Only workspaces that added this repository, as the PR automation's fence
    // (pr-automation.ts eligibleWorkspaces): a link row is member-writable and
    // could otherwise name any repository that delivers to this webhook.
    const { data: addedRows, error: addedError } = await service
      .from('workspace_github_repo')
      .select('workspace_id')
      .eq('repo_full_name', repo)
    if (addedError) return 0
    const added = new Set(((addedRows ?? []) as Array<{ workspace_id: string }>).map((r) => r.workspace_id))
    const now = new Date().toISOString()
    let linked = 0
    for (const row of rows.values()) {
      if (!added.has(row.workspace_id)) continue
      if (!(await linkPull(service, { workspaceId: row.workspace_id, actionId: row.action_id, repo, pull: event.pull, now }))) continue
      linked++
      await moveCopilotAction(service, { workspaceId: row.workspace_id, actionId: row.action_id, repoFullName: repoOfPullUrl(event.pull.url) ?? event.repoFullName, pull: event.pull })
    }
    return linked
  } catch (err) {
    console.warn('[copilot-push] webhook link failed:', err instanceof Error ? err.message : err)
    return 0
  }
}
