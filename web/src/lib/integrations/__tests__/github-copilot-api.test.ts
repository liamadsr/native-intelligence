/**
 * Tests for src/lib/integrations/github-copilot-api.ts, against a fake fetch
 * (no call reaches GitHub). Invariants:
 *  - the issue is created with Copilot as its assignee (`copilot-swe-agent[bot]`)
 *    and an `agent_assignment` naming the repository, plus the base branch and
 *    instructions only when given, with the person's token and the API version;
 *  - Copilot is available only when GraphQL's assignable actors include the
 *    bot `copilot-swe-agent`;
 *  - GitHub's refusals become GithubError with the shared reasons;
 *  - the pull requests read for an issue are those that close it, plus
 *    Copilot's own cross-references from the same repository, newest first;
 *  - closing keywords are read out of a pull request's body.
 */
import { describe, expect, it, vi } from 'vitest'
import {
  COPILOT_ASSIGNEE,
  closeOrphanedIssue,
  closingIssueNumbers,
  copilotAvailability,
  createCopilotIssue,
  isCopilotLogin,
  readCopilotIssue,
} from '../github-copilot-api'
import { GithubError } from '@/lib/github/reviews-server'

function json(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } })
}

function fakeFetch(...answers: Response[]) {
  const calls: Array<{ url: string; init: RequestInit }> = []
  const impl = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), init: init ?? {} })
    const next = answers.shift()
    if (!next) throw new Error('no answer queued')
    return next
  })
  return { impl: impl as unknown as typeof fetch, calls }
}

const ISSUE = {
  number: 12,
  node_id: 'I_kw12',
  html_url: 'https://github.com/acme/web/issues/12',
  title: 'ENG-42: Fix login',
  state: 'open',
  assignees: [{ login: 'Copilot' }],
}

describe('createCopilotIssue', () => {
  it('assigns Copilot with an agent assignment naming the repository', async () => {
    const f = fakeFetch(json(ISSUE, 201))
    const issue = await createCopilotIssue('gho_x', { repoFullName: 'acme/web', title: 'ENG-42: Fix login', body: 'Body' }, f.impl)
    expect(f.calls[0].url).toBe('https://api.github.com/repos/acme/web/issues')
    expect(f.calls[0].init.method).toBe('POST')
    const headers = f.calls[0].init.headers as Record<string, string>
    expect(headers.Authorization).toBe('Bearer gho_x')
    expect(headers['X-GitHub-Api-Version']).toBe('2022-11-28')
    expect(JSON.parse(String(f.calls[0].init.body))).toEqual({
      title: 'ENG-42: Fix login',
      body: 'Body',
      assignees: [COPILOT_ASSIGNEE],
      agent_assignment: { target_repo: 'acme/web' },
    })
    expect(issue).toEqual({
      number: 12,
      nodeId: 'I_kw12',
      url: 'https://github.com/acme/web/issues/12',
      title: 'ENG-42: Fix login',
      state: 'open',
      copilotAssigned: true,
    })
  })

  it('sends the base branch and instructions only when given', async () => {
    const f = fakeFetch(json(ISSUE, 201))
    await createCopilotIssue(
      'gho_x',
      { repoFullName: 'acme/web', title: 't', body: 'b', baseBranch: 'develop', customInstructions: 'Keep it small' },
      f.impl,
    )
    expect(JSON.parse(String(f.calls[0].init.body)).agent_assignment).toEqual({
      target_repo: 'acme/web',
      base_branch: 'develop',
      custom_instructions: 'Keep it small',
    })
  })

  it.each([
    [401, {}, 'unauthorized'],
    [403, { 'x-ratelimit-remaining': '0' }, 'rate_limited'],
    [403, {}, 'not_found'],
    [404, {}, 'not_found'],
    [422, {}, 'unavailable'],
  ])('maps a %i to %s', async (status, headers, why) => {
    const f = fakeFetch(json({ message: 'no' }, status, headers))
    const err = await createCopilotIssue('gho_x', { repoFullName: 'acme/web', title: 't', body: 'b' }, f.impl).catch((e) => e)
    expect(err).toBeInstanceOf(GithubError)
    expect((err as GithubError).why).toBe(why)
  })
})

describe('copilotAvailability', () => {
  it('is available when the bot is among the assignable actors', async () => {
    const f = fakeFetch(
      json({
        data: {
          repository: {
            defaultBranchRef: { name: 'main' },
            suggestedActors: { nodes: [{ login: 'copilot-swe-agent', __typename: 'Bot' }, { login: 'dana', __typename: 'User' }] },
          },
        },
      }),
    )
    expect(await copilotAvailability('gho_x', 'acme/web', f.impl)).toEqual({ available: true, defaultBranch: 'main' })
    const sent = JSON.parse(String(f.calls[0].init.body))
    expect(sent.variables).toEqual({ owner: 'acme', name: 'web' })
    expect(sent.query).toContain('suggestedActors(capabilities: [CAN_BE_ASSIGNED]')
  })

  it('is not available when GitHub lists only people', async () => {
    const f = fakeFetch(json({ data: { repository: { defaultBranchRef: null, suggestedActors: { nodes: [{ login: 'dana' }] } } } }))
    expect(await copilotAvailability('gho_x', 'acme/web', f.impl)).toEqual({ available: false, defaultBranch: null })
  })

  it('reports a repository GitHub cannot see as not found', async () => {
    const f = fakeFetch(json({ data: { repository: null }, errors: [{ type: 'NOT_FOUND' }] }))
    const err = await copilotAvailability('gho_x', 'acme/web', f.impl).catch((e) => e)
    expect((err as GithubError).why).toBe('not_found')
  })
})

