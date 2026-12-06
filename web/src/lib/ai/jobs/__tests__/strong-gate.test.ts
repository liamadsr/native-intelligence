/**
 * A setting chooses the model; it never lifts a cap (strong-gate.ts): a
 * Strong (or dearer) pick counts against the daily Strong cap, the kill
 * switch and the plan, as an agent's Strong choice does; a cheaper pick never
 * asks; a run granted once keeps its grant.
 */
import { describe, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))

import { STRONG_DAILY_CAP } from '@/lib/ai/model-route'
import { gateSettingModel, settingNeedsStrongGrant } from '../strong-gate'

const ARGS = { userId: 'user-1', workspaceId: 'ws-1', key: 'run:run-1', surface: 'background_helper', isPaidPlan: true }
const supabase = {} as never

function deps(used: number | null, opts: { granted?: boolean; env?: Record<string, string> } = {}) {
  return {
    count: vi.fn(async () => used),
    log: vi.fn(async () => 'logged' as const),
    env: opts.env ?? {},
    alreadyGranted: vi.fn(async () => Boolean(opts.granted)),
  }
}

describe('settingNeedsStrongGrant', () => {
  it('a premium model that is not the job’s default; never a cheaper one or Auto’s own', () => {
    expect(settingNeedsStrongGrant('helpers', 'claude-opus-5-5')).toBe(true)
    expect(settingNeedsStrongGrant('helpers', 'claude-sonnet-5-5')).toBe(true)
    expect(settingNeedsStrongGrant('skills', 'gpt-5.6-terra')).toBe(true)
    expect(settingNeedsStrongGrant('helpers', 'claude-haiku-5-5')).toBe(false)
    expect(settingNeedsStrongGrant('helpers', 'deepseek-v4-flash')).toBe(false)
    expect(settingNeedsStrongGrant('helpers', null)).toBe(false)
  })
})

describe('gateSettingModel', () => {
  it('under the cap: granted, one marker logged under the run’s key', async () => {
    const d = deps(STRONG_DAILY_CAP - 1)
    expect(await gateSettingModel(supabase, 'helpers', 'claude-opus-5-5', ARGS, d)).toEqual({ ok: true, strong: true })
    expect(d.log).toHaveBeenCalledOnce()
    expect(d.log.mock.calls[0]).toEqual(['user-1', expect.objectContaining({ idempotencyKey: 'model.escalation:run:run-1', feature: 'model.escalation' })])
  })

  it('at the cap, or a count that can’t be read: refused, daily_cap', async () => {
    for (const used of [STRONG_DAILY_CAP, STRONG_DAILY_CAP + 3, null]) {
      const d = deps(used)
      expect(await gateSettingModel(supabase, 'helpers', 'claude-opus-5-5', ARGS, d), String(used)).toEqual({ ok: false, reason: 'daily_cap' })
      expect(d.log).not.toHaveBeenCalled()
    }
  })

  it('a run already granted under its key keeps it at the cap (a rebuilt spec never changes model)', async () => {
    const d = deps(STRONG_DAILY_CAP, { granted: true })
    expect(await gateSettingModel(supabase, 'helpers', 'claude-opus-5-5', ARGS, d)).toEqual({ ok: true, strong: true })
    expect(d.count).not.toHaveBeenCalled()
  })

  it('the kill switch and an unpaid plan refuse it as the plan, before anything is read', async () => {
    const off = deps(0, { env: { AUTO_MODEL_ESCALATION: 'off' } })
    expect(await gateSettingModel(supabase, 'helpers', 'claude-opus-5-5', ARGS, off)).toEqual({ ok: false, reason: 'plan' })
    const unpaid = deps(0)
    expect(await gateSettingModel(supabase, 'helpers', 'claude-opus-5-5', { ...ARGS, isPaidPlan: false }, unpaid)).toEqual({ ok: false, reason: 'plan' })
    expect(off.alreadyGranted).not.toHaveBeenCalled()
    expect(unpaid.count).not.toHaveBeenCalled()
  })

  it('a cheaper model asks nothing and always runs, even at the cap or with the switch off', async () => {
    const d = deps(STRONG_DAILY_CAP, { env: { AUTO_MODEL_ESCALATION: 'off' } })
    expect(await gateSettingModel(supabase, 'helpers', 'gpt-5.6-luna', ARGS, d)).toEqual({ ok: true, strong: false })
    expect(d.count).not.toHaveBeenCalled()
    expect(d.log).not.toHaveBeenCalled()
  })
})
