/**
 * The rows /api/account/ai-jobs answers with (./api-types.ts), and the check
 * of a PUT's body. Pure: the routes read the settings and the plan, these
 * build the answer.
 */
import { jobModelProblem } from '@/lib/local-agent/local-models-view'
import { PLAN_MAIN_MODEL, planModelLabel } from '@/lib/chatgpt/plan-models'
import { AGENT_MODEL_OPTIONS } from '../agent-model'
import {
  COMPUTER_ENGINES,
  ENABLED_ENGINES,
  FIXED_SERVICES,
  IF_UNAVAILABLE,
  JOB_CATALOG,
  JOB_ENGINE_LABELS,
  JOB_GROUPS,
  JOB_GROUP_LABELS,
  WAIT_THEN,
  defaultJobRule,
  isComputerEngine,
  isOwnAgentEngine,
  isJobConfigurable,
  isJobRuleConfigurable,
  jobRunsOnComputer,
  jobWaitChoices,
  isJobEngine,
  isPremiumModel,
  jobModelDescription,
  jobModelEfforts,
  jobModelLabel,
  jobPlanModel,
  selectableEngines,
  type JobDefinition,
  type JobEngine,
  type JobIfUnavailable,
  type JobKey,
  type JobRule,
  type JobWaitThen,
} from './catalog'
import { defaultRuleWords } from './offline'
import { CODEX_BACKGROUND_REASON, ownAgentChoiceView, ownAgentComputerViews, type OwnAgentDevice } from './own-agent'
import type {
  AiJobErrorCode,
  AiJobGroupView,
  AiJobView,
  AiJobsResponse,
  JobCost30d,
  LocalComputerView,
  OwnAgentChoiceView,
  OwnAgentComputerView,
  JobEngineOption,
  JobModelOption,
  JobPlacesView,
  JobSettingView,
  JobUnavailableRuleView,
} from './api-types'
import { checkJobSetting, isRuleOnlySetting, pickNeedsPaidPlan, resolveJobFromSetting, type JobSettingIgnored } from './resolve'
import type { JobPlanContext, JobSetting, JobSettingInput, JobUsagePlan } from './store'

export interface JobViewContext {
  plan: JobUsagePlan | null
  planContext: JobPlanContext
  /**
   * The last 30 days' cost per job (cost.ts readJobCosts30d). A job missing
   * from the map spent nothing in the window (a zero cost); null or absent
   * when the cost could not be read (cost30d stays null).
   */
  costs?: { since: string; byJob: ReadonlyMap<JobKey, JobCost30d>; unsplit?: { costUsd: number; calls: number } | null } | null
  /** The person's computers a job can think on (readLocalComputers); none when absent. */
  localComputers?: readonly LocalComputerView[]
  /** The person's computers as phase 5 reads them (own-agent-devices.ts); none when absent (or before 734). */
  ownAgentDevices?: readonly OwnAgentDevice[]
  /** Every place besides our models, ready or not (places.ts buildJobPlaces); absent: none known. */
  places?: JobPlacesView
}

/** The ChatGPT plan as a place (JobPlacesView.chatgpt). Pure. */
export function chatgptPlace(plan: JobUsagePlan | null, planConnected: boolean): JobPlacesView['chatgpt'] {
  if (plan === 'chatgpt') return 'already_on_plan'
  if (planConnected) return 'connected'
  if (plan === 'unpaid') return 'needs_paid_plan'
  return 'can_connect'
}

/** The computers that can take a background job on the person's own Claude Code. Pure. */
function ownAgentComputersOf(ctx: JobViewContext): OwnAgentComputerView[] {
  return ownAgentComputerViews(ctx.ownAgentDevices ?? [])
}

/** One job's 30-day cost from the context: its own; null when it spent nothing in the window or the cost was not read. */
function jobCost30d(key: JobKey, ctx: JobViewContext): JobCost30d | null {
  if (!ctx.costs) return null
  const cost = ctx.costs.byJob.get(key)
  return cost && cost.costUsd > 0 ? cost : null
}

/** A setting and where it was read from. */
export interface StoredJobSetting {
  setting: JobSetting
  stored: 'table' | 'account'
}

const AGENT_MODEL_DESCRIPTIONS = new Map<string, string>(AGENT_MODEL_OPTIONS.map((o) => [o.id, o.description]))

