/**
 * The Reviews page's pure half (docs/plans/github-reviews.md, phase 1): the
 * search a section and its filters make, the GraphQL that reads it, what a
 * pull request looks like once read, its board column, and whether the
 * person may merge it from here.
 *
 * Every pull request is read live from GitHub with the person's own token
 * (./reviews-server.ts); nothing here is stored. Filter values the person
 * types are checked against GitHub's own shapes (an `owner/name`, a login, a
 * label's text) before they become a qualifier, so no value can add a
 * qualifier of its own.
 *
 * Client-safe and pure.
 */

/** Whose pull requests: the page's menu. `any`, everything with the person's name on it, is where it opens. */
export const REVIEW_SECTIONS = ['any', 'review_requests', 'authored', 'assigned', 'involves', 'repositories'] as const
export type ReviewSection = (typeof REVIEW_SECTIONS)[number]

export const SECTION_LABEL: Record<ReviewSection, string> = {
  any: 'From anyone',
  review_requests: 'Asked for my review',
  authored: 'Opened by me or my agents',
  assigned: 'Assigned to me',
  involves: 'Mentions me, or I commented',
  repositories: 'Everything in my repositories',
}

/** What the page says when a choice finds nothing. */
export const SECTION_NOTHING: Record<ReviewSection, string> = {
  any: 'No pull requests yet. When you or an agent opens one on GitHub, it shows up here.',
  review_requests: 'None asked for your review',
  authored: 'None opened by you or your agents',
  assigned: 'None assigned to you',
  involves: 'None mention you, and you commented on none',
  repositories: 'None in your repositories',
}

/** GitHub's search with OR and brackets needs its advanced type (SEARCH_QUERY). `involves` leaves out review requests. */
const SECTION_QUALIFIER: Record<ReviewSection, string> = {
  any: '(involves:@me OR review-requested:@me)',
  review_requests: 'review-requested:@me',
  // Copilot opens its pull requests as itself, assigned to whoever asked for them.
  authored: '(author:@me OR (author:app/copilot-swe-agent assignee:@me))',
  assigned: 'assignee:@me',
  involves: '(mentions:@me OR commenter:@me)',
  repositories: 'user:@me',
}

/** The open ones that wait for the person's review, theirs or a team's of theirs. */
export const ASKED_QUERY = 'is:pr archived:false is:open review-requested:@me'

export const REVIEW_STATES = ['open', 'closed', 'all'] as const
export type ReviewStateFilter = (typeof REVIEW_STATES)[number]

export const REVIEW_DECISIONS = ['none', 'required', 'approved', 'changes_requested'] as const
export type ReviewDecisionFilter = (typeof REVIEW_DECISIONS)[number]

export const REVIEW_SORTS = ['updated', 'created'] as const
export type ReviewSort = (typeof REVIEW_SORTS)[number]

export const LINKED_FILTERS = ['any', 'linked', 'unlinked'] as const
export type LinkedFilter = (typeof LINKED_FILTERS)[number]

export interface ReviewFilters {
  section: ReviewSection
  state: ReviewStateFilter
  repo?: string | null
  author?: string | null
  assignee?: string | null
  label?: string | null
  review?: ReviewDecisionFilter | null
  linked?: LinkedFilter
  sort: ReviewSort
}

