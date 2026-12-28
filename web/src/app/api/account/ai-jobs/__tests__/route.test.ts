/**
 * /api/account/ai-jobs — every AI job, grouped, with the person's setting and
 * what runs; PUT [key] saves a checked setting; DELETE [key] resets to Auto.
 *
 *  • GET: the catalog's groups in order, each job with its default (today's
 *    model), the setting, the resolved value, its models (premium ones locked
 *    on an unpaid plan) and cost30d (null before migration 730, else from
 *    the usage ledger); before migration 729 the main
 *    agent's pick comes from the account and settingsAvailable is false.
 *  • PUT: refuses an unknown job (404), a locked or workspace job, an engine
 *    not offered yet, a model or effort the job doesn't take, a premium model
 *    on an unpaid plan (403); saves the rest, copying the main agent's pick to
 *    the account.
 *  • DELETE: removes the row; the main agent's copy on the account is cleared.
 *  • Signed out: 401; a device token: 403. Nothing read or written.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { buildRequest, readJson } from '@/test/integration'
import type { AiJobMutationResponse, AiJobsResponse } from '@/lib/ai/jobs/api-types'
import { JOB_CATALOG, JOB_GROUPS } from '@/lib/ai/jobs/catalog'
import { MAIN_MODEL } from '@/lib/ai/models'
import { fakeState, fakeSupabase, row, type FakeState } from '@/lib/ai/jobs/__tests__/fake-supabase'

const USER = '00000000-0000-4000-8000-0000000000cc'

const hoisted = vi.hoisted(() => ({
  user: null as null | { id: string; user_metadata: Record<string, unknown> },
  state: null as unknown as FakeState,
  /** The 30-day cost function's answer (migration 730); null = not there yet (PGRST202). */
  costRows: null as null | unknown[],
}))

vi.mock('@/lib/api-auth', () => ({
  requireUser: async () =>
    hoisted.user ? { user: hoisted.user, supabase: {} } : new Response(JSON.stringify({ error: 'Unauthorized' }), { status: 401 }),
}))
vi.mock('@/lib/admin', () => ({
  getServiceClient: () => {
    const client = fakeSupabase(hoisted.state) as unknown as { rpc: (fn: string, args: Record<string, unknown>) => Promise<unknown> }
    const rpc = client.rpc.bind(client)
    // The cost read (src/lib/ai/jobs/cost.ts): its own function, answered here.
    client.rpc = async (fn, args) =>
      fn === 'ai_usage_cost_by_job'
        ? hoisted.costRows === null
          ? { data: null, error: { code: 'PGRST202', message: 'Could not find the function' } }
          : { data: hoisted.costRows, error: null }
        : rpc(fn, args)
    return client
  },
}))

const { GET } = await import('@/app/api/account/ai-jobs/route')
const { PUT, DELETE } = await import('@/app/api/account/ai-jobs/[key]/route')

const BASE = 'http://localhost/api/account/ai-jobs'
const get = (headers: Record<string, string> = {}) => GET(buildRequest({ url: BASE, method: 'GET', headers }))
const params = (key: string) => ({ params: Promise.resolve({ key }) })
/** The page's own requests come from this app's origin (crossSiteRefusal). */
const SAME_ORIGIN = { origin: 'http://localhost' }
const put = (key: string, body: unknown, headers: Record<string, string> = {}) =>
  PUT(buildRequest({ url: `${BASE}/${key}`, method: 'PUT', body, headers: { ...SAME_ORIGIN, ...headers } }), params(key))
const del = (key: string, headers: Record<string, string> = {}, query = '') =>
  DELETE(buildRequest({ url: `${BASE}/${key}${query}`, method: 'DELETE', headers: { ...SAME_ORIGIN, ...headers } }), params(key))

const job = (body: AiJobsResponse, key: string) => body.groups.flatMap((g) => g.jobs).find((j) => j.key === key)!

beforeEach(() => {
  hoisted.user = { id: USER, user_metadata: {} }
  hoisted.state = fakeState()
  hoisted.costRows = null
})

