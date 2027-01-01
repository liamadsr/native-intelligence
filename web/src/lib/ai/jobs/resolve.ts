/**
 * The one resolver (docs/plans/models-and-jobs.md §2): what a job runs on for
 * a person, from the catalog, their plan and their setting.
 *
 * In order:
 *   1. A free account on its own ChatGPT plan runs the plan's fixed model for
 *      the job (catalog `chatgptPlan`), whatever it saved: a saved pick waits
 *      until it is on one of our plans, as the main agent's pick does today.
 *      A job that never runs on the plan (coding) keeps its default here; its
 *      caller refuses it, as today.
 *   2. No setting, or a job no person's setting applies to (a workspace's
 *      job, a locked row): Auto, the catalog default, which is the model the
 *      job ran on before the catalog.
 *   3. The setting, checked against the catalog: an engine this phase offers
 *      (ENABLED_ENGINES) that the job takes, a model it allows, an effort it
 *      offers, a computer when the engine is on one. Anything else is ignored
 *      and the job runs Auto (`settingIgnored` says why).
 *   4. The plan gate for premium models, as today (agentModelForTurn): a pick
 *      of a premium model runs only on a paid plan with the Strong kill switch
 *      off; otherwise Auto. A pick equal to the job's default is never gated
 *      (Auto runs it anyway).
 *
 * resolveJobFromSetting is pure (the setting and the plan passed in), for
 * tests and for callers that batch. resolveJob / resolveJobs read the
 * setting rows (one query) and, unless given, the plan.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import {
  defaultJobRule,
  isComputerEngine,
  isOwnAgentEngine,
  OWN_AGENT_WORKER,
  isJobConfigurable,
  isJobRuleConfigurable,
  jobRunsOnComputer,
  isPremiumModel,
  jobModelEfforts,
  jobDefinition,
  jobPlanModel,
  selectableEngines,
  type JobAutoRule,
  type JobDefinition,
  type JobEngine,
  type JobKey,
  type JobPayer,
  type JobPlace,
  type JobRule,
} from './catalog'
import {
  planConnectionReady,
  planContextFromUsage,
  readJobSettings,
  readUsagePlanRow,
  type JobPlanContext,
  type JobSetting,
  type UsagePlanRow,
} from './store'
import { ownAgentChoiceProblem } from './own-agent'
import { readSavedAgentModel } from '../agent-model-store'
import { accountPickSetting, mainMessagesSetting } from './conversation-setting'

/** Why a person's setting did not apply. */
export type JobSettingIgnored =
  /** The row is locked (its reason is in the catalog). */
  | 'locked'
  /** It runs for a workspace, not for one person. */
  | 'workspace_owned'
  /** A free account: the ChatGPT plan's fixed model runs. */
  | 'chatgpt_plan'
  /** An engine this job doesn't take, or one not offered yet. */
  | 'engine_not_allowed'
  /** A computer engine with no computer named. */
  | 'device_required'
  /** A model the job doesn't allow. */
  | 'model_not_allowed'
  /** An effort the job doesn't offer. */
  | 'effort_not_allowed'
  /** A premium model on an unpaid plan, or while the Strong kill switch is on. */
  | 'plan'
  /**
   * A Strong (or dearer) model, refused by the daily Strong cap for this run
   * (STRONG_DAILY_CAP, or a count that couldn't be read): the run took what
   * it runs with no setting. Never set by the resolver itself (it reads no
   * count): set by the caller that asked the cap (./strong-gate.ts).
   */
  | 'daily_cap'
  /** The person's own ChatGPT plan, chosen for the job, and no plan connected to run it (phase 2). */
  | 'plan_not_connected'