/** `owner/name`, as GitHub allows them. */
export const REPO_RE = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})\/[A-Za-z0-9._-]{1,100}$/
/** A GitHub login (39 at most, letters, digits and single hyphens, not at either end), or `@me`. */
export const LOGIN_RE = /^(?:@me|[A-Za-z0-9](?:[A-Za-z0-9]|-(?=[A-Za-z0-9])){0,38})$/
/** A label's text: no quotes, backslashes or line breaks (it goes inside a quoted qualifier). */
const LABEL_RE = /^[^"\\\r\n]{1,50}$/

function oneOf<T extends string>(list: readonly T[], value: unknown, fallback: T): T {
  return typeof value === 'string' && (list as readonly string[]).includes(value) ? (value as T) : fallback
}

function clean(value: unknown, re: RegExp): string | null {
  if (typeof value !== 'string') return null
  const v = value.trim()
  return v && re.test(v) ? v : null
}

/** The filters from a request's query string: anything malformed is dropped (never passed on). */
export function parseReviewFilters(params: URLSearchParams | Record<string, string | null | undefined>): ReviewFilters {
  const get = (k: string): string | null => (params instanceof URLSearchParams ? params.get(k) : (params[k] ?? null))
  const review = get('review')
  return {
    section: oneOf(REVIEW_SECTIONS, get('section'), 'any'),
    state: oneOf(REVIEW_STATES, get('state'), 'open'),
    repo: clean(get('repo'), REPO_RE),
    author: clean(get('author'), LOGIN_RE),
    assignee: clean(get('assignee'), LOGIN_RE),
    label: clean(get('label'), LABEL_RE),
    review: review && (REVIEW_DECISIONS as readonly string[]).includes(review) ? (review as ReviewDecisionFilter) : null,
    linked: oneOf(LINKED_FILTERS, get('linked'), 'any'),
    sort: oneOf(REVIEW_SORTS, get('sort'), 'updated'),
  }
}

/** The filters as a query string for the page's own fetch (defaults left out). */
export function reviewFiltersQuery(f: ReviewFilters): string {
  const p = new URLSearchParams()
  p.set('section', f.section)
  if (f.state !== 'open') p.set('state', f.state)
  if (f.repo) p.set('repo', f.repo)
  if (f.author) p.set('author', f.author)
  if (f.assignee) p.set('assignee', f.assignee)
  if (f.label) p.set('label', f.label)
  if (f.review) p.set('review', f.review)
  if (f.linked && f.linked !== 'any') p.set('linked', f.linked)
  if (f.sort !== 'updated') p.set('sort', f.sort)
  return p.toString()
}

/** GitHub's search query for a section and its (already parsed) filters. */
export function buildSearchQuery(f: ReviewFilters): string {
  const parts = ['is:pr', 'archived:false', SECTION_QUALIFIER[f.section]]
  if (f.state === 'open') parts.push('is:open')
  if (f.state === 'closed') parts.push('is:closed')
  if (f.repo && REPO_RE.test(f.repo)) parts.push(`repo:${f.repo}`)
  if (f.author && LOGIN_RE.test(f.author)) parts.push(`author:${f.author}`)
  if (f.assignee && LOGIN_RE.test(f.assignee)) parts.push(`assignee:${f.assignee}`)
  if (f.label && LABEL_RE.test(f.label)) parts.push(`label:"${f.label}"`)
  if (f.review === 'none') parts.push('review:none')
  if (f.review === 'required') parts.push('review:required')
  if (f.review === 'approved') parts.push('review:approved')
  if (f.review === 'changes_requested') parts.push('review:changes_requested')
  parts.push(f.sort === 'created' ? 'sort:created-desc' : 'sort:updated-desc')
  return parts.join(' ')
}

/** The fields every pull request is read with (search and one pull request alike). */
const PR_FIELDS = `
  id
  number
  title
  url
  state
  isDraft
  merged
  mergeable
  mergeStateStatus
  reviewDecision
  createdAt
  updatedAt
  additions
  deletions
  changedFiles
  headRefName
  headRefOid
  baseRefName
  viewerCanUpdate
  viewerDidAuthor
  author { login avatarUrl }
  labels(first: 10) { nodes { name color } }
  assignees(first: 10) { nodes { login avatarUrl } }
  repository { nameWithOwner viewerPermission mergeCommitAllowed squashMergeAllowed rebaseMergeAllowed }
  commits(last: 1) { nodes { commit { committedDate statusCheckRollup { state } } } }
  comments(last: 10) { nodes { createdAt author { __typename login } } }
  reviews(last: 20) { nodes { submittedAt state body author { __typename login } } }
  reviewThreads(last: 20) { nodes { isResolved comments(last: 5) { nodes { createdAt author { __typename login } } } } }
  timelineItems(last: 10, itemTypes: [REVIEW_REQUESTED_EVENT]) { nodes { ... on ReviewRequestedEvent { createdAt requestedReviewer { __typename ... on User { login } } } } }
`

export const SEARCH_QUERY = `
query ReviewsSearch($q: String!, $first: Int!, $after: String, $askedQ: String!, $withAsked: Boolean!) {
  viewer { login databaseId }
  asked: search(query: $askedQ, type: ISSUE_ADVANCED, first: 100) @include(if: $withAsked) { nodes { ... on PullRequest { id } } }
  search(query: $q, type: ISSUE_ADVANCED, first: $first, after: $after) {
    issueCount
    pageInfo { hasNextPage endCursor }
    nodes { ... on PullRequest { ${PR_FIELDS} } }
  }
}`

export const PULL_QUERY = `
query ReviewsPull($owner: String!, $name: String!, $number: Int!) {
  viewer { login databaseId }
  repository(owner: $owner, name: $name) {
    pullRequest(number: $number) {
      ${PR_FIELDS}
      body
      commits(last: 1) {
        nodes {
          commit {
            committedDate
            statusCheckRollup {
              state
              contexts(first: 50) {
                nodes {
                  __typename
                  ... on CheckRun { name conclusion status detailsUrl }
                  ... on StatusContext { context state targetUrl }
                }
              }
            }
          }
        }
      }
    }
  }
}`

export type RollupState = 'SUCCESS' | 'FAILURE' | 'ERROR' | 'PENDING' | 'EXPECTED' | null
export type MergeMethod = 'merge' | 'squash' | 'rebase'

/** A pull request as the page shows it. */
export interface ReviewPr {
  id: string
  repo: string
  number: number
  title: string
  url: string
  state: 'open' | 'closed' | 'merged'
  draft: boolean
  /** GitHub's MERGEABLE / CONFLICTING / UNKNOWN. */
  mergeable: string | null
  /** GitHub's CLEAN / BLOCKED / BEHIND / DIRTY / UNSTABLE / HAS_HOOKS / DRAFT / UNKNOWN. */
  mergeState: string | null
  /** APPROVED / CHANGES_REQUESTED / REVIEW_REQUIRED, or null (no review required). */
  reviewDecision: string | null
  checks: RollupState
  createdAt: string
  updatedAt: string
  additions: number
  deletions: number
  changedFiles: number
  headRef: string | null
  headSha: string | null
  baseRef: string | null
  author: { login: string; avatarUrl: string | null } | null
  labels: Array<{ name: string; color: string | null }>
  assignees: Array<{ login: string; avatarUrl: string | null }>
  /** The person's permission on the repository (ADMIN, MAINTAIN, WRITE, TRIAGE, READ). */
  permission: string | null
  mergeMethods: MergeMethod[]
  /** GitHub says the person opened it: they did, or an agent working under their name. */
  byViewer: boolean
  /** Theirs to look after: opened under their name, or assigned to them (as Copilot's are). */
  mine: boolean
  /** Their review is asked for, or a team's of theirs (filled from the search's `asked`), and since when. */
  reviewAsked: boolean
  reviewAskedAt: string | null
  /** The last push, as near as GitHub tells it: the head commit's date, never before the pull request was opened. */
  pushedAt: string | null
  /** Since when another reviewer's request for changes stands. */
  changesAskedAt: string | null
  /** The person asked for changes themselves: it waits for its author, not for them. */
  changesByViewer: boolean
  /** The newest comment from another person that no reply or push has followed (never a bot's). */
  unansweredAt: string | null
  /** The actions this pull request is linked to that the person can see (filled by the server). */
  linked: Array<{ id: string; identifier: string | null; title: string | null }>
}

type Json = Record<string, unknown>
const obj = (v: unknown): Json => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Json) : {})
const str = (v: unknown): string | null => (typeof v === 'string' ? v : null)
const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0)
const nodes = (v: unknown): Json[] => (Array.isArray(obj(v).nodes) ? (obj(v).nodes as unknown[]).map(obj) : [])