describe('GET /api/account/ai-jobs', () => {
  it('lists every job once, grouped in catalog order, on Auto with today\'s model, cost30d null', async () => {
    const res = await get()
    expect(res.status).toBe(200)
    const body = (await readJson(res)) as AiJobsResponse
    expect(body.groups.map((g) => g.key)).toEqual([...JOB_GROUPS])
    expect(body.groups.flatMap((g) => g.jobs).map((j) => j.key)).toEqual(JOB_CATALOG.map((j) => j.key))
    expect(body.groups.find((g) => g.key === 'fixed')!.services.length).toBeGreaterThan(0)
    expect(body).toMatchObject({ plan: 'paid', premiumAllowed: true, chatgptPlanModel: null, enabledEngines: ['ours', 'chatgpt_plan', 'local', 'claude_code', 'codex', 'copilot'], settingsAvailable: true, localComputers: [], ownAgentComputers: [] })
    for (const j of body.groups.flatMap((g) => g.jobs)) {
      expect(j.setting, j.key).toBeNull()
      expect(j.resolved.source, j.key).toBe('auto')
      expect(j.resolved.model, j.key).toBe(j.default.model)
      expect(j.models[0].id, j.key).toBe(j.default.model)
      expect(j.models[0].isDefault).toBe(true)
      expect(j.cost30d).toBeNull()
      expect(j.changed).toBe(false)
    }
    const main = job(body, 'main_messages')
    expect(main.default).toMatchObject({ model: MAIN_MODEL, modelLabel: 'Claude Haiku 5.5', engine: 'ours', place: 'server' })
    // The main agent takes every engine; with no computer the two computer
    // engines say the desktop app on a Mac is needed; Codex is never offered.
    expect(main.engines.map((e) => e.id)).toEqual(['ours', 'chatgpt_plan', 'local', 'claude_code', 'codex', 'copilot'])
    expect(main.engines[0]).toMatchObject({ id: 'ours', selectable: true, reason: null, jobTakes: true })
    // The plan runs the main agent only on a free account (by itself); PLAN_ENGINE_JOBS is unchanged.
    expect(main.engines.find((e) => e.id === 'chatgpt_plan')).toMatchObject({ selectable: false, jobTakes: false, reason: 'Your ChatGPT plan can’t run this job.' })
    expect(main.engines.find((e) => e.id === 'local')).toMatchObject({ selectable: false, jobTakes: true, reason: 'A local model needs the Native Intelligence desktop app on a Mac.' })
    expect(main.engines.find((e) => e.id === 'claude_code')).toMatchObject({ selectable: false, jobTakes: true, reason: 'Claude Code needs the Native Intelligence desktop app on a Mac.' })
    expect(main.engines.find((e) => e.id === 'codex')).toMatchObject({ selectable: false })
    expect(main.engines.find((e) => e.id === 'copilot')).toMatchObject({ selectable: false, jobTakes: true, reason: 'GitHub Copilot needs the Native Intelligence desktop app on a Mac.' })
    expect(main.otherEngines).toEqual([])
    // A job that can't take an engine at all says so in one line.
    expect(job(body, 'skills').otherEngines.map((e) => e.id)).toEqual(expect.arrayContaining(['claude_code']))
    expect(job(body, 'skills').otherEngines.find((e) => e.id === 'claude_code')).toMatchObject({ selectable: false, reason: 'Claude Code can’t run this job.' })
    // No computer at all: places say so with an empty list.
    expect(body.places).toEqual({ chatgpt: 'can_connect', computers: [] })
    expect(job(body, 'knowledge')).toMatchObject({ locked: true, owner: 'workspace' })
  })

  it('fills each job\'s 30-day cost from the usage ledger (rows without a job key by their feature); earlier chat work apart', async () => {
    hoisted.costRows = [
      { job_key: null, feature: 'flow_run_skill', provider: 'claude', model: 'claude-haiku-4-5', calls: 3, cost_usd: '0.30' },
      { job_key: 'main_messages', feature: 'ai_chat', provider: 'claude', model: 'claude-haiku-4-5', calls: 1, cost_usd: 0.05 },
      // The main chat before the ledger: its job can't be told, so no job gets it.
      { job_key: null, feature: 'ai_chat', provider: 'claude', model: 'claude-haiku-4-5', calls: 2, cost_usd: 0.02 },
      { job_key: null, feature: 'work_run', provider: 'deepseek', model: 'deepseek-v4-flash', calls: 1, cost_usd: 0.01 },
      { job_key: null, feature: 'embed_batch', provider: 'openai', model: 'text-embedding-3-small', calls: 40, cost_usd: 0.001 },
    ]
    const body = (await readJson(await get())) as AiJobsResponse
    expect(job(body, 'skills').cost30d).toMatchObject({ costUsd: 0.3, calls: 3 })
    expect(job(body, 'main_messages').cost30d).toMatchObject({ costUsd: 0.05, calls: 1 })
    expect(job(body, 'helpers').cost30d).toBeNull()
    // Nothing spent: no cost line at all (never "$0.00").
    expect(job(body, 'dreamer').cost30d).toBeNull()
    expect(body.earlierCost30d).toMatchObject({ costUsd: 0.03, calls: 3 })
  })

  it('no earlier unsplit work: no earlier line', async () => {
    hoisted.costRows = [{ job_key: 'skills', feature: 'flow_run_skill', provider: 'claude', model: 'claude-haiku-4-5', calls: 1, cost_usd: 0.1 }]
    const body = (await readJson(await get())) as AiJobsResponse
    expect(body.earlierCost30d).toBeNull()
  })

  it('shows the person\'s rows, what runs, and premium models locked on an unpaid plan', async () => {
    hoisted.state.rows.push(row(USER, 'drafts', { model: 'claude-haiku-5-5' }))
    hoisted.state.metadata[USER] = { agent_model: 'claude-opus-5-5' }
    hoisted.state.usageRow = { reason: 'within_limits', is_paid_plan: false }
    const body = (await readJson(await get())) as AiJobsResponse
    expect(body).toMatchObject({ plan: 'unpaid', premiumAllowed: false })
    expect(job(body, 'drafts')).toMatchObject({
      setting: { model: 'claude-haiku-5-5', modelLabel: 'Claude Haiku 5.5', stored: 'table' },
      resolved: { model: 'claude-haiku-5-5', source: 'setting' },
      changed: true,
    })
    // A saved premium pick on an unpaid plan: shown, and Auto runs.
    expect(job(body, 'main_messages')).toMatchObject({ setting: { model: 'claude-opus-5-5', stored: 'account' }, resolved: { model: MAIN_MODEL, settingIgnored: 'plan' }, changed: false })
    const opus = job(body, 'main_messages').models.find((m) => m.id === 'claude-opus-5-5')!
    expect(opus).toMatchObject({ premium: true, lockedByPlan: true })
    expect(job(body, 'main_messages').models.find((m) => m.id === 'gpt-5.6-luna')).toMatchObject({ premium: false, lockedByPlan: false })
  })

  it('names the ChatGPT plan\'s model on a free account', async () => {
    hoisted.state.usageRow = { reason: 'chatgpt_plan', is_paid_plan: false }
    const body = (await readJson(await get())) as AiJobsResponse
    expect(body).toMatchObject({ plan: 'chatgpt', chatgptPlanModel: { id: 'gpt-6.1-sol', label: 'GPT-6.1 Sol' } })
    expect(job(body, 'main_messages').resolved).toMatchObject({ engine: 'chatgpt_plan', model: 'gpt-6.1-sol', modelLabel: 'GPT-6.1 Sol' })
  })

  it('before migration 729: settingsAvailable false, the main agent\'s pick from the account', async () => {
    hoisted.state.tableError = { code: 'PGRST205', message: 'no table' }
    hoisted.state.metadata[USER] = { agent_model: 'gpt-5.6-terra' }
    const body = (await readJson(await get())) as AiJobsResponse
    expect(body.settingsAvailable).toBe(false)
    expect(job(body, 'main_messages')).toMatchObject({ setting: { model: 'gpt-5.6-terra', stored: 'account' }, resolved: { model: 'gpt-5.6-terra', source: 'setting' } })
    expect(job(body, 'main_scheduled').resolved).toMatchObject({ model: MAIN_MODEL, source: 'auto' })
  })

  it('is a 401 signed out and a 403 for a device token', async () => {
    expect((await get({ Authorization: 'Bearer nid_made_up_token' })).status).toBe(403)
    hoisted.user = null
    expect((await get()).status).toBe(401)
    expect(hoisted.state.queries).toHaveLength(0)
  })
})

