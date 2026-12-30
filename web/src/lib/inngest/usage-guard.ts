import type { SupabaseClient } from '@supabase/supabase-js'
import { DEMO_ONLY_REASON, demoVisitorOutside } from '@/lib/demo/demo-mode'
import { NonRetriableError } from 'inngest'
import { getServiceClient } from '@/lib/supabase/service'
import { NEEDS_SEAT_MESSAGE } from '@/lib/billing/free-account'
import { freeAccountMayRun, lacksPaidSeat, type OwnAgentWork } from '@/lib/billing/free-account.server'
import { isChatGptPlanUsage } from '@/lib/chatgpt/plan-models'

/**
 * Usage gate for background (Inngest) AI jobs (P1-4).
 *
 * Unlike the request-path `checkUsageLimits` (which throws a 429 Response),
 * background jobs need a non-Response signal. This calls the same
 * check_ai_usage_limit RPC and throws a NonRetriableError when the user is over
 * their limit — so Inngest fails the run immediately instead of burning retries
 * on work that will always be blocked.
 *
 * Fails OPEN on RPC/infra error (returns without throwing): a background job is
 * lower-stakes than a live request, and Inngest already retries transient
 * failures. The request-path gate is the authoritative fail-closed guard.
 */
/**
 * A demo workspace's visitor (migration 669) holds no seat anywhere else: a
 * job that runs in another workspace is refused, as the request path refuses
 * it (checkUsageLimits). So is one whose caller names no workspace: a job
 * that cannot say where it runs does not run for a visitor. Every caller
 * here passes its workspace; nobody but a visitor is affected by one that
 * does not.
 */
async function refuseDemoVisitorElsewhere(userId: string, row: { reason?: string | null } | null | undefined, workspaceId: string | null | undefined): Promise<void> {
  if (await demoVisitorOutside(row, workspaceId)) {
    throw new NonRetriableError(`Usage limit reached for user ${userId} (${DEMO_ONLY_REASON}); skipping background AI job.`)
  }
}

/**
 * `ownAgent`: the job this work runs as, for one that can go to the person's
 * own coding agent (checkUsageLimits' option of the same name). A free account
 * (migration 746) passes only while that job is set to their own agent.
 */
export interface GuardOptions {
  ownAgent?: OwnAgentWork
}

export async function guardBackgroundUsage(userId: string | null | undefined, workspaceId?: string | null, opts: GuardOptions = {}): Promise<void> {
  if (!userId) return // unattributed system jobs (e.g. weaver) — see caller notes
  const supabase = getServiceClient()
  const { data, error } = await supabase.rpc('check_ai_usage_limit', { p_user_id: userId })
  if (error) {
    console.error('[usage-guard] check_ai_usage_limit failed (allowing):', error.message)
    return
  }
  const row = Array.isArray(data) ? data[0] : data
  if (row && row.allowed === false && !(await freeAccountMayRun(userId, row, opts.ownAgent))) {
    throw new NonRetriableError(
      `Usage limit reached for user ${userId} (${row.reason ?? 'blocked'}); skipping background AI job.`,
    )
  }
  await refuseDemoVisitorElsewhere(userId, row, workspaceId)
}

/**
 * For a job that buys data (prospecting, enrichment): paid for outside the AI
 * usage log, so no cap sees it, and refused without a paid seat. Beside the usage guard, not instead of it.
 */
export async function guardPaidData(userId: string | null | undefined): Promise<void> {
  if (await lacksPaidSeat(userId)) {
    // Its message is stored on the run and shown: no account number in it.
    throw new NonRetriableError(NEEDS_SEAT_MESSAGE)
  }
}

/** Both guards, for a run that uses AI and buys data (prospecting). */
export async function guardPaidDataRun(userId: string | null | undefined, workspaceId?: string | null): Promise<void> {
  await guardPaidData(userId)
  await guardBackgroundUsage(userId, workspaceId)
}

/**
 * guardBackgroundUsage for a job whose model work can run on the person's own
 * ChatGPT plan (the free tier, src/lib/chatgpt/plan-route.ts): the same gate
 * with the plan opt-in (check_ai_usage_limit(user, true), migration 409),
 * resolving to whether the person runs on their plan. The job passes that on
 * (runUtilityTask's `chatgptPlan`), so a free user's job runs on their plan;
 * everyone else is gated exactly as by guardBackgroundUsage, with the same
 * fail-open posture (an RPC error or no person reads as no plan).
 */
export async function guardBackgroundUsageOnPlan(userId: string | null | undefined, workspaceId?: string | null, opts: GuardOptions = {}): Promise<{ chatgptPlan: boolean }> {
  if (!userId) return { chatgptPlan: false }
  const supabase = getServiceClient()
  const { data, error } = await supabase.rpc('check_ai_usage_limit', { p_user_id: userId, p_chatgpt_plan: true })
  if (error) {
    console.error('[usage-guard] check_ai_usage_limit failed (allowing):', error.message)
    return { chatgptPlan: false }
  }
  const row = Array.isArray(data) ? data[0] : data
  if (row && row.allowed === false && !(await freeAccountMayRun(userId, row, opts.ownAgent))) {
    throw new NonRetriableError(
      `Usage limit reached for user ${userId} (${row.reason ?? 'blocked'}); skipping background AI job.`,
    )
  }
  await refuseDemoVisitorElsewhere(userId, row, workspaceId)
  return { chatgptPlan: isChatGptPlanUsage(row) }
}

/**
 * The same gate as a boolean, for a caller deciding whether to ENQUEUE AI work
 * at all (the triage reconciler: a fire for a user without a subscription only
 * fails `subscription_required` downstream and sends a `work_failed` notice).
 * Reads the same check_ai_usage_limit row run-skill's gate reads, with the same
 * posture: blocked only on an explicit `allowed: false`; an RPC error or an
 * empty row fails OPEN (the downstream gate still runs). Opted in to the
 * ChatGPT free tier as run-skill's gate is: a person on their own plan is
 * allowed, and their run goes on the plan there.
 */
export async function isUsageAllowed(
  supabase: SupabaseClient,
  userId: string,
  workspaceId?: string | null,
  opts: GuardOptions = {},
): Promise<boolean> {
  const { data, error } = await supabase.rpc('check_ai_usage_limit', { p_user_id: userId, p_chatgpt_plan: true })
  if (error) {
    console.error('[usage-guard] check_ai_usage_limit failed (allowing):', error.message)
    return true
  }
  const row = Array.isArray(data) ? data[0] : data
  if (await demoVisitorOutside(row as { reason?: string | null } | null, workspaceId)) return false
  if (!row || (row as { allowed?: boolean }).allowed !== false) return true
  return freeAccountMayRun(userId, row as { reason?: string | null }, opts.ownAgent)
}