interface Said {
  at: string
  login: string
  bot: boolean
}

/** Who said something, and when; null without a date or an author (a deleted account). */
function said(node: Json, dateField: 'createdAt' | 'submittedAt' = 'createdAt'): Said | null {
  const at = str(node[dateField])
  const author = obj(node.author)
  const login = str(author.login)
  if (!at || !login) return null
  return { at, login, bot: author.__typename === 'Bot' || /(?:\[bot\]|-bot)$/i.test(login) }
}

const later = (a: string | null, b: string | null): string | null => (!a ? b : !b ? a : Date.parse(a) >= Date.parse(b) ? a : b)

/** Since when another reviewer's request for changes stands, and whether the viewer's own does: each reviewer's last word counts. */
function changesAsked(n: Json, viewer: string | null): { since: string | null; byViewer: boolean } {
  const last = new Map<string, { state: string; at: string }>()
  for (const review of nodes(n.reviews)) {
    const who = said(review, 'submittedAt')
    const state = str(review.state)
    if (who && (state === 'APPROVED' || state === 'CHANGES_REQUESTED' || state === 'DISMISSED')) last.set(who.login, { state, at: who.at })
  }
  let since: string | null = null
  let byViewer = false
  for (const [login, { state, at }] of last) {
    if (state !== 'CHANGES_REQUESTED') continue
    if (viewer && login.toLowerCase() === viewer.toLowerCase()) byViewer = true
    else if (!since || Date.parse(at) < Date.parse(since)) since = at
  }
  return { since, byViewer }
}