describe('readCopilotIssue', () => {
  it('collects the closing pull requests and Copilot cross-references from the same repository', async () => {
    const f = fakeFetch(
      json({
        data: {
          repository: {
            issue: {
              state: 'OPEN',
              stateReason: null,
              assignees: { nodes: [{ login: 'Copilot' }] },
              closedByPullRequestsReferences: {
                nodes: [{ number: 13, url: 'https://github.com/acme/web/pull/13', title: 'Fix login', state: 'OPEN', isDraft: true, headRefName: 'copilot/fix-12', author: { login: 'Copilot' } }],
              },
              timelineItems: {
                nodes: [
                  // The same pull request again: counted once.
                  { source: { number: 13, url: 'https://github.com/acme/web/pull/13', title: 'Fix login', state: 'OPEN', isDraft: true, headRefName: 'copilot/fix-12', author: { login: 'Copilot' }, repository: { nameWithOwner: 'acme/web' } } },
                  // Copilot's earlier, closed attempt that only mentions it.
                  { source: { number: 9, url: 'https://github.com/acme/web/pull/9', title: 'Try', state: 'CLOSED', isDraft: false, headRefName: 'copilot/try', author: { login: 'Copilot' }, repository: { nameWithOwner: 'acme/web' } } },
                  // Someone else's pull request that mentions the issue: not Copilot's work.
                  { source: { number: 20, url: 'https://github.com/acme/web/pull/20', title: 'Unrelated', state: 'OPEN', isDraft: false, headRefName: 'x', author: { login: 'dana' }, repository: { nameWithOwner: 'acme/web' } } },
                  // Copilot in another repository.
                  { source: { number: 4, url: 'https://github.com/other/repo/pull/4', title: 'Elsewhere', state: 'OPEN', isDraft: false, headRefName: 'y', author: { login: 'Copilot' }, repository: { nameWithOwner: 'other/repo' } } },
                  // A cross-reference from an issue, not a pull request.
                  { source: {} },
                ],
              },
            },
          },
        },
      }),
    )
    const status = await readCopilotIssue('gho_x', 'acme/web', 12, f.impl)
    expect(status.state).toBe('open')
    expect(status.copilotAssigned).toBe(true)
    expect(status.pulls.map((p) => [p.number, p.state, p.draft, p.byCopilot])).toEqual([
      [13, 'open', true, true],
      [9, 'closed', false, true],
    ])
    expect(JSON.parse(String(f.calls[0].init.body)).variables).toEqual({ owner: 'acme', name: 'web', number: 12 })
  })

  it('reads a merge and a close', async () => {
    const f = fakeFetch(
      json({
        data: {
          repository: {
            issue: {
              state: 'CLOSED',
              stateReason: 'COMPLETED',
              assignees: { nodes: [] },
              closedByPullRequestsReferences: { nodes: [{ number: 13, url: 'https://github.com/acme/web/pull/13', title: 'Fix', state: 'MERGED', isDraft: false, headRefName: 'copilot/fix-12', author: { login: 'Copilot' } }] },
              timelineItems: { nodes: [] },
            },
          },
        },
      }),
    )
    const status = await readCopilotIssue('gho_x', 'acme/web', 12, f.impl)
    expect(status).toMatchObject({ state: 'closed', stateReason: 'COMPLETED', copilotAssigned: false })
    expect(status.pulls[0]).toMatchObject({ number: 13, state: 'merged' })
  })
})

describe('closeOrphanedIssue', () => {
  it('takes Copilot off, then closes as not planned', async () => {
    const f = fakeFetch(json({}), json({}))
    expect(await closeOrphanedIssue('gho_x', 'acme/web', 12, f.impl)).toBe(true)
    expect(f.calls[0]).toMatchObject({ url: 'https://api.github.com/repos/acme/web/issues/12/assignees', init: { method: 'DELETE' } })
    expect(JSON.parse(String(f.calls[0].init.body))).toEqual({ assignees: [COPILOT_ASSIGNEE] })
    expect(f.calls[1]).toMatchObject({ url: 'https://api.github.com/repos/acme/web/issues/12', init: { method: 'PATCH' } })
    expect(JSON.parse(String(f.calls[1].init.body))).toEqual({ state: 'closed', state_reason: 'not_planned' })
  })

  it('never throws', async () => {
    const impl = vi.fn(async () => {
      throw new Error('offline')
    }) as unknown as typeof fetch
    expect(await closeOrphanedIssue('gho_x', 'acme/web', 12, impl)).toBe(false)
  })
})

describe('closingIssueNumbers and isCopilotLogin', () => {
  it('reads closing keywords, once each', () => {
    expect(closingIssueNumbers('Fixes #12\n\nAlso closes #3 and resolves: #12. Mentions #99.')).toEqual([12, 3])
    expect(closingIssueNumbers('Related to #12')).toEqual([])
    expect(closingIssueNumbers(null)).toEqual([])
  })

  it("knows Copilot's logins", () => {
    expect(isCopilotLogin('Copilot')).toBe(true)
    expect(isCopilotLogin('copilot-swe-agent[bot]')).toBe(true)
    expect(isCopilotLogin('dana')).toBe(false)
    expect(isCopilotLogin(undefined)).toBe(false)
  })
})