describe('PUT /api/account/ai-jobs/[key]', () => {
  it('saves a setting the job allows, and answers with its row', async () => {
    const res = await put('helpers', { model: 'gpt-5.6-luna', effort: 'light' })
    expect(res.status).toBe(200)
    const body = (await readJson(res)) as AiJobMutationResponse
    expect(body.job).toMatchObject({ key: 'helpers', setting: { model: 'gpt-5.6-luna', effort: 'light', engine: 'ours' }, resolved: { model: 'gpt-5.6-luna', source: 'setting' }, changed: true })
    expect(hoisted.state.rows).toEqual([expect.objectContaining({ user_id: USER, job_key: 'helpers', model: 'gpt-5.6-luna', effort: 'light', engine: 'ours' })])
  })

  it('the main agent\'s pick goes to the account only (its one store), never a row', async () => {
    hoisted.state.metadata[USER] = { assistant_name: 'Mabel' }
    const res = await put('main_messages', { model: 'claude-sonnet-5-5' })
    expect(res.status).toBe(200)
    expect(((await readJson(res)) as AiJobMutationResponse).job).toMatchObject({ setting: { model: 'claude-sonnet-5-5', stored: 'account' } })
    expect(hoisted.state.metadata[USER]).toEqual({ assistant_name: 'Mabel', agent_model: 'claude-sonnet-5-5' })
    expect(hoisted.state.rows).toEqual([])
    expect(hoisted.state.queries.filter((q) => q.op !== 'select')).toEqual([])
    // GET then shows what the account holds.
    expect(job((await readJson(await get())) as AiJobsResponse, 'main_messages').setting).toMatchObject({ model: 'claude-sonnet-5-5', stored: 'account' })
    // Auto's own model is Auto on the account.
    expect((await put('main_messages', { model: MAIN_MODEL })).status).toBe(200)
    expect(hoisted.state.metadata[USER].agent_model).toBeNull()
  })

  it('refuses with a clear code, writing nothing', async () => {
    const cases: Array<[string, unknown, number, string]> = [
      ['no_such_job', { model: MAIN_MODEL }, 404, 'NOT_FOUND'],
      ['knowledge', { model: 'deepseek-v4-flash' }, 400, 'JOB_LOCKED'],
      ['phone_calls', { model: MAIN_MODEL }, 400, 'JOB_LOCKED'],
      ['main_messages', { engine: 'chatgpt_plan' }, 400, 'ENGINE_NOT_AVAILABLE'],
      ['dreamer', { engine: 'local', deviceId: '00000000-0000-4000-8000-000000000001' }, 400, 'DEVICE_NOT_READY'],
      ['meetings', { model: 'claude-opus-5-5' }, 400, 'MODEL_NOT_ALLOWED'],
      ['quick_asks', { model: 'deepseek-v4-flash' }, 400, 'JOB_LOCKED'],
      ['main_messages', { model: 'made-up-model' }, 400, 'MODEL_NOT_ALLOWED'],
      ['meetings', { effort: 'standard' }, 400, 'EFFORT_NOT_ALLOWED'],
      ['dreamer', { effort: 'xhigh' }, 400, 'EFFORT_NOT_ALLOWED'],
      ['main_messages', { engine: 'warp-drive' }, 400, 'BAD_REQUEST'],
      ['main_messages', { model: 42 }, 400, 'BAD_REQUEST'],
      ['main_messages', [], 400, 'BAD_REQUEST'],
      ['main_messages', { ifUnavailable: 'wait', waitMinutes: 10, waitThen: 'skip' }, 400, 'BAD_REQUEST'],
      ['main_messages', { deviceId: '00000000-0000-4000-8000-000000000001' }, 400, 'BAD_REQUEST'],
    ]
    for (const [key, body, status, code] of cases) {
      const res = await put(key, body)
      expect(res.status, `${key} ${JSON.stringify(body)}`).toBe(status)
      expect(((await readJson(res)) as { code: string }).code, `${key} ${JSON.stringify(body)}`).toBe(code)
    }
    expect(hoisted.state.rows).toEqual([])
    expect(hoisted.state.queries.filter((q) => q.op !== 'select')).toEqual([])
  })

  it('a local model: only the person’s own computer whose app answers model calls with a model picked (phase 4)', async () => {
    const MODELS = { canRunLocal: true, servers: [{ id: 'ollama', kind: 'ollama', url: 'http://127.0.0.1:11434', running: true, models: ['qwen3:32b'] }], chosen: { server: 'ollama', model: 'qwen3:32b' } }
    const seen = new Date().toISOString()
    const ANA_MAC = 'aa000000-0000-4000-8000-0000000000a1'
    const OLD_MAC = 'aa000000-0000-4000-8000-0000000000a2'
    const BEN_PC = 'bb000000-0000-4000-8000-0000000000b1'
    hoisted.state.devices = [
      { user_id: USER, id: ANA_MAC, name: 'Ana’s Studio', last_seen_at: seen, local_models: MODELS, capabilities: ['localModels', 'localModelCalls'] },
      // An older app: runs local models but doesn't answer model calls.
      { user_id: USER, id: OLD_MAC, name: 'Ana’s Laptop', last_seen_at: seen, local_models: MODELS, capabilities: ['localModels'] },
      { user_id: '0b000000-0000-4000-8000-00000000000b', id: BEN_PC, name: 'Ben’s PC', last_seen_at: seen, local_models: MODELS, capabilities: ['localModels', 'localModelCalls'] },
    ]
    for (const deviceId of [OLD_MAC, BEN_PC]) {
      const res = await put('dreamer', { engine: 'local', deviceId })
      expect(res.status).toBe(400)
      expect(((await readJson(res)) as { code: string }).code).toBe('DEVICE_NOT_READY')
    }
    // A job that can't think on a computer's model is refused as before.
    expect(((await readJson(await put('skills', { engine: 'local', deviceId: ANA_MAC }))) as { code: string }).code).toBe('ENGINE_NOT_AVAILABLE')
    expect(hoisted.state.rows).toEqual([])
    const res = await put('dreamer', { engine: 'local', deviceId: ANA_MAC })
    expect(res.status).toBe(200)
    const saved = ((await readJson(res)) as AiJobMutationResponse).job
    expect(saved.setting).toMatchObject({ engine: 'local', deviceId: ANA_MAC })
    expect(saved.localComputer).toMatchObject({ deviceId: ANA_MAC, name: 'Ana’s Studio', modelLabel: 'qwen3:32b' })
    expect(hoisted.state.rows).toEqual([expect.objectContaining({ job_key: 'dreamer', engine: 'local', device_id: ANA_MAC })])
    // GET offers only that computer, and only to jobs that may use it.
    const body = (await readJson(await get())) as AiJobsResponse
    expect(body.localComputers.map((c) => c.deviceId)).toEqual([ANA_MAC])
    expect(job(body, 'dreamer').localComputers.map((c) => c.deviceId)).toEqual([ANA_MAC])
    expect(job(body, 'main_messages').localComputers.map((c) => c.deviceId)).toEqual([ANA_MAC])
    expect(job(body, 'skills').localComputers).toEqual([])
  })

  it('a job’s own model on a computer whose yes for its server is still on its way: waiting for that yes, not an update', async () => {
    const seen = new Date().toISOString()
    const NEW_MAC = 'aa000000-0000-4000-8000-0000000000a3'
    const OLD_MAC = 'aa000000-0000-4000-8000-0000000000a4'
    const FOUND = { canRunLocal: true, servers: [{ id: 'ollama', kind: 'ollama', url: 'http://127.0.0.1:11434', running: true, models: ['qwen3:1.7b'], onThisComputer: true, allowed: false }], chosen: { server: null, model: null } }
    hoisted.state.devices = [
      { user_id: USER, id: NEW_MAC, name: 'Ana’s Studio', last_seen_at: seen, local_models: FOUND, capabilities: ['localModels', 'localModelCalls', 'localModelPerJob'] },
      { user_id: USER, id: OLD_MAC, name: 'Ana’s Laptop', last_seen_at: seen, local_models: FOUND, capabilities: ['localModels', 'localModelCalls'] },
    ]
    const refused = async (deviceId: string) => {
      const res = await put('dreamer', { engine: 'local', deviceId, model: 'qwen3:1.7b' })
      expect(res.status).toBe(400)
      return (await readJson(res)) as { code: string; error?: string; message?: string }
    }
    const waiting = await refused(NEW_MAC)
    expect(waiting.code).toBe('DEVICE_NOT_READY')
    expect(JSON.stringify(waiting)).toContain('Ana’s Studio hasn’t confirmed yet: answer the question on Ana’s Studio to let jobs use Ollama')
    expect(JSON.stringify(waiting)).not.toContain('update the Native Intelligence app')
    expect(JSON.stringify(await refused(OLD_MAC))).toContain('update the Native Intelligence app on it')
    expect(hoisted.state.rows).toEqual([])
  })

  it('a premium model needs a paid plan; Auto\'s own model never does; an unknown plan saves', async () => {
    hoisted.state.usageRow = { reason: 'within_limits', is_paid_plan: false }
    const res = await put('main_messages', { model: 'claude-opus-5-5' })
    expect(res.status).toBe(403)
    expect(await readJson(res)).toMatchObject({ code: 'PLAN_REQUIRED', error: 'Claude Opus 5.5 needs a paid plan.' })
    expect((await put('cloud_coding', { model: 'claude-sonnet-5-5' })).status).toBe(200)
    hoisted.state.rpcError = { message: 'down' }
    expect((await put('main_messages', { model: 'claude-opus-5-5' })).status).toBe(200)
  })

  it('before migration 729: only the main agent\'s pick saves (to the account); the rest is a 503', async () => {
    hoisted.state.tableError = { code: 'PGRST205', message: 'no table' }
    const res = await put('drafts', { model: 'claude-haiku-5-5' })
    expect(res.status).toBe(503)
    expect(await readJson(res)).toMatchObject({ code: 'SETTINGS_UNAVAILABLE' })
    const main = await put('main_messages', { model: 'gpt-5.6-luna' })
    expect(main.status).toBe(200)
    expect(((await readJson(main)) as AiJobMutationResponse).job.setting).toMatchObject({ model: 'gpt-5.6-luna', stored: 'account' })
    expect(hoisted.state.metadata[USER]).toEqual({ agent_model: 'gpt-5.6-luna' })
  })

  it('is a 401 signed out and a 403 for a device token, writing nothing', async () => {
    expect((await put('drafts', { model: 'claude-haiku-5-5' }, { Authorization: 'Bearer nid_made_up_token' })).status).toBe(403)
    hoisted.user = null
    expect((await put('drafts', { model: 'claude-haiku-5-5' })).status).toBe(401)
    expect(hoisted.state.rows).toEqual([])
  })
})