/** When the viewer was last asked for a review: by name, else through a team (GitHub doesn't say whose to every token). */
function askedAt(n: Json, viewer: string | null): string | null {
  let byName: string | null = null
  let byTeam: string | null = null
  for (const event of nodes(n.timelineItems)) {
    const who = obj(event.requestedReviewer)
    const at = str(event.createdAt)
    if (viewer && str(who.login)?.toLowerCase() === viewer.toLowerCase()) byName = later(byName, at)
    else if (who.__typename === 'Team') byTeam = later(byTeam, at)
  }
  return byName ?? byTeam
}

/** The newest comment from another person with no word from the viewer, and no push, after it. */
function unansweredSince(n: Json, viewer: string | null, pushedAt: string | null): string | null {
  if (!viewer) return null
  const me = viewer.toLowerCase()
  const all = [
    ...nodes(n.comments).map((c) => said(c)),
    // A review's own words; an approval's ask nothing.
    ...nodes(n.reviews).filter((r) => r.state !== 'APPROVED' && r.state !== 'PENDING' && !!str(r.body)?.trim()).map((r) => said(r, 'submittedAt')),
    // A resolved thread asks nothing any more, but the viewer's reply in it still answers.
    ...nodes(n.reviewThreads).flatMap((t) => nodes(t.comments).map((c) => said(c)).filter((s) => t.isResolved !== true || s?.login.toLowerCase() === me)),
  ].filter((s): s is Said => !!s)
  let answered = pushedAt
  let asked: string | null = null
  for (const s of all) {
    if (s.login.toLowerCase() === me) answered = later(answered, s.at)
    else if (!s.bot) asked = later(asked, s.at)
  }
  if (!asked) return null
  return answered && Date.parse(answered) >= Date.parse(asked) ? null : asked
}

