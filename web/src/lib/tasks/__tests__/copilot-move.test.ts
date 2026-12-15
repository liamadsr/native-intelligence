import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'

/**
 * The action follows the pull request Copilot opened for it
 * (copilot-push.ts moveCopilotAction / copilotStepFor). Invariants:
 *  - a draft Copilot is still working in starts the action (only from Backlog/Todo);
 *  - out of draft, or a review asked for, moves it to the team's review state;
 *  - done comes only from a MERGE: Copilot finishing, a closed issue or a
 *    closed-unmerged pull request never closes the action;
 *  - forward only, never out of a state a person closed it in, never after a
 *    person moved it by hand, and not while another open pull request holds it;
 *  - the move is attributed to the person who handed the action to Copilot.
 */

const emitted: Array<{ entityId: string; toStatusId: string; actorUserId: string; origin?: unknown }> = []
vi.mock('@/lib/flows/emit-status-change', () => ({
  emitStatusChange: (a: { entityId: string; toStatusId: string; actorUserId: string; origin?: unknown }) => emitted.push(a),
}))
vi.mock('@/lib/oauth/github-token', () => ({ storedGithubToken: vi.fn(async () => null) }))
vi.mock('@/lib/supabase/service', () => ({ getServiceClient: () => ({}) }))

const { copilotStepFor, moveCopilotAction, linkCopilotPullFromWebhook } = await import('../copilot-push')

const STATES = [
  { id: 's-backlog', name: 'Backlog', category: 'backlog', sort_order: 0 },
  { id: 's-todo', name: 'Todo', category: 'unstarted', sort_order: 1 },
  { id: 's-progress', name: 'In Progress', category: 'started', sort_order: 2 },
  { id: 's-review', name: 'In Review', category: 'started', sort_order: 3 },
  { id: 's-done', name: 'Done', category: 'completed', sort_order: 4 },
  { id: 's-canceled', name: 'Canceled', category: 'canceled', sort_order: 5 },
]

type Row = Record<string, unknown>
interface World {
  action: Row
  prLinks: Row[]
  handoff: Row | null
  handMoved?: boolean
  repos?: string[]
}

function makeDb(world: World) {
  const prUpdates: Row[] = []
  function builder(table: string) {
    const eqs: Array<[string, unknown]> = []
    const ins: Array<[string, unknown[]]> = []
    let patch: Row | null = null
    const rowsOf = (): Row[] => {
      let rows: Row[] =
        table === 'actions' ? [world.action]
        : table === 'action_github_pr' ? world.prLinks
        : table === 'action_external_task' ? (world.handoff ? [world.handoff] : [])
        : table === 'workflow_state' ? STATES
        : table === 'workspace_github_repo' ? (world.repos ?? ['acme/web']).map((r) => ({ repo_full_name: r, workspace_id: 'ws-1' }))
        : table === 'entity_activity' ? (world.handMoved ? [{ id: 'a' }] : [])
        : []
      for (const [c, v] of eqs) if (table !== 'entity_activity') rows = rows.filter((r) => !(c in r) || r[c] === v)
      for (const [c, vs] of ins) rows = rows.filter((r) => vs.includes(r[c]))
      return rows
    }
    const api: Record<string, unknown> = {
      select: () => api,
      eq: (c: string, v: unknown) => (eqs.push([c, v]), api),
      is: (c: string, v: unknown) => (eqs.push([c, v]), api),
      in: (c: string, v: unknown[]) => (ins.push([c, v]), api),
      gte: () => api,
      order: () => api,
      limit: () => api,
      update: (p: Row) => ((patch = p), api),
      upsert: async (row: Row) => {
        const hit = world.prLinks.find((l) => l.action_id === row.action_id && l.repo_full_name === row.repo_full_name && l.pr_number === row.pr_number)
        if (hit) Object.assign(hit, row)
        else world.prLinks.push({ id: `pr-${world.prLinks.length + 1}`, auto_step: null, status_before_id: null, auto_moved_at: null, ...row })
        return { error: null }
      },
      maybeSingle: async () => { const r = rowsOf()[0]; return { data: r ? { ...r } : null, error: null } },
      then: (resolve: (v: unknown) => unknown) => {
        const rows = rowsOf()
        if (patch) {
          if (table === 'actions') {
            for (const r of rows) Object.assign(r, patch)
          } else if (table === 'action_github_pr') {
            prUpdates.push(patch)
            for (const r of rows) Object.assign(r, patch)
          }
        }
        return Promise.resolve({ data: rows, error: null }).then(resolve)
      },
    }
    return api
  }
  return { client: { from: (t: string) => builder(t) } as unknown as SupabaseClient, prUpdates }
}