function modelOptions(job: JobDefinition, plan: JobUsagePlan | null): JobModelOption[] {
  // Every option says which efforts it can run (jobModelEfforts), so the page offers only those.
  const ids = [job.default.model, ...job.models.filter((m) => m !== job.default.model)]
  return ids.map((id) => {
    const premium = isPremiumModel(id) && id !== job.default.model
    return {
      id,
      label: jobModelLabel(id),
      description: AGENT_MODEL_DESCRIPTIONS.get(id) ?? jobModelDescription(id),
      premium,
      lockedByPlan: premium && plan === 'unpaid',
      isDefault: id === job.default.model,
      efforts: jobModelEfforts(job, id),
    }
  })
}

/**
 * Why the person's ChatGPT plan can't be picked for this job now, or null
 * when it can. The plan runs only where it is wired end to end
 * (selectableEngines: PLAN_ENGINE_JOBS) and only on a connected plan; a free
 * account already runs on its plan, so there is nothing to choose.
 */
function planEngineBlock(job: JobDefinition, ctx: JobViewContext): string | null {
  if (!selectableEngines(job).includes('chatgpt_plan')) return 'Your ChatGPT plan can’t run this job.'
  if (ctx.planContext.chatgptPlan) return 'This already runs on your ChatGPT plan.'
  if (ctx.planContext.planConnected !== true) return 'Add your ChatGPT plan under Configured providers first.'
  return null
}

/** The places a job's picker names, for the lines of engines it can't take at all. */
const PLACE_NAMES: Partial<Record<JobEngine, string>> = {
  chatgpt_plan: 'Your ChatGPT plan',
  local: 'A local model',
  claude_code: 'Claude Code',
}

/** Codex's reason on a job: the background jobs' sentence, or the same said of this job. */
function codexReason(job: JobDefinition): string {
  return job.group === 'background' ? CODEX_BACKGROUND_REASON : 'Codex can’t yet be started with its own file-editing tool turned off, so it can’t run this job.'
}

/** Whether the person has any computer with the desktop app (the places, else the ready lists). */
function hasComputer(ctx: JobViewContext): boolean {
  if (ctx.places) return ctx.places.computers.length > 0
  return (ctx.localComputers ?? []).length > 0 || (ctx.ownAgentDevices ?? []).length > 0
}

/**
 * Why a computer engine the job takes can't be chosen now, or null when a
 * computer of it is ready. With no computer at all, what is needed; with
 * computers none of which is ready, that one needs setting up (the picker
 * starts that setup per computer, from the places).
 */
function computerEngineBlock(engine: 'local' | 'claude_code', ready: number, ctx: JobViewContext): string | null {
  if (ready > 0) return null
  if (!hasComputer(ctx)) {
    return engine === 'local'
      ? 'A local model needs the Native Intelligence desktop app on a Mac.'
      : 'Claude Code needs the Native Intelligence desktop app on a Mac.'
  }
  return engine === 'local' ? 'Set up a local model on one of your computers first.' : 'Let Claude Code run jobs on one of your computers first.'
}

function engineOptions(job: JobDefinition, ctx: JobViewContext): JobEngineOption[] {
  const selectable = selectableEngines(job)
  const configurable = isJobConfigurable(job)
  return job.engines.map((id) => {
    const takes = configurable && selectable.includes(id)
    const block = !configurable
      ? job.lockedReason ?? 'This job is not set per person.'
      : id === 'ours'
        ? null
        : id === 'chatgpt_plan'
          ? planEngineBlock(job, ctx)
          : id === 'codex'
            ? codexReason(job)
            : !takes
              ? `${PLACE_NAMES[id] ?? JOB_ENGINE_LABELS[id]} can’t run this job yet.`
              : id === 'local'
                ? computerEngineBlock('local', (ctx.localComputers ?? []).length, ctx)
                : id === 'claude_code'
                  ? computerEngineBlock('claude_code', ownAgentComputersOf(ctx).length, ctx)
                  : null
    return { id, label: JOB_ENGINE_LABELS[id], selectable: block === null, reason: block, jobTakes: takes }
  })
}

/** On a job a person can set: the places it can't take at all, one line each. Pure. */
function otherEngineOptions(job: JobDefinition): JobEngineOption[] {
  if (!isJobConfigurable(job)) return []
  return (['chatgpt_plan', 'local', 'claude_code'] as const)
    .filter((id) => !job.engines.includes(id))
    .map((id) => ({ id, label: JOB_ENGINE_LABELS[id], selectable: false, reason: `${PLACE_NAMES[id]} can’t run this job.`, jobTakes: false }))
}