/** One GraphQL PullRequest node as a ReviewPr, or null for anything else (an issue, a node GitHub hid). `viewer`: the person's own login. */
export function normalizePr(raw: unknown, viewer: string | null = null): ReviewPr | null {
  const n = obj(raw)
  const repo = obj(n.repository)
  const repoName = str(repo.nameWithOwner)
  if (!str(n.id) || typeof n.number !== 'number' || !repoName) return null
  const rollup = obj(obj(obj(nodes(n.commits)[0]).commit).statusCheckRollup)
  const state = n.merged === true ? 'merged' : str(n.state) === 'OPEN' ? 'open' : 'closed'
  const methods: MergeMethod[] = []
  if (repo.squashMergeAllowed === true) methods.push('squash')
  if (repo.mergeCommitAllowed === true) methods.push('merge')
  if (repo.rebaseMergeAllowed === true) methods.push('rebase')
  const author = obj(n.author)
  const assignees = nodes(n.assignees).filter((a) => str(a.login)).map((a) => ({ login: str(a.login)!, avatarUrl: str(a.avatarUrl) }))
  const byViewer = n.viewerDidAuthor === true
  const pushedAt = later(str(obj(obj(nodes(n.commits)[0]).commit).committedDate), str(n.createdAt))
  const changes = changesAsked(n, viewer)
  return {
    id: str(n.id)!,
    repo: repoName,
    number: n.number,
    title: str(n.title) ?? '',
    url: str(n.url) ?? `https://github.com/${repoName}/pull/${n.number}`,
    state,
    draft: n.isDraft === true,
    mergeable: str(n.mergeable),
    mergeState: str(n.mergeStateStatus),
    reviewDecision: str(n.reviewDecision),
    checks: (str(rollup.state) as RollupState) ?? null,
    createdAt: str(n.createdAt) ?? '',
    updatedAt: str(n.updatedAt) ?? '',
    additions: num(n.additions),
    deletions: num(n.deletions),
    changedFiles: num(n.changedFiles),
    headRef: str(n.headRefName),
    headSha: str(n.headRefOid),
    baseRef: str(n.baseRefName),
    author: str(author.login) ? { login: str(author.login)!, avatarUrl: str(author.avatarUrl) } : null,
    labels: nodes(n.labels).filter((l) => str(l.name)).map((l) => ({ name: str(l.name)!, color: str(l.color) })),
    assignees,
    permission: str(repo.viewerPermission),
    mergeMethods: methods,
    byViewer,
    mine: byViewer || (!!viewer && assignees.some((a) => a.login.toLowerCase() === viewer.toLowerCase())),
    reviewAsked: false,
    reviewAskedAt: askedAt(n, viewer),
    pushedAt,
    changesAskedAt: changes.since,
    changesByViewer: changes.byViewer,
    unansweredAt: unansweredSince(n, viewer, pushedAt),
    linked: [],
  }
}

export const BOARD_COLUMNS = ['draft', 'in_review', 'checks_failing', 'conflicts', 'ready', 'merged'] as const
export type BoardColumn = (typeof BOARD_COLUMNS)[number]

export const BOARD_COLUMN_LABEL: Record<BoardColumn, string> = {
  draft: 'Draft',
  in_review: 'In review',
  checks_failing: 'Checks failing',
  conflicts: 'Conflicts',
  ready: 'Ready to merge',
  merged: 'Merged',
}

const MERGEABLE_STATES = new Set(['CLEAN', 'HAS_HOOKS'])
const WRITE_PERMISSIONS = new Set(['ADMIN', 'MAINTAIN', 'WRITE'])

/** Checks that pass: every one succeeded, or there are none. */
export function checksPass(pr: Pick<ReviewPr, 'checks'>): boolean {
  return pr.checks === 'SUCCESS' || pr.checks === null
}

/** Approved, or a repository that requires no review. */
function reviewed(pr: Pick<ReviewPr, 'reviewDecision'>): boolean {
  return pr.reviewDecision === 'APPROVED' || pr.reviewDecision === null
}

/**
 * The board column a pull request sits in, first match winning: merged,
 * draft, conflicts, failing checks, ready, else in review. A closed one that
 * never merged has none (null).
 */
export function boardColumn(pr: Pick<ReviewPr, 'state' | 'draft' | 'mergeable' | 'mergeState' | 'checks' | 'reviewDecision'>): BoardColumn | null {
  if (pr.state === 'merged') return 'merged'
  if (pr.state !== 'open') return null
  if (pr.draft) return 'draft'
  if (pr.mergeable === 'CONFLICTING' || pr.mergeState === 'DIRTY') return 'conflicts'
  if (pr.checks === 'FAILURE' || pr.checks === 'ERROR') return 'checks_failing'
  if (reviewed(pr) && checksPass(pr) && MERGEABLE_STATES.has(pr.mergeState ?? '')) return 'ready'
  return 'in_review'
}

