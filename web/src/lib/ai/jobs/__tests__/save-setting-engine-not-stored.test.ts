/**
 * Before migration 737 the database's lists don't take GitHub Copilot: a
 * save naming it is refused by ai_job_setting's check (23514). The person
 * gets one readable sentence (503 ENGINE_UNAVAILABLE), never a 500, and the
 * other engines save as before. Made-up computer.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const hoisted = vi.hoisted(() => ({ upsertError: null as null | { code: string; message: string }, upserts: [] as unknown[] }))

vi.mock('@/lib/admin', () => ({ getServiceClient: () => ({}) }))
vi.mock('@/lib/local-agent/own-agent-devices', () => ({
  readOwnAgentDevices: async () => [
    {
      deviceId: 'ab000000-0000-4000-8000-0000000000b1',
      name: 'Harbor Mac',
      online: true,
      platform: 'macos',
      appVersion: '0.2.126',
      capabilities: ['backgroundJobs'],
      backgroundAgents: ['claude-code', 'copilot'],
      offers: [
        { id: 'claude-code', label: 'Claude Code' },
        { id: 'copilot', label: 'GitHub Copilot' },
      ],
    },
  ],
}))
vi.mock('@/lib/ai/jobs/store', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/lib/ai/jobs/store')>()
  return {
    ...real,
    readJobSettings: async () => [],
    upsertJobSetting: async (_svc: unknown, _user: string, setting: { engine: string }) => {
      hoisted.upserts.push(setting)
      // The real upsert turns the check's refusal into this error (store.ts).
      if (hoisted.upsertError && setting.engine === 'copilot') throw new real.JobEngineNotStoredError(setting.engine)
      return { ...setting, updatedAt: '2026-12-10T10:00:00.000Z' }
    },
  }
})

const { saveJobSetting } = await import('../save-setting')
const { jobDefinition } = await import('../catalog')

const USER = 'ab000000-0000-4000-8000-0000000000a1'
const MAC = 'ab000000-0000-4000-8000-0000000000b1'

beforeEach(() => {
  hoisted.upsertError = null
  hoisted.upserts = []
})

describe('saving GitHub Copilot before migration 737', () => {
  it('a refused save says the database needs updating (503 ENGINE_UNAVAILABLE)', async () => {
    hoisted.upsertError = { code: '23514', message: 'violates check constraint "ai_job_setting_engine_check"' }
    const out = await saveJobSetting({} as never, USER, jobDefinition('dreamer'), { engine: 'copilot', deviceId: MAC }, 'paid' as never)
    expect(out).toMatchObject({ ok: false, status: 503, code: 'ENGINE_UNAVAILABLE', message: 'GitHub Copilot can be chosen for jobs once the database is updated.' })
  })

  it('Claude Code on the same computer saves as before', async () => {
    hoisted.upsertError = { code: '23514', message: 'violates check constraint "ai_job_setting_engine_check"' }
    const out = await saveJobSetting({} as never, USER, jobDefinition('dreamer'), { engine: 'claude_code', deviceId: MAC }, 'paid' as never)
    expect(out).toMatchObject({ ok: true })
  })

  it('after 737 it saves', async () => {
    const out = await saveJobSetting({} as never, USER, jobDefinition('dreamer'), { engine: 'copilot', deviceId: MAC }, 'paid' as never)
    expect(out).toMatchObject({ ok: true })
    expect(hoisted.upserts).toEqual([expect.objectContaining({ engine: 'copilot', deviceId: MAC })])
  })
})

describe('upsertJobSetting', () => {
  const save = async (error: Record<string, unknown>) => {
    const real = await vi.importActual<typeof import('@/lib/ai/jobs/store')>('@/lib/ai/jobs/store')
    const chain = {
      from: () => chain,
      upsert: () => chain,
      select: () => chain,
      single: async () => ({ data: null, error }),
    }
    const err = await real
      .upsertJobSetting(chain as never, USER, { jobKey: 'dreamer', engine: 'copilot', model: null, effort: null, deviceId: MAC, ifUnavailable: null, waitMinutes: null, waitThen: null } as never)
      .catch((e: unknown) => e)
    return { real, err }
  }

  it.each([
    ['the engine check, in the message', { code: '23514', message: 'new row for relation "ai_job_setting" violates check constraint "ai_job_setting_engine_check"' }],
    ['the device check, in the message', { code: '23514', message: 'new row for relation "ai_job_setting" violates check constraint "ai_job_setting_device_check"' }],
    ['the engine check, in the details only', { code: '23514', message: 'violates check constraint', details: 'Failing row: ai_job_setting_engine_check' }],
  ])('turns the refusal of %s into JobEngineNotStoredError', async (_what, error) => {
    const { real, err } = await save(error)
    expect(err).toBeInstanceOf(real.JobEngineNotStoredError)
    expect((err as InstanceType<typeof real.JobEngineNotStoredError>).engine).toBe('copilot')
  })

  it.each([
    ['an unnamed check', { code: '23514', message: 'violates check constraint' }],
    ['another check', { code: '23514', message: 'new row for relation "ai_job_setting" violates check constraint "ai_job_setting_wait_minutes_check"', details: null }],
    ['another error naming the engine check', { code: '23505', message: 'duplicate key ai_job_setting_engine_check' }],
  ])('keeps the old path for %s', async (_what, error) => {
    const { real, err } = await save(error)
    expect(err).not.toBeInstanceOf(real.JobEngineNotStoredError)
    expect(err).toBeInstanceOf(Error)
    expect((err as Error).message).toMatch(/^ai_job_setting save failed: /)
  })
})