describe('DELETE /api/account/ai-jobs/[key]', () => {
  it('resets to Auto: a job\'s row goes; the main agent\'s pick is cleared on the account', async () => {
    hoisted.state.rows.push(row(USER, 'drafts', { model: 'gpt-5.6-luna' }), row(USER, 'memory', { model: 'gpt-5.6-luna' }))
    hoisted.state.metadata[USER] = { agent_model: 'claude-opus-5-5', assistant_name: 'Mabel' }
    const res = await del('main_messages')
    expect(res.status).toBe(200)
    expect(((await readJson(res)) as AiJobMutationResponse).job).toMatchObject({ setting: null, resolved: { model: MAIN_MODEL, source: 'auto' } })
    expect(hoisted.state.metadata[USER]).toEqual({ agent_model: null, assistant_name: 'Mabel' })
    expect(hoisted.state.rows.map((r) => r.job_key)).toEqual(['drafts', 'memory'])
    expect((await del('drafts')).status).toBe(200)
    expect(hoisted.state.rows.map((r) => r.job_key)).toEqual(['memory'])
  })

  it('a failed account save or reset is a 500, and the account keeps its pick', async () => {
    hoisted.state.metadata[USER] = { agent_model: 'claude-opus-5-5' }
    hoisted.state.metadataError = { message: 'down' }
    expect((await put('main_messages', { model: 'gpt-5.6-luna' })).status).toBe(500)
    expect((await del('main_messages')).status).toBe(500)
    expect(hoisted.state.metadata[USER]).toEqual({ agent_model: 'claude-opus-5-5' })
  })

  it('resetting a job with no row, or before 729, is fine; an unknown job is a 404', async () => {
    expect((await del('drafts')).status).toBe(200)
    hoisted.state.tableError = { code: 'PGRST205', message: 'no table' }
    expect((await del('drafts')).status).toBe(200)
    expect((await del('no_such_job')).status).toBe(404)
  })
})

