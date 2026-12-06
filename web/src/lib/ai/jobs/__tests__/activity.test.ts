/**
 * Activity by job (src/lib/ai/jobs/activity.ts): the grouping of usage rows,
 * the running runs, and the reads' tolerance of a database without
 * migration 730. Made-up ids and figures.
 */
import { describe, expect, it, vi } from 'vitest'
import {
  ACTIVITY_RPC,
  activityLink,
  agentRunActivityItem,
  groupActivity,
  localSessionActivityItem,
  rawUsageRowToActivity,
  readAiJobActivity,
  type ActivityUsageRow,
} from '../activity'

const RUN = '11111111-1111-4111-8111-111111111111'
const SESSION = '22222222-2222-4222-8222-222222222222'
const at = (h: number, m = 0) => `2026-12-04T${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:00.000Z`

describe('groupActivity', () => {
  it('one row per run; other rows by job, model, engine, place and payer per hour; newest first', () => {
    const rows: ActivityUsageRow[] = [
      { job_key: 'helpers', feature: 'work_run', provider: 'deepseek', model: 'deepseek-v4-flash', run_id: `agent_run:${RUN}`, calls: 3, cost_usd: '0.03', started_at: at(9), ended_at: at(9, 20) },
      { job_key: 'main_messages', feature: 'ai_chat', provider: 'claude', model: 'claude-haiku-4-5', engine: 'ours', place: 'server', hour: at(10), calls: 1, cost_usd: 0.01, started_at: at(10, 1), ended_at: at(10, 2) },
      { job_key: 'main_messages', feature: 'ai_chat', provider: 'claude', model: 'claude-haiku-4-5', engine: 'ours', place: 'server', hour: at(10), calls: 2, cost_usd: 0.02, started_at: at(10, 5), ended_at: at(10, 40) },
    ]
    const out = groupActivity(rows)
    expect(out.map((r) => [r.jobKey, r.calls, r.startedAt, r.endedAt])).toEqual([
      ['main_messages', 3, at(10, 1), at(10, 40)],
      ['helpers', 3, at(9), at(9, 20)],
    ])
    expect(out[0]).toMatchObject({ engine: 'ours', place: 'server', payer: null, costUsd: 0.03, status: 'done', fellBackFrom: null, link: null })
    expect(out[1]).toMatchObject({ id: `run:agent_run:${RUN}:helpers:deepseek-v4-flash`, link: `/account/agent-runs/${RUN}`, jobLabel: expect.any(String) })
  })

  it('a chat or work-run row with no job of its own is kept with no job, under what it was, never under a job', () => {
    const out = groupActivity([
      { job_key: null, feature: 'ai_chat', provider: 'claude', model: 'claude-haiku-4-5', hour: at(10), calls: 2, cost_usd: 0.02, started_at: at(10, 5), ended_at: at(10, 40) },
      { job_key: null, feature: 'ai_chat', provider: 'claude', model: 'claude-haiku-4-5', hour: at(10), calls: 1, cost_usd: 0.01, started_at: at(10, 1), ended_at: at(10, 2) },
      { job_key: 'main_messages', feature: 'ai_chat', provider: 'claude', model: 'claude-haiku-4-5', engine: 'ours', place: 'server', hour: at(10), calls: 1, cost_usd: 0.01, started_at: at(10, 3), ended_at: at(10, 4) },
      { job_key: null, feature: 'work_run', provider: 'deepseek', model: 'deepseek-v4-flash', run_id: `agent_run:${RUN}`, calls: 4, started_at: at(9), ended_at: at(9, 30) },
    ])
    expect(out.map((r) => [r.jobKey, r.jobLabel, r.calls])).toEqual([
      [null, 'Chat', 3],
      ['main_messages', expect.any(String), 1],
      [null, 'Background work', 4],
    ])
    expect(out[1].jobLabel).not.toBe('Chat')
  })

  it('leaves out rows of no job and caps the list', () => {
    expect(groupActivity([{ feature: 'embed_batch', model: 'text-embedding-3-small', calls: 50, started_at: at(8) }])).toEqual([])
    const many = Array.from({ length: 120 }, (_, i): ActivityUsageRow => ({ job_key: 'skills', feature: 'flow_run_skill', model: 'm', run_id: `agent_run:r${i}`, calls: 1, cost_usd: 0, started_at: at(1), ended_at: at(1) }))
    expect(groupActivity(many)).toHaveLength(100)
  })

  it('a computer’s job and a ChatGPT plan row: their place, engine and payer', () => {
    const [local] = groupActivity([{ job_key: null, feature: 'local_agent', provider: 'claude', model: 'claude-haiku-4-5', run_id: `local_agent_session:${SESSION}`, calls: 1, started_at: at(7) }])
    expect(local).toMatchObject({ jobKey: 'computer_coding', place: 'device', engine: 'ours', link: null })
    const [plan] = groupActivity([{ job_key: 'helpers', feature: 'work_run', provider: 'chatgpt-plan', model: 'chatgpt-plan/gpt-6-luna', calls: 1, started_at: at(6) }])
    expect(plan).toMatchObject({ jobKey: 'helpers', engine: 'chatgpt_plan', payer: 'chatgpt_plan' })
  })

  it('links only an agent run', () => {
    expect(activityLink(`agent_run:${RUN}`)).toBe(`/account/agent-runs/${RUN}`)
    expect(activityLink(`local_agent_session:${SESSION}`)).toBeNull()
    expect(activityLink(null)).toBeNull()
  })

  it('a raw row (before 730) reads its ledger values and run from metadata', () => {
    expect(
      rawUsageRowToActivity({ created_at: at(5), feature: 'work_run', provider: 'deepseek', model: 'deepseek-v4-flash', estimated_cost_usd: 0.01, metadata: { agent_run_id: RUN, job_key: 'helpers', payer: 'own_key' } }),
    ).toMatchObject({ run_id: `agent_run:${RUN}`, job_key: 'helpers', payer: 'own_key', calls: 1, started_at: at(5) })
    expect(rawUsageRowToActivity({ created_at: at(5), feature: 'local_agent', metadata: { local_agent_session_id: SESSION } }).run_id).toBe(`local_agent_session:${SESSION}`)
  })
})

