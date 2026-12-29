// Server-only: reads with the service client. Constants for clients: ./free-account.
import type { SupabaseClient } from '@supabase/supabase-js'
import { getServiceClient } from '@/lib/supabase/service'
import type { JobKey } from '@/lib/ai/jobs/catalog'
import { AGENT_NOT_SET_UP_MESSAGE, FREE_ACCOUNT_REASON, NEEDS_SEAT_CODE, NEEDS_SEAT_MESSAGE } from './free-account'

/**
 * The free account (migration 746), and the rule that it never spends our AI.
 *
 * Three layers, each refusing by default:
 *   1. check_ai_usage_limit answers `allowed: false, 'free_account'`, so every
 *      caller of the usage check refuses unless it does something about it.
 *   2. A caller whose work may run on the person's own coding agent says WHICH
 *      job it is (`ownAgent`, below). It is let past only when that job is set
 *      to their own agent now: naming a job is not enough.
 *   3. Where our models are actually called (refuseOurModels) a free account
 *      is refused again, whatever happened before: a fallback, a job whose
 *      setting changed, a caller nobody thought of.
 *
 * src/lib/billing/__tests__/free-account-callers.test.ts lists the callers
 * that opt in, and fails for one that isn't on the list.
 */

/** The job a caller's work runs as, or 'handed_over' for a call FROM the person's own agent, already working. */
export type OwnAgentWork = JobKey | 'handed_over'

/** Whether anyone may sign up with no card (open_signup, 740), for what the sign-up and pricing pages say. The database decides who gets in. */
export async function openSignupOn(): Promise<boolean> {
  try {
    const { data, error } = await getServiceClient().from('open_signup').select('enabled').maybeSingle()
    return !error && data?.enabled === true
  } catch {
    return false
  }
}

/** Give this person a free account. False when they can't have one (sign-up closed, unconfirmed email, mailbox taken). */
export async function startFreeAccount(userId: string): Promise<boolean> {
  try {
    const { data, error } = await getServiceClient().rpc('start_free_account', { p_user_id: userId })
    if (error) {
      console.error('[free-account] start failed:', error.message)
      return false
    }
    return data === 'started'
  } catch (err) {
    console.error('[free-account] start failed:', err instanceof Error ? err.message : err)
    return false
  }
}

/** Whether the caller has a free account to stand on (also while a subscription wins over it). False when it can't be read. */
export async function readMyFreeAccount(supabase: SupabaseClient): Promise<boolean> {
  try {
    const { data, error } = await supabase.rpc('my_free_account')
    return !error && data === true
  } catch {
    return false
  }
}

type FreeAccountLookup = (userId: string) => boolean | Promise<boolean>
const TEST_LOOKUP = Symbol.for('ni.freeAccountLookupForTests')
const testLookup = (): FreeAccountLookup | null => ((globalThis as Record<symbol, unknown>)[TEST_LOOKUP] as FreeAccountLookup | null | undefined) ?? null

/** TESTS ONLY (src/test/setup.ts): answer onFreeAccount without the database; null for the real read. */
export function setFreeAccountLookupForTests(lookup: FreeAccountLookup | null): void {
  ;(globalThis as Record<symbol, unknown>)[TEST_LOOKUP] = lookup
}

const isMissingFunction = (e: { code?: string } | null) => !!e && (e.code === 'PGRST202' || e.code === '42883')

/**
 * Whether the person is on a free account now: no subscription, plan or
 * override wins over it. A database without 746 has none. THROWS when it can't
 * be read: whoever asks is about to spend, and must not on a guess.
 */
export async function onFreeAccount(userId: string): Promise<boolean> {
  const forTests = testLookup()
  if (forTests) return forTests(userId)
  const { data, error } = await getServiceClient().rpc('is_free_account', { p_user_id: userId })
  if (isMissingFunction(error)) return false
  if (error) throw new Error(`free account check failed: ${error.message}`)
  return data === true
}

/** Our models were asked to run for a free account. */
export class FreeAccountError extends Error {
  readonly code = 'FREE_ACCOUNT'
  constructor(readonly what: string) {
    super(`${what} was not run: a free account doesn’t use our models`)
    this.name = 'FreeAccountError'
  }
}

/**
 * The last stop before one of our models (or a service we pay for) runs for a
 * person: throws FreeAccountError when they are on a free account. A system
 * job names no person (`null`): its workspace's owner's account counts, and
 * with no workspace either there is no account to check.
 */
export async function refuseOurModels(userId: string | null | undefined, what: string, workspaceId?: string | null): Promise<void> {
  if (!userId && testLookup()) return
  const payer = userId || (workspaceId ? await workspaceOwner(workspaceId) : null)
  if (payer && (await onFreeAccount(payer))) throw new FreeAccountError(what)
}

/** refuseOurModels as a yes or no, for a path that must not throw (texts): closed for a free account, and when it can't be read. */
export async function closedToFreeAccount(userId: string | null | undefined, what: string, workspaceId?: string | null): Promise<boolean> {
  try {
    await refuseOurModels(userId, what, workspaceId)
    return false
  } catch (err) {
    if (!isFreeAccountError(err)) console.error(`[free-account] ${what} held back, check failed:`, err instanceof Error ? err.message : err)
    return true
  }
}

