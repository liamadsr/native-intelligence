import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'

/**
 * Tests for src/lib/tasks/copilot-push.ts — the hand-off behind the "Push to…"
 * menu, the chat tool and its MCP twin. Invariants:
 *  - coded, non-throwing gates: action_not_found / not_configured (no repository,
 *    or several and none picked) / repo_not_allowed / not_connected /
 *    copilot_unavailable / unauthorized / push_failed;
 *  - an action already handed to Copilot returns its link and makes NO second issue;
 *  - only one of the workspace's own repositories is ever pushed into;
 *  - the link row keeps the repository in external_scope and the issue number in external_id;
 *  - a 23505 race keeps the winner and closes the issue this call orphaned;
 *  - a refresh writes Copilot's state onto the link and links its pull requests
 *    to the action under GitHub's own spelling of the repository;
 *  - the webhook links a pull request only for Copilot or the repository's own people.
 */

const api = vi.hoisted(() => ({
  copilotAvailability: vi.fn(),
  createCopilotIssue: vi.fn(),
  closeOrphanedIssue: vi.fn(),
  readCopilotIssue: vi.fn(),
}))
vi.mock('@/lib/integrations/github-copilot-api', async (importOriginal) => ({
  ...((await importOriginal()) as Record<string, unknown>),
  ...api,
}))
vi.mock('@/lib/oauth/github-token', () => ({ storedGithubToken: vi.fn(async () => null) }))
vi.mock('@/lib/supabase/service', () => ({ getServiceClient: () => ({}) }))

const { GithubError } = await import('@/lib/github/reviews-server')
const {
  copilotIssueBody,
  copilotIssueTitle,
  copilotStateOf,
  linkCopilotPullFromWebhook,
  parseCopilotOverrides,
  pushActionToCopilot,
  refreshCopilotLink,
  repoOfPullUrl,
} = await import('../copilot-push')

// ---- Supabase fake -------------------------------------------------------

interface DbRows {
  action?: Record<string, unknown> | null
  existingLink?: Record<string, unknown> | null
  repos?: string[]
  insertError?: { code?: string; message: string } | null
  racedLink?: Record<string, unknown> | null
  /** Rows the webhook's lookup finds. */
  webhookLinks?: Array<Record<string, unknown>>
  /** The workspace the repos rows belong to (default ws-1). */
  reposWorkspace?: string
  reposError?: boolean
}

function makeDb(rows: DbRows) {
  const inserts: Array<Record<string, unknown>> = []
  const updates: Array<{ table: string; patch: Record<string, unknown>; eqs: Array<[string, unknown]> }> = []
  const upserts: Array<{ table: string; row: Record<string, unknown>; opts: unknown }> = []
  const filters: Array<{ table: string; eqs: Array<[string, unknown]>; ins: Array<[string, unknown[]]> }> = []
  let didInsert = false

  function builder(table: string) {
    const eqs: Array<[string, unknown]> = []
    const ins: Array<[string, unknown[]]> = []
    filters.push({ table, eqs, ins })
    let patch: Record<string, unknown> | null = null
    const api: Record<string, unknown> = {
      select: () => api,
      eq: (col: string, value: unknown) => {
        eqs.push([col, value])
        return api
      },
      in: (col: string, values: unknown[]) => {
        ins.push([col, values])
        return api
      },
      order: () => api,
      limit: () => api,
      insert: (payload: Record<string, unknown>) => {
        didInsert = true
        inserts.push(payload)
        return {
          select: () => ({
            single: async () => ({
              data: rows.insertError ? null : { id: 'link-1', ...payload },
              error: rows.insertError ?? null,
            }),
          }),
        }
      },
      update: (p: Record<string, unknown>) => {
        patch = p
        updates.push({ table, patch: p, eqs })
        return api
      },
      upsert: async (row: Record<string, unknown>, opts: unknown) => {
        upserts.push({ table, row, opts })
        return { error: null }
      },
      maybeSingle: async () => {
        if (table === 'actions') return { data: rows.action ?? null, error: null }
        if (table === 'action_external_task') {
          if (patch) return { data: { id: 'link-1', ...patch }, error: null }
          return { data: didInsert ? (rows.racedLink ?? null) : (rows.existingLink ?? null), error: null }
        }
        return { data: null, error: null }
      },
      then: (resolve: (v: unknown) => unknown) => {
        if (table === 'workspace_github_repo') {
          if (rows.reposError) return Promise.resolve({ data: null, error: { message: 'down' } }).then(resolve)
          return Promise.resolve({
            data: (rows.repos ?? []).map((r) => ({ repo_full_name: r, workspace_id: rows.reposWorkspace ?? 'ws-1' })),
            error: null,
          }).then(resolve)
        }
        if (table === 'action_external_task') return Promise.resolve({ data: rows.webhookLinks ?? [], error: null }).then(resolve)
        return Promise.resolve({ data: null, error: null }).then(resolve)
      },
    }
    return api
  }

  return {
    client: { from: (table: string) => builder(table) } as unknown as SupabaseClient,
    inserts,
    updates,
    upserts,
    filters,
  }
}