export interface ResolvedJob {
  jobKey: JobKey
  engine: JobEngine
  /** The bare model id: an app id (CHAT_MODELS) on our models, a plan model on the ChatGPT plan. */
  model: string
  /** The level it runs at, or null where the job has none. */
  effort: string | null
  place: JobPlace
  /** The computer, for a computer engine. */
  deviceId: string | null
  /** Who pays: 'credits' on our models (the usage ledger tells our own key apart per call). */
  payer: JobPayer
  /** What happens when the engine can't be reached. */
  rule: JobRule
  /** 'setting' when the person saved the rule (offline.ts); 'default' when it is the job's own. */
  ruleSource: 'setting' | 'default'
  /** 'setting' when the person's row decided it; 'auto' otherwise. */
  source: 'setting' | 'auto'
  /** Set when a row existed but did not apply. */
  settingIgnored: JobSettingIgnored | null
  /** When Auto is a rule rather than one model (catalog `autoRule`), and Auto applied: the caller keeps that rule. */
  autoRule: JobAutoRule | null
  /**
   * Phase 5: on the person's own coding agent (engine claude_code), the
   * worker and the agent's own model and effort (null: its defaults).
   * `model` / `effort` above are then the job's default on our models: what
   * a fallback runs. Absent otherwise.
   */
  ownAgent?: { worker: string; model: string | null; effort: string | null }
  /**
   * On a computer's model (engine local), the model the person picked for
   * this job there ("Local models found for you, one per job"); null: the
   * model picked on the computer itself. `model` above stays the job's
   * default on our models: what a fallback runs. Absent on other engines.
   */
  localModel?: string | null
  /**
   * A free account (migration 746): this job runs on the person's own coding
   * agent or not at all. `rule` is already one that waits or skips; a caller
   * that would run our models without asking the rule must read this.
   */
  oursClosed?: true
}

/** A local model's name as a setting holds it (user's setting column: 1 to 200 characters, printable, no spaces). */
export const LOCAL_MODEL_NAME = /^[\x21-\x7e]{1,200}$/

const PAYER_BY_ENGINE: Record<JobEngine, JobPayer> = {
  ours: 'credits',
  chatgpt_plan: 'chatgpt_plan',
  claude_code: 'own_agent',
  codex: 'own_agent',
  copilot: 'own_agent',
  local: 'local',
}

function placeFor(job: JobDefinition, engine: JobEngine): JobPlace {
  if (isComputerEngine(engine)) return 'device'
  if (engine === 'chatgpt_plan') return 'server'
  return job.place
}

function auto(job: JobDefinition, ignored: JobSettingIgnored | null): ResolvedJob {
  return {
    jobKey: job.key,
    engine: job.default.engine,
    model: job.default.model,
    effort: job.default.effort ?? null,
    place: placeFor(job, job.default.engine),
    deviceId: null,
    payer: PAYER_BY_ENGINE[job.default.engine],
    rule: defaultJobRule(job),
    ruleSource: 'default',
    source: 'auto',
    settingIgnored: ignored,
    autoRule: job.autoRule ?? null,
  }
}

/**
 * Whether a setting may apply to the job, and why not. Pure. Used by the
 * resolver (an invalid row runs Auto) and by the save route (an invalid
 * setting is refused), so the two never disagree.
 */
export function checkJobSetting(
  job: JobDefinition,
  setting: Pick<JobSetting, 'engine' | 'model' | 'effort' | 'deviceId'>,
): JobSettingIgnored | null {
  if (job.owner === 'workspace') return 'workspace_owned'
  if (!isJobConfigurable(job)) return 'locked'
  if (!selectableEngines(job).includes(setting.engine)) return 'engine_not_allowed'
  if (isComputerEngine(setting.engine) && !setting.deviceId) return 'device_required'
  if (setting.engine === 'chatgpt_plan') {
    // The plan runs its own fixed model for the job: nothing else to pick.
    if (setting.model !== null && setting.model !== jobPlanModel(job)) return 'model_not_allowed'
    if (setting.effort !== null) return 'effort_not_allowed'
  }
  if (isOwnAgentEngine(setting.engine)) {
    // The agent's own models and efforts (its registry), or null for its defaults.
    const problem = ownAgentChoiceProblem(setting.engine, { model: setting.model, effort: setting.effort })
    if (problem === 'model') return 'model_not_allowed'
    if (problem === 'effort') return 'effort_not_allowed'
  }
  if (setting.engine === 'local') {
    // A model on that computer, by name (the computer checks it is one a
    // server it allowed lists, and runs it at its own settings), or null for
    // the model picked on the computer itself.
    if (setting.model !== null && !LOCAL_MODEL_NAME.test(setting.model)) return 'model_not_allowed'
    if (setting.effort !== null) return 'effort_not_allowed'
  }
  if (setting.engine === 'ours') {
    if (setting.model !== null && !job.models.includes(setting.model)) return 'model_not_allowed'
    // Per model: a job whose effort picks a roster entry offers only that model's levels.
    if (setting.effort !== null && !(jobModelEfforts(job, setting.model ?? job.default.model) as readonly string[]).includes(setting.effort)) return 'effort_not_allowed'
  }
  return null
}

