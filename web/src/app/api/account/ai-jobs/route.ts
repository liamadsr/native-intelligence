import { NextResponse } from 'next/server'
import { getServiceClient } from '@/lib/admin'
import { requireUser } from '@/lib/api-auth'
import { serverError } from '@/lib/api-errors'
import { AGENT_MODEL_JOB, readAccountAgentModel } from '@/lib/ai/agent-model-store'
import type { AiJobsResponse } from '@/lib/ai/jobs/api-types'
import { planConnectionReady, planContextFromPlan, readJobSettingsState, readUsagePlan } from '@/lib/ai/jobs/store'
import { deviceTokenRefusal } from '@/lib/ai/jobs/route-helpers'
import { mainMessagesSetting } from '@/lib/ai/jobs/conversation-setting'
import { buildJobPlaces } from '@/lib/ai/jobs/places'
import { readJobCosts30d } from '@/lib/ai/jobs/cost'
import { buildAiJobsResponse, type StoredJobSetting } from '@/lib/ai/jobs/view'
import { readLocalComputers } from '@/lib/local-agent/local-model-calls'
import { readOwnAgentDevices } from '@/lib/local-agent/own-agent-devices'

/**
 * GET /api/account/ai-jobs — every AI job (src/lib/ai/jobs/catalog.ts),
 * grouped for the Models settings page: what Auto runs, the person's
 * setting, what the next run uses, the models and engines each may take
 * (premium ones marked when the plan locks them) and its 30-day cost (from
 * the usage ledger, src/lib/ai/jobs/cost.ts; null when it cannot be read). The shape is AiJobsResponse
 * (src/lib/ai/jobs/api-types.ts).
 *
 * Settings are the person's own, across their workspaces, so the route needs
 * a signed-in user, not a workspace. A device token (the hardware's `nid_…`)
 * is refused: it is no signed-in session.
 *
 * The main agent's own messages read their row or the account's pick, as
 * the chat reads them (conversation-setting.ts). Before migration 729 there
 * is no table: `settingsAvailable` is false, and only that job's pick on our
 * models can be saved (to the account).
 *
 * `places` lists every place besides our models, ready or not (places.ts),
 * from the computers already read here: no read of its own.
 */
export async function GET(request: Request) {
  const refused = deviceTokenRefusal(request)
  if (refused) return refused
  const auth = await requireUser()
  if (auth instanceof Response) return auth
  const { user } = auth

  const service = getServiceClient()
  let state: Awaited<ReturnType<typeof readJobSettingsState>>
  let plan: Awaited<ReturnType<typeof readUsagePlan>>
  let costs: Awaited<ReturnType<typeof readJobCosts30d>>
  let mainPick: Awaited<ReturnType<typeof readAccountAgentModel>>
  let planConnected = false
  let localComputers: Awaited<ReturnType<typeof readLocalComputers>> = []
  let ownAgentDevices: Awaited<ReturnType<typeof readOwnAgentDevices>> = []
  try {
    // The 30-day costs never fail the page: null (cost30d stays null) on any error or past a short wait.
    ;[state, plan, costs, mainPick, planConnected, localComputers, ownAgentDevices] = await Promise.all([
      readJobSettingsState(service, user.id),
      readUsagePlan(service, user.id),
      readJobCosts30d(service, user.id),
      readAccountAgentModel(service, user.id),
      // Whether a job set to the ChatGPT plan runs on it (false on any error).
      planConnectionReady(service, user.id).catch(() => false),
      // The computers a job can think on (none on any error, or before 733).
      readLocalComputers(service, user.id),
      // The computers whose own coding agent may run background jobs (none on any error, or before 734).
      readOwnAgentDevices(service, user.id),
    ])
  } catch (err) {
    return serverError('Could not read your AI job settings', err instanceof Error ? err.message : String(err))
  }

  const settings = new Map<string, StoredJobSetting>(state.settings.map((s) => [s.jobKey, { setting: s, stored: 'table' }]))
  // The main agent's own messages: its row or the account's pick, as the chat reads it (conversation-setting.ts).
  const main = mainMessagesSetting(state.settings.find((s) => s.jobKey === AGENT_MODEL_JOB) ?? null, mainPick)
  if (main) settings.set(AGENT_MODEL_JOB, main)
  else settings.delete(AGENT_MODEL_JOB)

  const body: AiJobsResponse = buildAiJobsResponse(settings, {
    plan,
    planContext: { ...planContextFromPlan(plan), planConnected },
    settingsAvailable: state.available,
    costs,
    localComputers,
    ownAgentDevices,
    // Every place besides our models, from the reads above (no read of its own).
    places: buildJobPlaces({ plan, planConnected, devices: ownAgentDevices, ready: localComputers }),
  })
  return NextResponse.json(body)
}
