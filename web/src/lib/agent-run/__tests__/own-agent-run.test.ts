/**
 * A work run handed to the person's own coding agent (models-and-jobs phase 5,
 * own-agent-run.ts): the dispatch's decision, the hand-over, and the run's
 * settle when the background session ends (finish, failure, fall back once).
 * Made-up people, computers and runs.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { JobRule } from '@/lib/ai/jobs/catalog'
import type { OwnAgentDevice } from '@/lib/ai/jobs/own-agent'

vi.mock('server-only', () => ({}))
const h = vi.hoisted(() => ({
  resolveJob: vi.fn(),
  readOwnAgentDevices: vi.fn(),
  startJobWait: vi.fn(),
  createBackgroundSession: vi.fn(),
  requestStop: vi.fn(),
  ring: vi.fn(),
  settleWorkRun: vi.fn(),
  settleQueuedRun: vi.fn(),
  mirrorAgentRunStatus: vi.fn(),
  emitChildSettled: vi.fn(),
  logUsage: vi.fn(),
}))
vi.mock('@/lib/ai/jobs/resolve', () => ({ resolveJob: h.resolveJob }))
vi.mock('@/lib/local-agent/own-agent-devices', () => ({ readOwnAgentDevices: h.readOwnAgentDevices }))
vi.mock('@/lib/ai/jobs/waits', () => ({ startJobWait: h.startJobWait, waitLabel: (t: string) => t.slice(0, 40) }))
vi.mock('@/lib/local-agent/store', async (orig) => ({ ...(await orig<typeof import('@/lib/local-agent/store')>()), createBackgroundSession: h.createBackgroundSession, requestStop: h.requestStop, ringBackgroundSession: h.ring }))
vi.mock('../settle-work-run', () => ({ settleWorkRun: h.settleWorkRun }))
vi.mock('../work-run-local-route', () => ({ settleQueuedRun: h.settleQueuedRun }))
vi.mock('@/lib/work/agent-run-mirror', () => ({ mirrorAgentRunStatus: h.mirrorAgentRunStatus }))
vi.mock('../delegation', () => ({ emitChildSettled: h.emitChildSettled }))
vi.mock('@/lib/ai/auth', () => ({ logUsage: h.logUsage }))

import {
  OWN_AGENT_JOBS_PER_COMPUTER_MAX,
  OWN_AGENT_REQUEST_PREFIX,
  decideOwnAgent,
  ownAgentRequest,
  ownAgentSessionEnd,
  routeWorkRunOwnAgent,
  settleOwnAgentSession,
} from '../own-agent-run'

const USER = '0a000000-0000-4000-8000-00000000000a'
const WS = 'b0000000-0000-4000-8000-0000000000b0'
const MAC = 'aa000000-0000-4000-8000-0000000000a1'
const RUN = 'c1000000-0000-4000-8000-0000000000c1'
const SESSION = 'd1000000-0000-4000-8000-0000000000d1'

const device = (over: Partial<OwnAgentDevice> = {}): OwnAgentDevice => ({
  deviceId: MAC,
  name: 'Studio Mac',
  online: true,
  platform: 'macos',
  capabilities: ['backgroundJobs'],
  backgroundAgents: ['claude-code'],
  offers: [{ id: 'claude-code', label: 'Claude Code' }],
  ...over,
})
const WAIT_THEN_FALLBACK: JobRule = { ifUnavailable: 'wait', waitMinutes: 60, waitThen: 'fallback' }
const FALLBACK: JobRule = { ifUnavailable: 'fallback', waitMinutes: null, waitThen: null }
const SKIP: JobRule = { ifUnavailable: 'skip', waitMinutes: null, waitThen: null }

const decide = (over: Partial<Parameters<typeof decideOwnAgent>[0]> = {}) =>
  decideOwnAgent({ jobKey: 'helpers', engine: 'claude_code', deviceId: MAC, device: device(), liveOnDevice: 0, saved: WAIT_THEN_FALLBACK, canWait: true, ...over })

describe('decideOwnAgent', () => {
  it('hands the run over only to a ready computer with room', () => {
    expect(decide()).toEqual({ kind: 'hand_over', deviceId: MAC, computer: 'Studio Mac' })
    expect(decide({ liveOnDevice: OWN_AGENT_JOBS_PER_COMPUTER_MAX - 1 }).kind).toBe('hand_over')
  })

  it('an offline computer is waited for (once), then the rule’s `then`', () => {
    expect(decide({ device: device({ online: false }) })).toMatchObject({ kind: 'wait', deviceId: MAC, waitMinutes: 60, then: 'fallback' })
    // The dispatch a wait's end sent never waits again.
    expect(decide({ device: device({ online: false }), canWait: false })).toMatchObject({ kind: 'ours', reason: 'Studio Mac isn’t connected, so it ran on our models' })
    expect(decide({ device: device({ online: false }), saved: SKIP })).toMatchObject({ kind: 'skip', reason: 'Studio Mac isn’t connected, so this run was skipped' })
  })

  it('a full computer, one that said no or can’t, or one removed is never waited for', () => {
    const full = decide({ liveOnDevice: OWN_AGENT_JOBS_PER_COMPUTER_MAX })
    expect(full).toMatchObject({ kind: 'ours' })
    expect((full as { reason: string }).reason).toContain('already running 2 background jobs')
    expect(decide({ liveOnDevice: OWN_AGENT_JOBS_PER_COMPUTER_MAX, saved: null }).kind).toBe('skip')
    expect(decide({ device: device({ backgroundAgents: [] }) })).toMatchObject({ kind: 'ours' })
    expect(decide({ device: device({ capabilities: [], online: false }) }).kind).toBe('ours')
    expect(decide({ device: null, saved: FALLBACK }).kind).toBe('ours')
    expect(decide({ device: null, saved: SKIP })).toMatchObject({ kind: 'skip', reason: expect.stringContaining('That computer was removed') })
  })

  it('Codex never takes a background job', () => {
    expect(decide({ engine: 'codex', saved: SKIP })).toMatchObject({ kind: 'skip' })
  })
})

describe('ownAgentRequest', () => {
  it('a short task line that points at get_job_brief', () => {
    expect(ownAgentRequest('Find the three slowest pages\nand more')).toBe(`${OWN_AGENT_REQUEST_PREFIX} Call get_job_brief first: it holds the whole brief. Task: Find the three slowest pages`)
    expect(ownAgentRequest(null)).toBe(`${OWN_AGENT_REQUEST_PREFIX} Call get_job_brief first: it holds the whole brief.`)
    expect(ownAgentRequest('x'.repeat(400)).length).toBeLessThan(420)
  })
})

describe('ownAgentSessionEnd', () => {
  const s = (over: Partial<Parameters<typeof ownAgentSessionEnd>[0]>) => ownAgentSessionEnd({ status: 'running', last_signal: null, last_signal_text: null, error: null, ...over })
  it('open while it works; a finish carries its summary', () => {
    expect(s({})).toEqual({ kind: 'open' })
    expect(s({ status: 'queued' })).toEqual({ kind: 'open' })
    expect(s({ status: 'waiting', last_signal: 'finish', last_signal_text: ' Found 3 leads. ' })).toEqual({ kind: 'finished', summary: 'Found 3 leads.' })
    expect(s({ status: 'waiting' })).toMatchObject({ kind: 'finished' })
  })
  it('a question, a failure or a stop fails the run; an ending without a result the computer caused (sign-in, limit, expiry, a lapsed lease) goes by the rule (C6)', () => {
    expect(s({ status: 'waiting', last_signal: 'ask', last_signal_text: 'Which list?' })).toEqual({ kind: 'failed', reason: 'Your coding agent stopped to ask: Which list?', failover: false })
    expect(s({ status: 'failed', error: 'Claude Code is not logged in. Please run /login' })).toMatchObject({ kind: 'failed', failover: true })
    expect(s({ status: 'failed', error: 'Claude usage limit reached' })).toMatchObject({ failover: true })
    expect(s({ status: 'failed', error: 'API error 429' })).toMatchObject({ failover: true })
    expect(s({ status: 'failed', error: 'tool crashed' })).toMatchObject({ failover: false })
    expect(s({ status: 'expired' })).toMatchObject({ kind: 'failed', failover: true, reason: 'Your computer didn’t start this background job in time.' })
    expect(s({ status: 'interrupted' })).toMatchObject({ kind: 'failed', failover: true, reason: 'Your computer stopped working on this background job before it finished.' })
    expect(s({ status: 'cancelled', error: 'rate limit' })).toMatchObject({ failover: false })
  })
})

// ── With a stand-in database ────────────────────────────────────────────────

type Row = Record<string, unknown>

/** agent_run (one row) and local_agent_session (so many live jobs): the calls these functions make. */
function fakeSvc(run: Row | null, opts: { liveCount?: number } = {}) {
  const updates: Array<{ table: string; patch: Row; filters: Array<[string, string, unknown]> }> = []
  const svc = {
    from(table: string) {
      const filters: Array<[string, string, unknown]> = []
      let patch: Row | null = null
      const matches = () =>
        !!run &&
        filters.every(([op, k, v]) => {
          if (k === 'id' || k === 'workspace_id' || k === 'action_id') return true
          if (op === 'eq') return run[k] === v
          if (op === 'is') return (run[k] ?? null) === v
          if (op === 'in') return (v as unknown[]).includes(run[k])
          return true
        })
      const answer = () => {
        if (table === 'local_agent_session') return { data: Array.from({ length: opts.liveCount ?? 0 }, () => ({ status: 'running', last_signal: null, stop_requested_at: null, idempotency_key: null })), error: null }
        if (table !== 'agent_run') return { data: null, error: null }
        if (patch) {
          const hit = matches()
          updates.push({ table, patch, filters: [...filters] })
          if (hit) Object.assign(run!, patch)
          return { data: hit ? [{ id: RUN, action_id: null }] : [], error: null }
        }
        return { data: run ? { ...run } : null, error: null }
      }
      const b: Record<string, unknown> = {
        select: () => b,
        update: (p: Row) => ((patch = p), b),
        eq: (k: string, v: unknown) => (filters.push(['eq', k, v]), b),
        is: (k: string, v: unknown) => (filters.push(['is', k, v]), b),
        in: (k: string, v: unknown) => (filters.push(['in', k, v]), b),
        limit: () => b,
        maybeSingle: async () => (table === 'local_agent_session' ? { data: null, error: null } : answer()),
        then: (r: (x: unknown) => unknown) => Promise.resolve(answer()).then(r),
      }
      return b
    },
  }
  return { svc: svc as never, updates }
}