const ACTION = { id: 'act-1', identifier: 'ENG-42', title: 'Fix login', description: 'Users are logged out on refresh.' }
const ISSUE = { number: 12, nodeId: 'I_1', url: 'https://github.com/acme/web/issues/12', title: 'Fix login', state: 'open', copilotAssigned: true }
const readToken = vi.fn()

function args(supabase: SupabaseClient, extra: Record<string, unknown> = {}) {
  return { actionId: 'act-1', workspaceId: 'ws-1', userId: 'u-1', supabase, readToken, ...extra }
}

beforeEach(() => {
  vi.resetAllMocks()
  process.env.NEXT_PUBLIC_APP_URL = 'https://nativeintelligence.dev'
  readToken.mockResolvedValue('gho_tok')
  api.copilotAvailability.mockResolvedValue({ available: true, defaultBranch: 'main' })
  api.createCopilotIssue.mockResolvedValue(ISSUE)
  api.closeOrphanedIssue.mockResolvedValue(true)
})

describe('pushActionToCopilot — gates', () => {
  it('answers action_not_found for an action outside the workspace', async () => {
    const db = makeDb({ action: null, repos: ['acme/web'] })
    expect(await pushActionToCopilot(args(db.client))).toMatchObject({ ok: false, code: 'action_not_found' })
    expect(api.createCopilotIssue).not.toHaveBeenCalled()
  })

  it('returns the existing link and makes no second issue', async () => {
    const existing = { id: 'link-0', action_id: 'act-1', provider: 'copilot', external_id: '7', external_scope: 'acme/web' }
    const db = makeDb({ action: ACTION, existingLink: existing, repos: ['acme/web'] })
    expect(await pushActionToCopilot(args(db.client))).toEqual({ ok: true, link: existing, created: false })
    expect(api.createCopilotIssue).not.toHaveBeenCalled()
    expect(readToken).not.toHaveBeenCalled()
  })

  it('needs a repository: none added is not_configured', async () => {
    const db = makeDb({ action: ACTION, repos: [] })
    expect(await pushActionToCopilot(args(db.client))).toMatchObject({ ok: false, code: 'not_configured' })
  })

  it('needs a pick when the workspace has several', async () => {
    const db = makeDb({ action: ACTION, repos: ['acme/api', 'acme/web'] })
    const result = await pushActionToCopilot(args(db.client))
    expect(result).toMatchObject({ ok: false, code: 'not_configured' })
    expect((result as { error: string }).error).toContain('acme/api, acme/web')
  })

  it("refuses a repository that isn't the workspace's", async () => {
    const db = makeDb({ action: ACTION, repos: ['acme/web'] })
    const result = await pushActionToCopilot(args(db.client, { overrides: { repo_full_name: 'evil/repo' } }))
    expect(result).toMatchObject({ ok: false, code: 'repo_not_allowed' })
    expect(api.createCopilotIssue).not.toHaveBeenCalled()
  })

  it('needs the person’s own GitHub sign-in', async () => {
    readToken.mockResolvedValue(null)
    const db = makeDb({ action: ACTION, repos: ['acme/web'] })
    expect(await pushActionToCopilot(args(db.client))).toMatchObject({ ok: false, code: 'not_connected' })
    expect(readToken).toHaveBeenCalledWith('u-1')
  })

  it('says so when Copilot cannot work on the repository, before creating anything', async () => {
    api.copilotAvailability.mockResolvedValue({ available: false, defaultBranch: 'main' })
    const db = makeDb({ action: ACTION, repos: ['acme/web'] })
    const result = await pushActionToCopilot(args(db.client))
    expect(result).toMatchObject({ ok: false, code: 'copilot_unavailable' })
    expect((result as { error: string }).error).toContain('paid Copilot plan')
    expect(api.createCopilotIssue).not.toHaveBeenCalled()
  })

  it.each([
    ['unauthorized', 'unauthorized'],
    ['not_found', 'push_failed'],
    ['rate_limited', 'push_failed'],
    ['unavailable', 'push_failed'],
  ] as const)('maps GitHub %s on the create to %s', async (why, code) => {
    api.createCopilotIssue.mockRejectedValue(new GithubError(why))
    const db = makeDb({ action: ACTION, repos: ['acme/web'] })
    expect(await pushActionToCopilot(args(db.client))).toMatchObject({ ok: false, code })
    expect(db.inserts).toHaveLength(0)
  })
})

