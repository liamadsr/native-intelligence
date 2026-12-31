/**
 * Tests for the GitHub Copilot hand-off routes:
 *   GET    /api/account/actions/[id]/copilot           (and ?refresh=1)
 *   POST   /api/account/actions/[id]/copilot
 *   DELETE /api/account/actions/[id]/copilot/[linkId]
 *
 * pushActionToCopilot and refreshCopilotLink own every decision; what is
 * asserted here is the translation the "Push to…" menu branches on, the same
 * as the trackers' routes: coded failures as 400s (unauthorized on the wire as
 * `reconnect_required`), a missing action as 404, an action already handed over
 * as a 409 that carries its link, a malformed override as a 400 before any
 * GitHub call, and every query scoped to the workspace and the `copilot`
 * provider. The unlink touches nothing on GitHub.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'

const h = vi.hoisted(() => ({
  pushActionToCopilot: vi.fn(),
  refreshCopilotLink: vi.fn(),
  auth: null as unknown,
  filters: [] as Array<[string, unknown]>,
  rows: [] as Array<Record<string, unknown>>,
  deleted: false,
}))

vi.mock('@/lib/tasks/copilot-push', async (importOriginal) => ({
  ...((await importOriginal()) as Record<string, unknown>),
  pushActionToCopilot: h.pushActionToCopilot,
  refreshCopilotLink: h.refreshCopilotLink,
}))
vi.mock('@/lib/oauth/github-token', () => ({ storedGithubToken: vi.fn() }))
vi.mock('@/lib/supabase/service', () => ({ getServiceClient: () => ({}) }))
vi.mock('@/lib/api-auth', () => ({ requireWorkspace: async () => h.auth }))

const { GET, POST } = await import('../route')
const { DELETE } = await import('../[linkId]/route')

function client() {
  const chain: Record<string, unknown> = {}
  Object.assign(chain, {
    select: () => chain,
    delete: () => {
      h.deleted = true
      return chain
    },
    eq: (col: string, value: unknown) => {
      h.filters.push([col, value])
      return chain
    },
    order: () => chain,
    then: (resolve: (v: unknown) => unknown) => Promise.resolve({ data: h.rows, error: null }).then(resolve),
  })
  return { from: () => chain }
}

const params = (id = 'act-1') => ({ params: Promise.resolve({ id }) })
const post = (body?: unknown) =>
  new Request('https://example.test/api/account/actions/act-1/copilot', {
    method: 'POST',
    ...(body === undefined ? {} : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
  })

beforeEach(() => {
  vi.resetAllMocks()
  h.filters = []
  h.rows = []
  h.deleted = false
  h.auth = { supabase: client(), user: { id: 'u-1' }, workspaceId: 'ws-1' }
})

describe('POST', () => {
  it('answers 201 with the link', async () => {
    const link = { id: 'link-1', provider: 'copilot', external_id: '12' }
    h.pushActionToCopilot.mockResolvedValue({ ok: true, link, created: true })
    const res = await POST(post(), params())
    expect(res.status).toBe(201)
    expect(await res.json()).toEqual({ task: link })
    expect(h.pushActionToCopilot).toHaveBeenCalledWith(expect.objectContaining({ actionId: 'act-1', workspaceId: 'ws-1', userId: 'u-1' }))
    expect(h.pushActionToCopilot.mock.calls[0][0]).not.toHaveProperty('overrides')
  })

  it('passes the parsed overrides', async () => {
    h.pushActionToCopilot.mockResolvedValue({ ok: true, link: {}, created: true })
    await POST(post({ overrides: { repo_full_name: 'Acme/Web', base_branch: 'develop' } }), params())
    expect(h.pushActionToCopilot.mock.calls[0][0].overrides).toEqual({ repo_full_name: 'acme/web', base_branch: 'develop' })
  })

  it('refuses a malformed override before any push', async () => {
    const res = await POST(post({ overrides: { assignee: 'x' } }), params())
    expect(res.status).toBe(400)
    expect(h.pushActionToCopilot).not.toHaveBeenCalled()
  })

  it('carries the existing link on a 409', async () => {
    const link = { id: 'link-0' }
    h.pushActionToCopilot.mockResolvedValue({ ok: true, link, created: false })
    const res = await POST(post(), params())
    expect(res.status).toBe(409)
    expect(await res.json()).toMatchObject({ code: 'already_linked', task: link })
  })

  it.each([
    ['action_not_found', 404, undefined],
    ['unauthorized', 400, 'reconnect_required'],
    ['not_connected', 400, 'not_connected'],
    ['not_configured', 400, 'not_configured'],
    ['repo_not_allowed', 400, 'repo_not_allowed'],
    ['copilot_unavailable', 400, 'copilot_unavailable'],
    ['push_failed', 400, 'push_failed'],
  ])('maps %s to %i', async (code, status, wire) => {
    h.pushActionToCopilot.mockResolvedValue({ ok: false, code, error: 'msg' })
    const res = await POST(post(), params())
    expect(res.status).toBe(status)
    const body = await res.json()
    expect(body.error).toBe('msg')
    expect(body.code).toBe(wire)
  })

  it('passes the auth Response through', async () => {
    h.auth = new Response('{}', { status: 401 })
    expect((await POST(post(), params())).status).toBe(401)
  })
})

describe('GET', () => {
  it('lists the link, scoped to the workspace and provider, without reaching GitHub', async () => {
    h.rows = [{ id: 'link-1', provider: 'copilot', external_id: '12', external_scope: 'acme/web' }]
    const res = await GET(new Request('https://example.test/x'), params())
    expect(await res.json()).toEqual({ tasks: h.rows })
    expect(h.filters).toEqual([['action_id', 'act-1'], ['provider', 'copilot'], ['workspace_id', 'ws-1']])
    expect(h.refreshCopilotLink).not.toHaveBeenCalled()
  })

  it('refreshes on ?refresh=1 and answers the pull requests', async () => {
    h.rows = [{ id: 'link-1', provider: 'copilot', external_id: '12', external_scope: 'acme/web' }]
    const fresh = { ...h.rows[0], external_state_label: 'PR #13 ready for review' }
    h.refreshCopilotLink.mockResolvedValue({ ok: true, link: fresh, pulls: [{ number: 13 }] })
    const res = await GET(new Request('https://example.test/x?refresh=1'), params())
    expect(await res.json()).toEqual({ tasks: [fresh], pulls: [{ number: 13 }] })
    expect(h.refreshCopilotLink).toHaveBeenCalledWith(expect.objectContaining({ workspaceId: 'ws-1', userId: 'u-1' }))
  })

  it('still answers the stored row when the refresh fails', async () => {
    h.rows = [{ id: 'link-1' }]
    h.refreshCopilotLink.mockResolvedValue({ ok: false, code: 'unavailable', error: 'down' })
    const res = await GET(new Request('https://example.test/x?refresh=1'), params())
    expect(await res.json()).toEqual({ tasks: h.rows, refresh_error: { code: 'unavailable', error: 'down' } })
  })
})

describe('DELETE', () => {
  it('drops only the scoped link row', async () => {
    const res = await DELETE(new Request('https://example.test/x', { method: 'DELETE' }), {
      params: Promise.resolve({ id: 'act-1', linkId: 'link-1' }),
    })
    expect(res.status).toBe(200)
    expect(h.deleted).toBe(true)
    expect(h.filters).toEqual([['id', 'link-1'], ['action_id', 'act-1'], ['provider', 'copilot'], ['workspace_id', 'ws-1']])
  })
})