const RESOLVED = {
  engine: 'claude_code',
  deviceId: MAC,
  ruleSource: 'setting',
  rule: WAIT_THEN_FALLBACK,
  ownAgent: { worker: 'claude-code', model: 'sonnet', effort: null },
}

const runRow = (over: Row = {}): Row => ({
  status: 'queued',
  triggered_by: USER,
  ai_team_member_id: null,
  flow_id: null,
  server_helper: 'research',
  origin: 'chat_helper',
  task_prompt: 'Find the three slowest pages',
  fell_back_from: null,
  own_agent_device_id: null,
  own_agent_session_id: null,
  ...over,
})

beforeEach(() => {
  for (const f of Object.values(h)) f.mockReset()
  h.resolveJob.mockResolvedValue(RESOLVED)
  h.readOwnAgentDevices.mockResolvedValue([device()])
  h.createBackgroundSession.mockResolvedValue({ session: { id: SESSION }, created: true, deviceOnline: true })
  h.settleWorkRun.mockResolvedValue({ status: 200, body: { ok: true } })
  vi.spyOn(console, 'warn').mockImplementation(() => {})
})

const REF = { agentRunId: RUN, workspaceId: WS }

describe('routeWorkRunOwnAgent', () => {
  it('hands a ready run over: a background session, the run stamped running, no eve session', async () => {
    const run = runRow()
    const { svc } = fakeSvc(run)
    expect(await routeWorkRunOwnAgent(svc, REF)).toEqual({ kind: 'handed', sessionId: SESSION })
    expect(h.createBackgroundSession).toHaveBeenCalledWith(svc, expect.objectContaining({
      userId: USER, workspaceId: WS, deviceId: MAC, worker: 'claude-code', model: 'sonnet', effort: null, agentRunId: RUN,
      request: expect.stringContaining('get_job_brief'),
    }), { ring: false })
    expect(run).toMatchObject({ status: 'running', own_agent_device_id: MAC, own_agent_session_id: SESSION })
    expect(h.mirrorAgentRunStatus).toHaveBeenCalledWith(svc, REF, { status: 'running' })
    // C10: made without a ring; rung only after the run was stamped.
    expect(h.createBackgroundSession.mock.calls[0][2]).toEqual({ ring: false })
    expect(h.ring).toHaveBeenCalledWith(svc, USER, SESSION)
    expect(h.ring.mock.invocationCallOrder[0]).toBeGreaterThan(h.mirrorAgentRunStatus.mock.invocationCallOrder[0])
  })

  it('a run set to Codex on a computer on 0.2.123 that said yes: the session names the codex worker', async () => {
    h.resolveJob.mockResolvedValue({ ...RESOLVED, engine: 'codex', ownAgent: { worker: 'codex', model: null, effort: null } })
    h.readOwnAgentDevices.mockResolvedValue([device({ appVersion: '0.2.123', backgroundAgents: ['codex'], offers: [{ id: 'codex', label: 'Codex' }] })])
    const run = runRow()
    const { svc } = fakeSvc(run)
    expect(await routeWorkRunOwnAgent(svc, REF)).toEqual({ kind: 'handed', sessionId: SESSION })
    expect(h.createBackgroundSession).toHaveBeenCalledWith(svc, expect.objectContaining({ worker: 'codex', deviceId: MAC, agentRunId: RUN }), { ring: false })
  })

  it('a run set to Codex on an older app never starts it there: the rule decides, with the update sentence', async () => {
    h.resolveJob.mockResolvedValue({ ...RESOLVED, engine: 'codex', rule: SKIP, ownAgent: { worker: 'codex', model: null, effort: null } })
    h.readOwnAgentDevices.mockResolvedValue([device({ appVersion: '0.2.122', backgroundAgents: ['codex'], offers: [{ id: 'codex', label: 'Codex' }] })])
    const { svc } = fakeSvc(runRow())
    expect(await routeWorkRunOwnAgent(svc, REF)).toMatchObject({ kind: 'skipped' })
    expect(h.createBackgroundSession).not.toHaveBeenCalled()
    expect(h.settleQueuedRun).toHaveBeenCalledWith(svc, REF, { status: 'failed', reason: 'Update the Native Intelligence app on Studio Mac to use Codex for these jobs, so this run was skipped' })
  })

  it('fallen back from Codex once: our models, and the stamp names Codex', async () => {
    h.resolveJob.mockResolvedValue({ ...RESOLVED, engine: 'codex', ownAgent: { worker: 'codex', model: null, effort: null } })
    expect(await routeWorkRunOwnAgent(fakeSvc(runRow({ fell_back_from: 'codex' })).svc, REF)).toEqual({ kind: 'ours' })
    const run = runRow({ fell_back_from: 'local' })
    expect(await routeWorkRunOwnAgent(fakeSvc(run).svc, REF)).toEqual({ kind: 'ours' })
    expect(run.fell_back_from).toBe('codex')
  })

  it('a stamp that fails ends the session before the computer is ever rung (C10)', async () => {
    const run = runRow()
    const { svc } = fakeSvc(run)
    const realFrom = (svc as unknown as { from: (t: string) => Record<string, unknown> }).from
    ;(svc as unknown as { from: (t: string) => unknown }).from = (t: string) => {
      const b = realFrom(t)
      if (t === 'agent_run') {
        const update = b.update as (p: Row) => Record<string, unknown>
        b.update = (p: Row) => {
          const u = update(p)
          u.select = async () => ({ data: null, error: { message: 'connection reset' } })
          return u
        }
      }
      return b
    }
    await expect(routeWorkRunOwnAgent(svc, REF)).rejects.toThrow(/run stamp failed/)
    expect(h.ring).not.toHaveBeenCalled()
    expect(h.requestStop).toHaveBeenCalledWith(svc, USER, SESSION)
    expect(run.status).toBe('queued')
  })

  it('the computer’s last place taken at the same moment (734’s trigger, S5): the rule for a full computer', async () => {
    const { LocalAgentError } = await import('@/lib/local-agent/store')
    h.createBackgroundSession.mockRejectedValueOnce(new LocalAgentError('conflict', 'full', { code: 'OWN_AGENT_FULL' }))
    h.resolveJob.mockResolvedValue({ ...RESOLVED, rule: SKIP })
    const { svc } = fakeSvc(runRow())
    expect(await routeWorkRunOwnAgent(svc, REF)).toMatchObject({ kind: 'skipped' })
    expect(h.settleQueuedRun).toHaveBeenCalledWith(svc, REF, { status: 'failed', reason: expect.stringContaining('already running 2 background jobs') })
    expect(h.ring).not.toHaveBeenCalled()
  })

  it('reads 733’s column before the hand-over, and leaves it out of the stamp when 733 isn’t there (C10)', async () => {
    const run = runRow({ local_model_device_id: 'aa000000-0000-4000-8000-0000000000a9' })
    const { svc } = fakeSvc(run)
    expect(await routeWorkRunOwnAgent(svc, REF)).toEqual({ kind: 'handed', sessionId: SESSION })
    expect(run.local_model_device_id).toBeNull()
    const before733 = runRow()
    const { svc: svc2, updates } = fakeSvc(before733)
    expect(await routeWorkRunOwnAgent(svc2, REF)).toEqual({ kind: 'handed', sessionId: SESSION })
    expect(updates.find((u) => u.table === 'agent_run')?.patch).not.toHaveProperty('local_model_device_id')
  })

  it('a retried dispatch never makes a second session; a run that moved on meanwhile stops the one it made', async () => {
    expect(await routeWorkRunOwnAgent(fakeSvc(runRow({ own_agent_session_id: SESSION })).svc, REF)).toEqual({ kind: 'handed', sessionId: SESSION })
    expect(h.createBackgroundSession).not.toHaveBeenCalled()
    const moved = runRow({ status: 'canceling' })
    // The read says queued; the write finds it moved on.
    const { svc } = fakeSvc(moved)
    const realFrom = (svc as unknown as { from: (t: string) => unknown }).from
    let reads = 0
    ;(svc as unknown as { from: (t: string) => unknown }).from = (t: string) => {
      const b = realFrom(t) as Record<string, unknown>
      if (t === 'agent_run' && reads++ === 0) b.maybeSingle = async () => ({ data: { ...moved, status: 'queued' }, error: null })
      return b
    }
    expect(await routeWorkRunOwnAgent(svc, REF)).toMatchObject({ kind: 'skipped' })
    expect(h.requestStop).toHaveBeenCalledWith(svc, USER, SESSION)
  })

  it('only the person’s own Dreamer and helper runs; a teammate’s, a flow’s or another job’s go as before', async () => {
    expect(await routeWorkRunOwnAgent(fakeSvc(runRow({ ai_team_member_id: 'tm-1' })).svc, REF)).toEqual({ kind: 'unchanged' })
    expect(await routeWorkRunOwnAgent(fakeSvc(runRow({ flow_id: 'flow-1' })).svc, REF)).toEqual({ kind: 'unchanged' })
    h.resolveJob.mockResolvedValueOnce({ ...RESOLVED, engine: 'ours', ownAgent: null })
    expect(await routeWorkRunOwnAgent(fakeSvc(runRow()).svc, REF)).toEqual({ kind: 'unchanged' })
    expect(await routeWorkRunOwnAgent(fakeSvc(null).svc, REF)).toEqual({ kind: 'unchanged' })
    expect(h.createBackgroundSession).not.toHaveBeenCalled()
  })

  it('fallen back once: our models, every later dispatch (a wait’s `local` stamp is restamped claude_code)', async () => {
    expect(await routeWorkRunOwnAgent(fakeSvc(runRow({ fell_back_from: 'claude_code' })).svc, REF)).toEqual({ kind: 'ours' })
    const run = runRow({ fell_back_from: 'local' })
    expect(await routeWorkRunOwnAgent(fakeSvc(run).svc, REF)).toEqual({ kind: 'ours' })
    expect(run.fell_back_from).toBe('claude_code')
    expect(h.createBackgroundSession).not.toHaveBeenCalled()
  })

  it('an offline computer: a wait on the run; none recorded → the rule’s `then` now', async () => {
    h.readOwnAgentDevices.mockResolvedValue([device({ online: false })])
    h.startJobWait.mockResolvedValueOnce('wait-1')
    expect(await routeWorkRunOwnAgent(fakeSvc(runRow()).svc, REF)).toEqual({ kind: 'waiting', waitId: 'wait-1' })
    expect(h.startJobWait).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ subjectKind: 'agent_run', subjectId: RUN, jobKey: 'helpers', deviceId: MAC, waitMinutes: 60, then: 'fallback' }), {})
    h.startJobWait.mockResolvedValueOnce(null)
    const run = runRow()
    expect(await routeWorkRunOwnAgent(fakeSvc(run).svc, REF)).toEqual({ kind: 'ours' })
    expect(run.fell_back_from).toBe('claude_code')
  })

  it('a full computer under a skip rule: the run is settled with the reason', async () => {
    h.resolveJob.mockResolvedValue({ ...RESOLVED, rule: SKIP })
    const { svc } = fakeSvc(runRow(), { liveCount: OWN_AGENT_JOBS_PER_COMPUTER_MAX })
    const out = await routeWorkRunOwnAgent(svc, REF)
    expect(out).toMatchObject({ kind: 'skipped' })
    expect(h.settleQueuedRun).toHaveBeenCalledWith(svc, REF, { status: 'failed', reason: expect.stringContaining('already running 2 background jobs') })
  })
})

