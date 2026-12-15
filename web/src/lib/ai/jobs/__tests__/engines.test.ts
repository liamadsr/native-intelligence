/**
 * Phase 2: the Engines tab's answer (engines.ts buildEnginesResponse), and
 * the Jobs tab agreeing with it: the ChatGPT plan offered per job only where
 * it runs end to end and only on a connected plan (view.ts), and refused on
 * save for an account that isn't a paid one.
 */
import { describe, expect, it } from 'vitest'
import type { MacEnvironment } from '@/lib/environments/types'
import { jobDefinition } from '../catalog'
import { WINDOWS_NOTES, buildEnginesResponse, platformOf } from '../engines'
import { buildJobView, parseJobSettingBody } from '../view'

const mac = (over: Partial<MacEnvironment> = {}): MacEnvironment => ({
  kind: 'mac',
  id: 'e1000000-0000-4000-8000-000000000001',
  name: 'Studio computer',
  deviceId: 'd1000000-0000-4000-8000-000000000001',
  deviceName: 'Studio computer',
  appVersion: '0.2.118',
  lastSeenAt: '2026-12-05T10:00:00.000Z',
  online: true,
  supportsBaseBranch: true,
  worker: null,
  offeredWorkers: [{ id: 'claude-code', label: 'Claude Code' }],
  folders: [],
  createdAt: '2026-12-01T10:00:00.000Z',
  updatedAt: '2026-12-01T10:00:00.000Z',
  ...over,
})

