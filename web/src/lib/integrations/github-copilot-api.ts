/**
 * GitHub's Copilot cloud agent, reached through the Issues API with the
 * person's OWN GitHub sign-in (storedGithubToken; the OAuth app's `repo`
 * scope). GitHub's own guide, "Use cloud agent via the API":
 *
 *   - An issue is handed to Copilot by naming `copilot-swe-agent[bot]` among
 *     its assignees, with an optional `agent_assignment` object
 *     (`target_repo`, `base_branch`, `custom_instructions`, `custom_agent`,
 *     `model`). Creating the issue with both does it in one call.
 *   - Only a USER token works (a personal access token, an OAuth app's token
 *     or a GitHub App's user-to-server token). An installation token does not.
 *   - The cloud agent is on every paid Copilot plan, in every repository
 *     except those of managed user accounts or where an admin switched it off.
 *     Whether it can work on a repository is read from GraphQL's
 *     `suggestedActors(capabilities: [CAN_BE_ASSIGNED])`: when it can, one of
 *     them is the bot `copilot-swe-agent`.
 *
 * Copilot then opens a pull request of its own that closes the issue, which
 * GitHub reports on the issue as `closedByPullRequestsReferences` (and as a
 * cross-reference on its timeline); `pullRequestsForIssue` reads both.
 *
 * Every call takes `fetchImpl` so tests never reach GitHub. Failures are
 * GithubError with the shared reasons (reviews-server.ts), so a route maps
 * them with the same githubFailure() the Reviews routes use.
 */
import { GithubError, type GithubFailure } from '@/lib/github/reviews-server'

const API = 'https://api.github.com'
const TIMEOUT_MS = 15_000

/** The assignee login the REST Issues API takes for Copilot. */
export const COPILOT_ASSIGNEE = 'copilot-swe-agent[bot]'
/** The same bot as GraphQL names it (suggestedActors, author logins). */
export const COPILOT_BOT_LOGIN = 'copilot-swe-agent'

/** Logins Copilot's pull requests and comments are authored under. */
const COPILOT_AUTHOR_LOGINS = new Set(['copilot', 'copilot-swe-agent', 'copilot-swe-agent[bot]'])

export function isCopilotLogin(login: string | null | undefined): boolean {
  return typeof login === 'string' && COPILOT_AUTHOR_LOGINS.has(login.toLowerCase())
}

type FetchImpl = typeof fetch

function headers(token: string): Record<string, string> {
  return {
    Authorization: `Bearer ${token}`,
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
  }
}

function failureOf(res: Response): GithubFailure {
  if (res.status === 401) return 'unauthorized'
  if (res.status === 429 || (res.status === 403 && (res.headers.get('x-ratelimit-remaining') === '0' || res.headers.has('retry-after')))) {
    return 'rate_limited'
  }
  // A 403 that isn't a rate limit is a refusal for this repository (no push
  // access, an organization that restricts the OAuth app), not a dead sign-in:
  // "reconnect" would not fix it, so it reads as no access.
  if (res.status === 403 || res.status === 404 || res.status === 410) return 'not_found'
  return 'unavailable'
}

/** `owner/repo` split, or null when it isn't one. */
export function splitRepo(repoFullName: string): { owner: string; name: string } | null {
  const parts = repoFullName.split('/')
  if (parts.length !== 2 || !parts[0] || !parts[1]) return null
  return { owner: parts[0], name: parts[1] }
}