function settingView(stored: StoredJobSetting): JobSettingView {
  const s = stored.setting
  return {
    engine: s.engine,
    model: s.model,
    // A local model's name is its own label (it is no model of ours).
    modelLabel: s.model ? (s.engine === 'local' ? s.model : jobModelLabel(s.model)) : null,
    effort: s.effort,
    deviceId: s.deviceId,
    ifUnavailable: s.ifUnavailable,
    waitMinutes: s.waitMinutes,
    waitThen: s.waitThen,
    updatedAt: s.updatedAt,
    stored: stored.stored,
  }
}

const sameRule = (a: JobRule, b: JobRule) => a.ifUnavailable === b.ifUnavailable && a.waitMinutes === b.waitMinutes && a.waitThen === b.waitThen

/** The rule's part of a row: only while the job runs on a computer, else null. Pure. */
function unavailableRuleView(job: JobDefinition, resolved: ReturnType<typeof resolveJobFromSetting>): JobUnavailableRuleView | null {
  if (!jobRunsOnComputer(job, resolved.engine)) return null
  return {
    current: { ...resolved.rule },
    source: resolved.ruleSource,
    default: defaultJobRule(job),
    defaultWords: defaultRuleWords(job),
    waitChoices: jobWaitChoices(job, resolved.engine),
    fallbackNeedsYes: job.fallbackNeedsYes === true,
    editable: isJobRuleConfigurable(job),
  }
}

/** One job's row. Pure. */
export function buildJobView(job: JobDefinition, stored: StoredJobSetting | null, ctx: JobViewContext): AiJobView {
  const resolved = resolveJobFromSetting(job.key, stored?.setting ?? null, ctx.planContext)
  const changed =
    (resolved.source === 'setting' &&
      (resolved.engine !== job.default.engine || resolved.model !== job.default.model || resolved.effort !== (job.default.effort ?? null))) ||
    (resolved.ruleSource === 'setting' && !sameRule(resolved.rule, defaultJobRule(job)))
  return {
    key: job.key,
    label: job.label,
    description: job.description,
    group: job.group,
    owner: job.owner,
    urgency: job.urgency,
    locked: !isJobConfigurable(job),
    lockedReason: job.lockedReason ?? null,
    autoRule: job.autoRule ?? null,
    autoNote: job.autoNote ?? null,
    default: {
      engine: job.default.engine,
      model: job.default.model,
      modelLabel: jobModelLabel(job.default.model),
      effort: job.default.effort ?? null,
      place: job.place,
    },
    setting: stored ? settingView(stored) : null,
    // The same test resolveJobFromSetting's first branch makes.
    onChatgptPlan: ctx.planContext.chatgptPlan && jobPlanModel(job) !== null,
    chatgptPlanUnavailable: ctx.planContext.chatgptPlan ? job.chatgptPlanUnavailable ?? null : null,
    dailyCapNote: job.dailyCapNote ?? null,
    resolved: { ...resolved, modelLabel: jobModelLabel(resolved.model) },
    changed,
    models: modelOptions(job, ctx.plan),
    engines: engineOptions(job, ctx),
    otherEngines: otherEngineOptions(job),
    efforts: [...job.efforts],
    cost30d: jobCost30d(job.key, ctx),
    unavailableRule: unavailableRuleView(job, resolved),
    localComputers: selectableEngines(job).includes('local') && isJobConfigurable(job) ? [...(ctx.localComputers ?? [])] : [],
    localComputer: localComputerOf(resolved, ctx),
    ownAgentComputers: selectableEngines(job).includes('claude_code') && isJobConfigurable(job) ? ownAgentComputersOf(ctx) : [],
    ownAgent: ownAgentOf(stored?.setting ?? null, ctx),
    resets: resetsOf(stored),
  }
}

/** The own agent a job is set to (its saved setting, whether or not it can run now: `problem` says). Pure. */
function ownAgentOf(setting: JobSetting | null, ctx: JobViewContext): OwnAgentChoiceView | null {
  if (!setting || !isOwnAgentEngine(setting.engine)) return null
  return ownAgentChoiceView({ engine: setting.engine, deviceId: setting.deviceId, model: setting.model, effort: setting.effort }, ctx.ownAgentDevices ?? [])
}