/**
 * The same stop at the door our agents fetch their instructions through (the
 * internal spec routes): no instructions, so no model call. Null to go on;
 * a check that fails is a refusal too.
 */
export async function refuseAgentSpec(userId: string | null | undefined, what: string): Promise<Response | null> {
  try {
    await refuseOurModels(userId, what)
    return null
  } catch (err) {
    if (isFreeAccountError(err)) return Response.json({ error: NEEDS_SEAT_MESSAGE, code: NEEDS_SEAT_CODE }, { status: 403 })
    console.error('[free-account] spec check failed:', err instanceof Error ? err.message : err)
    return Response.json({ error: 'Usage check unavailable', code: 'BILLING_UNAVAILABLE' }, { status: 503 })
  }
}

/**
 * For something a person asked for and their own agent does, on a path with no
 * usage check of its own (a mail draft): on a free account whose agent isn't
 * set up, the refusal with why. Null for everyone else.
 */
export async function refuseWithoutOwnAgent(userId: string, work: OwnAgentWork): Promise<Response | null> {
  try {
    if (!(await onFreeAccount(userId)) || (await runsOnOwnAgent(userId, work))) return null
  } catch {
    return Response.json({ error: 'Usage check unavailable', code: 'BILLING_UNAVAILABLE' }, { status: 503 })
  }
  return Response.json({ error: AGENT_NOT_SET_UP_MESSAGE, message: AGENT_NOT_SET_UP_MESSAGE, reason: FREE_ACCOUNT_REASON }, { status: 429 })
}

async function workspaceOwner(workspaceId: string): Promise<string | null> {
  const { data, error } = await getServiceClient().from('member').select('user_id').eq('workspace_id', workspaceId).eq('role', 'owner').limit(1).maybeSingle<{ user_id: string | null }>()
  if (error) throw new Error(`workspace owner read failed: ${error.message}`)
  return data?.user_id ?? null
}

/** A FreeAccountError, also one that crossed a module copy or a step's JSON. Pure. */
export function isFreeAccountError(err: unknown): boolean {
  return err instanceof FreeAccountError || (!!err && typeof err === 'object' && (err as { name?: unknown }).name === 'FreeAccountError')
}

/** A usage row that says "free account". Pure. */
export function isFreeAccountUsage(row: { reason?: string | null } | null | undefined): boolean {
  return row?.reason === FREE_ACCOUNT_REASON
}

/**
 * Whether the job runs on the person's own coding agent, as they set it. An
 * unreadable setting is no. Whether its computer is awake is not asked here:
 * the job's own dispatch waits or skips.
 */
export async function runsOnOwnAgent(userId: string, work: OwnAgentWork): Promise<boolean> {
  if (work === 'handed_over') return true
  try {
    const svc = getServiceClient()
    const { isOwnAgentEngine } = await import('@/lib/ai/jobs/catalog')
    if (work === 'main_messages') {
      const { readConversationJobSetting } = await import('@/lib/ai/jobs/conversation-setting')
      const setting = await readConversationJobSetting(svc, userId, work)
      return !!setting && isOwnAgentEngine(setting.engine)
    }
    const { readJobSettings } = await import('@/lib/ai/jobs/store')
    const [setting] = await readJobSettings(svc, userId, [work])
    return !!setting && isOwnAgentEngine(setting.engine)
  } catch (err) {
    console.error('[free-account] job setting read failed:', err instanceof Error ? err.message : err)
    return false
  }
}

/** The usage row lets a free account past, because this work runs on the person's own agent. */
export async function freeAccountMayRun(userId: string, row: { reason?: string | null } | null | undefined, work: OwnAgentWork | undefined): Promise<boolean> {
  return !!work && isFreeAccountUsage(row) && (await runsOnOwnAgent(userId, work))
}

/** On a free account, or with nothing at all. */
const NO_SEAT_REASONS: ReadonlySet<string> = new Set([FREE_ACCOUNT_REASON, 'subscription_required'])

/** A usage row that says the person holds no paid seat. Pure. */
export function isNoSeatUsage(row: { reason?: unknown } | null | undefined): boolean {
  return typeof row?.reason === 'string' && NO_SEAT_REASONS.has(row.reason)
}

/**
 * True for a person who holds no paid seat, so may not start what Native
 * Intelligence pays for outside the AI usage log: coding runs in a cloud
 * sandbox, evals, prospecting and enrichment, texts and phone numbers, the
 * assistant dialling into a meeting. (Search data has its own gate,
 * src/lib/seo/plan.ts.)
 *
 * A ChatGPT plan and a demo workspace's visitor have their own rules at each
 * of these places and answer false here. When the usage check can't be read,
 * the free account is asked for by itself, and THROWS when that can't be read
 * either: whoever asks is about to spend.
 */
export async function lacksPaidSeat(userId: string | null | undefined): Promise<boolean> {
  if (!userId) return false
  const { data, error } = await getServiceClient().rpc('check_ai_usage_limit', { p_user_id: userId, p_chatgpt_plan: true })
  if (error) {
    console.error('[free-account] seat check failed:', error.message)
    return onFreeAccount(userId)
  }
  return isNoSeatUsage((Array.isArray(data) ? data[0] : data) as { reason?: unknown } | null | undefined)
}

export { NEEDS_SEAT_MESSAGE }