describe('buildEnginesResponse', () => {
  const base = { plan: 'paid' as const, costs: null, ownKey: null, connection: null, macs: [] as MacEnvironment[], extras: new Map() }

  it('our models: the cost summed; an own-key warning only when some calls fell to credits', () => {
    const costs = {
      since: '2026-11-05T00:00:00.000Z',
      byJob: new Map([
        ['drafts', { costUsd: 1.234, calls: 3 }],
        ['memory', { costUsd: 0.5, calls: 2 }],
      ]) as never,
      unsplit: { costUsd: 0.27, calls: 1 },
    }
    const out = buildEnginesResponse({
      ...base,
      costs,
      ownKey: [
        { vendor: 'anthropic', own_key_calls: 40, credit_calls: 2, credit_cost_usd: '0.25' },
        { vendor: 'other', own_key_calls: 5, credit_calls: 0, credit_cost_usd: 0 },
      ],
    })
    expect(out.ours).toEqual({ costUsd: 2, since: costs.since, ownKeyWarning: [{ vendor: 'anthropic', creditCalls: 2, creditCostUsd: 0.25, ownKeyCalls: 40 }] })
    expect(buildEnginesResponse({ ...base, ownKey: [{ vendor: 'anthropic', own_key_calls: 4, credit_calls: 0, credit_cost_usd: 0 }] }).ours.ownKeyWarning).toBeNull()
    // Not an admin: nothing read, nothing shown.
    expect(buildEnginesResponse(base).ours).toEqual({ costUsd: null, since: null, ownKeyWarning: null })
  })

  it('the ChatGPT plan is managed here by a paid account only', () => {
    expect(buildEnginesResponse(base).chatgpt.canManage).toBe(true)
    expect(buildEnginesResponse({ ...base, plan: 'chatgpt' }).chatgpt.canManage).toBe(false)
    expect(buildEnginesResponse({ ...base, plan: 'unpaid' }).chatgpt.canManage).toBe(false)
  })

  it('each computer: its agents (allowed or not), its local models, whether it can be asked, and Windows notes', () => {
    const win = mac({ deviceId: 'd2000000-0000-4000-8000-000000000002', deviceName: 'Office PC', online: false, offeredWorkers: [] })
    const out = buildEnginesResponse({
      ...base,
      macs: [mac({ worker: 'claude-code' }), win],
      extras: new Map([
        [
          mac().deviceId,
          {
            platform: 'macos',
            capabilities: ['baseBranch', 'localModels'],
            localModels: { canRunLocal: true, servers: [{ id: 'ollama', kind: 'ollama', url: 'http://127.0.0.1:11434', running: true, models: ['qwen3:32b'] }], chosen: null },
          },
        ],
        [win.deviceId, { platform: 'windows', capabilities: [], localModels: null }],
      ]),
    })
    const [studio, office] = out.computers
    expect(studio).toMatchObject({
      platform: 'mac',
      online: true,
      worker: 'claude-code',
      canChangeLocalModel: true,
      notes: [],
      codingAgents: [
        { id: 'claude-code', label: 'Claude Code', allowed: true },
        { id: 'codex', label: 'Codex', allowed: false },
        { id: 'copilot', label: 'GitHub Copilot', allowed: false },
      ],
    })
    expect(studio.localModels?.servers.map((s) => s.id)).toEqual(['ollama'])
    expect(office).toMatchObject({ platform: 'windows', online: false, canChangeLocalModel: false, localModels: null, notes: [...WINDOWS_NOTES] })
    expect(office.codingAgents).toEqual([])
  })

  it('Codex may be asked about on app 0.2.123; an older app says to update', () => {
    const offered = [{ id: 'claude-code', label: 'Claude Code' }, { id: 'codex', label: 'Codex' }]
    const extras = (deviceId: string) => new Map([[deviceId, { platform: 'macos', capabilities: ['backgroundJobs'], backgroundAgents: [], localModels: null }]])
    const codexOf = (appVersion: string | undefined) => {
      const m = mac({ appVersion, offeredWorkers: offered })
      return buildEnginesResponse({ ...base, macs: [m], extras: extras(m.deviceId) }).computers[0].backgroundAgents.find((a) => a.id === 'codex')
    }
    expect(codexOf('0.2.123')).toMatchObject({ state: 'off', canAsk: true, reason: null })
    for (const v of ['0.2.122', undefined]) {
      expect(codexOf(v)).toMatchObject({ state: 'unavailable', canAsk: false, reason: 'Update the Native Intelligence app on Studio computer to use Codex for these jobs.' })
    }
  })

  it('GitHub Copilot may be asked about on app 0.2.126; an older or unknown app says to update', () => {
    const offered = [{ id: 'claude-code', label: 'Claude Code' }, { id: 'copilot', label: 'GitHub Copilot' }]
    const extras = (deviceId: string) => new Map([[deviceId, { platform: 'macos', capabilities: ['backgroundJobs'], backgroundAgents: ['copilot'], localModels: null }]])
    const copilotOf = (appVersion: string | undefined) => {
      const m = mac({ appVersion, offeredWorkers: offered })
      return buildEnginesResponse({ ...base, macs: [m], extras: extras(m.deviceId) }).computers[0].backgroundAgents.find((a) => a.id === 'copilot')
    }
    expect(copilotOf('0.2.126')).toMatchObject({ label: 'GitHub Copilot', state: 'on', canAsk: true, reason: null })
    expect(copilotOf('0.3.0')).toMatchObject({ state: 'on' })
    for (const v of ['0.2.124', '0.2.123', undefined]) {
      expect(copilotOf(v)).toMatchObject({ state: 'unavailable', canAsk: false, reason: 'Update the Native Intelligence app on Studio computer to use GitHub Copilot for these jobs.' })
    }
  })

  it('a Windows computer is offered no model change and shows no local models, whatever its row says (C11)', () => {
    const win = mac({ deviceId: 'd2000000-0000-4000-8000-000000000002', deviceName: 'Office PC' })
    const out = buildEnginesResponse({
      ...base,
      macs: [win],
      extras: new Map([
        [
          win.deviceId,
          {
            platform: 'windows',
            capabilities: ['localModels', 'localModelCalls', 'backgroundJobs'],
            backgroundAgents: ['claude-code'],
            localModels: { canRunLocal: true, servers: [{ id: 'ollama', kind: 'ollama', url: 'http://127.0.0.1:11434', running: true, models: ['qwen3:32b'] }], chosen: null },
          },
        ],
      ]),
    })
    const [pc] = out.computers
    expect(pc).toMatchObject({ platform: 'windows', canChangeLocalModel: false, localModels: null, notes: [...WINDOWS_NOTES] })
    expect(pc.codingAgents).toEqual([])
    expect(pc.backgroundAgents).toEqual([])
    // The words say what the desktop's Rust does there: no local model, no coding agent.
    expect(WINDOWS_NOTES.join(' ')).toMatch(/Local models run on macOS only/)
    expect(WINDOWS_NOTES.join(' ')).toMatch(/Coding agents run on macOS only/)
    expect(WINDOWS_NOTES.join(' ')).not.toMatch(/add one by its address|\bMac\b/)
  })

  it('each computer lists the jobs set to its local model, and only its own (phase 4)', () => {
    const win = mac({ deviceId: 'd2000000-0000-4000-8000-000000000002', deviceName: 'Office PC' })
    const setting = (jobKey: 'dreamer' | 'drafts' | 'memory', engine: 'local' | 'ours', deviceId: string | null) =>
      ({ jobKey, engine, model: null, effort: null, deviceId, ifUnavailable: null, waitMinutes: null, waitThen: null, updatedAt: '2026-12-01T10:00:00.000Z' }) as const
    const out = buildEnginesResponse({
      ...base,
      macs: [mac(), win],
      settings: [setting('dreamer', 'local', mac().deviceId), setting('drafts', 'local', win.deviceId), setting('memory', 'ours', null)],
    })
    expect(out.computers[0].localJobs).toHaveLength(1)
    expect(out.computers[1].localJobs).toHaveLength(1)
    expect(out.computers[0].localJobs[0]).not.toBe(out.computers[1].localJobs[0])
    expect(buildEnginesResponse({ ...base, macs: [mac()] }).computers[0].localJobs).toEqual([])
  })

  it('reads the platform as the app reports it', () => {
    expect(platformOf('macos')).toBe('mac')
    expect(platformOf('')).toBe('mac')
    expect(platformOf('windows')).toBe('windows')
    expect(platformOf('linux')).toBe('other')
  })
})

