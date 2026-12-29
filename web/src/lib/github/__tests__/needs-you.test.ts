/**
 * What a pull request asks of the person (lib/github/needs-you.ts): the four
 * kinds in their order, whose turn it isn't yet, the quiet ones, and which
 * agent wrote it. And what of it is read from GitHub's answer (normalizePr).
 * Fixtures are made up.
 */
import { describe, expect, it } from 'vitest'
import { agentOf, attentionOf, compareNeeds, countNeedsYou, needsYou, writtenBy } from '../needs-you'
import { normalizePr, type ReviewPr } from '../reviews'

const NOW = Date.parse('2026-12-28T12:00:00Z')
const ago = (minutes: number) => new Date(NOW - minutes * 60_000).toISOString()
const DAY = 24 * 60

const pr = (over: Partial<ReviewPr> = {}): ReviewPr => ({
  id: 'PR_1', repo: 'acme/app', number: 1, title: 'A change', url: '', state: 'open', draft: false, mergeable: 'MERGEABLE', mergeState: 'CLEAN',
  reviewDecision: null, checks: 'SUCCESS', createdAt: ago(300), updatedAt: ago(60), additions: 1, deletions: 1, changedFiles: 1, headRef: 'claude/a-change',
  headSha: 'a'.repeat(40), baseRef: 'main', author: { login: 'dana', avatarUrl: null }, labels: [], assignees: [], permission: 'WRITE', mergeMethods: ['squash'],
  byViewer: true, mine: true, reviewAsked: false, reviewAskedAt: null, pushedAt: ago(120), changesAskedAt: null, changesByViewer: false, unansweredAt: null, linked: [], ...over,
})
const reason = (over: Partial<ReviewPr>) => needsYou(pr(over), NOW)?.reason ?? null

describe('needsYou', () => {
  it('asked for their review comes first, whatever else is true of it', () => {
    expect(needsYou(pr({ reviewAsked: true, reviewAskedAt: ago(25), checks: 'PENDING', mine: false }), NOW)).toEqual({ kind: 'review', reason: 'review', since: ago(25) })
  })

  it('ready to merge: no conflicts, checks that pass or none, and theirs to merge', () => {
    expect(reason({})).toBe('ready')
    expect(reason({ checks: null })).toBe('ready')
    expect(reason({ permission: 'READ' })).toBeNull()
    expect(reason({ reviewDecision: 'REVIEW_REQUIRED', mergeState: 'BLOCKED' })).toBeNull()
  })

  it("an agent's draft once it is quiet for 30 minutes, never a person's", () => {
    const draft = { draft: true, mergeState: 'DRAFT' }
    expect(reason({ ...draft, pushedAt: ago(31) })).toBe('draft')
    expect(reason({ ...draft, pushedAt: ago(29) })).toBeNull()
    expect(reason({ ...draft, headRef: 'pickup-form' })).toBeNull()
    expect(reason({ ...draft, checks: 'PENDING' })).toBeNull()
    expect(reason({ ...draft, checks: 'FAILURE' })).toBe('checks_fail')
    // Pushed to a moment ago: the agent may still be at it.
    expect(reason({ ...draft, checks: 'FAILURE', pushedAt: ago(5) })).toBeNull()
    expect(reason({ ...draft, mine: false, byViewer: false })).toBeNull()
  })

  it('needs a fix: failing checks, a conflict, changes asked for, a comment nobody answered', () => {
    expect(reason({ checks: 'FAILURE' })).toBe('checks_fail')
    expect(reason({ mergeable: 'CONFLICTING', mergeState: 'DIRTY' })).toBe('conflict')
    expect(reason({ reviewDecision: 'CHANGES_REQUESTED' })).toBe('changes')
    // A repository that requires no review names no decision: the reviewer's own word counts.
    expect(reason({ changesAskedAt: ago(10) })).toBe('changes')
    expect(reason({ mergeState: 'BLOCKED', unansweredAt: ago(10) })).toBe('comment')
    expect(reason({ checks: 'FAILURE', mine: false })).toBeNull()
  })

  it('is not their turn while checks run, nor once it is closed', () => {
    expect(reason({ checks: 'PENDING' })).toBeNull()
    expect(reason({ checks: 'EXPECTED', mergeable: 'CONFLICTING' })).toBeNull()
    expect(reason({ state: 'merged' })).toBeNull()
  })
})

describe('attentionOf', () => {
  it('folds away what was quiet for over 30 days, unless their review is asked for', () => {
    const old = { updatedAt: ago(31 * DAY), pushedAt: ago(31 * DAY) }
    expect(attentionOf(pr(old), NOW).group).toBe('quiet')
    expect(attentionOf(pr({ ...old, reviewAsked: true }), NOW).group).toBe('needs')
    expect(attentionOf(pr({ updatedAt: ago(29 * DAY) }), NOW).group).toBe('needs')
    expect(attentionOf(pr({ checks: 'PENDING' }), NOW).group).toBe('open')
    expect(attentionOf(pr({ state: 'closed' }), NOW).group).toBe('closed')
    expect(countNeedsYou([pr(old), pr(), pr({ checks: 'PENDING' })], NOW)).toBe(1)
  })

  it('orders by kind, then the longest wait first', () => {
    const all = [pr({ checks: 'FAILURE' }), pr({ pushedAt: ago(10) }), pr({ reviewAsked: true, reviewAskedAt: ago(1) }), pr({ pushedAt: ago(90) }), pr({ draft: true })]
    const sorted = all.map((p) => needsYou(p, NOW)!).sort(compareNeeds)
    expect(sorted.map((n) => n.reason)).toEqual(['review', 'ready', 'ready', 'draft', 'checks_fail'])
    expect(sorted[1].since).toBe(ago(90))
  })
})

