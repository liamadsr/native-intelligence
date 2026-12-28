// Server-only: reads with the service client. Constants for clients: ./open-trial.
import 'server-only'
import type { SupabaseClient } from '@supabase/supabase-js'
import { getServiceClient } from '@/lib/supabase/service'
import { OPEN_TRIAL_LIMIT_REASON, OPEN_TRIAL_REASON } from './open-trial'

/**
 * Open sign-up (migration 740): any email address, no card, a trial held to an
 * AI cap per person and one for everyone. One row, `open_signup`, switches it;
 * off (the default) is the work email and the card. Everything here answers
 * "off" when the row can't be read, a server without the migration included.
 */

/** Whether open sign-up is on, for what the sign-up and pricing pages say. The database decides who gets in. */
export async function openSignupOn(): Promise<boolean> {
  try {
    const { data, error } = await getServiceClient().from('open_signup').select('enabled').maybeSingle()
    return !error && data?.enabled === true
  } catch {
    return false
  }
}

/** Start this person's no-card trial. False when they can't have one (off, had one, no room left, unconfirmed email). */
export async function startOpenTrial(userId: string): Promise<boolean> {
  try {
    const { data, error } = await getServiceClient().rpc('start_open_trial', { p_user_id: userId })
    if (error) {
      console.error('[open-trial] start failed:', error.message)
      return false
    }
    return data === 'started'
  } catch (err) {
    console.error('[open-trial] start failed:', err instanceof Error ? err.message : err)
    return false
  }
}

export interface OpenTrial {
  endsAt: string
  capUsd: number
  spentUsd: number
}

/** The caller's own no-card trial, running or over; null when they never had one (or it can't be read). */
export async function readMyOpenTrial(supabase: SupabaseClient): Promise<OpenTrial | null> {
  try {
    const { data, error } = await supabase.rpc('my_open_trial')
    if (error) return null
    const row = (Array.isArray(data) ? data[0] : data) as { ends_at?: unknown; cap_usd?: unknown; spent_usd?: unknown } | null | undefined
    if (typeof row?.ends_at !== 'string') return null
    return { endsAt: row.ends_at, capUsd: Number(row.cap_usd ?? 0), spentUsd: Number(row.spent_usd ?? 0) }
  } catch {
    return null
  }
}

/** On a no-card trial, or with nothing at all: a trial that ended, or an account that never started one. */
const NO_SEAT_REASONS: ReadonlySet<string> = new Set([OPEN_TRIAL_REASON, OPEN_TRIAL_LIMIT_REASON, 'subscription_required'])

/**
 * True for a person who holds no paid seat, so may not start what Native
 * Intelligence pays for outside the AI usage log: coding runs in a cloud
 * sandbox, evals, prospecting and enrichment, texts and phone numbers, the
 * assistant dialling into a meeting. No trial cap sees that spend. (Search
 * data has its own gate, src/lib/seo/plan.ts.)
 *
 * A ChatGPT plan and a demo workspace's visitor have their own rules at each
 * of these places and answer false here. So does a check that can't be read:
 * those places then behave as they did before.
 */
export async function lacksPaidSeat(userId: string | null | undefined): Promise<boolean> {
  if (!userId) return false
  try {
    const { data, error } = await getServiceClient().rpc('check_ai_usage_limit', { p_user_id: userId, p_chatgpt_plan: true })
    if (error) {
      console.error('[open-trial] seat check failed (running as before):', error.message)
      return false
    }
    const row = (Array.isArray(data) ? data[0] : data) as { reason?: unknown } | null | undefined
    return typeof row?.reason === 'string' && NO_SEAT_REASONS.has(row.reason)
  } catch (err) {
    console.error('[open-trial] seat check failed (running as before):', err instanceof Error ? err.message : err)
    return false
  }
}