/** Whether a model pick needs a paid plan for this job: premium, and not what Auto runs anyway. Pure. */
export function pickNeedsPaidPlan(job: JobDefinition, model: string | null): boolean {
  return model !== null && model !== job.default.model && isPremiumModel(model)
}

/**
 * What a job runs on, from the person's setting (null: none) and their plan.
 * Pure: no read, no clock (the kill switch is in `plan.premiumAllowed`).
 */
export function resolveJobFromSetting(jobKey: JobKey, setting: JobSetting | null, plan: JobPlanContext): ResolvedJob {
  const job = jobDefinition(jobKey)
  const resolved = resolveModel(job, setting, plan)
  // The rule when its computer isn't available belongs to the job, whatever
  // runs it (a locked row's agent and model belong to the computer): the
  // saved one, on a job that runs on a computer.
  const saved = savedRuleOf(job, setting)
  if (plan.freeAccount) return { ...resolved, rule: ruleWithoutOurs(saved ?? defaultJobRule(job)), ruleSource: 'setting', oursClosed: true }
  if (saved && jobRunsOnComputer(job, resolved.engine)) return { ...resolved, rule: saved, ruleSource: 'setting' }
  return { ...resolved, rule: defaultJobRule(job), ruleSource: 'default' }
}

/**
 * A rule for a person our models never run for: falling back becomes skipping,
 * and a wait ends in one. Said to be the person's own (`ruleSource` 'setting'),
 * so every place that applies a saved rule applies this one. Pure.
 */
export function ruleWithoutOurs(rule: JobRule): JobRule {
  if (rule.ifUnavailable === 'wait') return { ...rule, waitThen: 'skip' }
  return { ifUnavailable: 'skip', waitMinutes: null, waitThen: null }
}

/** A setting that carries only a rule (no engine, model, effort or computer of its own): what a locked computer job saves. Pure. */
export function isRuleOnlySetting(setting: Pick<JobSetting, 'engine' | 'model' | 'effort' | 'deviceId' | 'ifUnavailable'>): boolean {
  return setting.engine === 'ours' && setting.model === null && setting.effort === null && setting.deviceId === null && setting.ifUnavailable !== null
}

/** The rule a setting saved for the job, or null (none, or a job whose rule isn't set per person). Pure. */
export function savedRuleOf(job: JobDefinition, setting: JobSetting | null): JobRule | null {
  if (!setting?.ifUnavailable || !isJobRuleConfigurable(job)) return null
  if (setting.ifUnavailable === 'wait' && (!setting.waitMinutes || !setting.waitThen)) return null
  return { ifUnavailable: setting.ifUnavailable, waitMinutes: setting.waitMinutes, waitThen: setting.waitThen }
}

