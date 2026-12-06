/**
 * The work-run tool route for a run on the person's computer's model
 * (models-and-jobs phase 4, safety (c)): the model's answers are untrusted,
 * so a risky call it asks for is HELD (gateRiskyCall, mustEnforce +
 * alwaysHold, refused NEEDS_PERSON) and never runs, whatever the reviewer's
 * mode. A read still runs; the same risky call on a run on our models takes
 * its usual path.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

const SECRET = 'test-work-run-local-model-secret-abc'
const executeSpy = vi.fn(async (): Promise<unknown> => ({ ok: true }))
const stubTool = { description: 'stub', inputSchema: { safeParse: (v: unknown) => ({ success: true, data: v }) }, execute: executeSpy }
vi.mock('@/lib/ai/tools', () => ({
  createTools: () => ({ list_actions: stubTool, delete_action: stubTool }),
}))
vi.mock('@/lib/ai/tool-discovery', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/ai/tool-discovery')>()),
  createSearchToolsTool: () => ({ ...stubTool, description: 'search' }),
}))
// A ceiling that drifted to hold a delete: the computer's model must still not run it.
vi.mock('@/lib/agent-run/run-work-spec-rebuild', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/agent-run/run-work-spec-rebuild')>()),
  ceilingForWorkRunTurn: async () => new Set(['list_actions', 'delete_action']),
}))
vi.mock('@/lib/safety/caller', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/safety/caller')>()),
  callerMayCall: () => true,
}))
vi.mock('@/lib/work/touch', () => ({
  recordToolCallTouches: vi.fn(async () => 0),
  resolveWorkItemIdForAgentRun: vi.fn(async () => null),
  entitiesFiledByWork: vi.fn(async () => new Set()),
}))
vi.mock('@/lib/work/review-actions', () => ({ REVIEW_ROUTED_TOOLS: new Set(), reviewActionIdsForWork: async () => [] }))
vi.mock('@/lib/documents/outside-derived', () => ({ markIfRunReadOutside: async () => {} }))
const review = vi.hoisted(() => ({ calls: 0 }))
vi.mock('@/lib/safety/action-review', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/lib/safety/action-review')>()
  return {
    ...real,
    gateRiskyCall: (async (req: Parameters<typeof real.gateRiskyCall>[0], run: () => Promise<unknown>) => {
      review.calls++
      expect(req.mustEnforce).toBe(true)
      return real.gateRiskyCall(req, run)
    }) as typeof real.gateRiskyCall,
  }
})
const db = vi.hoisted(() => ({
  device: 'dddddddd-0000-4000-8000-000000000001' as string | null,
  ownAgent: null as string | null,
  /** Columns the database lacks (a migration not applied), and a read that fails outright. */
  missing: [] as string[],
  broken: false,
  runReads: [] as string[],
}))
vi.mock('@/lib/admin', () => ({
  getServiceClient: () => {
    const chain = (table: string) => {
      const c: Record<string, unknown> = {}
      let columns = ''
      for (const m of ['eq', 'in', 'or', 'limit']) c[m] = () => c
      c.select = (cols: string) => {
        columns = cols
        return c
      }
      c.maybeSingle = async () => {
        if (table === 'agent_run') {
          db.runReads.push(columns)
          if (db.broken) return { data: null, error: { code: 'XX000', message: 'boom' } }
          const gone = db.missing.find((col) => columns.includes(col))
          if (gone) return { data: null, error: { code: '42703', message: `column ${gone} does not exist` } }
        }
        return {
        data: table === 'agent_run'
          ? { id: 'run-1', workspace_id: 'ws-1', kind: 'workspace', status: 'running', origin: 'user', ai_team_member_id: null, teammate: null, chat_ceiling: null, action_id: null, local_model_device_id: db.device, own_agent_device_id: db.ownAgent }
          : null,
        error: null,
        }
      }
      c.then = (resolve: (v: unknown) => void) => resolve({ data: [], error: null })
      return c
    }
    return { from: (table: string) => chain(table), rpc: async () => ({ data: null, error: null }) }
  },
}))

import { POST } from '@/app/api/internal/work-run/tool/route'
import { runWorkRunToolCall } from '@/lib/agent-run/work-run-tool-call'
import { mintAgentRunToken, AGENT_RUN_SECRET_HEADER, AGENT_RUN_TOKEN_HEADER } from '@/lib/agent-run/agent-run-token'

