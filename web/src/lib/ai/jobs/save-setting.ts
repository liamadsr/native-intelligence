import { getServiceClient } from '@/lib/admin'
import { parseAgentModel, type AgentModelId } from '@/lib/ai/agent-model'
import { AGENT_MODEL_JOB, readAccountAgentModel, saveAgentModel } from '@/lib/ai/agent-model-store'
import { JOB_CATALOG, JOB_ENGINE_LABELS, isJobEngine, isJobKey, isOwnAgentEngine, type JobDefinition, type JobKey } from '@/lib/ai/jobs/catalog'
import { ownAgentRefusal, type OwnAgentDevice } from '@/lib/ai/jobs/own-agent'
import { mainMessagesSetting } from '@/lib/ai/jobs/conversation-setting'
import { buildJobPlaces } from '@/lib/ai/jobs/places'
import {
  JobEngineNotStoredError,
  JobSettingsUnavailableError,
  deleteJobSetting,
  planConnectionReady,
  planContextFromPlan,
  readJobSettings,
  readUsagePlan,
  upsertJobSetting,
  type JobSetting,
} from '@/lib/ai/jobs/store'
import { mergeJobSettingBody, parseJobSettingBody, settingAfterReset, type StoredJobSetting } from '@/lib/ai/jobs/view'
import { readLocalComputers } from '@/lib/local-agent/local-model-calls'
import { readOwnAgentDevices } from '@/lib/local-agent/own-agent-devices'
import { jobModelProblem } from '@/lib/local-agent/local-models-view'
import { cleanLocalModels, jobModelsOf } from '@/lib/local-agent/local-models'

/**
 * Saving and resetting one job's setting for one person: the checks and
 * writes behind PUT and DELETE /api/account/ai-jobs/[key], and behind the
 * bulk save (PUT /api/account/ai-jobs/bulk, "Everything" on the Models page),
 * which runs the very same steps once per job. Neither builds the row: the
 * caller does (viewPlan, then buildJobView), so a bulk save reads the
 * computers once for every row it answers with.
 *
 * A refusal is data, not a Response: `{ ok: false, status, message, code }`
 * (the route turns it into the shared error shape; the bulk save reports it
 * per job).
 */

type Service = ReturnType<typeof getServiceClient>
type Plan = Awaited<ReturnType<typeof readUsagePlan>>

export interface SettingRefusal {
  ok: false
  status: number
  message: string
  code: string
  details?: unknown
}

/** Saved: what the job is set to now (null: nothing, Auto). */
export type SettingSaved = { ok: true; stored: StoredJobSetting | null }

export type SettingOutcome = SettingSaved | SettingRefusal

const refusal = (message: string, status: number, code: string, details?: unknown): SettingRefusal => ({ ok: false, status, message, code, ...(details !== undefined ? { details } : {}) })
const internal = (message: string, err: unknown): SettingRefusal => refusal(message, 500, 'INTERNAL', err instanceof Error ? err.message : String(err))

/**
 * Why a job's own model can't be saved on a computer that isn't ready for it
 * (readLocalComputers left it out). An app that takes a model per job but
 * whose yes for the model's server hasn't arrived (the confirm is up there,
 * or the heartbeat with the answer is on its way): waiting for that yes,
 * not an update. Pure.
 */
function notReadyForJobModel(device: OwnAgentDevice | null, model: string): string {
  const caps = device?.capabilities ?? []
  if (!device || !caps.includes('localModelPerJob') || !caps.includes('localModelCalls')) {
    return 'That computer can’t run a model chosen per job: update the Native Intelligence app on it.'
  }
  const name = device.name || 'That computer'
  const models = jobModelsOf(cleanLocalModels(device.localModels ?? null))
  const found = models.find((m) => m.model === model)
  const waiting = `${name} hasn’t confirmed yet: answer the question on ${name} to let jobs use ${found?.serverName ?? 'its model server'}, and the job is saved once it does.`
  if (found && !found.allowed) return waiting
  return jobModelProblem(models, model, name) ?? waiting
}

/** The context a returned row is built with: the plan, whether a ChatGPT plan is connected (false on any error), the computers a job can think on, every place. */
export async function viewPlan(service: Service, userId: string, plan: Plan) {
  const [planConnected, localComputers, ownAgentDevices] = await Promise.all([
    planConnectionReady(service, userId).catch(() => false),
    readLocalComputers(service, userId),
    readOwnAgentDevices(service, userId),
  ])
  return {
    plan,
    planContext: { ...planContextFromPlan(plan), planConnected },
    localComputers,
    ownAgentDevices,
    places: buildJobPlaces({ plan, planConnected, devices: ownAgentDevices, ready: localComputers }),
  }
}