function resolveModel(job: JobDefinition, setting: JobSetting | null, plan: JobPlanContext): ResolvedJob {

  // 1. A free account: the plan's fixed model, whatever was saved.
  const planModel = plan.chatgptPlan ? jobPlanModel(job) : null
  if (planModel) {
    return {
      ...auto(job, setting ? 'chatgpt_plan' : null),
      engine: 'chatgpt_plan',
      model: planModel,
      place: 'server',
      payer: 'chatgpt_plan',
      // The plan's model is no rule of the job's: it is the plan's.
      autoRule: job.autoRule === 'plan_only' ? job.autoRule : null,
    }
  }

  // 2. No setting, or one that only sets the rule: Auto.
  if (!setting || (isRuleOnlySetting(setting) && !isJobConfigurable(job))) return auto(job, null)

  // 3. The setting, checked against the catalog. A saved effort the saved
  // model cannot run (the save route refuses one, so only a roster change
  // makes one) drops the effort and keeps the model: the page shows that
  // model with effort Auto, and the run must match what the page shows.
  const first = checkJobSetting(job, setting)
  if (first === 'effort_not_allowed') setting = { ...setting, effort: null }
  const invalid = first === 'effort_not_allowed' ? checkJobSetting(job, setting) : first
  if (invalid) return auto(job, invalid)

  // 4. The plan gate for premium models.
  if (setting.engine === 'ours' && pickNeedsPaidPlan(job, setting.model) && !plan.premiumAllowed) return auto(job, 'plan')

  // 5. The person's own ChatGPT plan, chosen for this job: its fixed model,
  // only while a plan is connected to run it (else Auto, on ours).
  if (setting.engine === 'chatgpt_plan') {
    const model = jobPlanModel(job)
    if (!model || plan.planConnected !== true) return auto(job, 'plan_not_connected')
    return {
      ...auto(job, null),
      engine: 'chatgpt_plan',
      model,
      effort: null,
      place: 'server',
      payer: 'chatgpt_plan',
      source: 'setting',
      autoRule: null,
    }
  }

  const engine = setting.engine
  const onComputer = isComputerEngine(engine)
  if (isOwnAgentEngine(engine)) {
    // The person's own agent runs the job's task with its own model; the
    // job's default on our models is what a fallback runs.
    return {
      ...auto(job, null),
      engine,
      place: 'device',
      deviceId: setting.deviceId,
      payer: PAYER_BY_ENGINE[engine],
      source: 'setting',
      autoRule: null,
      ownAgent: { worker: OWN_AGENT_WORKER[engine], model: setting.model, effort: setting.effort },
    }
  }
  return {
    jobKey: job.key,
    engine,
    // On a computer's model (`local`): the job's default stays the model it
    // falls back to; the computer runs the job's own (`localModel`) or its own.
    model: engine === 'local' ? job.default.model : setting.model ?? job.default.model,
    effort: engine === 'local' ? null : setting.effort ?? job.default.effort ?? null,
    place: placeFor(job, engine),
    deviceId: onComputer ? setting.deviceId : null,
    payer: PAYER_BY_ENGINE[engine],
    rule: defaultJobRule(job),
    ruleSource: 'default',
    source: 'setting',
    settingIgnored: null,
    autoRule: null,
    ...(engine === 'local' ? { localModel: setting.model } : {}),
  }
}

/** Every job of `keys`, resolved from settings already read (rows for other jobs are ignored). Pure. */
export function resolveJobsFromSettings<K extends JobKey>(keys: readonly K[], settings: readonly JobSetting[], plan: JobPlanContext): Record<K, ResolvedJob> {
  const byKey = new Map(settings.map((s) => [s.jobKey, s]))
  const out = {} as Record<K, ResolvedJob>
  for (const key of keys) out[key] = resolveJobFromSetting(key, byKey.get(key) ?? null, plan)
  return out
}

export interface ResolveJobContext {
  /** The person the job runs for; null for work with no person behind it (it runs Auto). */
  userId: string | null
  /** The workspace it runs in. Not read in phase 1 (settings are per person); kept for the ledger and phase 2. */
  workspaceId?: string | null
  /** The service client. Defaults to getServiceClient(). */
  supabase?: SupabaseClient
  /** The plan, when the caller already has it (a hot path has the usage row). */
  plan?: JobPlanContext
  /** Or the usage row it came from (check_ai_usage_limit with the ChatGPT opt-in). */
  usageRow?: UsagePlanRow | null
  /** Settings already read (skips the query). */
  settings?: readonly JobSetting[]
}

