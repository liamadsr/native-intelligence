/**
 * The resolver (docs/plans/models-and-jobs.md §2): no row is today's model;
 * a row applies when the catalog allows it; a premium pick needs a paid plan
 * (as agentModelForTurn); a free account runs its ChatGPT plan's fixed
 * models; a workspace's job and a locked row ignore a row. And the reading
 * side: one query for several jobs, a failed read runs Auto.
 */
import { describe, expect, it, vi } from 'vitest'
import { MAIN_MODEL, STRONG_MODEL } from '@/lib/ai/models'
import { PLAN_HELPER_MODEL, PLAN_MAIN_MODEL } from '@/lib/chatgpt/plan-models'
import { JOB_CATALOG, JOB_KEYS, defaultJobRule, jobDefinition, type JobKey } from '../catalog'
import { checkJobSetting, resolveJob, resolveJobFromSetting, resolveJobs } from '../resolve'
import { planContextFromUsage, type JobSetting } from '../store'
import { fakeState, fakeSupabase, row } from './fake-supabase'

const PAID = { premiumAllowed: true, chatgptPlan: false }
const UNPAID = { premiumAllowed: false, chatgptPlan: false }
const FREE = { premiumAllowed: false, chatgptPlan: true }

const setting = (jobKey: JobKey, fields: Partial<JobSetting> = {}): JobSetting => ({
  jobKey,
  engine: 'ours',
  model: null,
  effort: null,
  deviceId: null,
  ifUnavailable: null,
  waitMinutes: null,
  waitThen: null,
  updatedAt: '2026-12-01T10:00:00.000Z',
  ...fields,
})