describe('pushActionToCopilot — the hand-off', () => {
  it('creates the issue in the only repository and records the link', async () => {
    const db = makeDb({ action: ACTION, repos: ['acme/web'] })
    const result = await pushActionToCopilot(args(db.client))
    expect(result).toMatchObject({ ok: true, created: true })
    expect(api.copilotAvailability).toHaveBeenCalledWith('gho_tok', 'acme/web', expect.any(Function))
    expect(api.createCopilotIssue).toHaveBeenCalledWith(
      'gho_tok',
      {
        repoFullName: 'acme/web',
        title: 'Fix login',
        body: expect.stringContaining('Users are logged out on refresh.'),
        baseBranch: null,
        customInstructions: null,
      },
      expect.any(Function),
    )
    expect(db.inserts[0]).toMatchObject({
      workspace_id: 'ws-1',
      action_id: 'act-1',
      provider: 'copilot',
      external_id: '12',
      external_scope: 'acme/web',
      external_url: 'https://github.com/acme/web/issues/12',
      external_title: 'Fix login',
      external_state_label: 'Copilot is working',
      completed: false,
      created_by: 'u-1',
    })
  })

  it('takes the picked repository, branch, instructions and title', async () => {
    const db = makeDb({ action: ACTION, repos: ['acme/api', 'acme/web'] })
    await pushActionToCopilot(
      args(db.client, { overrides: { repo_full_name: 'acme/api', base_branch: 'develop', instructions: 'Add a test', title: 'Login bug' } }),
    )
    expect(api.createCopilotIssue.mock.calls[0][1]).toMatchObject({
      repoFullName: 'acme/api',
      title: 'Login bug',
      baseBranch: 'develop',
      customInstructions: 'Add a test',
    })
  })

  it('keeps the winner of a race and closes the issue it orphaned', async () => {
    const winner = { id: 'link-w', action_id: 'act-1', provider: 'copilot', external_id: '11', external_scope: 'acme/web' }
    const db = makeDb({ action: ACTION, repos: ['acme/web'], insertError: { code: '23505', message: 'dup' }, racedLink: winner })
    expect(await pushActionToCopilot(args(db.client))).toEqual({ ok: true, link: winner, created: false })
    expect(api.closeOrphanedIssue).toHaveBeenCalledWith('gho_tok', 'acme/web', 12, expect.any(Function))
  })

  it('takes the issue back and throws on any other insert failure', async () => {
    const db = makeDb({ action: ACTION, repos: ['acme/web'], insertError: { code: '23514', message: 'check violated' } })
    await expect(pushActionToCopilot(args(db.client))).rejects.toThrow('check violated')
    expect(api.closeOrphanedIssue).toHaveBeenCalledWith('gho_tok', 'acme/web', 12, expect.any(Function))
  })

  it('takes the issue back when GitHub left Copilot off it', async () => {
    api.createCopilotIssue.mockResolvedValue({ ...ISSUE, copilotAssigned: false })
    const db = makeDb({ action: ACTION, repos: ['acme/web'] })
    const result = await pushActionToCopilot(args(db.client))
    expect(result).toMatchObject({ ok: false, code: 'copilot_unavailable' })
    expect(api.closeOrphanedIssue).toHaveBeenCalledWith('gho_tok', 'acme/web', 12, expect.any(Function))
    expect(db.inserts).toHaveLength(0)
  })

  it("throws, rather than saying none are added, when the repositories can't be read", async () => {
    const db = makeDb({ action: ACTION, reposError: true })
    await expect(pushActionToCopilot(args(db.client))).rejects.toThrow("Could not read the workspace's repositories")
    expect(api.createCopilotIssue).not.toHaveBeenCalled()
  })
})

