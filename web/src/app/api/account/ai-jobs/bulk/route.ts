import { NextResponse } from 'next/server'
import { getServiceClient } from '@/lib/admin'
import { requireUser } from '@/lib/api-auth'
import { badRequest } from '@/lib/api-errors'
import type { AiJobsBulkResponse, AiJobsBulkResult } from '@/lib/ai/jobs/api-types'
import { jobDefinition, type JobKey } from '@/lib/ai/jobs/catalog'
import { deviceTokenRefusal } from '@/lib/ai/jobs/route-helpers'
import { parseBulkBody, resetJobSetting, saveJobSetting, viewPlan, type SettingOutcome } from '@/lib/ai/jobs/save-setting'
import { readUsagePlan } from '@/lib/ai/jobs/store'
import { buildJobView } from '@/lib/ai/jobs/view'
import { crossSiteRefusal } from '@/lib/security/same-origin'

/**
 * PUT /api/account/ai-jobs/bulk — many jobs' settings at once, for the
 * signed-in person ("Everything" on Settings › Model providers: one place and model
 * applied to every job that can take it).
 *
 * Body (AiJobsBulkBody): `{ items: [{ key, setting } | { key, reset: 'engine' }] }`,
 * one item per job. `setting` is the single save's body (AiJobSettingBody);
 * `reset: 'engine'` is DELETE [key]?part=engine. Each item goes through the
 * very steps the single save takes (save-setting.ts: the catalog, the plan,
 * the person's own computer, its yes), one after another (the main agent's
 * pick is kept in the account's metadata, and two rewrites at once could
 * undo each other).
 *
 * The answer (AiJobsBulkResponse) has one result per item, in order: the
 * job's row as GET shows it, or `{ ok: false, error, code }` with the same
 * code the single save would give. A refused item leaves that job as it was
 * and never stops the others; the answer is a 200 whatever each item did.
 * A malformed body (not JSON, no items, an unknown job, a job twice, an item
 * that is neither a setting nor a reset) is a 400 and writes nothing.
 *
 * As the single save: a request from another site or with a device token is
 * refused, and the settings are the person's own (a signed-in user, not a
 * workspace).
 */

export async function PUT(request: Request) {
  const crossSite = crossSiteRefusal(request)
  if (crossSite) return crossSite
  const refused = deviceTokenRefusal(request)
  if (refused) return refused
  const auth = await requireUser()
  if (auth instanceof Response) return auth
  const { user } = auth

  const raw = await request.json().catch(() => undefined)
  if (raw === undefined) return badRequest('The body must be JSON.')
  const parsed = parseBulkBody(raw)
  if (!parsed.ok) return badRequest(parsed.message)

  const service = getServiceClient()
  const plan = await readUsagePlan(service, user.id)
  const outcomes: Array<{ key: JobKey; outcome: SettingOutcome }> = []
  for (const item of parsed.items) {
    const job = jobDefinition(item.key)
    let outcome: SettingOutcome
    try {
      outcome = 'reset' in item ? await resetJobSetting(service, user.id, job, 'engine') : await saveJobSetting(service, user.id, job, item.setting, plan)
    } catch (err) {
      outcome = { ok: false, status: 500, code: 'INTERNAL', message: 'Could not save the setting', details: err instanceof Error ? err.message : String(err) }
    }
    outcomes.push({ key: item.key, outcome })
  }

  // The rows, built once from one read of the person's computers.
  const context = outcomes.some((o) => o.outcome.ok) ? await viewPlan(service, user.id, plan) : null
  const results: AiJobsBulkResult[] = outcomes.map(({ key, outcome }) =>
    outcome.ok
      ? { key, ok: true, job: buildJobView(jobDefinition(key), outcome.stored, context!) }
      : { key, ok: false, error: outcome.message, code: outcome.code },
  )
  const body: AiJobsBulkResponse = { results }
  return NextResponse.json(body)
}