describe('running', () => {
  it('a live agent run', () => {
    expect(agentRunActivityItem({ id: RUN, kind: 'coding', status: 'running', created_at: at(3) })).toMatchObject({
      jobKey: 'cloud_coding', place: 'sandbox', status: 'running', endedAt: null, costUsd: null, link: `/account/agent-runs/${RUN}`,
    })
    expect(agentRunActivityItem({ id: RUN, kind: 'workspace', status: 'needs_input', server_helper: 'meeting_prep', job_key: null, created_at: at(3) }).status).toBe('waiting')
    expect(agentRunActivityItem({ id: RUN, kind: 'workspace', job_key: 'briefings', status: 'queued' }).jobKey).toBe('briefings')
  })

  it('a computer’s live job', () => {
    expect(localSessionActivityItem({ id: SESSION, status: 'running', worker: 'codex', created_at: at(2) })).toMatchObject({
      jobKey: 'computer_coding', engine: 'codex', payer: 'own_agent', place: 'device', link: null, status: 'running',
    })
    expect(localSessionActivityItem({ id: SESSION, status: 'queued', local_model: true })).toMatchObject({ engine: 'local', payer: 'local', status: 'waiting' })
  })
})

/** A chainable stand-in for the service client: each table answers per select string. */
function fakeDb(opts: {
  rpc: (fn: string, args: Record<string, unknown>) => { data: unknown; error: { code?: string; message: string } | null }
  tables: Record<string, (columns: string) => { data: unknown; error: { code?: string; message: string } | null }>
}) {
  const selects: Array<[string, string]> = []
  const from = (table: string) => ({
    select: (columns: string) => {
      selects.push([table, columns])
      const answer = opts.tables[table]?.(columns) ?? { data: [], error: null }
      const chain = {
        eq: () => chain,
        neq: () => chain,
        in: () => chain,
        gte: () => chain,
        order: () => chain,
        limit: () => Promise.resolve(answer),
      }
      return chain
    },
  })
  return { db: { rpc: async (fn: string, args: Record<string, unknown>) => opts.rpc(fn, args), from }, selects }
}

