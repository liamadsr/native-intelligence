import { NextResponse } from 'next/server'
import { getServiceClient } from '@/lib/admin'
import { requireUser } from '@/lib/api-auth'
import { apiError, badRequest, notFound, serverError } from '@/lib/api-errors'
import { parseAgentModel, type AgentModelId } from '@/lib/ai/agent-model'
import { AGENT_MODEL_JOB, readAccountAgentModel, saveAgentModel } from '@/lib/ai/agent-model-store'
import type { AiJobMutationResponse } from '@/lib/ai/jobs/api-types'
import { isJobKey, isOwnAgentEngine, jobDefinition } from '@/lib/ai/jobs/catalog'
import { ownAgentRefusal } from '@/lib/ai/jobs/own-agent'
import { readOwnAgentDevices } from '@/lib/local-agent/own-agent-devices'
import { deviceTokenRefusal } from '@/lib/ai/jobs/route-helpers'
import { mainMessagesSetting } from '@/lib/ai/jobs/conversation-setting'
import { buildJobPlaces } from '@/lib/ai/jobs/places'
import { crossSiteRefusal } from '@/lib/security/same-origin'
import {
  JobSettingsUnavailableError,
  deleteJobSetting,
  planConnectionReady,
  readJobSettings,
  planContextFromPlan,
  readUsagePlan,
  upsertJobSetting,
  type JobSetting,
} from '@/lib/ai/jobs/store'
import { buildJobView, mergeJobSettingBody, parseJobSettingBody, settingAfterReset, type StoredJobSetting } from '@/lib/ai/jobs/view'
import { readLocalComputers } from '@/lib/local-agent/local-model-calls'
import { jobModelProblem } from '@/lib/local-agent/local-models-view'
import { cleanLocalModels, jobModelsOf } from '@/lib/local-agent/local-models'
import type { OwnAgentDevice } from '@/lib/ai/jobs/own-agent'

/**
 * /api/account/ai-jobs/[key] — one job's setting for the signed-in person.
 *
 *  • PUT `{ engine?, model?, effort?, … }` (AiJobSettingBody): only the parts
 *    it names change (the engine part: engine, model, effort, deviceId; the
 *    rule part: ifUnavailable, waitMinutes, waitThen), the other is kept from
 *    the saved row, and a kept rule that no longer applies is cleared
 *    (mergeJobSettingBody). Checked against
 *    the catalog and the plan (parseJobSettingBody: the resolver's own
 *    check), then saved. A refusal says why in `code`: NOT_FOUND (no such
 *    job), JOB_LOCKED, ENGINE_NOT_AVAILABLE (our models, or the person's ChatGPT plan on the
 *    jobs it is wired for),
 *    MODEL_NOT_ALLOWED, EFFORT_NOT_ALLOWED, DEVICE_NOT_READY (a local model on a
 *    computer that isn't the person's, or has no model picked or an app too
 *    old to answer, or a job's own model the computer doesn't offer from a
 *    server it allowed), PLAN_REQUIRED (a premium model on
 *    an unpaid plan, 403), BAD_REQUEST, SETTINGS_UNAVAILABLE (503: migration
 *    729 not applied; the main agent's pick still saves, to the account).
 *    The person's own coding agent (phase 5, engine claude_code): only one of
 *    the person's own computers whose app runs background jobs
 *    (DEVICE_NOT_READY otherwise) and whose own yes for that agent is given
 *    (AGENT_NOT_ALLOWED: ask on the Engines tab first); the agent's model and
 *    effort are its registry's (MODEL_NOT_ALLOWED, EFFORT_NOT_ALLOWED).
 *  • DELETE: back to Auto (the row goes). Resetting a job with no row, or
 *    before migration 729, is not an error. `?part=engine` resets the
 *    engine, model, effort and computer and keeps a saved rule (then a
 *    rule-only row); `?part=rule` resets only the rule. No part: both.
 *  Both answer `{ job }`, the row as GET shows it.
 *
 * The main agent's own messages ('main_messages') have two stores
 * (conversation-setting.ts): a pick on our models goes to the account
 * (`agent_model`, which every older reader reads; it saves before migration
 * 729 too), and the row goes; another engine (a computer's model, the
 * person's Claude Code) goes to the row, and the account keeps its pick.
 * DELETE resets both (`?part=engine`: the account's pick and the row's
 * engine; `?part=rule`: the row's rule).
 */