describe('settleOwnAgentSession', () => {
  const session = (over: Row = {}) => ({
    id: SESSION, user_id: USER, workspace_id: WS, device_id: MAC, status: 'waiting',
    last_signal: 'finish' as const, last_signal_text: 'Found 3 slow pages.', error: null,
    agent_run_id: RUN, requested_model: 'sonnet', created_at: new Date(Date.now() - 60_000).toISOString(), stop_requested_at: null,
    ...over,
  }) as Parameters<typeof settleOwnAgentSession>[1]

  it('a finish settles the run with the summary (as finish_work does), one free usage row, and the agent is ended', async () => {
    const { svc } = fakeSvc(runRow({ status: 'running', own_agent_session_id: SESSION }))
    await settleOwnAgentSession(svc, session())
    expect(h.settleWorkRun).toHaveBeenCalledWith(svc, REF, { summary: 'Found 3 slow pages.', deliverables: [] })
    expect(h.logUsage).toHaveBeenCalledWith(USER, expect.objectContaining({
      provider: 'claude-code', model: 'claude-code/sonnet', costUsd: 0, inputTokens: 0, outputTokens: 0,
      idempotencyKey: `own-agent-session:${SESSION}`,
      ledger: { jobKey: 'helpers', engine: 'claude_code', place: 'device', deviceId: MAC, payer: 'own_agent' },
    }))
    expect(h.requestStop).toHaveBeenCalledWith(svc, USER, SESSION)
  })

  it('a session the run isn’t stamped with, or one still working, settles nothing', async () => {
    await settleOwnAgentSession(fakeSvc(runRow({ status: 'running', own_agent_session_id: 'other' })).svc, session())
    await settleOwnAgentSession(fakeSvc(runRow({ status: 'running', own_agent_session_id: SESSION })).svc, session({ status: 'running' }))
    expect(h.settleWorkRun).not.toHaveBeenCalled()
    expect(h.logUsage).not.toHaveBeenCalled()
  })

  it('a failure fails the run with the agent’s reason', async () => {
    const run = runRow({ status: 'running', own_agent_session_id: SESSION })
    const { svc } = fakeSvc(run)
    await settleOwnAgentSession(svc, session({ status: 'failed', error: 'tool crashed', last_signal: null }))
    expect(run).toMatchObject({ status: 'failed', error_message: 'tool crashed' })
    expect(h.mirrorAgentRunStatus).toHaveBeenCalledWith(svc, REF, { status: 'failed', error: 'tool crashed' })
    expect(h.emitChildSettled).toHaveBeenCalled()
  })

  it('a sign-in or limit failure under a rule that falls back: queued again on our models, once; never twice', async () => {
    const run = runRow({ status: 'running', own_agent_session_id: SESSION })
    const send = vi.fn(async () => undefined)
    await settleOwnAgentSession(fakeSvc(run).svc, session({ status: 'failed', error: 'Claude usage limit reached', last_signal: null }), { send })
    expect(run).toMatchObject({ status: 'queued', fell_back_from: 'claude_code', own_agent_session_id: null })
    expect(send).toHaveBeenCalledWith({ name: 'work/run.requested', id: `work-run-own-agent-fallback:${RUN}`, data: { agent_run_id: RUN, workspace_id: WS } })

    // Already fallen back once: this failure fails the run.
    const again = runRow({ status: 'running', own_agent_session_id: SESSION, fell_back_from: 'claude_code' })
    const send2 = vi.fn(async () => undefined)
    await settleOwnAgentSession(fakeSvc(again).svc, session({ status: 'failed', error: 'Claude usage limit reached', last_signal: null }), { send: send2 })
    expect(send2).not.toHaveBeenCalled()
    expect(again.status).toBe('failed')
  })

  it('a rule that skips: the same failure fails the run', async () => {
    h.resolveJob.mockResolvedValue({ ...RESOLVED, rule: SKIP })
    const run = runRow({ status: 'running', own_agent_session_id: SESSION })
    const send = vi.fn(async () => undefined)
    await settleOwnAgentSession(fakeSvc(run).svc, session({ status: 'failed', error: 'not logged in', last_signal: null }), { send })
    expect(send).not.toHaveBeenCalled()
    expect(run.status).toBe('failed')
  })

  it('an expiry or a lapsed lease goes by the rule: back on our models under a fall back rule, and an interrupted session is ended afterwards, freeing its place (C6)', async () => {
    const send = vi.fn(async () => undefined)
    const run = runRow({ status: 'running', own_agent_session_id: SESSION })
    const { svc } = fakeSvc(run)
    // The stop of the interrupted session passes here again (cancelled): by then the run is decided.
    h.requestStop.mockImplementation(async () => {
      await settleOwnAgentSession(svc, session({ status: 'cancelled', last_signal: null, error: null, stop_requested_at: new Date().toISOString() }), { send })
    })
    await settleOwnAgentSession(svc, session({ status: 'interrupted', last_signal: null }), { send })
    expect(run).toMatchObject({ status: 'queued', fell_back_from: 'claude_code', own_agent_session_id: null })
    expect(send).toHaveBeenCalledTimes(1)
    expect(h.requestStop).toHaveBeenCalledWith(svc, USER, SESSION)

    h.requestStop.mockReset()
    h.resolveJob.mockResolvedValue({ ...RESOLVED, rule: SKIP })
    const run2 = runRow({ status: 'running', own_agent_session_id: SESSION })
    await settleOwnAgentSession(fakeSvc(run2).svc, session({ status: 'expired', last_signal: null }), { send })
    expect(run2).toMatchObject({ status: 'failed', error_message: 'Your computer didn’t start this background job in time.' })
  })

  it('a question ends the job: the run fails and the agent is stopped', async () => {
    const run = runRow({ status: 'running', own_agent_session_id: SESSION })
    const { svc } = fakeSvc(run)
    await settleOwnAgentSession(svc, session({ last_signal: 'ask', last_signal_text: 'Which site?' }))
    expect(run).toMatchObject({ status: 'failed', error_message: 'Your coding agent stopped to ask: Which site?' })
    expect(h.requestStop).toHaveBeenCalledWith(svc, USER, SESSION)
  })
})
