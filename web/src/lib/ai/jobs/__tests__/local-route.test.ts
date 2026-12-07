/**
 * A server job set to "A local model on <computer>" (models-and-jobs phase 4):
 * where it runs this time (decideLocal), where each step of a running work run
 * goes (localStepReadiness), the work run's dispatch (routeWorkRunLocal) and
 * its wait (run-waits.ts). The rule's three ends: the computer, our models
 * (stamped fell back from 'local'), or skipped with a plain sentence; and a
 * wait that holds no slot. Made-up people and computers.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { fakeDb, type FakeDb, type Row } from '@/lib/local-agent/__tests__/fake-db'
import type { JobRule } from '../catalog'
import type { ResolvedJob } from '../resolve'

const resolved = vi.hoisted(() => ({ value: null as unknown }))
const sent = vi.hoisted(() => [] as Array<{ name: string; id?: string; data: Record<string, unknown> }>)
const sendFails = vi.hoisted(() => ({ times: 0 }))
const mirrored = vi.hoisted(() => [] as unknown[])
vi.mock('../resolve', async (orig) => ({ ...(await orig<typeof import('../resolve')>()), resolveJob: async () => resolved.value }))
vi.mock('@/lib/inngest/client', () => ({
  inngest: {
    send: async (e: { name: string; data: Record<string, unknown> }) => {
      if (sendFails.times > 0) {
        sendFails.times -= 1
        throw new Error('inngest down')
      }
      sent.push(e)
    },
  },
}))
vi.mock('@/lib/work/agent-run-mirror', () => ({ mirrorAgentRunStatus: async (_s: unknown, ref: unknown, st: unknown) => void mirrored.push({ ref, st }) }))
vi.mock('@/lib/agent-run/delegation', () => ({ emitChildSettled: async () => {} }))

import { decideLocal, localStepReadiness } from '../local-route'
import { routeWorkRunLocal } from '@/lib/agent-run/work-run-local-route'
import { cancelWait, checkWaitNow, finishWait, runWaitNow } from '../waits'

const ANA = '0a000000-0000-4000-8000-00000000000a'
const ANA_MAC = 'aa000000-0000-4000-8000-0000000000a1'
const RUN = 'c1000000-0000-4000-8000-0000000000c1'
const WS = 'd1000000-0000-4000-8000-0000000000d1'
const MODELS = {
  canRunLocal: true,
  servers: [{ id: 'ollama', kind: 'ollama', url: 'http://127.0.0.1:11434', running: true, models: ['qwen3:32b'] }],
  chosen: { server: 'ollama', model: 'qwen3:32b' },
}
const ONLINE = () => new Date().toISOString()
const OFFLINE = () => new Date(Date.now() - 60 * 60_000).toISOString()
const mac = (over: Row = {}): Row => ({ user_id: ANA, id: ANA_MAC, name: 'Ana’s Studio', last_seen_at: ONLINE(), local_models: MODELS, capabilities: ['localModels', 'localModelCalls'], ...over })
const run = (over: Row = {}): Row => ({
  id: RUN,
  workspace_id: WS,
  status: 'queued',
  triggered_by: ANA,
  ai_team_member_id: null,
  flow_id: null,
  server_helper: 'dreamer',
  origin: 'dreamer',
  task_prompt: 'Look back over the week',
  local_model_device_id: null,
  fell_back_from: null,
  action_id: null,
  ...over,
})
const WAIT_1H: JobRule = { ifUnavailable: 'wait', waitMinutes: 60, waitThen: 'fallback' }
const WAIT_1H_SKIP: JobRule = { ifUnavailable: 'wait', waitMinutes: 60, waitThen: 'skip' }
const SKIP: JobRule = { ifUnavailable: 'skip', waitMinutes: null, waitThen: null }
const FALLBACK: JobRule = { ifUnavailable: 'fallback', waitMinutes: null, waitThen: null }

function job(rule: JobRule | null, engine: 'local' | 'ours' = 'local'): ResolvedJob {
  return {
    jobKey: 'dreamer',
    engine,
    model: engine === 'local' ? 'qwen3:32b' : 'deepseek-v4-flash',
    effort: null,
    place: engine === 'local' ? 'device' : 'cloud',
    deviceId: engine === 'local' ? ANA_MAC : null,
    payer: engine === 'local' ? 'local' : 'credits',
    rule: rule ?? FALLBACK,
    ruleSource: rule ? 'setting' : 'default',
    source: 'setting',
    settingIgnored: null,
    autoRule: null,
  } as ResolvedJob
}
function world(device: Row | null = mac(), r: Row = run()): { d: FakeDb; svc: SupabaseClient } {
  const d = fakeDb({ user_device: device ? [device] : [], agent_run: [r], ai_job_wait: [] })
  return { d, svc: d as unknown as SupabaseClient }
}

beforeEach(() => {
  sent.length = 0
  sendFails.times = 0
  mirrored.length = 0
  resolved.value = job(WAIT_1H)
  vi.spyOn(console, 'warn').mockImplementation(() => {})
})

describe('decideLocal', () => {
  const ready = { deviceId: ANA_MAC, name: 'Ana’s Studio', online: true, capable: true, modelLabel: 'qwen3:32b', networkServer: false, perJob: false, contextWindow: null, modelProblem: null }
  it('there: runs on it, and losing it mid-job falls back only when the rule does', () => {
    expect(decideLocal({ jobKey: 'dreamer', deviceId: ANA_MAC, device: ready, saved: WAIT_1H, canWait: true })).toMatchObject({ kind: 'local', modelLabel: 'qwen3:32b', fallbackOnLoss: true })
    expect(decideLocal({ jobKey: 'dreamer', deviceId: ANA_MAC, device: ready, saved: SKIP, canWait: true })).toMatchObject({ kind: 'local', fallbackOnLoss: false })
  })
  it('offline: a background run waits; a one-shot applies the wait’s end at once', () => {
    const off = { ...ready, online: false }
    expect(decideLocal({ jobKey: 'dreamer', deviceId: ANA_MAC, device: off, saved: WAIT_1H, canWait: true })).toMatchObject({ kind: 'wait', waitMinutes: 60, then: 'fallback' })
    expect(decideLocal({ jobKey: 'drafts', deviceId: ANA_MAC, device: off, saved: WAIT_1H, canWait: false })).toMatchObject({ kind: 'ours', fellBackFrom: 'local' })
    expect(decideLocal({ jobKey: 'drafts', deviceId: ANA_MAC, device: off, saved: WAIT_1H_SKIP, canWait: false })).toEqual({ kind: 'skip', reason: 'Ana’s Studio isn’t connected, so this run was skipped' })
  })
  it('online with no model picked is not waited on (it sends nothing to wait for); a computer that is gone neither', () => {
    const none = { ...ready, capable: false, modelLabel: null }
    expect(decideLocal({ jobKey: 'dreamer', deviceId: ANA_MAC, device: none, saved: WAIT_1H, canWait: true })).toMatchObject({ kind: 'ours', reason: 'Ana’s Studio has no local model picked, so it ran on our models' })
    expect(decideLocal({ jobKey: 'dreamer', deviceId: ANA_MAC, device: null, saved: SKIP, canWait: true })).toMatchObject({ kind: 'skip', reason: 'that computer isn’t one of yours any more, so this run was skipped' })
  })
})

describe('localStepReadiness (before each step of a run on the computer)', () => {
  const args = (resolvedJob: ResolvedJob) => ({ userId: ANA, agentRunId: RUN, deviceId: ANA_MAC, jobKey: 'dreamer' as const, resolved: resolvedJob })
  it('there: local, nothing written', async () => {
    const { d, svc } = world()
    expect(await localStepReadiness(svc, args(job(FALLBACK)))).toEqual({ where: 'local' })
    expect(d.tables.agent_run[0].fell_back_from).toBeNull()
  })
  it('gone and the rule falls back: ours, and the run is re-stamped (no computer, fell back from local)', async () => {
    const { d, svc } = world(mac({ last_seen_at: OFFLINE() }), run({ local_model_device_id: ANA_MAC }))
    expect(await localStepReadiness(svc, args(job(WAIT_1H)))).toEqual({ where: 'ours' })
    expect(d.tables.agent_run[0]).toMatchObject({ local_model_device_id: null, fell_back_from: 'local' })
  })
  it('gone and the rule skips: refused with the sentence (a running run never waits: it holds a slot)', async () => {
    const { svc } = world(mac({ last_seen_at: OFFLINE() }), run({ local_model_device_id: ANA_MAC }))
    expect(await localStepReadiness(svc, args(job(WAIT_1H_SKIP)))).toEqual({ where: 'refused', reason: 'Ana’s Studio isn’t connected, so this run stopped.' })
  })
})

describe('routeWorkRunLocal (the run’s dispatch)', () => {
  const ref = { agentRunId: RUN, workspaceId: WS }
  it('there: stamped with the computer', async () => {
    const { d, svc } = world()
    expect(await routeWorkRunLocal(svc, ref)).toEqual({ kind: 'go', where: 'local' })
    expect(d.tables.agent_run[0]).toMatchObject({ local_model_device_id: ANA_MAC, fell_back_from: null })
  })
  it('only the person’s own run: a teammate’s or a flow’s runs as before', async () => {
    for (const over of [{ ai_team_member_id: 'e1000000-0000-4000-8000-0000000000e1' }, { flow_id: 'f1000000-0000-4000-8000-0000000000f1' }]) {
      const { d, svc } = world(mac(), run(over))
      expect(await routeWorkRunLocal(svc, ref)).toEqual({ kind: 'go', where: 'unchanged' })
      expect(d.tables.agent_run[0].local_model_device_id).toBeNull()
    }
  })
  it('a job not set to a computer: unchanged, and a stale stamp is cleared', async () => {
    resolved.value = job(null, 'ours')
    const { d, svc } = world(mac(), run({ local_model_device_id: ANA_MAC }))
    expect(await routeWorkRunLocal(svc, ref)).toEqual({ kind: 'go', where: 'unchanged' })
    expect(d.tables.agent_run[0].local_model_device_id).toBeNull()
  })
  it('offline with a wait rule: a wait is recorded, the run stays queued, holding nothing', async () => {
    const { d, svc } = world(mac({ last_seen_at: OFFLINE() }))
    const out = await routeWorkRunLocal(svc, ref)
    expect(out.kind).toBe('waiting')
    expect(d.tables.agent_run[0].status).toBe('queued')
    expect(d.tables.ai_job_wait).toHaveLength(1)
    expect(d.tables.ai_job_wait[0]).toMatchObject({ subject_kind: 'agent_run', subject_id: RUN, job_key: 'dreamer', then_action: 'fallback', label: 'Look back over the week' })
  })
  it('after its wait: never a second wait, the rule’s end applies', async () => {
    const { d, svc } = world(mac({ last_seen_at: OFFLINE() }))
    expect(await routeWorkRunLocal(svc, ref, { afterWait: true })).toEqual({ kind: 'go', where: 'ours' })
    expect(d.tables.agent_run[0].fell_back_from).toBe('local')
    expect(d.tables.ai_job_wait).toHaveLength(0)
  })
  it('skip rule: settled failed with the sentence', async () => {
    resolved.value = job(SKIP)
    const { d, svc } = world(mac({ last_seen_at: OFFLINE() }))
    expect(await routeWorkRunLocal(svc, ref)).toEqual({ kind: 'skipped', reason: 'Ana’s Studio isn’t connected, so this run was skipped' })
    expect(d.tables.agent_run[0]).toMatchObject({ status: 'failed', error_message: 'Ana’s Studio isn’t connected, so this run was skipped' })
  })
  it('a run that fell back stays on ours', async () => {
    const { svc } = world(mac(), run({ fell_back_from: 'local' }))
    expect(await routeWorkRunLocal(svc, ref)).toEqual({ kind: 'go', where: 'ours' })
  })
})

describe('a work run’s wait (run-waits.ts, through waits.ts)', () => {
  async function waiting(device = mac({ last_seen_at: OFFLINE() })) {
    const w = world(device)
    const out = await routeWorkRunLocal(w.svc, { agentRunId: RUN, workspaceId: WS })
    if (out.kind !== 'waiting' || !out.waitId) throw new Error('expected a wait')
    sent.length = 0
    return { ...w, waitId: out.waitId }
  }
  it('the computer comes back: the wait ran, and the run is dispatched again once (after_wait)', async () => {
    const { d, svc, waitId } = await waiting()
    d.tables.user_device[0].last_seen_at = ONLINE()
    expect(await checkWaitNow(svc, waitId)).toBe('done')
    expect(d.tables.ai_job_wait[0].status).toBe('ran')
    expect(sent).toEqual([{ name: 'work/run.requested', id: `work-run-after-wait:${waitId}`, data: { agent_run_id: RUN, workspace_id: WS, after_wait: true } }])
  })
  it('the wait runs out, rule falls back: fell_back, stamped, dispatched again', async () => {
    const { d, svc, waitId } = await waiting()
    expect(await finishWait(svc, waitId, false)).toBe('fell_back')
    expect(d.tables.agent_run[0].fell_back_from).toBe('local')
    expect(sent.map((e) => e.name)).toEqual(['work/run.requested'])
  })
  it('the wait runs out, rule skips: the run is settled failed with the sentence, nothing dispatched', async () => {
    resolved.value = job(WAIT_1H_SKIP)
    const { d, svc, waitId } = await waiting()
    expect(await finishWait(svc, waitId, false)).toBe('skipped')
    expect(d.tables.agent_run[0]).toMatchObject({ status: 'failed', error_message: 'Ana’s Studio didn’t connect within 1 hour, so this run was skipped' })
    expect(sent).toHaveLength(0)
  })
  it('the wait records the engine its job was set to; a fall back is stamped from it (C13)', async () => {
    const { d, svc, waitId } = await waiting()
    expect(d.tables.ai_job_wait[0].engine).toBe('local')
    d.tables.ai_job_wait[0].engine = 'claude_code'
    expect(await finishWait(svc, waitId, false)).toBe('fell_back')
    expect(d.tables.agent_run[0].fell_back_from).toBe('claude_code')
  })
  it('a dispatch that can’t be sent leaves the wait waiting, and the retry sends it once (C4)', async () => {
    const { d, svc, waitId } = await waiting()
    sendFails.times = 1
    await expect(finishWait(svc, waitId, true)).rejects.toThrow(/inngest down/)
    expect(d.tables.ai_job_wait[0].status).toBe('waiting')
    // The Inngest step's retry.
    expect(await finishWait(svc, waitId, true)).toBe('ran')
    expect(d.tables.ai_job_wait[0].status).toBe('ran')
    expect(sent.filter((e) => e.name === 'work/run.requested')).toHaveLength(1)
  })
  it('Run now that can’t be sent goes back to waiting, unstamped, and can be clicked again (C4)', async () => {
    const { d, svc, waitId } = await waiting()
    const send = vi.fn(async () => {
      throw new Error('inngest down')
    })
    await expect(runWaitNow(svc, { userId: ANA, waitId }, { send })).rejects.toThrow(/inngest down/)
    expect(d.tables.ai_job_wait[0].status).toBe('waiting')
    expect(d.tables.agent_run[0].fell_back_from).toBeNull()
    expect((await runWaitNow(svc, { userId: ANA, waitId }, { send: async (e) => void sent.push(e as never) })).ok).toBe(true)
  })
  it('a run cancelled or reaped while it waited: its wait reads cancelled, never ran (C4)', async () => {
    const { d, svc, waitId } = await waiting()
    d.tables.agent_run[0].status = 'failed'
    expect(await checkWaitNow(svc, waitId)).toBe('done')
    expect(d.tables.ai_job_wait[0]).toMatchObject({ status: 'cancelled', reason: 'job_ended' })
    expect(sent).toHaveLength(0)
  })
  it('the wait runs out but the computer is back (its wake-up missed): dispatched to it, not the rule (C3)', async () => {
    const { d, svc, waitId } = await waiting()
    d.tables.user_device[0].last_seen_at = ONLINE()
    expect(await finishWait(svc, waitId, false)).toBe('ran')
    expect(d.tables.agent_run[0].fell_back_from).toBeNull()
    expect(sent.map((e) => e.id)).toEqual([`work-run-after-wait:${waitId}`])
  })
  it('Cancel settles the run canceled; Run now dispatches it on our models; a second click finds nothing', async () => {
    let w = await waiting()
    expect((await cancelWait(w.svc, { userId: ANA, waitId: w.waitId }, { send: async (e) => void sent.push(e as never) })).ok).toBe(true)
    expect(w.d.tables.agent_run[0].status).toBe('canceled')
    w = await waiting()
    const send = async (e: unknown) => void sent.push(e as never)
    const now = await runWaitNow(w.svc, { userId: ANA, waitId: w.waitId }, { send })
    expect(now.ok).toBe(true)
    expect(w.d.tables.agent_run[0].fell_back_from).toBe('local')
    expect(sent.some((e) => e.name === 'work/run.requested')).toBe(true)
    expect((await runWaitNow(w.svc, { userId: ANA, waitId: w.waitId }, { send })).ok).toBe(false)
  })
})
