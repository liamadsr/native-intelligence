import { beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * The usage ledger in src/lib/ai/auth.ts: every usage row carries its job,
 * engine, place and payer in `metadata` only (migration 730's trigger copies
 * them to columns), so a row is written the same with or without 730; and
 * the own-key check on the agents' path. Made-up ids.
 */

const hoisted = vi.hoisted(() => ({
  captureException: vi.fn(),
  captureMessage: vi.fn(),
}))

vi.mock('@sentry/nextjs', () => ({ captureException: hoisted.captureException, captureMessage: hoisted.captureMessage }))
vi.mock('@/lib/inngest/client', () => ({ inngest: { send: vi.fn() } }))
vi.mock('@/lib/supabase/service', () => ({ getServiceClient: () => ({ rpc: vi.fn() }) }))

const { runLogUsageRpc, checkOwnKeyBilling, gatewayGenerationIsByok, gatewayPayerOf, resetOwnKeyBillingState } = await import('@/lib/ai/auth')

const base = { provider: 'claude', model: 'claude-haiku-4-5', feature: 'flow_run_skill', inputTokens: 10, outputTokens: 2, durationMs: 5 }

function client(answer: { data: unknown; error: { message: string; code?: string } | null } = { data: [{}], error: null }) {
  const rpc = vi.fn(async (_fn: string, _args: Record<string, unknown>) => answer)
  return { rpc }
}

beforeEach(() => {
  hoisted.captureException.mockReset()
  hoisted.captureMessage.mockReset()
  resetOwnKeyBillingState()
})

describe('runLogUsageRpc stamps the ledger into metadata', () => {
  it('derives the job from the feature, with the caller’s metadata kept', async () => {
    const c = client()
    await runLogUsageRpc(c, 'user-1', { ...base, metadata: { agent_run_id: 'run-1' } }, 'next-api')
    const [fn, args] = c.rpc.mock.calls[0]
    expect(fn).toBe('log_ai_usage')
    expect(args.p_metadata).toEqual({ agent_run_id: 'run-1', job_key: 'skills', engine: 'ours', place: 'server' })
  })

  it('writes no new argument: the RPCs’ signatures are unchanged (works before migration 730)', async () => {
    const c = client()
    await runLogUsageRpc(c, 'user-1', { ...base, ledger: { jobKey: 'skills', payer: 'own_key' } }, 'next-api')
    const args = c.rpc.mock.calls[0][1]
    expect(Object.keys(args).sort()).toEqual([
      'p_audio_seconds', 'p_cost_usd', 'p_duration_ms', 'p_edge_function', 'p_feature', 'p_input_tokens', 'p_metadata', 'p_model', 'p_output_tokens', 'p_provider', 'p_user_id',
    ])
    expect(args.p_metadata).toMatchObject({ job_key: 'skills', payer: 'own_key' })
  })

  it('the keyed RPC carries the same metadata', async () => {
    const c = client({ data: [{ duplicate: false }], error: null })
    await runLogUsageRpc(c, 'user-1', { ...base, idempotencyKey: 'k1', ledger: { place: 'sandbox' } }, 'next-api')
    expect(c.rpc.mock.calls[0][0]).toBe('log_ai_usage_once')
    expect(c.rpc.mock.calls[0][1].p_metadata).toMatchObject({ place: 'sandbox', job_key: 'skills' })
  })

  it('a row of no job carries no job_key, and no engine or place it can’t know', async () => {
    const c = client()
    await runLogUsageRpc(c, 'user-1', { ...base, feature: 'embed_batch' }, 'next-api')
    expect(c.rpc.mock.calls[0][1].p_metadata).toEqual({})
  })

  it('a chat or work-run row with nothing to say which job: no job, never a guessed one', async () => {
    for (const feature of ['ai_chat', 'work_run']) {
      const c = client()
      await runLogUsageRpc(c, 'user-1', { ...base, feature }, 'next-api')
      expect(c.rpc.mock.calls[0][1].p_metadata, feature).toEqual({})
    }
  })
})

describe('gatewayPayerOf', () => {
  it('reads the routing trace', async () => {
    const providerMetadata = { gateway: { routing: { modelAttempts: [{ providerAttempts: [{ provider: 'anthropic', credentialType: 'byok', success: true }] }] } } }
    expect(await gatewayPayerOf({ providerMetadata })).toBe('own_key')
    expect(await gatewayPayerOf({})).toBeNull()
  })
})

describe('gatewayGenerationIsByok', () => {
  const res = (status: number, body: unknown) => ({ status, ok: status >= 200 && status < 300, json: async () => body }) as unknown as Response

  it('reads is_byok, retrying while the generation is not ingested yet', async () => {
    const fetch = vi.fn().mockResolvedValueOnce(res(404, {})).mockResolvedValueOnce(res(200, { data: { is_byok: false } }))
    expect(await gatewayGenerationIsByok('gen_1', { fetch, sleep: async () => {}, apiKey: 'test-key' })).toBe(false)
    expect(fetch).toHaveBeenCalledTimes(2)
    expect(String(fetch.mock.calls[0][0])).toBe('https://ai-gateway.vercel.sh/v1/generation?id=gen_1')
    expect(await gatewayGenerationIsByok('gen_1', { fetch: vi.fn().mockResolvedValue(res(200, { is_byok: true })), apiKey: 'test-key' })).toBe(true)
  })

  it('no answer without a key, after the tries, or on an error', async () => {
    expect(await gatewayGenerationIsByok('gen_1', { apiKey: null })).toBeNull()
    const notFound = vi.fn().mockResolvedValue(res(404, {}))
    expect(await gatewayGenerationIsByok('gen_1', { fetch: notFound, sleep: async () => {}, apiKey: 'test-key' })).toBeNull()
    expect(notFound).toHaveBeenCalledTimes(3)
    expect(await gatewayGenerationIsByok('gen_1', { fetch: vi.fn().mockRejectedValue(new Error('down')), apiKey: 'test-key' })).toBeNull()
    expect(await gatewayGenerationIsByok('gen_1', { fetch: vi.fn().mockResolvedValue(res(500, {})), apiKey: 'test-key' })).toBeNull()
  })
})

describe('checkOwnKeyBilling (the agents’ path)', () => {
  const warn = () => vi.spyOn(console, 'warn').mockImplementation(() => {})

  it('alerts a turn billed to the Gateway’s credits on a vendor we hold a key for, once the lookup confirms', async () => {
    const spy = warn()
    const isByok = vi.fn(async () => false)
    const out = await checkOwnKeyBilling({ model: 'anthropic/claude-haiku-4.5', payer: 'credits', generationIds: ['gen_9'], source: 'chat' }, { isByok, now: () => 1_000_000 })
    expect(out).toBe('alerted')
    expect(isByok).toHaveBeenCalledWith('gen_9')
    expect(hoisted.captureMessage).toHaveBeenCalledOnce()
    expect(hoisted.captureMessage.mock.calls[0][1]).toMatchObject({ tags: { gateway_provider: 'anthropic', fallback_confirmed: 'true' } })
    spy.mockRestore()
  })

  it('throttles: once per vendor per 5 minutes (the lookup too)', async () => {
    const spy = warn()
    const isByok = vi.fn(async () => null)
    const input = { model: 'anthropic/claude-haiku-4.5', payer: 'credits' as const, generationIds: ['g'], source: 'chat' }
    expect(await checkOwnKeyBilling(input, { isByok, now: () => 1_000_000 })).toBe('alerted')
    expect(await checkOwnKeyBilling(input, { isByok, now: () => 1_000_000 + 60_000 })).toBe('throttled')
    expect(await checkOwnKeyBilling(input, { isByok, now: () => 1_000_000 + 5 * 60_000 })).toBe('alerted')
    expect(isByok).toHaveBeenCalledTimes(2)
    expect(hoisted.captureMessage.mock.calls[0][1]).toMatchObject({ tags: { fallback_confirmed: 'false' } })
    spy.mockRestore()
  })

  it('no alert when the Gateway says it ran on our key (a surcharge), or for a vendor we hold no key for', async () => {
    const info = vi.spyOn(console, 'info').mockImplementation(() => {})
    expect(await checkOwnKeyBilling({ model: 'anthropic/claude-haiku-4.5', payer: 'credits', generationIds: ['g'], source: 'chat' }, { isByok: async () => true })).toBe('own_key')
    expect(await checkOwnKeyBilling({ model: 'deepseek/deepseek-v4-flash', payer: 'credits', generationIds: ['g'], source: 'chat' }, { isByok: async () => false })).toBe('skipped')
    expect(hoisted.captureMessage).not.toHaveBeenCalled()
    info.mockRestore()
  })

  it('a vendor seen on our key in the last day is expected on it', async () => {
    const spy = warn()
    expect(await checkOwnKeyBilling({ model: 'openai/gpt-5', payer: 'own_key', source: 'chat' }, { now: () => 1_000 })).toBe('noted')
    expect(await checkOwnKeyBilling({ model: 'openai/gpt-5', payer: 'credits', generationIds: ['g'], source: 'chat' }, { isByok: async () => false, now: () => 2_000 })).toBe('alerted')
    expect(await checkOwnKeyBilling({ model: 'openai/gpt-5', payer: 'credits', source: 'chat' }, { now: () => 2_000 + 25 * 60 * 60 * 1000 })).toBe('skipped')
    spy.mockRestore()
  })

  it('nothing to check without a payer or a vendor', async () => {
    expect(await checkOwnKeyBilling({ model: 'anthropic/claude-haiku-4.5', payer: null, source: 'chat' })).toBe('skipped')
    expect(await checkOwnKeyBilling({ model: null, payer: 'credits', source: 'chat' })).toBe('skipped')
  })
})

describe('runLogUsageRpc: a step on the person’s computer (models-and-jobs phase 4)', () => {
  const DEVICE = 'aa000000-0000-4000-8000-0000000000a1'
  const local = { ...base, provider: 'local-model', model: 'local-model/qwen3:32b', feature: 'work_run', costUsd: 0.5 }

  it('the route’s one row per call: zero cost, engine local, place device, the computer, payer local', async () => {
    const c = client({ data: [{ duplicate: false }], error: null })
    await runLogUsageRpc(
      c,
      'user-1',
      { ...local, idempotencyKey: 'local-model-call:c1', metadata: { local_model_call: 'c1' }, ledger: { jobKey: 'dreamer', engine: 'local', place: 'device', deviceId: DEVICE, payer: 'local' } },
      'next-api',
    )
    const args = c.rpc.mock.calls[0][1]
    expect(args.p_cost_usd).toBe(0)
    expect(args.p_metadata).toMatchObject({ local_model_call: 'c1', job_key: 'dreamer', engine: 'local', place: 'device', device_id: DEVICE, payer: 'local', billed_to: 'local' })
  })

  it('any other row from the same step (a usage meter, a caller’s onUsage) is dropped, never counted twice', async () => {
    const c = client()
    const out = await runLogUsageRpc(c, 'user-1', { ...base, model: 'local-model/computer', feature: 'work_run' }, 'next-api')
    expect(out).toEqual({ error: null, duplicate: true })
    expect(c.rpc).not.toHaveBeenCalled()
  })
})