/** The main agent's row for its own messages (null: none, or before 729). Throws on any other failed read. */
async function mainRow(service: Service, userId: string): Promise<JobSetting | null> {
  return (await readJobSettings(service, userId, [AGENT_MODEL_JOB])).find((s) => s.jobKey === AGENT_MODEL_JOB) ?? null
}

/**
 * Save `raw` (an AiJobSettingBody, unchecked) as `job`'s setting: only the
 * parts it names change (mergeJobSettingBody), checked against the catalog
 * and the plan (parseJobSettingBody), a computer checked as the person's own
 * and ready, then written. The main agent's own messages on our models go to
 * the account (conversation-setting.ts).
 */
export async function saveJobSetting(service: Service, userId: string, job: JobDefinition, raw: unknown, plan: Plan): Promise<SettingOutcome> {
  // A PUT changes only the parts it names (mergeJobSettingBody): the saved
  // row's other part is kept. Before 729 there is no row (a save to one is a 503).
  // The main agent's own messages: what they are set to now, from the row and the account.
  // Either read failing there is no row or no pick (the save itself still clears the row on our models).
  let current: StoredJobSetting['setting'] | null = null
  let pick: AgentModelId | null = null
  // Whether the main agent's row may be there (true when it couldn't be read).
  let mainRowThere = false
  try {
    if (job.key === AGENT_MODEL_JOB) {
      const [row, saved] = await Promise.all([
        mainRow(service, userId).catch(() => undefined),
        readAccountAgentModel(service, userId).catch(() => null),
      ])
      mainRowThere = row !== null
      pick = saved
      current = mainMessagesSetting(row ?? null, pick)?.setting ?? null
    } else {
      current = (await readJobSettings(service, userId, [job.key]))[0] ?? null
    }
  } catch (err) {
    if (!(err instanceof JobSettingsUnavailableError)) return internal('Could not read the setting', err)
  }
  const parsed = parseJobSettingBody(job, mergeJobSettingBody(job, current, raw), plan)
  if (!parsed.ok) return refusal(parsed.message, parsed.status, parsed.code, parsed.details)

  // A local model (phase 4): only one of the person's own computers whose app
  // answers model calls and has a model picked (readLocalComputers reads the
  // person's own devices only: another person's computer is never found).
  if (parsed.setting.engine === 'local') {
    const computers = await readLocalComputers(service, userId)
    const computer = computers.find((c) => c.deviceId === parsed.setting.deviceId)
    const own = parsed.setting.model
    if (own) {
      // The job's own model: one the computer offers jobs, on a server it has the person's yes for (the yes may still be on its way: DEVICE_NOT_READY is tried again).
      let problem: string | null
      if (computer?.perJob) problem = jobModelProblem(computer.models, own, computer.name)
      else {
        const [device] = parsed.setting.deviceId ? await readOwnAgentDevices(service, userId, { deviceId: parsed.setting.deviceId }) : []
        problem = notReadyForJobModel(device ?? null, own)
      }
      if (problem) return refusal(problem, 400, 'DEVICE_NOT_READY')
    } else if (!computer?.modelLabel) {
      return refusal('That computer can’t run this job: add a local model on it under Configured providers first.', 400, 'DEVICE_NOT_READY')
    }
  }

  // The person's own coding agent (phase 5): one of their own computers that
  // runs background jobs and whose yes for that agent is given there.
  if (isOwnAgentEngine(parsed.setting.engine)) {
    const [device] = parsed.setting.deviceId ? await readOwnAgentDevices(service, userId, { deviceId: parsed.setting.deviceId }) : []
    const refused = ownAgentRefusal(device ?? null, parsed.setting.engine)
    if (refused) return refusal(refused.problem, 400, refused.code)
  }

  if (job.key === AGENT_MODEL_JOB && parsed.setting.engine === 'ours') {
    // Our models: the pick goes to the account (every older reader reads it) and the row goes first,
    // so a failure leaves the job where it was on our models rather than on a computer the person left.
    const model = parseAgentModel(parsed.setting.model)
    try {
      if (mainRowThere) await deleteJobSetting(service, userId, AGENT_MODEL_JOB)
    } catch (err) {
      if (!(err instanceof JobSettingsUnavailableError)) return internal('Could not save the model', err)
    }
    try {
      await saveAgentModel(service, userId, model)
    } catch (err) {
      return internal('Could not save the model', err)
    }
    return { ok: true, stored: mainMessagesSetting(null, model) }
  }

  let stored: StoredJobSetting
  try {
    stored = { setting: await upsertJobSetting(service, userId, parsed.setting), stored: 'table' }
  } catch (err) {
    if (err instanceof JobSettingsUnavailableError) {
      return refusal('Settings for this job can be saved once the database is updated.', 503, 'SETTINGS_UNAVAILABLE')
    }
    if (err instanceof JobEngineNotStoredError) {
      const label = isJobEngine(err.engine) ? JOB_ENGINE_LABELS[err.engine] : 'This place'
      return refusal(`${label} can be chosen for jobs once the database is updated.`, 503, 'ENGINE_UNAVAILABLE')
    }
    return internal('Could not save the setting', err)
  }

  // The main agent's own messages on another engine: the row is the setting (the account keeps its pick).
  return { ok: true, stored: job.key === AGENT_MODEL_JOB ? mainMessagesSetting(stored.setting, pick) : stored }
}

