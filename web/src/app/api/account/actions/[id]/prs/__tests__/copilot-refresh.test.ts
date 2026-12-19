/**
 * GET /api/account/actions/[id]/prs reads an unfinished GitHub Copilot link
 * from GitHub before listing (refreshCopilotLink), so Copilot's pull request
 * shows up, but at most once a minute: the panel re-reads this list often and
 * each refresh is a GitHub call the list waits on.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  refreshCopilotLink: vi.fn(),
  link: null as Record<string, unknown> | null,
}))

vi.mock('@/lib/tasks/copilot-push', () => ({ COPILOT_PROVIDER: 'copilot', refreshCopilotLink: h.refreshCopilotLink }))
vi.mock('@/lib/oauth/github-token', () => ({ storedGithubToken: vi.fn() }))
vi.mock('@/lib/supabase/service', () => ({ getServiceClient: () => ({}) }))
vi.mock('@/lib/api-auth', () => ({
  requireWorkspace: async () => ({ supabase: client(), user: { id: 'u-1' }, workspaceId: 'ws-1' }),
}))

function client() {
  return {
    from: (table: string) => {
      const chain: Record<string, unknown> = {}
      Object.assign(chain, {
        select: () => chain,
        eq: () => chain,
        order: () => chain,
        limit: () => chain,
        maybeSingle: async () => ({ data: table === 'action_external_task' ? h.link : null, error: null }),
        then: (resolve: (v: unknown) => unknown) => Promise.resolve({ data: [], error: null }).then(resolve),
      })
      return chain
    },
  }
}

const { GET } = await import('../route')
const call = () => GET(new Request('https://example.test/x'), { params: Promise.resolve({ id: 'act-1' }) })

beforeEach(() => {
  vi.resetAllMocks()
  h.link = null
  h.refreshCopilotLink.mockResolvedValue({ ok: true })
})

describe('GET /api/account/actions/[id]/prs — the Copilot refresh', () => {
  it('reads nothing from GitHub for an action not handed to Copilot', async () => {
    expect((await call()).status).toBe(200)
    expect(h.refreshCopilotLink).not.toHaveBeenCalled()
  })

  it('refreshes a link last read over a minute ago, with the caller', async () => {
    h.link = { id: 'link-1', last_synced_at: new Date(Date.now() - 120_000).toISOString() }
    await call()
    expect(h.refreshCopilotLink).toHaveBeenCalledWith(expect.objectContaining({ link: h.link, workspaceId: 'ws-1', userId: 'u-1' }))
  })

  it('leaves a link read within the minute alone', async () => {
    h.link = { id: 'link-1', last_synced_at: new Date(Date.now() - 10_000).toISOString() }
    await call()
    expect(h.refreshCopilotLink).not.toHaveBeenCalled()
  })
})