const PR: { number: number; state: 'open' | 'closed' | 'merged'; draft: boolean; reviewRequested: boolean } = { number: 13, state: 'open', draft: true, reviewRequested: false }

function world(extra: Partial<World> = {}): World {
  return {
    action: { id: 'act-1', workspace_id: 'ws-1', team_id: 't-1', status_id: 's-todo' },
    prLinks: [{ id: 'pr-1', action_id: 'act-1', repo_full_name: 'Acme/Web', pr_number: 13, pr_state: 'open', auto_step: null, status_before_id: null, auto_moved_at: null }],
    handoff: { action_id: 'act-1', provider: 'copilot', created_by: 'u-liam', workspace_id: 'ws-1', external_scope: 'acme/web', external_id: '12' },
    ...extra,
  }
}

const move = (db: ReturnType<typeof makeDb>, pull: Partial<typeof PR> = {}) =>
  moveCopilotAction(db.client, { workspaceId: 'ws-1', actionId: 'act-1', repoFullName: 'Acme/Web', pull: { ...PR, ...pull } })

beforeEach(() => {
  emitted.length = 0
})

describe('copilotStepFor', () => {
  it.each([
    [{ state: 'open', draft: true, reviewRequested: false }, 'begin'],
    [{ state: 'open', draft: true, reviewRequested: true }, 'review'],
    [{ state: 'open', draft: false }, 'review'],
    [{ state: 'merged', draft: false }, 'done'],
    [{ state: 'closed', draft: false }, null],
  ] as const)('%o → %s', (pull, step) => {
    expect(copilotStepFor(pull)).toBe(step)
  })
})