describe('who wrote it', () => {
  it("reads the agent from the branch, since GitHub gives the person's name", () => {
    expect(agentOf({ headRef: 'claude/wide-emails' })).toBe('Claude Code')
    expect(agentOf({ headRef: 'copilot/captions' })).toBe('Copilot')
    expect(agentOf({ headRef: 'fix/claude/x' })).toBeNull()
    expect(writtenBy(pr({ headRef: 'pickup-form' }))).toBe('You')
    expect(writtenBy(pr({ headRef: 'pickup-form', byViewer: false, author: { login: 'ravi', avatarUrl: null } }))).toBe('ravi')
  })
})

describe('normalizePr: what waits for an answer', () => {
  const by = (login: string, minutes: number, type = 'User') => ({ createdAt: ago(minutes), author: { __typename: type, login } })
  const node = (over: Record<string, unknown>) => ({
    id: 'PR_1', number: 1, title: 'x', state: 'OPEN', createdAt: ago(500), viewerDidAuthor: false, repository: { nameWithOwner: 'acme/app' },
    commits: { nodes: [{ commit: { committedDate: ago(400) } }] }, ...over,
  })
  const read = (over: Record<string, unknown>) => normalizePr(node(over), 'Dana')!

  it("takes the newest comment from another person, not a bot's", () => {
    expect(read({ comments: { nodes: [by('ravi', 60), by('checks', 10, 'Bot'), by('deploy-bot', 5)] } }).unansweredAt).toBe(ago(60))
    expect(read({}).unansweredAt).toBeNull()
  })

  it('counts a reply, a push, a resolved thread and an approval as nothing left to answer', () => {
    expect(read({ comments: { nodes: [by('ravi', 60), by('dana', 30)] } }).unansweredAt).toBeNull()
    expect(read({ comments: { nodes: [by('ravi', 60)] }, commits: { nodes: [{ commit: { committedDate: ago(20) } }] } }).unansweredAt).toBeNull()
    expect(read({ reviewThreads: { nodes: [{ isResolved: true, comments: { nodes: [by('ravi', 60)] } }] } }).unansweredAt).toBeNull()
    expect(read({ reviewThreads: { nodes: [{ isResolved: false, comments: { nodes: [by('ravi', 60)] } }] } }).unansweredAt).toBe(ago(60))
    expect(read({ reviews: { nodes: [{ submittedAt: ago(9), state: 'APPROVED', body: 'Nice', author: { __typename: 'User', login: 'ravi' } }] } }).unansweredAt).toBeNull()
  })

  it("keeps each reviewer's last word on changes", () => {
    const review = (login: string, state: string, minutes: number) => ({ submittedAt: ago(minutes), state, body: '', author: { __typename: 'User', login } })
    expect(read({ reviews: { nodes: [review('ravi', 'CHANGES_REQUESTED', 50)] } }).changesAskedAt).toBe(ago(50))
    expect(read({ reviews: { nodes: [review('ravi', 'CHANGES_REQUESTED', 50), review('ravi', 'COMMENTED', 40), review('ravi', 'APPROVED', 30)] } }).changesAskedAt).toBeNull()
  })

  it("leaves out the changes the person asked for: they wait for the author", () => {
    const review = (login: string, minutes: number) => ({ submittedAt: ago(minutes), state: 'CHANGES_REQUESTED', body: '', author: { __typename: 'User', login } })
    const mine = { assignees: { nodes: [{ login: 'dana' }] }, reviewDecision: 'CHANGES_REQUESTED', updatedAt: ago(5) }
    expect(read({ ...mine, reviews: { nodes: [review('dana', 50)] } })).toMatchObject({ changesAskedAt: null, changesByViewer: true })
    expect(needsYou(read({ ...mine, reviews: { nodes: [review('dana', 50)] } }), NOW)).toBeNull()
    expect(needsYou(read({ ...mine, reviews: { nodes: [review('dana', 50), review('ravi', 40)] } }), NOW)?.since).toBe(ago(40))
  })

  it("dates the wait from the person's own request, not a later one to somebody else", () => {
    const ask = (minutes: number, who: Record<string, unknown>) => ({ createdAt: ago(minutes), requestedReviewer: who })
    const team = { __typename: 'Team' }
    const user = (login: string) => ({ __typename: 'User', login })
    expect(read({ timelineItems: { nodes: [ask(900, user('dana')), ask(5, user('ravi'))] } }).reviewAskedAt).toBe(ago(900))
    expect(read({ timelineItems: { nodes: [ask(300, team), ask(5, user('ravi'))] } }).reviewAskedAt).toBe(ago(300))
  })

  it('counts a reply in a thread since resolved', () => {
    const body = { submittedAt: ago(60), state: 'COMMENTED', body: 'See below', author: { __typename: 'User', login: 'ravi' } }
    expect(read({ reviews: { nodes: [body] } }).unansweredAt).toBe(ago(60))
    expect(read({ reviews: { nodes: [body] }, reviewThreads: { nodes: [{ isResolved: true, comments: { nodes: [by('ravi', 59), by('dana', 30)] } }] } }).unansweredAt).toBeNull()
  })

  it('is theirs when opened under their name or assigned to them, and never pushed before it was opened', () => {
    expect(read({ viewerDidAuthor: true }).mine).toBe(true)
    expect(read({ assignees: { nodes: [{ login: 'dana' }] } })).toMatchObject({ mine: true, byViewer: false })
    expect(read({}).mine).toBe(false)
    expect(read({ commits: { nodes: [{ commit: { committedDate: ago(9000) } }] } }).pushedAt).toBe(ago(500))
  })
})