describe('PUT changes only the parts it names (C2)', () => {
  const MODELS = { canRunLocal: true, servers: [{ id: 'ollama', kind: 'ollama', url: 'http://127.0.0.1:11434', running: true, models: ['qwen3:32b'], onThisComputer: true }], chosen: { server: 'ollama', model: 'qwen3:32b' } }
  const BOX = 'cc000000-0000-4000-8000-0000000000c1'
  const RULE = { if_unavailable: 'wait', wait_minutes: 60, wait_then: 'skip' } as const
  const withComputer = () => {
    hoisted.state.devices = [{ user_id: USER, id: BOX, name: 'Studio Box', last_seen_at: new Date().toISOString(), local_models: MODELS, capabilities: ['localModels', 'localModelCalls'] }]
  }

  it('a model or effort change keeps the saved rule', async () => {
    withComputer()
    hoisted.state.rows.push(row(USER, 'dreamer', { engine: 'local', device_id: BOX, ...RULE }))
    // The page's model picker sends the engine part only.
    const res = await put('dreamer', { engine: 'local', model: null, effort: null, deviceId: BOX })
    expect(res.status).toBe(200)
    expect(hoisted.state.rows).toEqual([expect.objectContaining({ job_key: 'dreamer', engine: 'local', device_id: BOX, ...RULE })])
  })

  it('a rule change keeps the saved engine part, even when the body names no engine', async () => {
    withComputer()
    hoisted.state.rows.push(row(USER, 'dreamer', { engine: 'local', device_id: BOX, ...RULE }))
    const res = await put('dreamer', { ifUnavailable: 'fallback' })
    expect(res.status).toBe(200)
    expect(hoisted.state.rows).toEqual([expect.objectContaining({ engine: 'local', device_id: BOX, if_unavailable: 'fallback', wait_minutes: null, wait_then: null })])
  })

  it('moving the engine off the computer clears the kept rule (the server does it, not the client)', async () => {
    withComputer()
    hoisted.state.rows.push(row(USER, 'dreamer', { engine: 'local', device_id: BOX, ...RULE }))
    const res = await put('dreamer', { engine: 'ours', model: 'gpt-5.6-luna' })
    expect(res.status).toBe(200)
    expect(hoisted.state.rows).toEqual([expect.objectContaining({ engine: 'ours', model: 'gpt-5.6-luna', device_id: null, if_unavailable: null, wait_minutes: null, wait_then: null })])
  })

  it('a rule named with an engine that can’t take it is still refused, writing nothing', async () => {
    const res = await put('dreamer', { engine: 'ours', ifUnavailable: 'skip' })
    expect(res.status).toBe(400)
    expect(hoisted.state.queries.filter((q) => q.op !== 'select')).toEqual([])
  })

  it('coding on a computer keeps its rule-only row across a rule change', async () => {
    hoisted.state.rows.push(row(USER, 'computer_coding', { if_unavailable: 'skip' }))
    const res = await put('computer_coding', { ifUnavailable: 'wait', waitMinutes: 60, waitThen: 'skip' })
    expect(res.status).toBe(200)
    expect(hoisted.state.rows).toEqual([expect.objectContaining({ job_key: 'computer_coding', engine: 'ours', if_unavailable: 'wait', wait_minutes: 60 })])
  })

  it('a request from another site is a 403 and writes nothing', async () => {
    const res = await put('helpers', { model: 'gpt-5.6-luna' }, { origin: 'https://evil.example' })
    expect(res.status).toBe(403)
    expect((await del('helpers', { origin: 'https://evil.example' })).status).toBe(403)
    expect(hoisted.state.rows).toEqual([])
  })
})