async function serviceClient(ctx: ResolveJobContext): Promise<SupabaseClient> {
  if (ctx.supabase) return ctx.supabase
  const { getServiceClient } = await import('@/lib/admin')
  return getServiceClient()
}

/**
 * Several jobs for one person: ONE settings query (and the plan check when the
 * caller passed no plan). A failed read runs every job on Auto, as a spec that
 * can't be built would, and says so in the logs.
 */
export async function resolveJobs<K extends JobKey>(keys: readonly K[], ctx: ResolveJobContext): Promise<Record<K, ResolvedJob>> {
  const userId = ctx.userId
  if (!userId) return resolveJobsFromSettings(keys, [], { premiumAllowed: false, chatgptPlan: false })

  // Only a person's own, configurable jobs read a setting; the plan matters to every job (the free tier).
  // The main agent's own messages also read the account's pick (./conversation-setting.ts decides between the two).
  const needRows = keys.filter((k) => isJobConfigurable(jobDefinition(k)) || isJobRuleConfigurable(jobDefinition(k)))
  const needMain = needRows.includes('main_messages' as K)
  const settingsLoad: Promise<readonly JobSetting[]> = ctx.settings
    ? Promise.resolve(ctx.settings)
    : needRows.length === 0
      ? Promise.resolve([])
      : serviceClient(ctx)
          .then(async (supabase) => {
            // The rows and the account are read apart: a failed row read (or
            // no table yet) leaves the main agent's pick standing.
            const [rows, pick] = await Promise.all([
              readJobSettings(supabase, userId, needRows).catch((err) => {
                console.warn('[ai-jobs] settings read failed, running Auto:', err instanceof Error ? err.message : String(err))
                return [] as JobSetting[]
              }),
              needMain ? accountPick(supabase, userId) : Promise.resolve(null),
            ])
            if (!needMain) return rows
            const main = mainMessagesSetting(rows.find((r) => r.jobKey === 'main_messages') ?? null, pick)
            return [...rows.filter((r) => r.jobKey !== 'main_messages'), ...(main ? [main.setting] : [])]
          })
          .catch((err) => {
            console.warn('[ai-jobs] settings read failed, running Auto:', err instanceof Error ? err.message : String(err))
            return []
          })
  const planLoad: Promise<JobPlanContext> = ctx.plan
    ? Promise.resolve(ctx.plan)
    : ctx.usageRow !== undefined
      ? Promise.resolve(planContextFromUsage(ctx.usageRow))
      : serviceClient(ctx)
          .then((supabase) => readUsagePlanRow(supabase, userId))
          .then((row) => planContextFromUsage(row))
          .catch((err) => {
            console.warn('[ai-jobs] plan check failed, no premium:', err instanceof Error ? err.message : String(err))
            return planContextFromUsage(null)
          })

  const [settings, plan] = await Promise.all([settingsLoad, planLoad])
  // A setting on the person's own ChatGPT plan runs only while one is connected: read it only then.
  if (plan.planConnected === undefined && settings.some((s) => s.engine === 'chatgpt_plan' && keys.includes(s.jobKey as K))) {
    const connected = await serviceClient(ctx)
      .then((supabase) => planConnectionReady(supabase, userId))
      .catch(() => false)
    return resolveJobsFromSettings(keys, settings, { ...plan, planConnected: connected })
  }
  return resolveJobsFromSettings(keys, settings, plan)
}

/** The main agent's pick on the account (null: none, or it couldn't be read). */
async function accountPick(supabase: SupabaseClient, userId: string): Promise<string | null> {
  return readSavedAgentModel(supabase, userId).catch(() => null)
}

export { accountPickSetting }

/** One job for one person (see resolveJobs). */
export async function resolveJob(jobKey: JobKey, ctx: ResolveJobContext): Promise<ResolvedJob> {
  const out = await resolveJobs([jobKey], ctx)
  return out[jobKey]
}