describe('the Jobs tab and the ChatGPT plan engine', () => {
  const PAID = { plan: 'paid' as const, planContext: { premiumAllowed: true, chatgptPlan: false } }
  const engine = (key: Parameters<typeof jobDefinition>[0], ctx: typeof PAID & { planContext: { planConnected?: boolean } }) =>
    buildJobView(jobDefinition(key), null, ctx).engines.find((e) => e.id === 'chatgpt_plan')

  it('offered only on a connected plan, and only for the jobs it runs end to end', () => {
    expect(engine('drafts', { ...PAID, planContext: { ...PAID.planContext, planConnected: true } })).toMatchObject({ selectable: true, reason: null })
    expect(engine('drafts', PAID)).toMatchObject({ selectable: false, reason: 'Add your ChatGPT plan under Configured providers first.' })
    expect(engine('main_messages', { ...PAID, planContext: { ...PAID.planContext, planConnected: true } })).toMatchObject({ selectable: false })
    // A free account already runs on its plan: nothing to choose.
    expect(engine('drafts', { plan: 'chatgpt' as never, planContext: { premiumAllowed: false, chatgptPlan: true, planConnected: true } })).toMatchObject({ selectable: false })
  })

  it('saving the plan for a job: a paid account, no model or effort of its own', () => {
    const drafts = jobDefinition('drafts')
    expect(parseJobSettingBody(drafts, { engine: 'chatgpt_plan' }, 'paid')).toMatchObject({ ok: true, setting: { engine: 'chatgpt_plan', model: null, effort: null } })
    expect(parseJobSettingBody(drafts, { engine: 'chatgpt_plan' }, 'unpaid')).toMatchObject({ ok: false, status: 403, code: 'PLAN_REQUIRED' })
    expect(parseJobSettingBody(drafts, { engine: 'chatgpt_plan', effort: 'standard' }, 'paid')).toMatchObject({ ok: false, code: 'EFFORT_NOT_ALLOWED' })
    expect(parseJobSettingBody(jobDefinition('cloud_coding'), { engine: 'chatgpt_plan' }, 'paid')).toMatchObject({ ok: false, code: 'ENGINE_NOT_AVAILABLE' })
  })
})
