/**
 * The one decision for a job whose computer isn't available (offline.ts), the
 * rule's place in the catalog, the resolver and the page's row, and the PUT
 * body that saves a rule on its own.
 */
import { describe, expect, it } from 'vitest'
import { JOB_CATALOG, defaultJobRule, isJobRuleConfigurable, jobDefinition, jobRunsOnComputer, jobWaitChoices, type JobDefinition, type JobRule } from '../catalog'
import { decideUnavailable, defaultRuleWords, effectiveJobRule, ruleWords, waitWords, type JobOrigin, type UnavailableReason } from '../offline'
import { isRuleOnlySetting, resolveJobFromSetting } from '../resolve'
import type { JobSetting } from '../store'
import { buildJobView, parseJobSettingBody } from '../view'

const PAID = { premiumAllowed: true, chatgptPlan: false }
const CTX = { plan: 'paid' as const, planContext: PAID }

const rule = (ifUnavailable: JobRule['ifUnavailable'], waitMinutes: number | null = null, waitThen: JobRule['waitThen'] = null): JobRule => ({ ifUnavailable, waitMinutes, waitThen })

function ruleOnly(jobKey: JobSetting['jobKey'], r: JobRule): JobSetting {
  return { jobKey, engine: 'ours', model: null, effort: null, deviceId: null, ifUnavailable: r.ifUnavailable, waitMinutes: r.waitMinutes, waitThen: r.waitThen, updatedAt: '2026-12-01T10:00:00.000Z' }
}

const ORIGINS: JobOrigin[] = ['person', 'action', 'loop']
const REASONS: UnavailableReason[] = ['offline', 'full', 'folder_busy']

describe('today’s three rules, unchanged when nothing is saved', () => {
  it('a person’s start waits 6 hours, then expires', () => {
    expect(decideUnavailable({ job: 'computer_coding', origin: 'person', reason: 'offline', saved: null })).toEqual({
      kind: 'wait',
      waitMinutes: 360,
      then: 'skip',
      needsYes: true,
      source: 'default',
    })
  })

  it('an action’s Start is refused and a loop’s step skipped while the computer is offline', () => {
    expect(decideUnavailable({ job: 'computer_coding', origin: 'action', reason: 'offline', saved: null })).toEqual({ kind: 'skip', source: 'default' })
    expect(decideUnavailable({ job: 'computer_coding', origin: 'loop', reason: 'offline', saved: null })).toEqual({ kind: 'skip', source: 'default' })
  })

  it('a full computer or a busy folder refuses or skips every start', () => {
    for (const origin of ORIGINS) {
      for (const reason of ['full', 'folder_busy'] as const) {
        expect(decideUnavailable({ job: 'computer_coding', origin, reason, saved: null })).toEqual({ kind: 'skip', source: 'default' })
      }
    }
  })
})

describe('a saved rule', () => {
  it('applies to every start of the job, from anywhere', () => {
    const saved = rule('wait', 60, 'fallback')
    for (const origin of ORIGINS) {
      expect(decideUnavailable({ job: 'computer_coding', origin, reason: 'offline', saved })).toEqual({ kind: 'wait', waitMinutes: 60, then: 'fallback', needsYes: true, source: 'setting' })
    }
    expect(decideUnavailable({ job: 'computer_coding', origin: 'action', reason: 'offline', saved: rule('skip') })).toEqual({ kind: 'skip', source: 'setting' })
  })

  it('a coding fall back is only ever offered: it needs the person’s yes', () => {
    expect(decideUnavailable({ job: 'computer_coding', origin: 'loop', reason: 'offline', saved: rule('fallback') })).toEqual({ kind: 'fallback', needsYes: true, source: 'setting' })
  })

  it('nothing waits on a full computer or a busy folder: the wait’s `then` applies at once', () => {
    expect(decideUnavailable({ job: 'computer_coding', origin: 'person', reason: 'full', saved: rule('wait', 15, 'fallback') })).toEqual({ kind: 'fallback', needsYes: true, source: 'setting' })
    expect(decideUnavailable({ job: 'computer_coding', origin: 'person', reason: 'folder_busy', saved: rule('wait', 15, 'skip') })).toEqual({ kind: 'skip', source: 'setting' })
  })

  it('an incomplete one is ignored (the default applies)', () => {
    expect(effectiveJobRule(jobDefinition('computer_coding'), 'person', rule('wait', null, 'skip'))).toEqual({ rule: defaultJobRule(jobDefinition('computer_coding')), source: 'default' })
  })
})

describe('the urgency defaults (any job on a computer, phases 4 and 5)', () => {
  const at = (urgency: JobDefinition['urgency']): JobDefinition => ({ ...jobDefinition('drafts'), urgency, rule: undefined, originRules: undefined, fallbackNeedsYes: undefined })

  it('now falls back at once; soon waits 15 minutes then falls back; whenever waits 4 hours then skips', () => {
    expect(decideUnavailable({ job: at('now'), origin: 'person', reason: 'offline', saved: null })).toEqual({ kind: 'fallback', needsYes: false, source: 'default' })
    expect(decideUnavailable({ job: at('soon'), origin: 'loop', reason: 'offline', saved: null })).toEqual({ kind: 'wait', waitMinutes: 15, then: 'fallback', needsYes: false, source: 'default' })
    expect(decideUnavailable({ job: at('whenever'), origin: 'action', reason: 'offline', saved: null })).toEqual({ kind: 'wait', waitMinutes: 240, then: 'skip', needsYes: false, source: 'default' })
  })

  it('every outcome is one of three, for every job, origin and reason', () => {
    for (const job of JOB_CATALOG) {
      for (const origin of ORIGINS) {
        for (const reason of REASONS) {
          const d = decideUnavailable({ job, origin, reason, saved: null })
          expect(['wait', 'fallback', 'skip']).toContain(d.kind)
          if (d.kind === 'wait') expect(reason).toBe('offline')
        }
      }
    }
  })
})