/** Why the person can't merge it from here, or null when they can. Pure; the server checks it again before merging. */
export function mergeBlocker(pr: Pick<ReviewPr, 'state' | 'draft' | 'mergeable' | 'mergeState' | 'checks' | 'reviewDecision' | 'permission' | 'mergeMethods' | 'headSha'>): string | null {
  if (pr.state !== 'open') return 'It is not open.'
  if (pr.draft) return 'It is a draft.'
  if (!WRITE_PERMISSIONS.has(pr.permission ?? '')) return 'Your GitHub access to this repository does not allow merging.'
  if (pr.mergeable === 'CONFLICTING' || pr.mergeState === 'DIRTY') return 'It has conflicts.'
  if (!checksPass(pr)) return pr.checks === 'PENDING' || pr.checks === 'EXPECTED' ? 'Its checks are still running.' : 'Its checks are failing.'
  if (!reviewed(pr)) return 'It is not approved yet.'
  if (!MERGEABLE_STATES.has(pr.mergeState ?? '')) return 'GitHub does not say it is ready to merge yet.'
  if (pr.mergeMethods.length === 0) return 'The repository allows no merge method.'
  if (!pr.headSha) return 'Its head commit is unknown.'
  return null
}

/** One check on the pull request's head commit, as the panel lists it. */
export interface ReviewCheck {
  name: string
  /** success, failure, pending, neutral, skipped… (lower case). */
  outcome: string
  url: string | null
}

/** The checks out of a PULL_QUERY answer's head commit. */
export function normalizeChecks(rawPr: unknown): ReviewCheck[] {
  const rollup = obj(obj(obj(nodes(obj(rawPr).commits)[0]).commit).statusCheckRollup)
  return nodes(rollup.contexts)
    .map((c): ReviewCheck | null => {
      if (c.__typename === 'CheckRun') {
        const status = str(c.status)
        const outcome = status && status !== 'COMPLETED' ? 'pending' : (str(c.conclusion) ?? 'pending').toLowerCase()
        return { name: str(c.name) ?? 'Check', outcome, url: str(c.detailsUrl) }
      }
      if (c.__typename === 'StatusContext') {
        return { name: str(c.context) ?? 'Status', outcome: (str(c.state) ?? 'pending').toLowerCase(), url: str(c.targetUrl) }
      }
      return null
    })
    .filter((c): c is ReviewCheck => !!c)
}

/** One changed file, as REST's `pulls/{n}/files` gives it. */
export interface ReviewFile {
  filename: string
  status: string
  additions: number
  deletions: number
  /** The unified diff hunk text; absent for a binary or a too-large file. */
  patch: string | null
  previousFilename: string | null
}

export function normalizeFiles(raw: unknown): ReviewFile[] {
  if (!Array.isArray(raw)) return []
  return raw.map(obj).filter((f) => str(f.filename)).map((f) => ({
    filename: str(f.filename)!,
    status: str(f.status) ?? 'modified',
    additions: num(f.additions),
    deletions: num(f.deletions),
    patch: str(f.patch),
    previousFilename: str(f.previous_filename),
  }))
}

export type DiffLineKind = 'hunk' | 'add' | 'del' | 'ctx' | 'note'
export interface DiffLine {
  kind: DiffLineKind
  text: string
  oldNo: number | null
  newNo: number | null
}

/** A file's patch as numbered lines, for the read-only diff. */
export function parsePatch(patch: string): DiffLine[] {
  const out: DiffLine[] = []
  let oldNo = 0
  let newNo = 0
  for (const line of patch.split('\n')) {
    const hunk = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(line)
    if (hunk) {
      oldNo = Number(hunk[1])
      newNo = Number(hunk[2])
      out.push({ kind: 'hunk', text: line, oldNo: null, newNo: null })
    } else if (line.startsWith('\\')) {
      out.push({ kind: 'note', text: line, oldNo: null, newNo: null })
    } else if (line.startsWith('+')) {
      out.push({ kind: 'add', text: line.slice(1), oldNo: null, newNo: newNo++ })
    } else if (line.startsWith('-')) {
      out.push({ kind: 'del', text: line.slice(1), oldNo: oldNo++, newNo: null })
    } else {
      out.push({ kind: 'ctx', text: line.slice(1), oldNo: oldNo++, newNo: newNo++ })
    }
  }
  return out
}

/** A pull request's key across the page: `owner/name#12`. */
export const prKey = (repo: string, number: number): string => `${repo}#${number}`