describe('resolveJobFromSetting', () => {
  it('no row: every job runs its catalog default (today\'s model), on Auto', () => {
    for (const job of JOB_CATALOG) {
      for (const plan of [PAID, UNPAID]) {
        const r = resolveJobFromSetting(job.key, null, plan)
        expect(r, job.key).toMatchObject({
          jobKey: job.key,
          engine: job.default.engine,
          model: job.default.model,
          effort: job.default.effort ?? null,
          place: job.default.engine === 'chatgpt_plan' ? 'server' : job.place,
          deviceId: null,
          source: 'auto',
          settingIgnored: null,
          autoRule: job.autoRule ?? null,
        })
        expect(r.rule).toEqual(defaultJobRule(job))
      }
    }
    expect(resolveJobFromSetting('main_scheduled', null, PAID).model).toBe(MAIN_MODEL)
    expect(resolveJobFromSetting('cloud_coding', null, UNPAID)).toMatchObject({ model: STRONG_MODEL, place: 'sandbox', payer: 'credits' })
  })

  it('a row applies: its model, its effort, on our models, billed to credits', () => {
    expect(resolveJobFromSetting('main_messages', setting('main_messages', { model: 'claude-opus-5-5' }), PAID)).toMatchObject({
      engine: 'ours',
      model: 'claude-opus-5-5',
      source: 'setting',
      settingIgnored: null,
      payer: 'credits',
      place: 'server',
      autoRule: null,
    })
    expect(resolveJobFromSetting('helpers', setting('helpers', { model: 'gpt-5.6-luna', effort: 'light' }), UNPAID)).toMatchObject({
      model: 'gpt-5.6-luna',
      effort: 'light',
      source: 'setting',
    })
  })

  it('a row with no model is the job\'s default model, and its default effort', () => {
    expect(resolveJobFromSetting('dreamer', setting('dreamer'), PAID)).toMatchObject({
      model: jobDefinition('dreamer').default.model,
      effort: 'standard',
      source: 'setting',
    })
  })

  it('the main agent\'s pick covers its messages only: scheduled turns stay on Auto', () => {
    const settings = [setting('main_messages', { model: 'claude-sonnet-5-5' })]
    const pick = (key: JobKey) => resolveJobFromSetting(key, settings.find((s) => s.jobKey === key) ?? null, PAID)
    expect(pick('main_messages').model).toBe('claude-sonnet-5-5')
    expect(pick('main_scheduled')).toMatchObject({ model: MAIN_MODEL, source: 'auto' })
  })

  it('a premium pick on an unpaid plan (or with the Strong kill switch on) runs Auto, saying why', () => {
    for (const model of ['claude-opus-5-5', 'claude-sonnet-5-5', 'gpt-5.6-terra']) {
      expect(resolveJobFromSetting('main_messages', setting('main_messages', { model }), UNPAID), model).toMatchObject({
        model: MAIN_MODEL,
        source: 'auto',
        settingIgnored: 'plan',
      })
    }
    // Not premium: it applies on any plan.
    expect(resolveJobFromSetting('main_messages', setting('main_messages', { model: 'gpt-5.6-luna' }), UNPAID)).toMatchObject({ model: 'gpt-5.6-luna', source: 'setting' })
    // The kill switch: a paid plan with AUTO_MODEL_ESCALATION=off.
    const killed = planContextFromUsage({ is_paid_plan: true, reason: 'within_limits' }, { AUTO_MODEL_ESCALATION: 'off' })
    expect(killed).toEqual(UNPAID)
    expect(resolveJobFromSetting('drafts', setting('drafts', { model: 'claude-opus-5-5' }), killed)).toMatchObject({ settingIgnored: 'plan', model: jobDefinition('drafts').default.model })
  })

  it('a pick equal to the job\'s default is never gated (Auto runs it anyway)', () => {
    expect(resolveJobFromSetting('cloud_coding', setting('cloud_coding', { model: STRONG_MODEL }), UNPAID)).toMatchObject({ model: STRONG_MODEL, source: 'setting' })
    expect(resolveJobFromSetting('cloud_coding', setting('cloud_coding', { model: 'claude-opus-5-5' }), UNPAID)).toMatchObject({ model: STRONG_MODEL, settingIgnored: 'plan' })
  })

  it('a free account runs its ChatGPT plan\'s fixed models, whatever it saved', () => {
    expect(resolveJobFromSetting('main_messages', setting('main_messages', { model: 'claude-opus-5-5' }), FREE)).toMatchObject({
      engine: 'chatgpt_plan',
      model: PLAN_MAIN_MODEL,
      payer: 'chatgpt_plan',
      place: 'server',
      source: 'auto',
      settingIgnored: 'chatgpt_plan',
    })
    expect(resolveJobFromSetting('main_scheduled', null, FREE)).toMatchObject({ engine: 'chatgpt_plan', model: PLAN_MAIN_MODEL, settingIgnored: null })
    expect(resolveJobFromSetting('drafts', null, FREE)).toMatchObject({ engine: 'chatgpt_plan', model: PLAN_HELPER_MODEL })
    expect(resolveJobFromSetting('helpers', null, FREE)).toMatchObject({ model: PLAN_HELPER_MODEL, autoRule: null })
    expect(resolveJobFromSetting('document_reading', null, FREE)).toMatchObject({ model: PLAN_MAIN_MODEL })
    // Coding never runs on the plan: its default stands (its caller refuses it, as today).
    expect(resolveJobFromSetting('cloud_coding', null, FREE)).toMatchObject({ engine: 'ours', model: STRONG_MODEL })
  })

  it('a model the job doesn\'t allow, an effort it doesn\'t offer, or an engine not offered yet: Auto', () => {
    expect(resolveJobFromSetting('meetings', setting('meetings', { model: 'claude-opus-5-5' }), PAID)).toMatchObject({
      source: 'auto',
      settingIgnored: 'model_not_allowed',
      model: jobDefinition('meetings').default.model,
    })
    expect(resolveJobFromSetting('main_messages', setting('main_messages', { model: 'made-up-model' }), PAID).settingIgnored).toBe('model_not_allowed')
    // An effort the model can't run drops the effort alone: the saved model still runs, as the page shows it.
    expect(checkJobSetting(jobDefinition('meetings'), setting('meetings', { effort: 'standard' }))).toBe('effort_not_allowed')
    expect(resolveJobFromSetting('dreamer', setting('dreamer', { effort: 'xhigh' }), PAID)).toMatchObject({
      settingIgnored: null,
      model: jobDefinition('dreamer').default.model,
      effort: jobDefinition('dreamer').default.effort ?? null,
    })
    // A computer's model runs only the jobs wired for it: not quick asks or skills (meetings take one since the conversation jobs).
    expect(resolveJobFromSetting('skills', setting('skills', { engine: 'local', deviceId: '00000000-0000-4000-8000-000000000001' }), PAID)).toMatchObject({
      engine: 'ours',
      settingIgnored: 'engine_not_allowed',
    })
    expect(resolveJobFromSetting('meetings', setting('meetings', { engine: 'local', deviceId: '00000000-0000-4000-8000-000000000001' }), PAID)).toMatchObject({
      engine: 'local',
      settingIgnored: null,
    })
    // Claude Code never runs meetings.
    expect(resolveJobFromSetting('meetings', setting('meetings', { engine: 'claude_code', deviceId: '00000000-0000-4000-8000-000000000001' }), PAID)).toMatchObject({
      engine: 'ours',
      settingIgnored: 'engine_not_allowed',
    })
    expect(resolveJobFromSetting('dreamer', setting('dreamer', { engine: 'local', deviceId: '00000000-0000-4000-8000-000000000001' }), PAID)).toMatchObject({
      engine: 'local',
      place: 'device',
      deviceId: '00000000-0000-4000-8000-000000000001',
      payer: 'local',
      effort: null,
      settingIgnored: null,
    })
    expect(resolveJobFromSetting('main_messages', setting('main_messages', { engine: 'chatgpt_plan' }), PAID).settingIgnored).toBe('engine_not_allowed')
  })

  it('one per job: a local model by name; the job’s default stays what a fallback runs', () => {
    const mac = '00000000-0000-4000-8000-000000000001'
    const dreamer = jobDefinition('dreamer')
    const out = resolveJobFromSetting('dreamer', setting('dreamer', { engine: 'local', deviceId: mac, model: 'qwen3:1.7b' }), PAID)
    expect(out).toMatchObject({ engine: 'local', deviceId: mac, localModel: 'qwen3:1.7b', model: dreamer.default.model, settingIgnored: null })
    expect(resolveJobFromSetting('dreamer', setting('dreamer', { engine: 'local', deviceId: mac }), PAID).localModel).toBeNull()
    expect(resolveJobFromSetting('drafts', setting('drafts', { model: MAIN_MODEL }), PAID).localModel).toBeUndefined()
    for (const bad of ['has space', 'x'.repeat(201), '']) {
      expect(checkJobSetting(dreamer, setting('dreamer', { engine: 'local', deviceId: mac, model: bad || 'a\u0001' })), bad).toBe('model_not_allowed')
    }
  })

  it('phase 2: a job set to the person\'s ChatGPT plan runs its plan model while a plan is connected, else Auto', () => {
    const CONNECTED = { ...PAID, planConnected: true }
    expect(resolveJobFromSetting('drafts', setting('drafts', { engine: 'chatgpt_plan' }), CONNECTED)).toMatchObject({
      engine: 'chatgpt_plan',
      model: PLAN_HELPER_MODEL,
      payer: 'chatgpt_plan',
      place: 'server',
      source: 'setting',
      settingIgnored: null,
    })
    for (const plan of [PAID, { ...PAID, planConnected: false }]) {
      expect(resolveJobFromSetting('drafts', setting('drafts', { engine: 'chatgpt_plan' }), plan)).toMatchObject({
        engine: 'ours',
        source: 'auto',
        settingIgnored: 'plan_not_connected',
      })
    }
    // The plan runs its own model: a model or an effort with it is no setting that runs.
    expect(checkJobSetting(jobDefinition('drafts'), setting('drafts', { engine: 'chatgpt_plan', model: MAIN_MODEL }))).toBe('model_not_allowed')
    expect(checkJobSetting(jobDefinition('drafts'), setting('drafts', { engine: 'chatgpt_plan', effort: 'high' }))).toBe('effort_not_allowed')
    // Not wired end to end (the main agent, coding): refused whatever the connection.
    expect(resolveJobFromSetting('main_messages', setting('main_messages', { engine: 'chatgpt_plan' }), CONNECTED).settingIgnored).toBe('engine_not_allowed')
    expect(resolveJobFromSetting('cloud_coding', setting('cloud_coding', { engine: 'chatgpt_plan' }), CONNECTED).settingIgnored).toBe('engine_not_allowed')
  })

  it('reads the connection only when a row names the plan', async () => {
    const USER = '00000000-0000-4000-8000-0000000000ab'
    const tables: string[] = []
    const connection = (data: unknown) =>
      ({
        from: (t: string) => {
          tables.push(t)
          return { select: () => ({ eq: () => ({ maybeSingle: async () => ({ data, error: null }) }) }) }
        },
      }) as unknown as Parameters<typeof resolveJobs>[1]['supabase']
    const supabase = connection({ plan_enabled: true, status: 'active' })
    const out = await resolveJobs(['drafts'], { userId: USER, supabase, settings: [setting('drafts', { engine: 'chatgpt_plan' })], plan: PAID })
    expect(tables).toEqual(['chatgpt_connection'])
    const revoked = await resolveJobs(['drafts'], { userId: USER, supabase: connection({ plan_enabled: true, status: 'revoked' }), settings: [setting('drafts', { engine: 'chatgpt_plan' })], plan: PAID })
    expect(revoked.drafts.settingIgnored).toBe('plan_not_connected')
    tables.length = 0
    await resolveJobs(['drafts'], { userId: USER, supabase, settings: [setting('drafts')], plan: PAID })
    expect(tables).toEqual([])
    expect(out.drafts).toMatchObject({ engine: 'chatgpt_plan', model: PLAN_HELPER_MODEL })
  })

  it('a workspace\'s job and a locked row ignore a row', () => {
    expect(resolveJobFromSetting('knowledge', setting('knowledge', { model: 'claude-haiku-5-5' }), PAID)).toMatchObject({
      model: jobDefinition('knowledge').default.model,
      source: 'auto',
      settingIgnored: 'workspace_owned',
    })
    expect(resolveJobFromSetting('phone_calls', setting('phone_calls', { model: MAIN_MODEL }), PAID).settingIgnored).toBe('locked')
    // The device ask and a guest's turn read no setting: the row is locked, not a picker that changes nothing.
    expect(resolveJobFromSetting('quick_asks', setting('quick_asks', { model: jobDefinition('quick_asks').models[0] }), PAID)).toMatchObject({
      settingIgnored: 'locked',
      source: 'auto',
      model: jobDefinition('quick_asks').default.model,
    })
    expect(resolveJobFromSetting('computer_coding', setting('computer_coding'), PAID)).toMatchObject({ settingIgnored: 'locked', place: 'device', autoRule: 'environment' })
  })
})

