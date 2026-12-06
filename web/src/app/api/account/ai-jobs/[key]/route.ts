import { NextResponse } from 'next/server'
import { getServiceClient } from '@/lib/admin'
import { requireUser } from '@/lib/api-auth'
import { apiError, badRequest, notFound, serverError } from '@/lib/api-errors'
import { parseAgentModel } from '@/lib/ai/agent-model'
import { AGENT_MODEL_JOB, readAccountAgentModel, saveAgentModel } from '@/lib/ai/agent-model-store'
import type { AiJobMutationResponse } from '@/lib/ai/jobs/api-types'
import { isJobKey, isOwnAgentEngine, jobDefinition } from '@/lib/ai/jobs/catalog'
import { ownAgentRefusal } from '@/lib/ai/jobs/own-agent'
import { readOwnAgentDevices } from '@/lib/local-agent/own-agent-devices'
import { accountAgentModelSetting, deviceTokenRefusal } from '@/lib/ai/jobs/route-helpers'
import { crossSiteRefusal } from '@/lib/security/same-origin'
import {
  JobSettingsUnavailableError,
  deleteJobSetting,
  planConnectionReady,
  readJobSettings,
  planContextFromPlan,
  readUsagePlan,
  upsertJobSetting,
} from '@/lib/ai/jobs/store'
import { buildJobView, mergeJobSettingBody, parseJobSettingBody, settingAfterReset, type StoredJobSetting } from '@/lib/ai/jobs/view'
import { readLocalComputers } from '@/lib/local-agent/local-model-calls'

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
 *    old to answer), PLAN_REQUIRED (a premium model on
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
 * The main agent's pick ('main_messages') is kept on the account only
 * (`agent_model`, agent-model-store.ts), never in a row: the old
 * /api/account/agent-model and the chat read the same one value, with or
 * without migration 729.
 */

type Params = { params: Promise<{ key: string }> }

/** The context a returned row is built with: the plan, whether a ChatGPT plan is connected (false on any error), the computers a job can think on. */
async function viewPlan(service: ReturnType<typeof getServiceClient>, userId: string, plan: Awaited<ReturnType<typeof readUsagePlan>>) {
  const [planConnected, localComputers, ownAgentDevices] = await Promise.all([
    planConnectionReady(service, userId).catch(() => false),
    readLocalComputers(service, userId),
    readOwnAgentDevices(service, userId),
  ])
  return { plan, planContext: { ...planContextFromPlan(plan), planConnected }, localComputers, ownAgentDevices }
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
  // row's other part is kept. Before 729 there is no row (the save is a 503).
  let current: StoredJobSetting['setting'] | null = null
  if (job.key !== AGENT_MODEL_JOB) {
    try {
      current = (await readJobSettings(service, user.id, [job.key]))[0] ?? null
    } catch (err) {
      if (!(err instanceof JobSettingsUnavailableError)) {
        return serverError('Could not read the setting', err instanceof Error ? err.message : String(err))
      }
    }
  }
  const parsed = parseJobSettingBody(job, mergeJobSettingBody(job, current, raw), plan)
  if (!parsed.ok) return apiError(parsed.message, { status: parsed.status, code: parsed.code, details: parsed.details })

  // A local model (phase 4): only one of the person's own computers whose app
  // answers model calls and has a model picked (readLocalComputers reads the
  // person's own devices only: another person's computer is never found).
  if (parsed.setting.engine === 'local') {
    const computers = await readLocalComputers(service, user.id)
    if (!computers.some((c) => c.deviceId === parsed.setting.deviceId)) {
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

  if (job.key === AGENT_MODEL_JOB) {
    const model = parseAgentModel(parsed.setting.model)
    try {
      await saveAgentModel(service, user.id, model)
    } catch (err) {
      return serverError('Could not save the model', err instanceof Error ? err.message : String(err))
    }
    const body: AiJobMutationResponse = {
      job: buildJobView(job, accountAgentModelSetting(model), await viewPlan(service, user.id, plan)),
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

  const body: AiJobMutationResponse = { job: buildJobView(job, stored, await viewPlan(service, user.id, plan)) }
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
  if (job.key === AGENT_MODEL_JOB) {
    // The main agent's pick has no rule: a rule reset leaves it.
    if (part === 'rule') {
      const plan = await readUsagePlan(service, user.id)
      const kept = accountAgentModelSetting(await readAccountAgentModel(service, user.id))
      return NextResponse.json({ job: buildJobView(job, kept, await viewPlan(service, user.id, plan)) } satisfies AiJobMutationResponse)
    }
    try {
      await saveAgentModel(service, user.id, null)
    } catch (err) {
      return serverError('Could not reset the model', err instanceof Error ? err.message : String(err))
    }
  } else {
    try {
      const current = part ? (await readJobSettings(service, user.id, [job.key]))[0] ?? null : null
      const after = current && part ? settingAfterReset(current, part) : null
      if (after) left = { setting: await upsertJobSetting(service, user.id, after), stored: 'table' }
      else await deleteJobSetting(service, user.id, job.key)
    } catch (err) {
      // Before 729 there is no row to remove.
      if (!(err instanceof JobSettingsUnavailableError)) {
        return serverError('Could not reset the setting', err instanceof Error ? err.message : String(err))
      }
    }
  }

  const plan = await readUsagePlan(service, user.id)
  const body: AiJobMutationResponse = { job: buildJobView(job, left, await viewPlan(service, user.id, plan)) }
  return NextResponse.json(body)
}
