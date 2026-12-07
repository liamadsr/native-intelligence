/**
 * PUT /api/account/ai-jobs/bulk — many jobs at once ("Everything" on the
 * Models page), each through the single save's own checks (save-setting.ts).
 *
 *  • Each item is saved or refused on its own, with the single save's code;
 *    a refused item writes nothing for its job and never stops the others.
 *  • A reset item clears the engine part, as DELETE ?part=engine.
 *  • A malformed body is a 400 and writes nothing.
 *  • Signed out: 401; a device token or another site: 403. Nothing written.
 * Made-up people and computers on the fake database (fake-supabase.ts).
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { buildRequest, readJson } from '@/test/integration'
import type { AiJobsBulkResponse } from '@/lib/ai/jobs/api-types'
import { fakeState, fakeSupabase, row, type FakeState } from '@/lib/ai/jobs/__tests__/fake-supabase'
import { parseBulkBody } from '@/lib/ai/jobs/save-setting'

const USER = '00000000-0000-4000-8000-0000000000cc'
const MAPLE = 'aa000000-0000-4000-8000-0000000000a1'
const BEN_PC = 'bb000000-0000-4000-8000-0000000000b1'

const hoisted = vi.hoisted(() => ({
  user: null as null | { id: string; user_metadata: Record<string, unknown> },
  state: null as unknown as FakeState,
}))

vi.mock('@/lib/api-auth', () => ({
  requireUser: async () =>
    hoisted.user ? { user: hoisted.user, supabase: {} } : new Response(JSON.stringify({ error: 'Unauthorized' }), { status: 401 }),
}))
vi.mock('@/lib/admin', () => ({ getServiceClient: () => fakeSupabase(hoisted.state) }))

const { PUT } = await import('@/app/api/account/ai-jobs/bulk/route')

const URL = 'http://localhost/api/account/ai-jobs/bulk'
const SAME_ORIGIN = { origin: 'http://localhost' }
const put = (body: unknown, headers: Record<string, string> = {}) =>
  PUT(buildRequest({ url: URL, method: 'PUT', body, headers: { ...SAME_ORIGIN, ...headers } }))
const writes = () => hoisted.state.queries.filter((q) => q.op !== 'select')

beforeEach(() => {
  hoisted.user = { id: USER, user_metadata: {} }
  hoisted.state = fakeState()
})

describe('PUT /api/account/ai-jobs/bulk', () => {
  it('saves each job it can and reports each refusal with the single save’s code', async () => {
    const MODELS = { canRunLocal: true, servers: [{ id: 'ollama', kind: 'ollama', url: 'http://127.0.0.1:11434', running: true, models: ['qwen3:32b'] }], chosen: { server: 'ollama', model: 'qwen3:32b' } }
    const seen = new Date().toISOString()
    hoisted.state.devices = [
      { user_id: USER, id: MAPLE, name: 'Maple Mac', last_seen_at: seen, local_models: MODELS, capabilities: ['localModels', 'localModelCalls'] },
      // Another person's computer is never the person's.
      { user_id: '0b000000-0000-4000-8000-00000000000b', id: BEN_PC, name: 'Ben’s PC', last_seen_at: seen, local_models: MODELS, capabilities: ['localModels', 'localModelCalls'] },
    ]
    const res = await put({
      items: [
        { key: 'dreamer', setting: { engine: 'local', model: null, effort: null, deviceId: MAPLE } },
        { key: 'skills', setting: { engine: 'local', model: null, effort: null, deviceId: MAPLE } },
        { key: 'knowledge', setting: { model: 'deepseek-v4-flash' } },
        { key: 'memory', setting: { engine: 'local', model: null, effort: null, deviceId: BEN_PC } },
        { key: 'meetings', setting: { model: 'claude-opus-5-5' } },
        { key: 'helpers', setting: { engine: 'ours', model: 'gpt-5.6-luna', effort: null } },
      ],
    })
    expect(res.status).toBe(200)
    const { results } = (await readJson(res)) as AiJobsBulkResponse
    expect(results.map((r) => [r.key, r.ok, r.ok ? null : r.code])).toEqual([
      ['dreamer', true, null],
      ['skills', false, 'ENGINE_NOT_AVAILABLE'],
      ['knowledge', false, 'JOB_LOCKED'],
      ['memory', false, 'DEVICE_NOT_READY'],
      ['meetings', false, 'MODEL_NOT_ALLOWED'],
      ['helpers', true, null],
    ])
    const dreamer = results[0]
    expect(dreamer.ok && dreamer.job).toMatchObject({ key: 'dreamer', setting: { engine: 'local', deviceId: MAPLE }, localComputer: { name: 'Maple Mac', modelLabel: 'qwen3:32b' } })
    const refused = results[1]
    expect(refused.ok ? null : refused.error).toEqual(expect.any(String))
    // Only the two that could be saved were written.
    expect(hoisted.state.rows.map((r) => r.job_key).sort()).toEqual(['dreamer', 'helpers'])
  })

  it('a reset item clears the engine part (as DELETE ?part=engine); the main agent’s pick goes to the account', async () => {
    hoisted.state.rows.push(row(USER, 'drafts', { model: 'claude-haiku-5-5' }))
    hoisted.state.metadata[USER] = { assistant_name: 'Mabel' }
    const res = await put({ items: [{ key: 'drafts', reset: 'engine' }, { key: 'main_messages', setting: { engine: 'ours', model: 'claude-sonnet-5-5', effort: null } }] })
    expect(res.status).toBe(200)
    const { results } = (await readJson(res)) as AiJobsBulkResponse
    expect(results.every((r) => r.ok)).toBe(true)
    expect(results[0].ok && results[0].job).toMatchObject({ key: 'drafts', setting: null, changed: false })
    expect(results[1].ok && results[1].job).toMatchObject({ key: 'main_messages', setting: { model: 'claude-sonnet-5-5', stored: 'account' } })
    expect(hoisted.state.rows).toEqual([])
    expect(hoisted.state.metadata[USER]).toEqual({ assistant_name: 'Mabel', agent_model: 'claude-sonnet-5-5' })
  })

  it('every item refused: still a 200, each with why, nothing written', async () => {
    const res = await put({ items: [{ key: 'knowledge', setting: { model: 'deepseek-v4-flash' } }, { key: 'main_messages', setting: { engine: 'chatgpt_plan' } }] })
    expect(res.status).toBe(200)
    const { results } = (await readJson(res)) as AiJobsBulkResponse
    expect(results.map((r) => (r.ok ? 'ok' : r.code))).toEqual(['JOB_LOCKED', 'ENGINE_NOT_AVAILABLE'])
    expect(writes()).toEqual([])
  })

  it('a malformed body is a 400 and writes nothing', async () => {
    const bodies: unknown[] = [
      {},
      { items: [] },
      { items: 'dreamer' },
      { items: [{ key: 'no_such_job', reset: 'engine' }] },
      { items: [{ key: 'dreamer', reset: 'engine' }, { key: 'dreamer', reset: 'engine' }] },
      { items: [{ key: 'dreamer' }] },
      { items: [{ key: 'dreamer', reset: 'engine', setting: {} }] },
      { items: [{ key: 'dreamer', reset: 'rule' }] },
      { items: [{ key: 'dreamer', setting: [] }] },
      { items: [null] },
    ]
    for (const body of bodies) {
      const res = await put(body)
      expect(res.status, JSON.stringify(body)).toBe(400)
      expect(((await readJson(res)) as { code: string }).code).toBe('BAD_REQUEST')
    }
    const notJson = await PUT(new Request(URL, { method: 'PUT', body: 'not json', headers: SAME_ORIGIN }))
    expect(notJson.status).toBe(400)
    expect(hoisted.state.queries).toEqual([])
  })

  it('is a 401 signed out, a 403 for a device token or another site, writing nothing', async () => {
    const body = { items: [{ key: 'drafts', setting: { model: 'claude-haiku-5-5' } }] }
    expect((await put(body, { Authorization: 'Bearer nid_made_up_token' })).status).toBe(403)
    expect((await put(body, { origin: 'https://elsewhere.example' })).status).toBe(403)
    hoisted.user = null
    expect((await put(body)).status).toBe(401)
    expect(hoisted.state.rows).toEqual([])
    expect(hoisted.state.queries).toEqual([])
  })
})

describe('parseBulkBody', () => {
  it('reads settings and engine resets, one per known job', () => {
    expect(parseBulkBody({ items: [{ key: 'dreamer', setting: { model: null } }, { key: 'helpers', reset: 'engine' }] })).toEqual({
      ok: true,
      items: [{ key: 'dreamer', setting: { model: null } }, { key: 'helpers', reset: 'engine' }],
    })
  })
})
