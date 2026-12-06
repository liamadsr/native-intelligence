/**
 * Where the person's pick for their main agent's model (./agent-model.ts) is
 * kept: the account's `user_metadata.agent_model`, beside the agent's name
 * and look (api/account/profile). Server only: it reads and writes through
 * the service client's admin API, keyed on the user the caller already
 * verified.
 *
 * The pick is the setting of the AI job 'main_messages' (Main agent, my
 * messages; docs/plans/models-and-jobs.md), and in phase 1 THE ACCOUNT IS ITS
 * ONLY STORE: no ai_job_setting row is ever written or read for that job
 * (./jobs/store.ts ACCOUNT_KEPT_JOBS). Every reader and writer goes through
 * here: the chat's turn (chat-run-rebuild.ts), the old route
 * (/api/account/agent-model) and the Models page's routes
 * (/api/account/ai-jobs). So code from before the job settings, code after,
 * and a roll-back between them all read and write the one value, and nothing
 * can hold a second copy that disagrees with it.
 *
 * The pick covers the person's own messages only: scheduled turns are the
 * job 'main_scheduled', which has no pick from here, so they run Auto.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { AGENT_MODEL_FIELD, parseAgentModel, type AgentModelId } from './agent-model'
import { readUsagePlan, type JobUsagePlan } from './jobs/store'

/** The job the main agent's pick is the setting of. */
export const AGENT_MODEL_JOB = 'main_messages' as const

/**
 * The model the person saved for their main agent, checked: a model id, or
 * null for Auto (nothing saved, or something that isn't a pick). Throws when
 * the account can't be read (the Models page says so rather than showing
 * Auto).
 */
export async function readAccountAgentModel(supabase: SupabaseClient, userId: string): Promise<AgentModelId | null> {
  const { data, error } = await supabase.auth.admin.getUserById(userId)
  if (error) throw error
  const metadata = (data?.user?.user_metadata ?? {}) as Record<string, unknown>
  return parseAgentModel(metadata[AGENT_MODEL_FIELD])
}

/**
 * The model the person saved for their main agent (readAccountAgentModel),
 * for a turn: a failed read runs the turn on Auto rather than failing it, as
 * a spec that can't be built would; it says so in the logs.
 */
export async function readSavedAgentModel(supabase: SupabaseClient, userId: string): Promise<AgentModelId | null> {
  try {
    return await readAccountAgentModel(supabase, userId)
  } catch (err) {
    console.warn('[agent-model] could not read the saved model, running Auto:', err instanceof Error ? err.message : String(err))
    return null
  }
}

/**
 * Save the person's pick (null: Auto) on their account. GoTrue merges
 * `user_metadata` key by key: the name, the look and the rest stay as they
 * are. Auto is saved as null, which reads back as Auto. Throws when the
 * account doesn't take it: the caller then reports a failed save, and the
 * account still holds the pick it had, which every reader reads.
 */
export async function saveAgentModel(supabase: SupabaseClient, userId: string, model: AgentModelId | null): Promise<void> {
  const { error } = await supabase.auth.admin.updateUserById(userId, { user_metadata: { [AGENT_MODEL_FIELD]: model } })
  if (error) throw error
}

/**
 * What the setting may offer, from the person's plan: `chatgpt` (the free
 * tier: their ChatGPT plan's model runs, nothing to pick), `paid` (every
 * model) or `unpaid` (no premium model). The usage check the chat runs each
 * turn, with the same opt-in, so the setting and the turn agree. Null when
 * the check fails: the setting then offers every model, and the turn still
 * applies the plan.
 */
export type AgentModelPlan = JobUsagePlan

export async function readAgentModelPlan(supabase: SupabaseClient, userId: string): Promise<AgentModelPlan | null> {
  return readUsagePlan(supabase, userId)
}