describe('the issue text', () => {
  it("is the action's own title, with no identifier", () => {
    expect(copilotIssueTitle({ title: 'Fix login' })).toBe('Fix login')
    expect(copilotIssueTitle({ title: '  ' })).toBe('Untitled action')
    expect(copilotIssueTitle({ title: 'x' }, ' Own title ')).toBe('Own title')
    // The identifier is never added: a pull request naming it would link to
    // the action of that name in any workspace.
    expect(copilotIssueTitle({ identifier: 'ENG-42', title: 'Fix login' } as { title: string })).not.toContain('ENG-42')
  })

  it('ends the body with the way back to the action, and no identifier', () => {
    const body = copilotIssueBody({ id: 'act-1', identifier: 'ENG-42', description: 'Do it' } as { id: string; description: string })
    expect(body).toBe('Do it\n\n---\nAssigned to Copilot from [this action in Native Intelligence](https://nativeintelligence.dev/account?action=act-1).')
    expect(body).not.toContain('ENG-42')
    expect(copilotIssueBody({ id: 'act-1', description: null })).toContain('this action in Native Intelligence')
  })

  it('keeps the identifier out of the issue GitHub is asked to make', async () => {
    const db = makeDb({ action: ACTION, repos: ['acme/web'] })
    await pushActionToCopilot(args(db.client))
    const sent = api.createCopilotIssue.mock.calls[0][1] as { title: string; body: string }
    expect(sent.title).not.toContain('ENG-42')
    expect(sent.body).not.toContain('ENG-42')
  })
})

describe('parseCopilotOverrides', () => {
  it('folds absent and empty to undefined', () => {
    expect(parseCopilotOverrides(undefined)).toEqual({ ok: true, value: undefined })
    expect(parseCopilotOverrides({ base_branch: '  ' })).toEqual({ ok: true, value: undefined })
  })

  it('cleans a repository link to owner/name in lower case', () => {
    expect(parseCopilotOverrides({ repo_full_name: 'https://github.com/Acme/Web.git' })).toEqual({ ok: true, value: { repo_full_name: 'acme/web' } })
  })

  it.each([
    [{ assignee: 'x' }, 'Unknown override field(s): assignee'],
    [{ repo_full_name: 'not a repo' }, 'owner/name'],
    [{ base_branch: 'a..b' }, 'not a branch name'],
    [{ title: 5 }, 'must be a string'],
    [{ instructions: 'x'.repeat(4001) }, 'longer than 4000'],
    [[], 'must be an object'],
  ])('refuses %j', (raw, message) => {
    const result = parseCopilotOverrides(raw)
    expect(result.ok).toBe(false)
    expect((result as { error: string }).error).toContain(message)
  })
})

