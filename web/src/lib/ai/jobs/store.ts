/**
 * A person's AI job settings (migration 729, public.ai_job_setting): read,
 * save and reset, through the service client, keyed on a user the caller
 * already verified. Server only.
 *
 * No row is Auto (the job's catalog default). A row is checked against the
 * catalog when it is read: one naming a job or an engine the code doesn't
 * know is dropped, so a job retired in code needs no migration.
 *
 * Before migration 729 is applied the table isn't there: a read then finds
 * no rows (every job runs Auto) and a write throws JobSettingsUnavailableError.
 *
 * The main agent's own messages ('main_messages') keep their plain "our
 * models + a model" pick on the account (../agent-model-store.ts), which every
 * older reader of `agent_model` reads. A row here for that job holds what the
 * account can't: another engine (a computer's model, the person's Claude
 * Code) and its rule. Which of the two is the setting is decided in one place
 * (./conversation-setting.ts mainMessagesSetting); read it with
 * readConversationJobSetting there, not from this file.
 */
import { FREE_ACCOUNT_REASON } from '@/lib/billing/free-account'
import type { SupabaseClient } from '@supabase/supabase-js'
import { isChatGptPlanUsage } from '@/lib/chatgpt/plan-models'
import { autoEscalationEnabled } from '../model-route'
import {
  IF_UNAVAILABLE,
  WAIT_THEN,
  isJobEngine,
  isJobKey,
  type JobEngine,
  type JobIfUnavailable,
  type JobKey,
  type JobWaitThen,
} from './catalog'

export const AI_JOB_SETTING_TABLE = 'ai_job_setting'

/** The columns a read selects, in the table's order. */
const COLUMNS = 'job_key, engine, model, effort, device_id, if_unavailable, wait_minutes, wait_then, updated_at'

/** A person's setting for one job, as the app uses it. */
export interface JobSetting {
  jobKey: JobKey
  engine: JobEngine
  /** Null: the engine's default (on our models, the job's catalog default). */
  model: string | null
  /** Null: the job's default effort. Text: a computer's coding agent brings its own levels. */
  effort: string | null
  /** The computer, for a computer engine; null otherwise. */
  deviceId: string | null
  /** Null: the job's own rule (by its urgency). */
  ifUnavailable: JobIfUnavailable | null
  waitMinutes: number | null
  waitThen: JobWaitThen | null
  /** When it was saved; null for a pick read from the account (no row yet). */
  updatedAt: string | null
}

/** What a save writes. */
export type JobSettingInput = Omit<JobSetting, 'updatedAt'>

/** The table as PostgREST returns it. */
export interface JobSettingRow {
  job_key: string
  engine: string
  model: string | null
  effort: string | null
  device_id: string | null
  if_unavailable: string | null
  wait_minutes: number | null
  wait_then: string | null
  updated_at: string | null
}

/** A save or a reset found no table: migration 729 is not applied. */
export class JobSettingsUnavailableError extends Error {
  constructor() {
    super('AI job settings are not available yet (migration 729 is not applied)')
    this.name = 'JobSettingsUnavailableError'
  }
}

/**
 * A save the table's checks refused for its engine: an engine newer than the
 * database's lists (GitHub Copilot before migration 737). Postgres's
 * check_violation (23514).
 */
export class JobEngineNotStoredError extends Error {
  constructor(readonly engine: string) {
    super(`ai_job_setting does not take engine ${engine} yet (a migration is not applied)`)
    this.name = 'JobEngineNotStoredError'
  }
}

/** PostgREST's "no such table in its schema cache", or Postgres's own "no such relation". */
export function isMissingTableError(error: { code?: string | null } | null | undefined): boolean {
  return error?.code === 'PGRST205' || error?.code === '42P01'
}

/** A row, checked: null when it names a job or an engine the code doesn't know. Pure. */
export function parseJobSettingRow(row: JobSettingRow): JobSetting | null {
  if (!isJobKey(row.job_key) || !isJobEngine(row.engine)) return null
  const ifUnavailable = (IF_UNAVAILABLE as readonly string[]).includes(row.if_unavailable ?? '') ? (row.if_unavailable as JobIfUnavailable) : null
  const waitThen = (WAIT_THEN as readonly string[]).includes(row.wait_then ?? '') ? (row.wait_then as JobWaitThen) : null
  return {
    jobKey: row.job_key,
    engine: row.engine,
    model: typeof row.model === 'string' && row.model ? row.model : null,
    effort: typeof row.effort === 'string' && row.effort ? row.effort : null,
    deviceId: typeof row.device_id === 'string' && row.device_id ? row.device_id : null,
    ifUnavailable,
    waitMinutes: ifUnavailable === 'wait' && typeof row.wait_minutes === 'number' ? row.wait_minutes : null,
    waitThen: ifUnavailable === 'wait' ? waitThen : null,
    updatedAt: typeof row.updated_at === 'string' ? row.updated_at : null,
  }
}