describe('resolveJobs / resolveJob (reading the rows)', () => {
  const USER = '00000000-0000-4000-8000-0000000000aa'

  it('reads the person\'s rows in ONE query, only for jobs a setting can apply to; the main agent\'s pick from the account', async () => {
    const state = fakeState()
    state.rows.push(
      row(USER, 'drafts', { model: 'claude-haiku-5-5' }),
      // A row on our models for the main agent counts for nothing: the account's pick decides.
      row(USER, 'main_messages', { model: 'claude-opus-5-5' }),
      row('someone-else', 'memory', { model: 'gpt-5.6-luna' }),
    )
    state.metadata[USER] = { agent_model: 'gpt-5.6-terra' }
    const out = await resolveJobs(['drafts', 'main_messages', 'memory', 'knowledge'], { userId: USER, supabase: fakeSupabase(state), plan: PAID })
    expect(out.drafts).toMatchObject({ model: 'claude-haiku-5-5', source: 'setting' })
    expect(out.main_messages).toMatchObject({ model: 'gpt-5.6-terra', source: 'setting' })
    expect(out.memory.source).toBe('auto')
    expect(out.knowledge.source).toBe('auto')
    expect(state.queries).toHaveLength(1)
    expect(state.queries[0].filters).toEqual([
      ['user_id', USER],
      ['job_key', ['drafts', 'main_messages', 'memory']],
    ])
  })

  it('the main agent\'s own messages: a row on another engine is the setting, else the account\'s pick', async () => {
    const DEVICE = '00000000-0000-4000-8000-000000000001'
    const state = fakeState()
    state.rows.push(row(USER, 'main_messages', { engine: 'local', device_id: DEVICE, if_unavailable: 'fallback' }))
    state.metadata[USER] = { agent_model: 'gpt-5.6-terra' }
    const out = await resolveJob('main_messages', { userId: USER, supabase: fakeSupabase(state), plan: PAID })
    expect(out).toMatchObject({ engine: 'local', deviceId: DEVICE, source: 'setting', rule: { ifUnavailable: 'fallback' }, ruleSource: 'setting' })
    // Its row gone: the pick again.
    state.rows.length = 0
    expect(await resolveJob('main_messages', { userId: USER, supabase: fakeSupabase(state), plan: PAID })).toMatchObject({ engine: 'ours', model: 'gpt-5.6-terra' })
  })

  it('no table yet: the main agent\'s pick still applies (it lives on the account)', async () => {
    const state = fakeState()
    state.tableError = { code: 'PGRST205', message: 'no table' }
    state.metadata[USER] = { agent_model: 'gpt-5.6-terra' }
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const out = await resolveJobs(['drafts', 'main_messages'], { userId: USER, supabase: fakeSupabase(state), plan: PAID })
    warn.mockRestore()
    expect(out.main_messages).toMatchObject({ model: 'gpt-5.6-terra', source: 'setting' })
    expect(out.drafts.source).toBe('auto')
  })

  it('takes the plan from the usage row the caller already has, or reads it', async () => {
    const state = fakeState()
    state.metadata[USER] = { agent_model: 'claude-opus-5-5' }
    const supabase = fakeSupabase(state)
    expect((await resolveJob('main_messages', { userId: USER, supabase, usageRow: { is_paid_plan: false, reason: 'within_limits' } })).settingIgnored).toBe('plan')
    expect((await resolveJob('main_messages', { userId: USER, supabase, usageRow: { reason: 'chatgpt_plan' } })).model).toBe(PLAN_MAIN_MODEL)
    state.usageRow = { reason: 'within_limits', is_paid_plan: true }
    expect((await resolveJob('main_messages', { userId: USER, supabase })).model).toBe('claude-opus-5-5')
    // A failed plan check: no premium, not the plan.
    state.rpcError = { message: 'down' }
    expect((await resolveJob('main_messages', { userId: USER, supabase })).settingIgnored).toBe('plan')
  })

  it('a failed read, or no table yet, runs Auto', async () => {
    for (const error of [{ code: 'PGRST205', message: 'no table' }, { code: 'XX000', message: 'boom' }]) {
      const state = fakeState()
      state.rows.push(row(USER, 'drafts', { model: 'claude-haiku-5-5' }))
      state.tableError = error
      const r = await resolveJob('drafts', { userId: USER, supabase: fakeSupabase(state), plan: PAID })
      expect(r, error.code).toMatchObject({ source: 'auto', model: jobDefinition('drafts').default.model })
    }
  })

  it('no person: every job on Auto, nothing read; settings passed in: nothing read', async () => {
    const state = fakeState()
    const out = await resolveJobs([...JOB_KEYS], { userId: null, supabase: fakeSupabase(state) })
    for (const key of JOB_KEYS) expect(out[key].source).toBe('auto')
    const given = await resolveJob('drafts', {
      userId: USER,
      supabase: fakeSupabase(state),
      plan: PAID,
      settings: [setting('drafts', { model: 'gpt-5.6-luna' })],
    })
    expect(given.model).toBe('gpt-5.6-luna')
    expect(state.queries).toHaveLength(0)
  })
})