describe('copilotStateOf', () => {
  const base = { state: 'open' as const, stateReason: null, copilotAssigned: true, pulls: [] }
  const pull = (n: number, state: 'open' | 'closed' | 'merged', draft = false, reviewRequested = false) => ({
    number: n, url: `https://github.com/acme/web/pull/${n}`, title: 't', state, draft, headBranch: 'copilot/x', byCopilot: true, reviewRequested,
  })
  it.each([
    [base, 'Copilot is working', false],
    [{ ...base, copilotAssigned: false }, 'Not assigned to Copilot', false],
    [{ ...base, pulls: [pull(13, 'open', true)] }, 'Copilot is working in draft PR #13', false],
    [{ ...base, pulls: [pull(13, 'open', true, true)] }, 'PR #13 waits for your review', false],
    [{ ...base, pulls: [pull(13, 'open')] }, 'PR #13 ready for review', false],
    [{ ...base, pulls: [pull(13, 'closed')] }, 'PR #13 closed', false],
    [{ ...base, state: 'closed' as const, pulls: [pull(13, 'merged')] }, 'Merged in #13', true],
    // A closed issue isn't done: only a merged pull request is.
    [{ ...base, state: 'closed' as const, stateReason: 'COMPLETED' }, 'Issue closed', false],
    [{ ...base, state: 'closed' as const, stateReason: 'NOT_PLANNED' }, 'Issue closed, not planned', false],
  ])('%#', (status, label, completed) => {
    expect(copilotStateOf(status)).toEqual({ label, completed })
  })
})

describe('refreshCopilotLink', () => {
  const LINK = { id: 'link-1', action_id: 'act-1', provider: 'copilot', external_id: '12', external_scope: 'acme/web', external_url: null, external_title: 't', completed: false }

  it("writes Copilot's state and links its pull request under GitHub's spelling", async () => {
    api.readCopilotIssue.mockResolvedValue({
      state: 'open',
      stateReason: null,
      copilotAssigned: true,
      pulls: [{ number: 13, url: 'https://github.com/Acme/Web/pull/13', title: 'Fix login', state: 'open', draft: true, headBranch: 'copilot/fix-12', byCopilot: true }],
    })
    const db = makeDb({ repos: ['acme/web'] })
    const result = await refreshCopilotLink({ link: LINK, workspaceId: 'ws-1', userId: 'u-1', supabase: db.client, readToken })
    expect(result).toMatchObject({ ok: true, link: { external_state_label: 'Copilot is working in draft PR #13', completed: false } })
    expect(api.readCopilotIssue).toHaveBeenCalledWith('gho_tok', 'acme/web', 12, expect.any(Function))
    expect(db.updates[0].eqs).toEqual([['id', 'link-1'], ['workspace_id', 'ws-1']])
    expect(db.upserts[0]).toMatchObject({
      table: 'action_github_pr',
      row: {
        workspace_id: 'ws-1',
        action_id: 'act-1',
        pr_url: 'https://github.com/Acme/Web/pull/13',
        repo_full_name: 'Acme/Web',
        pr_number: 13,
        pr_state: 'open',
        pr_draft: true,
        head_branch: 'copilot/fix-12',
      },
      opts: { onConflict: 'action_id,repo_full_name,pr_number' },
    })
    // Who first linked a pull request is never overwritten by a refresh.
    expect(db.upserts[0].row).not.toHaveProperty('created_by')
  })

  it("never reads a repository the workspace didn't add, whatever the link row says", async () => {
    const db = makeDb({ repos: ['acme/web'] })
    const result = await refreshCopilotLink({ link: { ...LINK, external_scope: 'private/secret' }, workspaceId: 'ws-1', userId: 'u-1', supabase: db.client, readToken })
    expect(result).toMatchObject({ ok: false, code: 'not_found' })
    expect(readToken).not.toHaveBeenCalled()
    expect(api.readCopilotIssue).not.toHaveBeenCalled()
  })

  it('answers without a sign-in, and never throws on GitHub trouble', async () => {
    readToken.mockResolvedValueOnce(null)
    const db = makeDb({ repos: ['acme/web'] })
    expect(await refreshCopilotLink({ link: LINK, workspaceId: 'ws-1', userId: 'u-1', supabase: db.client, readToken })).toMatchObject({ ok: false, code: 'not_connected' })
    api.readCopilotIssue.mockRejectedValue(new GithubError('rate_limited'))
    expect(await refreshCopilotLink({ link: LINK, workspaceId: 'ws-1', userId: 'u-1', supabase: db.client, readToken })).toMatchObject({ ok: false, code: 'unavailable' })
    api.readCopilotIssue.mockRejectedValue(new Error('boom'))
    expect(await refreshCopilotLink({ link: LINK, workspaceId: 'ws-1', userId: 'u-1', supabase: db.client, readToken })).toMatchObject({ ok: false, code: 'unavailable' })
    expect(db.updates).toHaveLength(0)
  })

  it('refuses a link that names no issue', async () => {
    const db = makeDb({})
    expect(await refreshCopilotLink({ link: { ...LINK, external_id: 'x' }, workspaceId: 'ws-1', userId: 'u-1', supabase: db.client, readToken })).toMatchObject({ ok: false, code: 'not_found' })
    expect(readToken).not.toHaveBeenCalled()
  })
})