/** A setting as its row (the columns a save writes). Pure. */
export function jobSettingToRow(userId: string, setting: JobSettingInput, now: string): Record<string, unknown> {
  const wait = setting.ifUnavailable === 'wait'
  return {
    user_id: userId,
    job_key: setting.jobKey,
    engine: setting.engine,
    model: setting.model,
    effort: setting.effort,
    device_id: setting.deviceId,
    if_unavailable: setting.ifUnavailable,
    wait_minutes: wait ? setting.waitMinutes : null,
    wait_then: wait ? setting.waitThen : null,
    updated_at: now,
  }
}

/**
 * The person's settings, one query: all of them, or only `keys`. No table
 * (before 729): none. Any other failure throws; callers on a model's path
 * catch it and run Auto (resolveJobs does).
 */
export async function readJobSettings(supabase: SupabaseClient, userId: string, keys?: readonly JobKey[]): Promise<JobSetting[]> {
  return (await readJobSettingsState(supabase, userId, keys)).settings
}

/** readJobSettings, also saying whether the table is there (false before migration 729). */
export async function readJobSettingsState(
  supabase: SupabaseClient,
  userId: string,
  keys?: readonly JobKey[],
): Promise<{ settings: JobSetting[]; available: boolean }> {
  const wanted = keys ? [...keys] : undefined
  if (wanted && wanted.length === 0) return { settings: [], available: true }
  let query = supabase.from(AI_JOB_SETTING_TABLE).select(COLUMNS).eq('user_id', userId)
  if (wanted) query = wanted.length === 1 ? query.eq('job_key', wanted[0]) : query.in('job_key', [...wanted])
  const { data, error } = await query
  if (error) {
    if (isMissingTableError(error)) return { settings: [], available: false }
    throw new Error(`ai_job_setting read failed: ${error.message}`)
  }
  const settings = ((data ?? []) as JobSettingRow[])
    .map(parseJobSettingRow)
    .filter((s): s is JobSetting => s !== null)
  return { settings, available: true }
}

/** The engine and device checks whose refusal means the database's lists don't take the engine yet (737). */
const ENGINE_CHECKS = ['ai_job_setting_engine_check', 'ai_job_setting_device_check'] as const

/** A check violation (23514) of one of ENGINE_CHECKS, named in the error's message or details; any other check is not. */
function isEngineCheckViolation(error: { code?: string; message?: string; details?: string | null }): boolean {
  if (error.code !== '23514') return false
  const said = `${error.message ?? ''}\n${error.details ?? ''}`
  return ENGINE_CHECKS.some((name) => said.includes(name))
}

/** Save the person's setting for one job (insert or replace). Returns what was saved. */
export async function upsertJobSetting(supabase: SupabaseClient, userId: string, setting: JobSettingInput, now = new Date().toISOString()): Promise<JobSetting> {
  const { data, error } = await supabase
    .from(AI_JOB_SETTING_TABLE)
    .upsert(jobSettingToRow(userId, setting, now), { onConflict: 'user_id,job_key' })
    .select(COLUMNS)
    .single()
  if (error) {
    if (isMissingTableError(error)) throw new JobSettingsUnavailableError()
    if (isEngineCheckViolation(error)) throw new JobEngineNotStoredError(setting.engine)
    throw new Error(`ai_job_setting save failed: ${error.message}`)
  }
  const saved = parseJobSettingRow(data as JobSettingRow)
  if (!saved) throw new Error('ai_job_setting save returned an unreadable row')
  return saved
}

/** Reset one job to Auto: its row goes. Resetting a job with no row is not an error. */
export async function deleteJobSetting(supabase: SupabaseClient, userId: string, jobKey: JobKey): Promise<void> {
  const { error } = await supabase.from(AI_JOB_SETTING_TABLE).delete().eq('user_id', userId).eq('job_key', jobKey)
  if (error) {
    if (isMissingTableError(error)) throw new JobSettingsUnavailableError()
    throw new Error(`ai_job_setting reset failed: ${error.message}`)
  }
}