function req(toolName: string) {
  const token = mintAgentRunToken({ agentRunId: 'run-1', workspaceId: 'ws-1', userId: 'user-1' })
  return new Request('http://localhost/api/internal/work-run/tool', {
    method: 'POST',
    headers: { 'content-type': 'application/json', [AGENT_RUN_SECRET_HEADER]: SECRET, [AGENT_RUN_TOKEN_HEADER]: token },
    body: JSON.stringify({ toolName, input: { action_id: 'GEN-7' } }),
  })
}

beforeEach(() => {
  process.env.AGENT_RUN_INTERNAL_SECRET = SECRET
  executeSpy.mockClear()
  review.calls = 0
  db.device = 'dddddddd-0000-4000-8000-000000000001'
  db.ownAgent = null
  db.missing = []
  db.broken = false
  db.runReads = []
})
afterEach(() => {
  delete process.env.AGENT_RUN_INTERNAL_SECRET
})

describe('work-run tool route: a run on the computer’s model', () => {
  it('a risky call the computer’s model asked for is held through the gate, and never runs', async () => {
    const res = await POST(req('delete_action'))
    expect(res.status).toBe(200)
    expect((await res.json()).output).toMatchObject({ success: false, code: 'NEEDS_PERSON', approval_id: null })
    expect(review.calls).toBe(1)
    expect(executeSpy).not.toHaveBeenCalled()
  })

  it('a read still runs', async () => {
    expect((await POST(req('list_actions'))).status).toBe(200)
    expect(executeSpy).toHaveBeenCalledTimes(1)
    expect(review.calls).toBe(0)
  })

  it('on our models the computer’s hold does not apply', async () => {
    db.device = null
    expect((await POST(req('delete_action'))).status).toBe(200)
    expect(review.calls).toBe(0)
    expect(executeSpy).toHaveBeenCalledTimes(1)
  })
})

describe('a run handed to the person’s own coding agent (phase 5)', () => {
  const claims = { agentRunId: 'run-1', workspaceId: 'ws-1', userId: 'user-1', exp: Date.now() + 60_000 }

  it('a risky call its agent asks for is held and never runs', async () => {
    db.device = null
    const out = await runWorkRunToolCall(claims, { toolName: 'delete_action', input: { action_id: 'GEN-7' } }, { ownAgent: true })
    expect(out.status).toBe(200)
    expect(out.body.output).toMatchObject({ success: false, code: 'NEEDS_PERSON', approval_id: null })
    expect(review.calls).toBe(1)
    expect(executeSpy).not.toHaveBeenCalled()
  })

  it('read from the run too: a run stamped with the agent holds the same call on the work-agent’s route', async () => {
    db.device = null
    db.ownAgent = 'dddddddd-0000-4000-8000-000000000002'
    expect((await (await POST(req('delete_action'))).json()).output).toMatchObject({ code: 'NEEDS_PERSON' })
    expect(executeSpy).not.toHaveBeenCalled()
  })

  it('a read still runs', async () => {
    db.device = null
    const out = await runWorkRunToolCall(claims, { toolName: 'list_actions', input: {} }, { ownAgent: true })
    expect(out.status).toBe(200)
    expect(executeSpy).toHaveBeenCalledTimes(1)
    expect(review.calls).toBe(0)
  })
})

describe('C8: whether a run is off our models comes from the row the call already reads', () => {
  it('one read of the run per call, with both columns', async () => {
    await POST(req('delete_action'))
    expect(db.runReads).toHaveLength(1)
    expect(db.runReads[0]).toContain('local_model_device_id, own_agent_device_id')
  })

  it('before 734 (no own_agent column) the read drops it: a run on the computer is still held, a run on ours runs as before', async () => {
    db.missing = ['own_agent_device_id']
    expect((await (await POST(req('delete_action'))).json()).output).toMatchObject({ code: 'NEEDS_PERSON' })
    expect(executeSpy).not.toHaveBeenCalled()
    db.device = null
    expect((await POST(req('delete_action'))).status).toBe(200)
    expect(executeSpy).toHaveBeenCalledTimes(1)
    expect(review.calls).toBe(1)
  })

  it('before 733 (neither column) a run on ours behaves exactly as main did: no hold, no second read', async () => {
    db.missing = ['local_model_device_id', 'own_agent_device_id']
    db.device = null
    expect((await POST(req('delete_action'))).status).toBe(200)
    expect(executeSpy).toHaveBeenCalledTimes(1)
    expect(review.calls).toBe(0)
    expect(db.runReads.at(-1)).not.toContain('local_model_device_id')
  })

  it('a failed read is no run (404) for every run: nothing runs, nothing is newly held for a run on ours', async () => {
    db.broken = true
    const res = await POST(req('delete_action'))
    expect(res.status).toBe(404)
    expect(executeSpy).not.toHaveBeenCalled()
    expect(review.calls).toBe(0)
  })
})