describe('linkCopilotPullFromWebhook', () => {
  const pull = { number: 13, url: 'https://github.com/Acme/Web/pull/13', title: 'Fix', state: 'open' as const, draft: false, headBranch: 'copilot/fix-12' }

  it("links Copilot's pull request to the action whose issue it closes", async () => {
    const db = makeDb({ repos: ['acme/web'], webhookLinks: [{ workspace_id: 'ws-1', action_id: 'act-1', external_id: '12' }] })
    const linked = await linkCopilotPullFromWebhook(db.client, { repoFullName: 'Acme/Web', issueNumbers: [12], pull, authorIsCopilot: true, authorAssociation: 'NONE' })
    expect(linked).toBe(1)
    const lookup = db.filters.find((f) => f.table === 'action_external_task')!
    expect(lookup.eqs).toEqual([['provider', 'copilot'], ['external_scope', 'acme/web']])
    expect(lookup.ins).toEqual([['external_id', ['12']]])
    expect(db.upserts[0].row).toMatchObject({ workspace_id: 'ws-1', action_id: 'act-1', repo_full_name: 'Acme/Web', pr_number: 13 })
    expect(db.upserts[0].row).not.toHaveProperty('created_by')
  })

  it("ignores a stranger's pull request, and one that closes nothing", async () => {
    const db = makeDb({ repos: ['acme/web'], webhookLinks: [{ workspace_id: 'ws-1', action_id: 'act-1', external_id: '12' }] })
    expect(await linkCopilotPullFromWebhook(db.client, { repoFullName: 'acme/web', issueNumbers: [12], pull, authorIsCopilot: false, authorAssociation: 'CONTRIBUTOR' })).toBe(0)
    expect(await linkCopilotPullFromWebhook(db.client, { repoFullName: 'acme/web', issueNumbers: [], pull, authorIsCopilot: true, authorAssociation: null })).toBe(0)
    expect(db.upserts).toHaveLength(0)
  })

  it("ignores a link row in a workspace that didn't add the repository", async () => {
    const db = makeDb({ repos: ['acme/web'], reposWorkspace: 'ws-other', webhookLinks: [{ workspace_id: 'ws-1', action_id: 'act-1', external_id: '12' }] })
    expect(await linkCopilotPullFromWebhook(db.client, { repoFullName: 'acme/web', issueNumbers: [12], pull, authorIsCopilot: true, authorAssociation: null })).toBe(0)
    expect(db.upserts).toHaveLength(0)
  })

  it('takes a pull request from the repository’s own people', async () => {
    const db = makeDb({ repos: ['acme/web'], webhookLinks: [{ workspace_id: 'ws-1', action_id: 'act-1', external_id: '12' }] })
    expect(await linkCopilotPullFromWebhook(db.client, { repoFullName: 'acme/web', issueNumbers: [12], pull, authorIsCopilot: false, authorAssociation: 'MEMBER' })).toBe(1)
  })
})

describe('repoOfPullUrl', () => {
  it('reads owner/repo from a pull request URL', () => {
    expect(repoOfPullUrl('https://github.com/Acme/Web/pull/13')).toBe('Acme/Web')
    expect(repoOfPullUrl('https://example.com/Acme/Web/pull/13')).toBeNull()
  })
})