/** Whether a setting has an engine part (anything but the rule) of its own. Pure. */
export function hasEnginePart(setting: Pick<JobSetting, 'engine' | 'model' | 'effort' | 'deviceId'>): boolean {
  return setting.engine !== 'ours' || setting.model !== null || setting.effort !== null || setting.deviceId !== null
}

/** What a reset can clear: the engine part (back to Auto, the rule kept) and the rule part. Pure. */
export function resetsOf(stored: StoredJobSetting | null): { engine: boolean; rule: boolean } {
  if (!stored) return { engine: false, rule: false }
  return { engine: hasEnginePart(stored.setting), rule: stored.setting.ifUnavailable !== null }
}

/**
 * What a partial reset leaves (DELETE ?part=engine|rule): the setting to
 * save, or null when nothing is left (the row goes). `engine` keeps a saved
 * rule as a rule-only setting; `rule` keeps the engine part. Pure.
 */
export function settingAfterReset(setting: JobSetting, part: 'engine' | 'rule'): JobSettingInput | null {
  const { updatedAt: _ignored, ...input } = setting
  void _ignored
  if (part === 'engine') {
    if (setting.ifUnavailable === null) return null
    return { ...input, engine: 'ours', model: null, effort: null, deviceId: null }
  }
  if (!hasEnginePart(setting)) return null
  return { ...input, ifUnavailable: null, waitMinutes: null, waitThen: null }
}

/** The computer a job set to a local model thinks on; a placeholder with no name when it can't now. Pure. */
function localComputerOf(resolved: ReturnType<typeof resolveJobFromSetting>, ctx: JobViewContext): LocalComputerView | null {
  if (resolved.engine !== 'local' || !resolved.deviceId) return null
  const computer = (ctx.localComputers ?? []).find((c) => c.deviceId === resolved.deviceId)
  const own = resolved.localModel ?? null
  if (!computer) return { deviceId: resolved.deviceId, name: '', modelLabel: own ?? '', online: false }
  if (!own) return computer.modelLabel ? computer : { ...computer, name: '' }
  // The job's own model: the computer must still offer it, from a server it allowed.
  const problem = computer.perJob ? jobModelProblem(computer.models, own, computer.name) : `Update the Native Intelligence app on ${computer.name} to run ${own} for this job.`
  return { ...computer, modelLabel: own, problem }
}

/** The whole GET answer. `settings` by job key (at most one each). Pure. */
export function buildAiJobsResponse(
  settings: ReadonlyMap<string, StoredJobSetting>,
  ctx: JobViewContext & { settingsAvailable: boolean },
): AiJobsResponse {
  const groups: AiJobGroupView[] = JOB_GROUPS.map((group) => ({
    key: group,
    label: JOB_GROUP_LABELS[group],
    jobs: JOB_CATALOG.filter((j) => j.group === group).map((j) => buildJobView(j, settings.get(j.key) ?? null, ctx)),
    services: group === 'fixed' ? FIXED_SERVICES.map((s) => ({ ...s })) : [],
  }))
  return {
    plan: ctx.plan,
    premiumAllowed: ctx.planContext.premiumAllowed,
    chatgptPlanModel: ctx.plan === 'chatgpt' ? { id: PLAN_MAIN_MODEL, label: planModelLabel(PLAN_MAIN_MODEL) } : null,
    enabledEngines: [...ENABLED_ENGINES],
    settingsAvailable: ctx.settingsAvailable,
    earlierCost30d: ctx.costs?.unsplit && ctx.costs.unsplit.costUsd > 0 ? { ...ctx.costs.unsplit, since: ctx.costs.since } : null,
    localComputers: [...(ctx.localComputers ?? [])],
    ownAgentComputers: ownAgentComputersOf(ctx),
    places: ctx.places ?? { chatgpt: chatgptPlace(ctx.plan, ctx.planContext.planConnected === true), computers: [] },
    groups,
  }
}

// ── A PUT's body ─────────────────────────────────────────────────────────────

export type JobSettingBodyResult =
  | { ok: true; setting: JobSettingInput }
  | { ok: false; status: number; code: AiJobErrorCode; message: string; details?: unknown }

const refuse = (status: number, code: AiJobErrorCode, message: string, details?: unknown): JobSettingBodyResult => ({
  ok: false,
  status,
  code,
  message,
  ...(details !== undefined ? { details } : {}),
})

