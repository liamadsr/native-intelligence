import { NextResponse } from 'next/server'
import type { SupabaseClient } from '@supabase/supabase-js'
import type Stripe from 'stripe'
import { adminBilling, requireAdmin } from '@/lib/admin'
import { apiError, serverError, unauthorized } from '@/lib/api-errors'
import { addPlan, parseSavePlan, readAdminPlans, savePlan, SavePlanError, saveSettings } from '@/lib/billing/admin-plans.server'

/**
 * The admin page "Plans and prices", the only place a price is set.
 *
 *   GET    everything on the page (AdminPlansData)
 *   POST   { name }: add a plan, hidden until it is shown → { id }
 *   PUT    SavePlanInput: save a plan and its prices → { moving }
 *   PATCH  { creditAmounts?, percentAdded?, compare? }: credits and the compare list
 *
 * The database and the Stripe account are the ones of the environment picked in
 * the admin's switcher, always the same of the two.
 */
async function admin(run: (deps: { service: SupabaseClient; stripe: Stripe | null; by: string }) => Promise<unknown>): Promise<Response> {
  let user
  try {
    user = await requireAdmin()
  } catch {
    return unauthorized()
  }
  try {
    const name = (user.user_metadata?.full_name ?? user.user_metadata?.name) as string | undefined
    return NextResponse.json(await run({ ...(await adminBilling()), by: name?.trim().split(/\s+/)[0] || user.email || 'an admin' }))
  } catch (err) {
    if (err instanceof SavePlanError) return apiError(err.message, { status: err.status })
    console.error('[admin/ai-plans]', err)
    return serverError('That didn’t work, and nothing was saved.')
  }
}

const json = (request: Request) => request.json().catch(() => null)

export const GET = () => admin(({ service, stripe }) => readAdminPlans(service, !!stripe))
export const POST = async (request: Request) => {
  const body = await json(request)
  return admin(async ({ service }) => ({ id: await addPlan(service, body?.name) }))
}
export const PUT = async (request: Request) => {
  const body = await json(request)
  return admin((deps) => savePlan(deps, parseSavePlan(body)))
}
export const PATCH = async (request: Request) => {
  const body = await json(request)
  return admin(async ({ service, by }) => {
    await saveSettings(service, by, body)
    return { ok: true }
  })
}