type Params = { params: Promise<{ key: string }> }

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
async function viewPlan(service: ReturnType<typeof getServiceClient>, userId: string, plan: Awaited<ReturnType<typeof readUsagePlan>>) {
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
async function mainRow(service: ReturnType<typeof getServiceClient>, userId: string): Promise<JobSetting | null> {
  return (await readJobSettings(service, userId, [AGENT_MODEL_JOB])).find((s) => s.jobKey === AGENT_MODEL_JOB) ?? null
}

/** What the main agent's own messages are set to now, from its row and the account's pick. */
function mainStored(row: JobSetting | null, pick: AgentModelId | null): StoredJobSetting | null {
  return mainMessagesSetting(row, pick)
}

async function context(request: Request, params: Params['params']) {
  const crossSite = crossSiteRefusal(request)
  if (crossSite) return crossSite
  const refused = deviceTokenRefusal(request)
  if (refused) return refused
  const auth = await requireUser()
  if (auth instanceof Response) return auth
  const { key } = await params
  if (!isJobKey(key)) return notFound(`No AI job named ${key}`)
  return { user: auth.user, job: jobDefinition(key) }
}

export async function PUT(request: Request, { params }: Params) {
  const ctx = await context(request, params)
  if (ctx instanceof Response) return ctx
  const { user, job } = ctx

  const raw = await request.json().catch(() => undefined)
  if (raw === undefined) return badRequest('The body must be JSON.')

  const service = getServiceClient()
  const plan = await readUsagePlan(service, user.id)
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
        mainRow(service, user.id).catch(() => undefined),
        readAccountAgentModel(service, user.id).catch(() => null),
      ])
      mainRowThere = row !== null
      pick = saved
      current = mainStored(row ?? null, pick)?.setting ?? null
    } else {
      current = (await readJobSettings(service, user.id, [job.key]))[0] ?? null
    }
  } catch (err) {
    if (!(err instanceof JobSettingsUnavailableError)) {
      return serverError('Could not read the setting', err instanceof Error ? err.message : String(err))
    }
  }
  const parsed = parseJobSettingBody(job, mergeJobSettingBody(job, current, raw), plan)
  if (!parsed.ok) return apiError(parsed.message, { status: parsed.status, code: parsed.code, details: parsed.details })

  // A local model (phase 4): only one of the person's own computers whose app
  // answers model calls and has a model picked (readLocalComputers reads the
  // person's own devices only: another person's computer is never found).
  if (parsed.setting.engine === 'local') {
    const computers = await readLocalComputers(service, user.id)
    const computer = computers.find((c) => c.deviceId === parsed.setting.deviceId)
    const own = parsed.setting.model
    if (own) {
      // The job's own model: one the computer offers jobs, on a server it has the person's yes for (the yes may still be on its way: DEVICE_NOT_READY is tried again).
      let problem: string | null
      if (computer?.perJob) problem = jobModelProblem(computer.models, own, computer.name)
      else {
        const [device] = parsed.setting.deviceId ? await readOwnAgentDevices(service, user.id, { deviceId: parsed.setting.deviceId }) : []
        problem = notReadyForJobModel(device ?? null, own)
      }
      if (problem) return apiError(problem, { status: 400, code: 'DEVICE_NOT_READY' })
    } else if (!computer?.modelLabel) {
      return apiError('That computer can’t run this job: pick a local model on it on the Engines tab first.', { status: 400, code: 'DEVICE_NOT_READY' })
    }
  }

  // The person's own coding agent (phase 5): one of their own computers that
  // runs background jobs and whose yes for that agent is given there.
  if (isOwnAgentEngine(parsed.setting.engine)) {
    const [device] = parsed.setting.deviceId ? await readOwnAgentDevices(service, user.id, { deviceId: parsed.setting.deviceId }) : []
    const refusal = ownAgentRefusal(device ?? null, parsed.setting.engine)
    if (refusal) return apiError(refusal.problem, { status: 400, code: refusal.code })
  }

  if (job.key === AGENT_MODEL_JOB && parsed.setting.engine === 'ours') {
    // Our models: the pick goes to the account (every older reader reads it) and the row goes first,
    // so a failure leaves the job where it was on our models rather than on a computer the person left.
    const model = parseAgentModel(parsed.setting.model)
    try {
      if (mainRowThere) await deleteJobSetting(service, user.id, AGENT_MODEL_JOB)
    } catch (err) {
      if (!(err instanceof JobSettingsUnavailableError)) {
        return serverError('Could not save the model', err instanceof Error ? err.message : String(err))
      }
    }
    try {
      await saveAgentModel(service, user.id, model)
    } catch (err) {
      return serverError('Could not save the model', err instanceof Error ? err.message : String(err))
    }
    const body: AiJobMutationResponse = {
      job: buildJobView(job, mainStored(null, model), await viewPlan(service, user.id, plan)),
    }
    return NextResponse.json(body)
  }

  let stored: StoredJobSetting
  try {
    stored = { setting: await upsertJobSetting(service, user.id, parsed.setting), stored: 'table' }
  } catch (err) {
    if (err instanceof JobSettingsUnavailableError) {
      return apiError('Settings for this job can be saved once the database is updated.', { status: 503, code: 'SETTINGS_UNAVAILABLE' })
    }
    return serverError('Could not save the setting', err instanceof Error ? err.message : String(err))
  }

  // The main agent's own messages on another engine: the row is the setting (the account keeps its pick).
  const shown = job.key === AGENT_MODEL_JOB ? mainStored(stored.setting, pick) : stored
  const body: AiJobMutationResponse = { job: buildJobView(job, shown, await viewPlan(service, user.id, plan)) }
  return NextResponse.json(body)
}