/**
 * Reset `job`'s setting: `engine` (engine, model, effort and computer back to
 * Auto, a saved rule kept), `rule` (only the rule), null (both). Resetting a
 * job with no row, or before migration 729, is not an error. The main
 * agent's account pick is its engine part.
 */
export async function resetJobSetting(service: Service, userId: string, job: JobDefinition, part: 'engine' | 'rule' | null): Promise<SettingOutcome> {
  let left: StoredJobSetting | null = null
  try {
    const current = part || job.key === AGENT_MODEL_JOB ? (await readJobSettings(service, userId, [job.key]))[0] ?? null : null
    const after = current && part ? settingAfterReset(current, part) : null
    if (after) left = { setting: await upsertJobSetting(service, userId, after), stored: 'table' }
    else if (current || job.key !== AGENT_MODEL_JOB) await deleteJobSetting(service, userId, job.key)
  } catch (err) {
    // Before 729 there is no row to remove.
    if (!(err instanceof JobSettingsUnavailableError)) return internal('Could not reset the setting', err)
  }
  if (job.key === AGENT_MODEL_JOB) {
    // The account's pick is the engine part of the main agent's own messages: a rule reset leaves it.
    let pick: AgentModelId | null = null
    try {
      if (part === 'rule') pick = await readAccountAgentModel(service, userId)
      else await saveAgentModel(service, userId, null)
    } catch (err) {
      return internal('Could not reset the model', err)
    }
    left = mainMessagesSetting(left?.setting ?? null, pick)
  }
  return { ok: true, stored: left }
}

/** One checked item of a bulk save (PUT /api/account/ai-jobs/bulk). */
export type BulkItem = { key: JobKey; setting: unknown } | { key: JobKey; reset: 'engine' }

/** A bulk save's items, checked (known jobs, each once, a setting object or an engine reset); or why the body can't be read. Pure. */
export function parseBulkBody(raw: unknown): { ok: true; items: BulkItem[] } | { ok: false; message: string } {
  if (!raw || typeof raw !== 'object' || !Array.isArray((raw as { items?: unknown }).items)) return { ok: false, message: 'The body must be { items: [...] }.' }
  const list = (raw as { items: unknown[] }).items
  if (list.length === 0) return { ok: false, message: 'Name at least one job.' }
  if (list.length > JOB_CATALOG.length) return { ok: false, message: 'Too many items.' }
  const seen = new Set<string>()
  const items: BulkItem[] = []
  for (const entry of list) {
    if (!entry || typeof entry !== 'object') return { ok: false, message: 'Each item must be an object.' }
    const { key, setting, reset } = entry as { key?: unknown; setting?: unknown; reset?: unknown }
    if (typeof key !== 'string' || !isJobKey(key)) return { ok: false, message: `No AI job named ${String(key)}` }
    if (seen.has(key)) return { ok: false, message: `${key} is named twice.` }
    seen.add(key)
    const hasSetting = setting !== undefined
    if (hasSetting === (reset !== undefined)) return { ok: false, message: `${key}: give either a setting or reset: 'engine'.` }
    if (hasSetting) {
      if (!setting || typeof setting !== 'object' || Array.isArray(setting)) return { ok: false, message: `${key}: the setting must be an object.` }
      items.push({ key, setting })
    } else {
      if (reset !== 'engine') return { ok: false, message: `${key}: reset must be 'engine'.` }
      items.push({ key, reset: 'engine' })
    }
  }
  return { ok: true, items }
}