// ── The person's plan ────────────────────────────────────────────────────────

/**
 * What the person's plan lets a setting do: `chatgpt` (a free account on its
 * own ChatGPT plan: the plan's fixed models run), `paid` (every model) or
 * `unpaid` (no premium model), or `free_account` (their own coding agent only,
 * none of our models: migration 746). Null when the check failed.
 */
export type JobUsagePlan = 'chatgpt' | 'paid' | 'unpaid' | 'free_account'

/** The usage check's row, as the chat reads it (check_ai_usage_limit). */
export interface UsagePlanRow {
  reason?: string | null
  is_paid_plan?: boolean | null
}

/** The plan a usage row says. Pure. */
export function usagePlanFromRow(row: UsagePlanRow | null | undefined): JobUsagePlan {
  if (isChatGptPlanUsage(row)) return 'chatgpt'
  if (row?.reason === FREE_ACCOUNT_REASON) return 'free_account'
  return row?.is_paid_plan === true ? 'paid' : 'unpaid'
}

/**
 * The usage check the chat runs each turn, with the same opt-in to the
 * ChatGPT plan, so a setting and a run agree. Null when the check fails.
 */
export async function readUsagePlanRow(supabase: SupabaseClient, userId: string): Promise<UsagePlanRow | null> {
  const { data, error } = await supabase.rpc('check_ai_usage_limit', { p_user_id: userId, p_chatgpt_plan: true })
  if (error) {
    console.warn('[ai-jobs] plan check failed:', error.message)
    return null
  }
  return ((Array.isArray(data) ? data[0] : undefined) as UsagePlanRow | undefined) ?? {}
}

/** The person's plan (null when the check failed). */
export async function readUsagePlan(supabase: SupabaseClient, userId: string): Promise<JobUsagePlan | null> {
  const row = await readUsagePlanRow(supabase, userId)
  return row ? usagePlanFromRow(row) : null
}

/** What the resolver needs from the plan. */
export interface JobPlanContext {
  /** A premium model may run: a paid plan, and the Strong kill switch off (AUTO_MODEL_ESCALATION). */
  premiumAllowed: boolean
  /** A free account on its own ChatGPT plan: the plan's fixed models run. */
  chatgptPlan: boolean
  /**
   * A ChatGPT plan is connected and can run (plan_enabled, not revoked): a
   * job set to the plan runs on it (phase 2). Undefined: not read (the
   * resolver reads it when a setting names the plan); false: Auto.
   */
  planConnected?: boolean
  /**
   * A free account (migration 746): only the person's own coding agent runs
   * its jobs, never our models. The resolver turns every rule that falls back
   * to them into one that waits or skips.
   */
  freeAccount?: boolean
}

/**
 * Whether the person's ChatGPT connection can run plan calls now: connected
 * with the plan scope, and not revoked (an exhausted plan still counts: its
 * call fails over as every plan call does). One read of chatgpt_connection.
 */
export async function planConnectionReady(supabase: SupabaseClient, userId: string): Promise<boolean> {
  const { data, error } = await supabase.from('chatgpt_connection').select('plan_enabled, status').eq('user_id', userId).maybeSingle()
  if (error || !data) return false
  const row = data as { plan_enabled?: boolean | null; status?: string | null }
  return row.plan_enabled === true && row.status !== 'revoked'
}

/**
 * The plan context from the usage row a caller already has (as the chat
 * computes it: is_paid_plan and the kill switch). No row (a failed check):
 * no premium, not the plan. Pure but for the env read.
 */
export function planContextFromUsage(row: UsagePlanRow | null | undefined, env: Record<string, string | undefined> = process.env): JobPlanContext {
  return {
    premiumAllowed: row?.is_paid_plan === true && autoEscalationEnabled(env),
    chatgptPlan: isChatGptPlanUsage(row),
    ...(row?.reason === FREE_ACCOUNT_REASON ? { freeAccount: true } : {}),
  }
}

/** The plan context from a JobUsagePlan (as the settings page reads it). Pure but for the env read. */
export function planContextFromPlan(plan: JobUsagePlan | null, env: Record<string, string | undefined> = process.env): JobPlanContext {
  return { premiumAllowed: plan === 'paid' && autoEscalationEnabled(env), chatgptPlan: plan === 'chatgpt', ...(plan === 'free_account' ? { freeAccount: true } : {}) }
}
