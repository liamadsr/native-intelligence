/**
 * What a pull request asks of the person (the Reviews page's "Needs you"),
 * beside the board's own stages (./reviews.ts boardColumn). The one place it
 * is worked out: the list, the phone and the left column's dot all read it.
 *
 * In this order, the first that fits:
 *   review  their review is asked for
 *   ready   it merges: no conflicts, its checks pass or it has none, and
 *           they may merge it (mergeBlocker)
 *   draft   an agent's draft with no checks failing or running, and nothing
 *           pushed for 30 minutes
 *   fix     one of theirs with failing checks, a conflict, changes asked
 *           for, or a comment nobody answered
 *
 * Checks still running: not their turn yet. An agent's draft pushed to a
 * moment ago neither: GitHub can't say whether the agent is still at work.
 * Quiet for over 30 days: in a folded group of its own, unless their review
 * is asked for.
 *
 * Client-safe and pure.
 */
import { checksPass, mergeBlocker, type ReviewPr } from './reviews'

const MINUTE = 60_000
/** How long an agent's draft is left alone before it counts as finished. */
export const DRAFT_SETTLED_MS = 30 * MINUTE
/** Untouched this long, it goes to the folded group. */
export const QUIET_MS = 30 * 24 * 60 * MINUTE

export type NeedsKind = 'review' | 'ready' | 'draft' | 'fix'
export type NeedsReason = 'review' | 'ready' | 'draft' | 'checks_fail' | 'conflict' | 'changes' | 'comment'

const KIND_ORDER: readonly NeedsKind[] = ['review', 'ready', 'draft', 'fix']

export const REASON_LABEL: Record<NeedsReason, string> = {
  review: 'Asked for your review',
  ready: 'Ready to merge',
  draft: 'Finished draft',
  checks_fail: 'Checks fail',
  conflict: 'Has a conflict',
  changes: 'Changes asked for',
  comment: 'Comment to answer',
}

export interface NeedsYou {
  kind: NeedsKind
  reason: NeedsReason
  /** Since when it waits on them. */
  since: string
}

/** Branch prefixes the coding agents use: GitHub puts the person's own name on their pull requests. */
const AGENT_PREFIXES: ReadonlyArray<readonly [string, string]> = [
  ['claude/', 'Claude Code'],
  ['copilot/', 'Copilot'],
  ['codex/', 'Codex'],
  ['cursor/', 'Cursor'],
  // This app's own coding agent (lib/agent-run/git-push-proxy.ts RUN_BRANCH_PREFIX).
  ['dial8/', 'Native Intelligence'],
]

/** The agent that wrote it, read from its branch's name; null when no agent's prefix matches. */
export function agentOf(pr: Pick<ReviewPr, 'headRef'>): string | null {
  const ref = pr.headRef?.toLowerCase() ?? ''
  return AGENT_PREFIXES.find(([prefix]) => ref.startsWith(prefix))?.[1] ?? null
}

/** Who a row says it is from: the agent, "You", or the login. */
export function writtenBy(pr: Pick<ReviewPr, 'headRef' | 'byViewer' | 'author'>): string | null {
  return agentOf(pr) ?? (pr.byViewer ? 'You' : (pr.author?.login ?? null))
}

export const checksRunning = (pr: Pick<ReviewPr, 'checks'>): boolean => pr.checks === 'PENDING' || pr.checks === 'EXPECTED'

/** GitHub works out conflicts when asked: its first answer can be "unknown". */
export function mergeUnknown(pr: Pick<ReviewPr, 'state' | 'mergeable'>): boolean {
  return pr.state === 'open' && (pr.mergeable === null || pr.mergeable === 'UNKNOWN')
}

export function needsYou(pr: ReviewPr, now: number): NeedsYou | null {
  if (pr.state !== 'open') return null
  if (pr.reviewAsked) return { kind: 'review', reason: 'review', since: pr.reviewAskedAt ?? pr.updatedAt }
  if (checksRunning(pr)) return null
  const pushed = pr.pushedAt ?? pr.updatedAt
  // Changes the person asked for themselves wait for the author.
  const changes = !!pr.changesAskedAt || (pr.reviewDecision === 'CHANGES_REQUESTED' && !pr.changesByViewer)
  if (!changes && !pr.changesByViewer && mergeBlocker(pr) === null) return { kind: 'ready', reason: 'ready', since: pushed }
  // The rest is work on it: theirs, or their agent's.
  if (!pr.mine) return null
  if (pr.draft && agentOf(pr)) {
    if (now - Date.parse(pushed) < DRAFT_SETTLED_MS) return null
    if (checksPass(pr)) return { kind: 'draft', reason: 'draft', since: pushed }
  }
  if (!checksPass(pr)) return { kind: 'fix', reason: 'checks_fail', since: pushed }
  if (pr.mergeable === 'CONFLICTING' || pr.mergeState === 'DIRTY') return { kind: 'fix', reason: 'conflict', since: pushed }
  if (changes) return { kind: 'fix', reason: 'changes', since: pr.changesAskedAt ?? pushed }
  if (pr.unansweredAt) return { kind: 'fix', reason: 'comment', since: pr.unansweredAt }
  return null
}

export type AttentionGroup = 'needs' | 'open' | 'quiet' | 'closed'

/** The group a pull request stands in on the page, and why it needs them when it does. */
export function attentionOf(pr: ReviewPr, now: number): { group: AttentionGroup; needs: NeedsYou | null } {
  if (pr.state !== 'open') return { group: 'closed', needs: null }
  const needs = needsYou(pr, now)
  if (needs?.kind === 'review') return { group: 'needs', needs }
  if (now - Date.parse(pr.updatedAt) > QUIET_MS) return { group: 'quiet', needs: null }
  return needs ? { group: 'needs', needs } : { group: 'open', needs: null }
}

/** The order inside "Needs you": by kind, then the longest wait first. */
export function compareNeeds(a: NeedsYou, b: NeedsYou): number {
  return KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind) || Date.parse(a.since) - Date.parse(b.since)
}

/** How many wait on the person. */
export const countNeedsYou = (prs: readonly ReviewPr[], now: number): number => prs.filter((pr) => attentionOf(pr, now).group === 'needs').length