const optionalString = (v: unknown): string | null | undefined => (v === undefined || v === null ? null : typeof v === 'string' ? v : undefined)

const CHECK_REFUSALS: Record<Exclude<JobSettingIgnored, 'plan' | 'chatgpt_plan' | 'daily_cap' | 'plan_not_connected'>, (job: JobDefinition, model: string | null) => JobSettingBodyResult> = {
  workspace_owned: (job) => refuse(400, 'JOB_LOCKED', `${job.label} runs for the whole workspace, so it stays on Auto.`),
  locked: (job) => refuse(400, 'JOB_LOCKED', `${job.label} can't be changed: ${job.lockedReason ?? 'it is fixed.'}`),
  engine_not_allowed: (job) =>
    refuse(400, 'ENGINE_NOT_AVAILABLE', `${job.label} can run only on ${selectableEngines(job).map((e) => JOB_ENGINE_LABELS[e]).join(' or ')} for now.`, {
      engines: selectableEngines(job),
    }),
  device_required: (job) => refuse(400, 'DEVICE_REQUIRED', `Choose the computer ${job.label} runs on.`),
  model_not_allowed: (job) =>
    refuse(400, 'MODEL_NOT_ALLOWED', `${job.label} can't run on that model.`, { models: [...job.models] }),
  effort_not_allowed: (job, model) => {
    if (job.efforts.length === 0) return refuse(400, 'EFFORT_NOT_ALLOWED', `${job.label} has no effort to set.`)
    const efforts = jobModelEfforts(job, model ?? job.default.model)
    const on = jobModelLabel(model ?? job.default.model)
    return efforts.length === 0
      ? refuse(400, 'EFFORT_NOT_ALLOWED', `${job.label} has no effort to set on ${on}.`, { efforts })
      : refuse(400, 'EFFORT_NOT_ALLOWED', `${job.label}'s effort on ${on} is one of: ${efforts.join(', ')}.`, { efforts })
  },
}

/** The body keys of a setting's engine part (who thinks, on what) and of its rule part (when that can't be reached). */
export const ENGINE_PART_KEYS = ['engine', 'model', 'effort', 'deviceId'] as const
export const RULE_PART_KEYS = ['ifUnavailable', 'waitMinutes', 'waitThen'] as const

/** Whether a job keeps a rule without an engine on a computer: a job that runs on a computer itself (coding on a computer). Pure. */
function ruleStandsAlone(job: JobDefinition): boolean {
  return isJobRuleConfigurable(job) && (job.place === 'device' || !isJobConfigurable(job))
}

/**
 * A PUT changes only the parts it names (C2): the engine part (engine,
 * model, effort, deviceId, as one) and the rule part (ifUnavailable,
 * waitMinutes, waitThen, as one). A part the body doesn't name is kept from
 * the saved row. A KEPT rule that no longer applies (the engine moved off a
 * computer, on a job whose rule needs one) is cleared here, by the server,
 * never by a client forgetting to send it. A rule the body names with an
 * engine that can't take it is still refused by parseJobSettingBody. Returns
 * the merged body for parseJobSettingBody. Pure.
 */
export function mergeJobSettingBody(job: JobDefinition, current: JobSettingInput | null, raw: unknown): unknown {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return raw
  const body = raw as Record<string, unknown>
  const names = (keys: readonly string[]) => keys.some((k) => Object.hasOwn(body, k))
  const namesEngine = names(ENGINE_PART_KEYS)
  const namesRule = names(RULE_PART_KEYS)
  const merged: Record<string, unknown> = { ...body }
  if (!namesEngine && current) {
    merged.engine = current.engine
    merged.model = current.model
    merged.effort = current.effort
    merged.deviceId = current.deviceId
  }
  if (!namesRule && current) {
    const engine = isJobEngine(merged.engine) ? merged.engine : 'ours'
    const applies = isComputerEngine(engine) || ruleStandsAlone(job)
    merged.ifUnavailable = applies ? current.ifUnavailable : null
    merged.waitMinutes = applies ? current.waitMinutes : null
    merged.waitThen = applies ? current.waitThen : null
  }
  return merged
}

/**
 * A PUT's body, checked against the job and the person's plan: the setting
 * to save, or why not. The same check the resolver applies (checkJobSetting),
 * so a saved setting is one that runs. A premium pick is refused on an unpaid
 * plan; with an unknown plan (the check failed) it is saved, and each run
 * still applies the plan. Pure.
 */