describe('words', () => {
  it('says waits and rules plainly', () => {
    expect([15, 60, 240, 360, 1440].map(waitWords)).toEqual(['15 minutes', '1 hour', '4 hours', '6 hours', '1 day'])
    expect(ruleWords(rule('wait', 60, 'fallback'))).toBe('Wait up to 1 hour for it, then use our models.')
    expect(ruleWords(rule('wait', 60, 'fallback'), true)).toBe('Wait up to 1 hour for it, then offer to run it in the cloud instead.')
    expect(ruleWords(rule('skip'))).toBe('Skip this run.')
    expect(defaultRuleWords(jobDefinition('computer_coding'))).toBe(
      'When you start it: wait up to 6 hours for it, then skip this run. From an action or a loop: skip this run.',
    )
  })

  it('never says Mac', () => {
    for (const job of JOB_CATALOG) expect(defaultRuleWords(job)).not.toMatch(/\bMac\b/)
  })
})

describe('the rule in the catalog, the resolver and the row', () => {
  const coding = jobDefinition('computer_coding')

  it('only coding on a computer runs on one today, and its rule is the person’s to set though its row is locked', () => {
    expect(JOB_CATALOG.filter((j) => jobRunsOnComputer(j)).map((j) => j.key)).toEqual(['computer_coding'])
    // Phase 4: the server jobs a computer's model can run take a rule too (it applies when set to one); the conversation jobs since.
    expect(JOB_CATALOG.filter(isJobRuleConfigurable).map((j) => j.key).sort()).toEqual(['briefings', 'computer_coding', 'drafts', 'dreamer', 'helpers', 'main_messages', 'main_scheduled', 'meetings', 'memory', 'recording_notes'])
    expect(jobWaitChoices(coding)).toEqual([15, 60, 240, 360, 1440])
  })

  it('a saved rule on the locked row is used, and nothing else of the row changes', () => {
    const setting = ruleOnly('computer_coding', rule('wait', 60, 'skip'))
    expect(isRuleOnlySetting(setting)).toBe(true)
    const r = resolveJobFromSetting('computer_coding', setting, PAID)
    expect(r).toMatchObject({ source: 'auto', settingIgnored: null, rule: rule('wait', 60, 'skip'), ruleSource: 'setting', autoRule: 'environment' })
    // Nothing saved: today's.
    expect(resolveJobFromSetting('computer_coding', null, PAID)).toMatchObject({ rule: rule('wait', 360, 'skip'), ruleSource: 'default' })
  })

  it('the row shows the rule only for a job on a computer, and Reset only when it differs', () => {
    const none = buildJobView(coding, null, CTX)
    expect(none.unavailableRule).toMatchObject({ source: 'default', current: rule('wait', 360, 'skip'), default: rule('wait', 360, 'skip'), fallbackNeedsYes: true, editable: true })
    expect(none.changed).toBe(false)
    const set = buildJobView(coding, { stored: 'table', setting: ruleOnly('computer_coding', rule('skip')) }, CTX)
    expect(set.unavailableRule).toMatchObject({ source: 'setting', current: rule('skip') })
    expect(set.changed).toBe(true)
    const same = buildJobView(coding, { stored: 'table', setting: ruleOnly('computer_coding', rule('wait', 360, 'skip')) }, CTX)
    expect(same.changed).toBe(false)
    // Nothing to show elsewhere.
    expect(buildJobView(jobDefinition('drafts'), null, CTX).unavailableRule).toBeNull()
  })

  it('a PUT may save the rule alone on coding on a computer, with a wait it offers', () => {
    expect(parseJobSettingBody(coding, { ifUnavailable: 'wait', waitMinutes: 60, waitThen: 'fallback' }, 'paid')).toEqual({
      ok: true,
      setting: { jobKey: 'computer_coding', engine: 'ours', model: null, effort: null, deviceId: null, ifUnavailable: 'wait', waitMinutes: 60, waitThen: 'fallback' },
    })
    expect(parseJobSettingBody(coding, { ifUnavailable: 'skip' }, 'unpaid')).toMatchObject({ ok: true })
    expect(parseJobSettingBody(coding, { ifUnavailable: 'wait', waitMinutes: 45, waitThen: 'skip' }, 'paid')).toMatchObject({ ok: false, status: 400, code: 'BAD_REQUEST' })
    // Its model is still the computer's: refused as before.
    expect(parseJobSettingBody(coding, { model: 'claude-opus-5-5' }, 'paid')).toMatchObject({ ok: false, code: 'JOB_LOCKED' })
    expect(parseJobSettingBody(coding, { model: 'claude-opus-5-5', ifUnavailable: 'skip' }, 'paid')).toMatchObject({ ok: false })
    // A job on our servers has no rule to save.
    expect(parseJobSettingBody(jobDefinition('drafts'), { ifUnavailable: 'skip' }, 'paid')).toMatchObject({ ok: false, code: 'BAD_REQUEST' })
  })
})