describe('the main agent on any place (main_messages: a row for another engine, the account for ours)', () => {
  const MAC = 'dd000000-0000-4000-8000-0000000000d1'
  const MODELS = { canRunLocal: true, servers: [{ id: 'ollama', kind: 'ollama', url: 'http://127.0.0.1:11434', running: true, models: ['qwen3:32b'], onThisComputer: true }], chosen: { server: 'ollama', model: 'qwen3:32b' } }
  const withMac = (opts: { allowed?: string[]; online?: boolean } = {}) => {
    hoisted.state.devices = [{
      user_id: USER,
      id: MAC,
      name: 'Juniper Mac',
      last_seen_at: opts.online === false ? '2026-01-01T00:00:00.000Z' : new Date().toISOString(),
      local_models: MODELS,
      capabilities: ['localModels', 'localModelCalls', 'backgroundJobs'],
      platform: 'macos',
      background_agents: opts.allowed ?? ['claude-code'],
    }]
    hoisted.state.environments = [{ owner_user_id: USER, device_id: MAC, kind: 'mac', offered_workers: [{ id: 'claude-code', label: 'Claude Code' }] }]
  }

  it('a local model: the row is the setting, the account keeps its pick', async () => {
    withMac()
    hoisted.state.metadata[USER] = { agent_model: 'claude-sonnet-5-5' }
    const res = await put('main_messages', { engine: 'local', deviceId: MAC })
    expect(res.status).toBe(200)
    expect(((await readJson(res)) as AiJobMutationResponse).job.setting).toMatchObject({ engine: 'local', deviceId: MAC, stored: 'table' })
    expect(hoisted.state.rows).toEqual([expect.objectContaining({ job_key: 'main_messages', engine: 'local', device_id: MAC })])
    expect(hoisted.state.metadata[USER].agent_model).toBe('claude-sonnet-5-5')
    const body = (await readJson(await get())) as AiJobsResponse
    expect(job(body, 'main_messages')).toMatchObject({ setting: { engine: 'local', deviceId: MAC, stored: 'table' }, resolved: { engine: 'local' } })
  })

  it('Claude Code: saved on a computer that allowed it; refused on one that has not', async () => {
    withMac({ allowed: [] })
    const refused = await put('main_messages', { engine: 'claude_code', deviceId: MAC })
    expect(refused.status).toBe(400)
    expect(((await readJson(refused)) as { code: string }).code).toBe('AGENT_NOT_ALLOWED')
    expect(hoisted.state.rows).toEqual([])
    withMac()
    const res = await put('main_messages', { engine: 'claude_code', deviceId: MAC })
    expect(res.status).toBe(200)
    expect(((await readJson(res)) as AiJobMutationResponse).job.setting).toMatchObject({ engine: 'claude_code', deviceId: MAC, stored: 'table' })
    expect(hoisted.state.rows).toEqual([expect.objectContaining({ job_key: 'main_messages', engine: 'claude_code', device_id: MAC })])
  })

  it('back to our models: the row goes, the pick goes to the account', async () => {
    withMac()
    hoisted.state.rows.push(row(USER, 'main_messages', { engine: 'local', device_id: MAC }))
    const res = await put('main_messages', { engine: 'ours', model: 'gpt-5.6-luna' })
    expect(res.status).toBe(200)
    expect(((await readJson(res)) as AiJobMutationResponse).job.setting).toMatchObject({ engine: 'ours', model: 'gpt-5.6-luna', stored: 'account' })
    expect(hoisted.state.rows).toEqual([])
    expect(hoisted.state.metadata[USER].agent_model).toBe('gpt-5.6-luna')
  })

  it('a rule on a computer engine is kept in the row; a rule reset keeps the engine, an engine reset keeps the rule', async () => {
    withMac()
    hoisted.state.rows.push(row(USER, 'main_messages', { engine: 'local', device_id: MAC }))
    expect((await put('main_messages', { ifUnavailable: 'fallback' })).status).toBe(200)
    expect(hoisted.state.rows).toEqual([expect.objectContaining({ engine: 'local', device_id: MAC, if_unavailable: 'fallback' })])
    expect((await del('main_messages', {}, '?part=rule')).status).toBe(200)
    expect(hoisted.state.rows).toEqual([expect.objectContaining({ engine: 'local', device_id: MAC, if_unavailable: null })])
    expect((await put('main_messages', { ifUnavailable: 'fallback' })).status).toBe(200)
    hoisted.state.metadata[USER] = { agent_model: 'claude-sonnet-5-5' }
    const res = await del('main_messages', {}, '?part=engine')
    expect(res.status).toBe(200)
    // The engine part is gone (row back to ours, the account's pick cleared); the rule stays.
    expect(hoisted.state.metadata[USER].agent_model).toBeNull()
    expect(hoisted.state.rows).toEqual([expect.objectContaining({ engine: 'ours', device_id: null, if_unavailable: 'fallback' })])
    // A whole reset: no row, no pick.
    expect((await del('main_messages')).status).toBe(200)
    expect(hoisted.state.rows).toEqual([])
  })

  it('GET lists the computer as a place: a ready local model and Claude Code on', async () => {
    withMac()
    const body = (await readJson(await get())) as AiJobsResponse
    expect(body.places.computers).toEqual([
      expect.objectContaining({ deviceId: MAC, name: 'Juniper Mac', online: true, platform: 'mac', localModel: expect.objectContaining({ state: 'ready', modelLabel: 'qwen3:32b', contextWindow: null }), claudeCode: expect.objectContaining({ state: 'on' }) }),
    ])
    const main = job(body, 'main_messages')
    expect(main.engines.find((e) => e.id === 'local')).toMatchObject({ selectable: true })
    expect(main.engines.find((e) => e.id === 'claude_code')).toMatchObject({ selectable: true })
    // Meetings take both too; skills neither.
    expect(job(body, 'meetings').engines.find((e) => e.id === 'claude_code')).toMatchObject({ selectable: true })
    expect(job(body, 'skills').otherEngines.map((e) => e.id)).toContain('claude_code')
  })

  it('a computer that has not allowed Claude Code: off, and it can be asked while online', async () => {
    withMac({ allowed: [] })
    let body = (await readJson(await get())) as AiJobsResponse
    expect(body.places.computers[0].claudeCode).toMatchObject({ state: 'off', canAsk: true })
    withMac({ allowed: [], online: false })
    body = (await readJson(await get())) as AiJobsResponse
    expect(body.places.computers[0]).toMatchObject({ online: false, claudeCode: { state: 'off', canAsk: false } })
  })
})