export function parseJobSettingBody(job: JobDefinition, raw: unknown, plan: JobUsagePlan | null): JobSettingBodyResult {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return refuse(400, 'BAD_REQUEST', 'The body must be a JSON object.')
  const body = raw as Record<string, unknown>

  const engine: JobEngine | undefined = body.engine === undefined || body.engine === null ? 'ours' : isJobEngine(body.engine) ? body.engine : undefined
  if (!engine) return refuse(400, 'BAD_REQUEST', `engine must be one of: ${Object.keys(JOB_ENGINE_LABELS).join(', ')}.`)
  const model = optionalString(body.model)
  if (model === undefined) return refuse(400, 'BAD_REQUEST', 'model must be a model id or null.')
  const effort = optionalString(body.effort)
  if (effort === undefined) return refuse(400, 'BAD_REQUEST', 'effort must be text or null.')
  const deviceId = optionalString(body.deviceId)
  if (deviceId === undefined) return refuse(400, 'BAD_REQUEST', 'deviceId must be an id or null.')

  const rawRule = body.ifUnavailable
  const ifUnavailable: JobIfUnavailable | null | undefined =
    rawRule === undefined || rawRule === null ? null : (IF_UNAVAILABLE as readonly unknown[]).includes(rawRule) ? (rawRule as JobIfUnavailable) : undefined
  if (ifUnavailable === undefined) return refuse(400, 'BAD_REQUEST', `ifUnavailable must be one of: ${IF_UNAVAILABLE.join(', ')}, or null.`)
  let waitMinutes: number | null = null
  let waitThen: JobWaitThen | null = null
  if (ifUnavailable === 'wait') {
    if (typeof body.waitMinutes !== 'number' || !Number.isInteger(body.waitMinutes) || body.waitMinutes < 1 || body.waitMinutes > 10_080) {
      return refuse(400, 'BAD_REQUEST', 'waitMinutes must be a whole number of minutes from 1 to 10080 (a week).')
    }
    if (!(WAIT_THEN as readonly unknown[]).includes(body.waitThen)) return refuse(400, 'BAD_REQUEST', `waitThen must be one of: ${WAIT_THEN.join(', ')}.`)
    waitMinutes = body.waitMinutes
    waitThen = body.waitThen as JobWaitThen
  } else if ((body.waitMinutes ?? null) !== null || (body.waitThen ?? null) !== null) {
    return refuse(400, 'BAD_REQUEST', "waitMinutes and waitThen go only with ifUnavailable 'wait'.")
  }
  const setting: JobSettingInput = { jobKey: job.key, engine, model, effort, deviceId, ifUnavailable, waitMinutes, waitThen }

  // Only the rule, on a job that runs on a computer (coding on a computer:
  // its agent is the computer's, its rule the job's). A wait is one the job offers.
  if (isRuleOnlySetting(setting) && ruleStandsAlone(job)) {
    if (waitMinutes !== null && !jobWaitChoices(job).includes(waitMinutes)) {
      return refuse(400, 'BAD_REQUEST', `waitMinutes must be one of: ${jobWaitChoices(job).join(', ')}.`, { waitChoices: jobWaitChoices(job) })
    }
    return { ok: true, setting }
  }
  if (!isComputerEngine(engine) && (deviceId !== null || ifUnavailable !== null)) {
    return refuse(400, 'BAD_REQUEST', `deviceId and ifUnavailable go only with an engine on a computer (${COMPUTER_ENGINES.join(', ')}).`)
  }
  const invalid = checkJobSetting(job, setting)
  if (invalid && invalid !== 'plan' && invalid !== 'chatgpt_plan' && invalid !== 'daily_cap' && invalid !== 'plan_not_connected') return CHECK_REFUSALS[invalid](job, model)
  // Choosing the plan per job is a paid account's (a free one already runs on it).
  if (engine === 'chatgpt_plan' && plan !== null && plan !== 'paid') {
    return refuse(403, 'PLAN_REQUIRED', 'Choosing your ChatGPT plan for a job needs a paid plan.')
  }
  if (engine === 'ours' && plan === 'unpaid' && pickNeedsPaidPlan(job, model)) {
    return refuse(403, 'PLAN_REQUIRED', `${jobModelLabel(model!)} needs a paid plan.`)
  }
  return { ok: true, setting }
}