export async function DELETE(request: Request, { params }: Params) {
  const ctx = await context(request, params)
  if (ctx instanceof Response) return ctx
  const { user, job } = ctx

  const part = new URL(request.url).searchParams.get('part')
  if (part !== null && part !== 'engine' && part !== 'rule') return badRequest("part must be 'engine' or 'rule'.")

  const service = getServiceClient()
  let left: StoredJobSetting | null = null
  try {
    const current = part || job.key === AGENT_MODEL_JOB ? (await readJobSettings(service, user.id, [job.key]))[0] ?? null : null
    const after = current && part ? settingAfterReset(current, part) : null
    if (after) left = { setting: await upsertJobSetting(service, user.id, after), stored: 'table' }
    else if (current || job.key !== AGENT_MODEL_JOB) await deleteJobSetting(service, user.id, job.key)
  } catch (err) {
    // Before 729 there is no row to remove.
    if (!(err instanceof JobSettingsUnavailableError)) {
      return serverError('Could not reset the setting', err instanceof Error ? err.message : String(err))
    }
  }
  if (job.key === AGENT_MODEL_JOB) {
    // The account's pick is the engine part of the main agent's own messages: a rule reset leaves it.
    let pick: AgentModelId | null = null
    try {
      if (part === 'rule') pick = await readAccountAgentModel(service, user.id)
      else await saveAgentModel(service, user.id, null)
    } catch (err) {
      return serverError('Could not reset the model', err instanceof Error ? err.message : String(err))
    }
    left = mainStored(left?.setting ?? null, pick)
  }

  const plan = await readUsagePlan(service, user.id)
  const body: AiJobMutationResponse = { job: buildJobView(job, left, await viewPlan(service, user.id, plan)) }
  return NextResponse.json(body)
}
