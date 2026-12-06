/**
 * The two tool routes for a background job (734, models-and-jobs phase 5: a
 * work run handed to the person's own coding agent), through the routes
 * themselves: GET /api/local-agent/agent/tools and POST
 * /api/local-agent/agent/tool. The session token is the only door (no
 * token, another person's token, no run: refused); the list is the run's
 * ceiling less eve's own tools and what no job off our servers gets, with
 * get_job_brief; a tool outside it is refused before anything runs; every
 * other call goes to the work run's own execution with `ownAgent` (which
 * holds every risky call: route.local-model.test.ts proves the hold); the
 * kill switch and a paused workspace stop the job and run nothing.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))
const m = vi.hoisted(() => ({
  db: null as unknown,
  checkUsageLimits: vi.fn(async (): Promise<unknown> => undefined),
  rebuildWorkRunSpec: vi.fn(),
  runWorkRunToolCall: vi.fn(),
  stopOwnAgentSession: vi.fn(async () => undefined),
  reviewMode: 'default' as string,
  paused: false,
}))
vi.mock('@/lib/supabase/service', () => ({ getServiceClient: () => m.db }))
vi.mock('@/lib/ai/auth', () => ({ checkUsageLimits: m.checkUsageLimits, logUsage: vi.fn(), extractGatewayCost: vi.fn() }))
vi.mock('@/lib/agent-run/run-work-spec-rebuild', () => ({ rebuildWorkRunSpec: m.rebuildWorkRunSpec }))
vi.mock('@/lib/agent-run/work-run-tool-call', () => ({ runWorkRunToolCall: m.runWorkRunToolCall }))
vi.mock('@/lib/agent-run/own-agent-run', () => ({ stopOwnAgentSession: m.stopOwnAgentSession }))
vi.mock('@/lib/safety/review-mode', async (orig) => ({
  ...(await orig<typeof import('@/lib/safety/review-mode')>()),
  actionReviewMode: () => m.reviewMode,
}))
vi.mock('@/lib/work/agent-paused', async (orig) => ({
  ...(await orig<typeof import('@/lib/work/agent-paused')>()),
  checkAgentPaused: async () => m.paused,
}))
vi.mock('next/server', async (orig) => ({ ...(await orig<typeof import('next/server')>()), after: () => undefined }))

import { GET as getTools } from '../tools/route'
import { POST as postTool } from '../tool/route'
import { signModelToken } from '@/lib/local-agent/tokens'
import { EVE_ONLY_TOOLS, JOB_BRIEF_TOOL, __resetBackgroundCallCounts } from '@/lib/local-agent/background-tools'
import { OFF_SERVER_WITHHELD_TOOLS } from '@/lib/local-agent/off-server-tools'
import { DEVICE, OTHER, USER, WS, seeded } from '@/lib/local-agent/__tests__/fake-db'

const SID = '88888888-8888-4888-8888-888888888888'
const RUN = '99999999-9999-4999-8999-999999999999'

function seed(over: { session?: Record<string, unknown>; run?: Record<string, unknown> } = {}) {
  m.db = seeded({
    local_agent_session: [
      {
        id: SID, user_id: USER, workspace_id: WS, device_id: DEVICE, folder_id: null, conversation_id: null,
        started_by: 'agent', idempotency_key: `own-agent:${RUN}`, mode: 'background', status: 'running',
        local_model: false, request: 'Background job', created_at: '2026-12-01T10:00:00.000Z', start_words: [],
        stop_requested_at: null, worker: 'claude-code', agent_run_id: RUN,
        lease_expires_at: new Date(Date.now() + 60_000).toISOString(), ...over.session,
      },
    ],
    member: [{ id: 'mem-1', workspace_id: WS, user_id: USER }],
    agent_run: [{ id: RUN, workspace_id: WS, status: 'running', task_prompt: 'Find the three slowest pages', own_agent_session_id: SID, ...over.run }],
  })
}

const tool = (name: string) => ({ name, description: `${name} does a thing`, inputSchema: { type: 'object' } })
const tokenFor = (uid: string) => signModelToken({ sid: SID, uid, wid: WS }).token
const list = (headers: Record<string, string> = { authorization: `Bearer ${tokenFor(USER)}` }) =>
  getTools(new Request('http://localhost/api/local-agent/agent/tools', { headers }))
const call = (body: Record<string, unknown>, headers: Record<string, string> = { authorization: `Bearer ${tokenFor(USER)}` }) =>
  postTool(new Request('http://localhost/api/local-agent/agent/tool', { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) }))

beforeEach(() => {
  process.env.LOCAL_AGENT_TOKEN_SECRET = 'background-tools-route-test-secret'
  vi.spyOn(console, 'warn').mockImplementation(() => undefined)
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
  seed()
  __resetBackgroundCallCounts()
  m.reviewMode = 'default'
  m.paused = false
  m.checkUsageLimits.mockReset().mockResolvedValue(undefined)
  m.stopOwnAgentSession.mockReset().mockResolvedValue(undefined)
  m.rebuildWorkRunSpec.mockReset().mockResolvedValue({
    systemPrompt: 'You are the helper. Rules…',
    ceilingTools: [tool('list_contacts'), tool('bash'), tool('web_fetch'), tool('web_search'), tool('finish_work'), tool('update_action'), tool('get_url_inspection'), tool('delete_action')],
  })
  m.runWorkRunToolCall.mockReset().mockResolvedValue({ status: 200, body: { output: 'ok' } })
})
afterEach(() => vi.restoreAllMocks())

describe('who may call', () => {
  it('no token: refused on both routes, nothing read or run', async () => {
    expect((await list({})).status).toBe(401)
    expect((await call({ toolName: 'list_contacts' }, {})).status).toBe(401)
    expect(m.rebuildWorkRunSpec).not.toHaveBeenCalled()
    expect(m.runWorkRunToolCall).not.toHaveBeenCalled()
  })

  it('another person’s token for this session: refused on both routes, nothing read or run', async () => {
    const other = { authorization: `Bearer ${tokenFor(OTHER)}` }
    expect((await list(other)).status).toBe(403)
    expect((await call({ toolName: 'list_contacts' }, other)).status).toBe(403)
    expect(m.rebuildWorkRunSpec).not.toHaveBeenCalled()
    expect(m.runWorkRunToolCall).not.toHaveBeenCalled()
  })

  it('a session the run isn’t handed to gets nothing (404)', async () => {
    seed({ run: { own_agent_session_id: '12121212-1212-4212-8212-121212121212' } })
    expect((await list()).status).toBe(404)
    expect((await call({ toolName: 'list_contacts' })).status).toBe(404)
    expect(m.runWorkRunToolCall).not.toHaveBeenCalled()
  })

  it('a run no longer going: refused, and the session asked to stop', async () => {
    seed({ run: { status: 'canceled' } })
    const res = await call({ toolName: 'list_contacts' })
    expect(res.status).toBe(409)
    expect((await res.json()).code).toBe('RUN_NOT_ACTIVE')
    expect(m.stopOwnAgentSession).toHaveBeenCalled()
    expect(m.runWorkRunToolCall).not.toHaveBeenCalled()
  })

  it('over the person’s usage limit: refused before anything runs', async () => {
    // checkUsageLimits throws its refusal as a Response.
    m.checkUsageLimits.mockRejectedValue(Response.json({ error: 'Usage limit reached', code: 'USAGE_LIMIT' }, { status: 429 }))
    const res = await call({ toolName: 'list_contacts' })
    expect(res.status).toBe(429)
    expect(m.runWorkRunToolCall).not.toHaveBeenCalled()
  })
})

describe('GET tools', () => {
  it('get_job_brief first, then the run’s ceiling less eve’s own tools and what no job off our servers gets', async () => {
    const res = await list()
    expect(res.status).toBe(200)
    const names = ((await res.json()).tools as { name: string }[]).map((t) => t.name)
    expect(names).toEqual([JOB_BRIEF_TOOL, 'list_contacts', 'delete_action'])
    for (const n of [...EVE_ONLY_TOOLS, ...OFF_SERVER_WITHHELD_TOOLS]) expect(names).not.toContain(n)
  })
})

describe('POST tool', () => {
  it('get_job_brief answers the run’s whole brief and task, from the server', async () => {
    const res = await call({ toolName: JOB_BRIEF_TOOL, input: {} })
    expect(res.status).toBe(200)
    expect((await res.json()).output).toEqual({ brief: 'You are the helper. Rules…', task: 'Find the three slowest pages' })
    expect(m.runWorkRunToolCall).not.toHaveBeenCalled()
  })

  it('a tool outside the list is refused before anything runs, called directly or through call_tool', async () => {
    for (const toolName of ['bash', 'web_fetch', 'web_search', 'update_action', 'get_url_inspection']) {
      const direct = await call({ toolName, input: {} })
      expect(direct.status, toolName).toBe(403)
      expect((await direct.json()).code, toolName).toBe('TOOL_OUT_OF_CEILING')
      const wrapped = await call({ toolName: 'call_tool', input: { name: toolName, input: {} } })
      expect(wrapped.status, `call_tool ${toolName}`).toBe(403)
    }
    expect(m.runWorkRunToolCall).not.toHaveBeenCalled()
  })

  it('a risky call goes to the work run’s own execution as the own agent’s (every risky call held there)', async () => {
    m.runWorkRunToolCall.mockResolvedValue({ status: 200, body: { output: { success: false, code: 'NEEDS_PERSON' } } })
    const res = await call({ toolName: 'delete_action', input: { action_id: 'GEN-7' } })
    expect(res.status).toBe(200)
    expect((await res.json()).output.code).toBe('NEEDS_PERSON')
    expect(m.runWorkRunToolCall).toHaveBeenCalledTimes(1)
    const [claims, body, opts] = m.runWorkRunToolCall.mock.calls[0] as [Record<string, unknown>, Record<string, unknown>, Record<string, unknown>]
    // The claims come from the session row, never from the agent.
    expect(claims).toMatchObject({ agentRunId: RUN, workspaceId: WS, userId: USER })
    expect(body).toEqual({ toolName: 'delete_action', input: { action_id: 'GEN-7' } })
    expect(opts).toEqual({ ownAgent: true })
  })

  it('the kill switch (reviewer log-only) stops the job: nothing runs, the session is asked to stop', async () => {
    m.reviewMode = 'shadow'
    const res = await call({ toolName: 'list_contacts', input: {} })
    expect(res.status).toBe(409)
    expect((await res.json()).code).toBe('REVIEWER_NOT_BLOCKING')
    expect(m.stopOwnAgentSession).toHaveBeenCalledWith(expect.anything(), { userId: USER, sessionId: SID })
    expect(m.runWorkRunToolCall).not.toHaveBeenCalled()
  })

  it('a paused workspace stops the job: nothing runs, the session is asked to stop', async () => {
    m.paused = true
    const res = await call({ toolName: 'list_contacts', input: {} })
    expect(res.status).toBe(409)
    expect((await res.json()).code).toBe('AGENT_PAUSED')
    expect(m.stopOwnAgentSession).toHaveBeenCalled()
    expect(m.runWorkRunToolCall).not.toHaveBeenCalled()
  })
})
