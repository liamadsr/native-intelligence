/**
 * The stored setting of a conversation job (the main agent's two jobs and
 * meetings), as ONE reader: the settings page's routes, the resolver and the
 * chat's spec rebuild all read it here, so what the page shows is what a turn
 * runs. Server only.
 *
 * 'main_messages' has two stores, and this file alone decides between them:
 *   - the account's `agent_model` (../agent-model-store.ts) keeps the plain
 *     "our models + a model" pick, which every older reader of it reads
 *     (Preferences, the composer, older apps);
 *   - a row in ai_job_setting (migration 729) keeps what the account can't: a
 *     computer's model or the person's own Claude Code (with its computer,
 *     model and effort) and the rule for when that computer isn't there.
 * The row is the setting when it names an engine other than our models.
 * Otherwise the account's pick is (a rule-only row lends it its rule). A row
 * on our models for this job is never written; one left by hand counts only
 * for its rule.
 *
 * 'main_scheduled' and 'meetings' are ordinary rows.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { readSavedAgentModel } from '../agent-model-store'
import type { ConversationEngineJobKey } from './catalog'
import { readJobSettings, type JobSetting } from './store'

/** The main agent's pick (a model id) as the setting of 'main_messages'. Pure. */
export function accountPickSetting(model: string): JobSetting {
  return {
    jobKey: 'main_messages',
    engine: 'ours',
    model,
    effort: null,
    deviceId: null,
    ifUnavailable: null,
    waitMinutes: null,
    waitThen: null,
    updatedAt: null,
  }
}

/** Where the effective setting of 'main_messages' came from. */
export type MainMessagesSource = 'table' | 'account'

/**
 * The effective setting of 'main_messages' from its row (or none) and the
 * account's pick (or none), with where it came from; null for Auto. Pure.
 */
export function mainMessagesSetting(row: JobSetting | null, pick: string | null): { setting: JobSetting; stored: MainMessagesSource } | null {
  if (row && row.jobKey === 'main_messages' && row.engine !== 'ours') return { setting: row, stored: 'table' }
  const rule = row && row.ifUnavailable !== null ? row : null
  if (pick) {
    const setting = accountPickSetting(pick)
    return {
      setting: rule ? { ...setting, ifUnavailable: rule.ifUnavailable, waitMinutes: rule.waitMinutes, waitThen: rule.waitThen } : setting,
      stored: 'account',
    }
  }
  if (rule) return { setting: { ...rule, model: null, effort: null, deviceId: null }, stored: 'table' }
  return null
}

/**
 * The person's stored setting for a conversation job, or null (Auto): its
 * row first, and for 'main_messages' the account's pick (mainMessagesSetting).
 * Never throws: a row that can't be read is no row (the account's pick still
 * stands), a pick that can't be read is no pick, as a spec that can't be built
 * would be. Before migration 729 there are no rows.
 */
export async function readConversationJobSetting(
  svc: SupabaseClient,
  userId: string,
  jobKey: ConversationEngineJobKey,
): Promise<JobSetting | null> {
  const rowLoad = Promise.resolve()
    .then(() => readJobSettings(svc, userId, [jobKey]))
    .then((rows) => rows.find((r) => r.jobKey === jobKey) ?? null)
    .catch((err) => {
      console.warn('[ai-jobs] conversation setting read failed:', err instanceof Error ? err.message : String(err))
      return null
    })
  if (jobKey !== 'main_messages') return rowLoad
  const pickLoad = Promise.resolve()
    .then(() => readSavedAgentModel(svc, userId))
    .catch(() => null)
  const [row, pick] = await Promise.all([rowLoad, pickLoad])
  return mainMessagesSetting(row, pick)?.setting ?? null
}