describe('moveCopilotAction', () => {
  it('starts the action while Copilot works in its draft', async () => {
    const w = world()
    expect(await move(makeDb(w))).toBe(true)
    expect(w.action.status_id).toBe('s-progress')
    expect(w.prLinks[0]).toMatchObject({ auto_step: 'begin', status_before_id: 's-todo' })
  })

  it('moves it to In review once Copilot is finished, attributed to the person who handed it over', async () => {
    const w = world({ action: { id: 'act-1', workspace_id: 'ws-1', team_id: 't-1', status_id: 's-progress' } })
    expect(await move(makeDb(w), { reviewRequested: true })).toBe(true)
    expect(w.action.status_id).toBe('s-review')
    expect(emitted).toEqual([expect.objectContaining({ entityId: 'act-1', toStatusId: 's-review', actorUserId: 'u-liam', origin: { actor: 'sync', depth: 1 } })])
  })

  it('marks it done only when the pull request is merged', async () => {
    const w = world({ action: { id: 'act-1', workspace_id: 'ws-1', team_id: 't-1', status_id: 's-review' } })
    w.prLinks[0].auto_step = 'review'
    expect(await move(makeDb(w), { state: 'merged', draft: false })).toBe(true)
    expect(w.action.status_id).toBe('s-done')
  })

  it('never closes the action on a pull request closed without a merge', async () => {
    const w = world({ action: { id: 'act-1', workspace_id: 'ws-1', team_id: 't-1', status_id: 's-review' } })
    expect(await move(makeDb(w), { state: 'closed', draft: false })).toBe(false)
    expect(w.action.status_id).toBe('s-review')
  })

  it('only goes forward', async () => {
    const w = world({ action: { id: 'act-1', workspace_id: 'ws-1', team_id: 't-1', status_id: 's-review' } })
    w.prLinks[0].auto_step = 'review'
    // The review was given, the request cleared, the PR is still a draft: no step back to In progress.
    expect(await move(makeDb(w))).toBe(false)
    expect(w.action.status_id).toBe('s-review')
  })

  it('leaves an action a person closed, or moved by hand since', async () => {
    const closed = world({ action: { id: 'act-1', workspace_id: 'ws-1', team_id: 't-1', status_id: 's-canceled' } })
    expect(await move(makeDb(closed), { state: 'merged', draft: false })).toBe(false)
    expect(closed.action.status_id).toBe('s-canceled')

    const byHand = world({ action: { id: 'act-1', workspace_id: 'ws-1', team_id: 't-1', status_id: 's-todo' }, handMoved: true })
    byHand.prLinks[0].auto_step = 'begin'
    byHand.prLinks[0].auto_moved_at = '2026-12-15T10:00:00Z'
    expect(await move(makeDb(byHand), { draft: false })).toBe(false)
    expect(byHand.action.status_id).toBe('s-todo')
  })

  it('waits for done while another open pull request holds the action', async () => {
    const w = world({ action: { id: 'act-1', workspace_id: 'ws-1', team_id: 't-1', status_id: 's-review' } })
    w.prLinks.push({ id: 'pr-2', action_id: 'act-1', repo_full_name: 'Acme/Web', pr_number: 20, pr_state: 'open' })
    expect(await move(makeDb(w), { state: 'merged', draft: false })).toBe(false)
    expect(w.action.status_id).toBe('s-review')
    // Not recorded, so the merge is tried again once the other one closes.
    expect(w.prLinks[0].auto_step).toBeNull()
  })

  it('moves nothing for an action never handed to Copilot, or one in another workspace', async () => {
    const none = world({ handoff: null })
    expect(await move(makeDb(none), { draft: false })).toBe(false)
    const other = world({ action: { id: 'act-1', workspace_id: 'ws-2', team_id: 't-1', status_id: 's-todo' } })
    expect(await move(makeDb(other), { draft: false })).toBe(false)
    expect(emitted).toHaveLength(0)
  })
})

describe('the webhook moves the action too', () => {
  const pull = { number: 13, url: 'https://github.com/Acme/Web/pull/13', title: 'Fix', headBranch: 'copilot/fix-12' }

  it("takes Copilot's merged pull request to done", async () => {
    const w = world({ action: { id: 'act-1', workspace_id: 'ws-1', team_id: 't-1', status_id: 's-review' } })
    w.prLinks[0].auto_step = 'review'
    const linked = await linkCopilotPullFromWebhook(makeDb(w).client, {
      repoFullName: 'Acme/Web',
      issueNumbers: [12],
      pull: { ...pull, state: 'merged', draft: false },
      authorIsCopilot: true,
      authorAssociation: 'NONE',
    })
    expect(linked).toBe(1)
    expect(w.action.status_id).toBe('s-done')
  })

  it('finds an action through a pull request a refresh linked, when the body names no issue', async () => {
    const w = world({ action: { id: 'act-1', workspace_id: 'ws-1', team_id: 't-1', status_id: 's-progress' } })
    w.prLinks[0].auto_step = 'begin'
    const linked = await linkCopilotPullFromWebhook(makeDb(w).client, {
      repoFullName: 'Acme/Web',
      issueNumbers: [],
      pull: { ...pull, state: 'open', draft: true, reviewRequested: true },
      authorIsCopilot: true,
      authorAssociation: 'NONE',
    })
    expect(linked).toBe(1)
    expect(w.action.status_id).toBe('s-review')
  })
})