async function graphql(
  token: string,
  query: string,
  variables: Record<string, unknown>,
  fetchImpl: FetchImpl,
): Promise<Record<string, unknown>> {
  let res: Response
  try {
    res = await fetchImpl(`${API}/graphql`, {
      method: 'POST',
      headers: { ...headers(token), 'Content-Type': 'application/json' },
      body: JSON.stringify({ query, variables }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    })
  } catch {
    throw new GithubError('unavailable')
  }
  if (!res.ok) throw new GithubError(failureOf(res))
  const json = (await res.json().catch(() => null)) as
    | { data?: Record<string, unknown>; errors?: Array<{ type?: string; message?: string }> }
    | null
  if (!json) throw new GithubError('unavailable')
  if (json.errors?.length && !json.data) {
    const type = json.errors[0]?.type
    throw new GithubError(
      type === 'RATE_LIMITED' ? 'rate_limited' : type === 'NOT_FOUND' ? 'not_found' : 'unavailable',
      json.errors[0]?.message,
    )
  }
  return json.data ?? {}
}

const ACTORS_QUERY = `
query CopilotAssignable($owner: String!, $name: String!) {
  repository(owner: $owner, name: $name) {
    defaultBranchRef { name }
    suggestedActors(capabilities: [CAN_BE_ASSIGNED], first: 100) {
      nodes { login __typename }
    }
  }
}`

export interface CopilotAvailability {
  /** Copilot's cloud agent can be assigned on this repository. */
  available: boolean
  /** The repository's default branch, when GitHub said. */
  defaultBranch: string | null
}

/**
 * Whether Copilot's cloud agent can take issues on this repository, for this
 * person: GitHub lists it among the assignable actors only when their plan,
 * the repository's owner and its settings all allow it.
 */
export async function copilotAvailability(
  token: string,
  repoFullName: string,
  fetchImpl: FetchImpl = fetch,
): Promise<CopilotAvailability> {
  const repo = splitRepo(repoFullName)
  if (!repo) throw new GithubError('not_found')
  const data = await graphql(token, ACTORS_QUERY, { owner: repo.owner, name: repo.name }, fetchImpl)
  const repository = data.repository as
    | { defaultBranchRef?: { name?: unknown } | null; suggestedActors?: { nodes?: Array<{ login?: unknown } | null> } }
    | null
    | undefined
  if (!repository) throw new GithubError('not_found')
  const nodes = repository.suggestedActors?.nodes ?? []
  const available = nodes.some((n) => typeof n?.login === 'string' && n.login.toLowerCase() === COPILOT_BOT_LOGIN)
  const branch = repository.defaultBranchRef?.name
  return { available, defaultBranch: typeof branch === 'string' && branch ? branch : null }
}

export interface CreateCopilotIssueInput {
  repoFullName: string
  title: string
  body: string
  /** The branch Copilot starts from. Absent: the repository's default branch. */
  baseBranch?: string | null
  /** Extra guidance for Copilot beyond the issue's own text. */
  customInstructions?: string | null
}

export interface CopilotIssue {
  number: number
  /** GraphQL node id. */
  nodeId: string | null
  url: string
  title: string
  state: 'open' | 'closed'
  /** Copilot is among the issue's assignees in GitHub's answer. */
  copilotAssigned: boolean
}

function issueFrom(raw: Record<string, unknown>): CopilotIssue {
  const assignees = Array.isArray(raw.assignees) ? (raw.assignees as Array<{ login?: unknown }>) : []
  return {
    number: raw.number as number,
    nodeId: typeof raw.node_id === 'string' ? raw.node_id : null,
    url: raw.html_url as string,
    title: typeof raw.title === 'string' ? raw.title : '',
    state: raw.state === 'closed' ? 'closed' : 'open',
    copilotAssigned: assignees.some((a) => typeof a?.login === 'string' && isCopilotLogin(a.login)),
  }
}

/**
 * Create the issue already assigned to Copilot. GitHub refuses with 422 when
 * Copilot can't be assigned there, which is `unavailable` to a caller that
 * didn't check copilotAvailability first.
 */
export async function createCopilotIssue(
  token: string,
  input: CreateCopilotIssueInput,
  fetchImpl: FetchImpl = fetch,
): Promise<CopilotIssue> {
  const repo = splitRepo(input.repoFullName)
  if (!repo) throw new GithubError('not_found')
  const agentAssignment: Record<string, string> = { target_repo: input.repoFullName }
  if (input.baseBranch) agentAssignment.base_branch = input.baseBranch
  if (input.customInstructions) agentAssignment.custom_instructions = input.customInstructions
  let res: Response
  try {
    res = await fetchImpl(`${API}/repos/${repo.owner}/${repo.name}/issues`, {
      method: 'POST',
      headers: { ...headers(token), 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: input.title,
        body: input.body,
        assignees: [COPILOT_ASSIGNEE],
        agent_assignment: agentAssignment,
      }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    })
  } catch {
    throw new GithubError('unavailable')
  }
  if (!res.ok) {
    const detail = await res.text().catch(() => '')
    throw new GithubError(failureOf(res), detail ? detail.slice(0, 300) : undefined)
  }
  const raw = (await res.json().catch(() => null)) as Record<string, unknown> | null
  if (!raw || typeof raw.number !== 'number' || typeof raw.html_url !== 'string') throw new GithubError('unavailable')
  return issueFrom(raw)
}

/**
 * Close an issue nobody will work on (a push that lost the link race), and
 * take Copilot off it first so the agent doesn't start. Best-effort: never
 * throws, says whether both calls went through.
 */
export async function closeOrphanedIssue(
  token: string,
  repoFullName: string,
  issueNumber: number,
  fetchImpl: FetchImpl = fetch,
): Promise<boolean> {
  const repo = splitRepo(repoFullName)
  if (!repo) return false
  const base = `${API}/repos/${repo.owner}/${repo.name}/issues/${issueNumber}`
  try {
    const unassign = await fetchImpl(`${base}/assignees`, {
      method: 'DELETE',
      headers: { ...headers(token), 'Content-Type': 'application/json' },
      body: JSON.stringify({ assignees: [COPILOT_ASSIGNEE] }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    })
    const close = await fetchImpl(base, {
      method: 'PATCH',
      headers: { ...headers(token), 'Content-Type': 'application/json' },
      body: JSON.stringify({ state: 'closed', state_reason: 'not_planned' }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    })
    return unassign.ok && close.ok
  } catch {
    return false
  }
}

const ISSUE_QUERY = `
query CopilotIssue($owner: String!, $name: String!, $number: Int!) {
  repository(owner: $owner, name: $name) {
    issue(number: $number) {
      state
      stateReason
      title
      url
      assignees(first: 20) { nodes { login } }
      closedByPullRequestsReferences(first: 10, includeClosedPrs: true) {
        nodes { number url title state isDraft headRefName author { login } reviewRequests(first: 1) { totalCount } }
      }
      timelineItems(first: 50, itemTypes: [CROSS_REFERENCED_EVENT]) {
        nodes {
          ... on CrossReferencedEvent {
            source {
              ... on PullRequest {
                number url title state isDraft headRefName
                author { login }
                reviewRequests(first: 1) { totalCount }
                repository { nameWithOwner }
              }
            }
          }
        }
      }
    }
  }
}`

export interface CopilotPull {
  number: number
  url: string
  title: string
  /** `open`, `closed` or `merged`, as action_github_pr keeps it. */
  state: 'open' | 'closed' | 'merged'
  draft: boolean
  headBranch: string | null
  byCopilot: boolean
  /** Someone's review is asked for: Copilot asks the person who assigned it once it has finished, while its pull request may still be a draft. */
  reviewRequested?: boolean
}

export interface CopilotIssueStatus {
  state: 'open' | 'closed'
  /** GitHub's reason for a close: `COMPLETED`, `NOT_PLANNED`, `DUPLICATE`, or null. */
  stateReason: string | null
  copilotAssigned: boolean
  /** Copilot's pull requests (and any other that closes the issue), newest number first. */
  pulls: CopilotPull[]
}

function pullFrom(raw: Record<string, unknown> | null | undefined): CopilotPull | null {
  if (!raw || typeof raw.number !== 'number' || typeof raw.url !== 'string') return null
  const state = raw.state === 'MERGED' ? 'merged' : raw.state === 'CLOSED' ? 'closed' : 'open'
  const author = (raw.author as { login?: unknown } | null | undefined)?.login
  const requested = (raw.reviewRequests as { totalCount?: unknown } | null | undefined)?.totalCount
  return {
    number: raw.number,
    url: raw.url,
    title: typeof raw.title === 'string' ? raw.title : '',
    state,
    draft: raw.isDraft === true,
    headBranch: typeof raw.headRefName === 'string' ? raw.headRefName : null,
    byCopilot: isCopilotLogin(typeof author === 'string' ? author : null),
    reviewRequested: typeof requested === 'number' && requested > 0,
  }
}

/**
 * The issue's state and the pull requests that work it: those GitHub says
 * close it, and those Copilot opened that mention it (a draft Copilot opens
 * before its body says "Fixes #N" shows only as a cross-reference). A
 * cross-reference from another repository, or from someone else's pull
 * request that only mentions the issue, is not counted.
 */
export async function readCopilotIssue(
  token: string,
  repoFullName: string,
  issueNumber: number,
  fetchImpl: FetchImpl = fetch,
): Promise<CopilotIssueStatus> {
  const repo = splitRepo(repoFullName)
  if (!repo) throw new GithubError('not_found')
  const data = await graphql(token, ISSUE_QUERY, { owner: repo.owner, name: repo.name, number: issueNumber }, fetchImpl)
  const issue = (data.repository as { issue?: Record<string, unknown> | null } | null | undefined)?.issue
  if (!issue) throw new GithubError('not_found')

  // Keyed by URL: a pull request from another repository can close the issue
  // too, and its number can equal one of this repository's.
  const pulls = new Map<string, CopilotPull>()
  const closing = (issue.closedByPullRequestsReferences as { nodes?: Array<Record<string, unknown> | null> } | undefined)?.nodes ?? []
  for (const node of closing) {
    const pull = pullFrom(node)
    if (pull) pulls.set(pull.url, pull)
  }
  const timeline = (issue.timelineItems as { nodes?: Array<{ source?: Record<string, unknown> | null } | null> } | undefined)?.nodes ?? []
  for (const item of timeline) {
    const source = item?.source
    const sourceRepo = (source?.repository as { nameWithOwner?: unknown } | undefined)?.nameWithOwner
    if (typeof sourceRepo !== 'string' || sourceRepo.toLowerCase() !== repoFullName.toLowerCase()) continue
    const pull = pullFrom(source)
    if (pull && pull.byCopilot && !pulls.has(pull.url)) pulls.set(pull.url, pull)
  }

  const assignees = (issue.assignees as { nodes?: Array<{ login?: unknown } | null> } | undefined)?.nodes ?? []
  return {
    state: issue.state === 'CLOSED' ? 'closed' : 'open',
    stateReason: typeof issue.stateReason === 'string' ? issue.stateReason : null,
    copilotAssigned: assignees.some((a) => typeof a?.login === 'string' && isCopilotLogin(a.login)),
    pulls: [...pulls.values()].sort((a, b) => b.number - a.number),
  }
}

/**
 * Issue numbers a pull request's body says it closes in its own repository
 * ("Fixes #12", "closes #3", "Resolves #40"). Pure.
 */
export function closingIssueNumbers(body: string | null | undefined): number[] {
  if (!body) return []
  const re = /\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?)\s*:?\s+#(\d{1,7})\b/gi
  return [...new Set([...body.matchAll(re)].map((m) => Number(m[1])))].filter((n) => Number.isSafeInteger(n) && n > 0)
}
