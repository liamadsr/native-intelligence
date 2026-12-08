import { NextResponse } from 'next/server'
import { getServiceClient } from '@/lib/admin'
import { requireUser } from '@/lib/api-auth'
import { apiError, badRequest, notFound } from '@/lib/api-errors'
import type { AiJobMutationResponse } from '@/lib/ai/jobs/api-types'
import { isJobKey, jobDefinition } from '@/lib/ai/jobs/catalog'
import { deviceTokenRefusal } from '@/lib/ai/jobs/route-helpers'
import { resetJobSetting, saveJobSetting, viewPlan, type SettingRefusal } from '@/lib/ai/jobs/save-setting'
import { readUsagePlan } from '@/lib/ai/jobs/store'
import { buildJobView } from '@/lib/ai/jobs/view'
import { crossSiteRefusal } from '@/lib/security/same-origin'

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
 *    (AGENT_NOT_ALLOWED: add it under Configured providers first); the agent's model and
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
 *
 * The checks and writes are save-setting.ts's, shared with the bulk save
 * (../bulk/route.ts).
 */

type Params = { params: Promise<{ key: string }> }

const asResponse = (r: SettingRefusal) => apiError(r.message, { status: r.status, code: r.code, details: r.details })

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
  const saved = await saveJobSetting(service, user.id, job, raw, plan)
  if (!saved.ok) return asResponse(saved)
  const body: AiJobMutationResponse = { job: buildJobView(job, saved.stored, await viewPlan(service, user.id, plan)) }
  return NextResponse.json(body)
}

export async function DELETE(request: Request, { params }: Params) {
  const ctx = await context(request, params)
  if (ctx instanceof Response) return ctx
  const { user, job } = ctx

  const part = new URL(request.url).searchParams.get('part')
  if (part !== null && part !== 'engine' && part !== 'rule') return badRequest("part must be 'engine' or 'rule'.")

  const service = getServiceClient()
  const reset = await resetJobSetting(service, user.id, job, part)
  if (!reset.ok) return asResponse(reset)

  const plan = await readUsagePlan(service, user.id)
  const body: AiJobMutationResponse = { job: buildJobView(job, reset.stored, await viewPlan(service, user.id, plan)) }
  return NextResponse.json(body)
}