describe('readAiJobActivity', () => {
  const NOW = Date.parse('2026-12-05T00:00:00.000Z')

  it('with migration 730: the grouped function and the job_key column', async () => {
    const rpc = vi.fn(() => ({ data: [{ job_key: 'skills', feature: 'flow_run_skill', model: 'm', calls: 1, cost_usd: 0.1, hour: at(4), started_at: at(4), ended_at: at(4) }], error: null }))
    const { db, selects } = fakeDb({
      rpc,
      tables: {
        agent_run: () => ({ data: [{ id: RUN, kind: 'workspace', status: 'running', job_key: 'helpers', created_at: at(4) }], error: null }),
        local_agent_session: () => ({ data: [{ id: SESSION, status: 'starting', worker: null, created_at: at(5) }], error: null }),
      },
    })
    const out = await readAiJobActivity(db, 'user-1', { now: NOW })
    expect(out.since).toBe('2026-11-28T00:00:00.000Z')
    expect(rpc).toHaveBeenCalledWith(ACTIVITY_RPC, expect.objectContaining({ p_user_id: 'user-1', p_since: out.since }))
    expect(out.recent.map((r) => r.jobKey)).toEqual(['skills'])
    expect(out.running.map((r) => r.id)).toEqual([`local_agent_session:${SESSION}`, `agent_run:${RUN}`])
    expect(selects.find(([t]) => t === 'agent_run')?.[1]).toContain('job_key')
  })

  it('before migration 730: raw rows grouped here, and the run read without job_key', async () => {
    const { db, selects } = fakeDb({
      rpc: () => ({ data: null, error: { code: 'PGRST202', message: 'no function' } }),
      tables: {
        agent_run: (cols) => (cols.includes('job_key') ? { data: null, error: { code: '42703', message: 'column agent_run.job_key does not exist' } } : { data: [{ id: RUN, kind: 'coding', status: 'running', created_at: at(4) }], error: null }),
        local_agent_session: (cols) => (cols.includes('worker') ? { data: null, error: { code: '42703', message: 'no column' } } : { data: [], error: null }),
        ai_usage_logs: () => ({
          data: [
            { created_at: at(6), feature: 'ai_chat', provider: 'claude', model: 'claude-haiku-4-5', estimated_cost_usd: 0.01, metadata: {} },
            { created_at: at(6, 30), feature: 'ai_chat', provider: 'claude', model: 'claude-haiku-4-5', estimated_cost_usd: 0.02, metadata: {} },
          ],
          error: null,
        }),
      },
    })
    const out = await readAiJobActivity(db, 'user-1', { now: NOW })
    // Chat rows from before the ledger name no job: kept, under what they were.
    expect(out.recent).toEqual([expect.objectContaining({ jobKey: null, jobLabel: 'Chat', calls: 2, costUsd: 0.03 })])
    expect(out.running).toEqual([expect.objectContaining({ jobKey: 'cloud_coding' })])
    // 734's column first, then 732's, then 730's, then neither.
    expect(selects.filter(([t]) => t === 'agent_run')).toHaveLength(4)
  })

  it('a part that fails is empty, never the whole answer', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { db } = fakeDb({
      rpc: () => ({ data: null, error: { code: '57014', message: 'timeout' } }),
      tables: { agent_run: () => ({ data: null, error: { code: '42P01', message: 'boom' } }) },
    })
    const out = await readAiJobActivity(db, 'user-1', { now: NOW })
    expect(out).toMatchObject({ running: [], recent: [] })
    warn.mockRestore()
  })
})
