/**
 * A setting chooses the model; it never lifts a cap. A person's setting that
 * names a Strong (or dearer) model counts against the same daily Strong cap,
 * kill switch and plan gate as a Strong model the agent or the rules chose
 * (model-escalation-budget.ts grantStrong: STRONG_DAILY_CAP a UTC day). When
 * the cap refuses it, the run takes what it would run with no setting, never
 * the setting's model. A cheaper setting is always honoured: it asks no cap.
 *
 * "Strong or dearer" is the catalog's premium test (isPremiumModel: the plan
 * clamp's PREMIUM_MODELS and the roster's strong models), and only where the
 * pick is not what Auto runs anyway (pickNeedsPaidPlan): Auto's own model is
 * never gated, as the plan gate never gates it.
 *
 * One escalation per key: a run that was granted under its key (`run:<id>`,
 * the key the helper start and the rules use) keeps it when its spec is
 * rebuilt for a later turn, even once the person reaches the cap, so a run
 * never changes model halfway. The grant's marker is found by its
 * idempotency key (migration 278, ai_usage_idempotency).
 */
import 'server-only'
import type { SupabaseClient } from '@supabase/supabase-js'
import { grantStrong, type StrongGrantDeps } from '../model-escalation-budget'
import { ESCALATION_FEATURE, autoEscalationEnabled } from '../model-route'
import { jobDefinition, type JobKey } from './catalog'
import { pickNeedsPaidPlan } from './resolve'

/** What the cap is asked under: who, where, and the key that names this one escalation. */
export interface SettingCapArgs {
  userId: string
  workspaceId: string
  /** Names the escalation once (`run:<agent_run id>`, a skill run's escalation key). */
  key: string
  /** For the marker's log: 'background_helper', 'skill_run'. */
  surface: string
}

export type SettingGate = { ok: true; strong: boolean } | { ok: false; reason: 'plan' | 'daily_cap' }

export interface SettingGateDeps extends StrongGrantDeps {
  /** Whether this key already holds a grant (default: its marker in ai_usage_idempotency). */
  alreadyGranted?: (supabase: SupabaseClient, key: string) => Promise<boolean>
}

/** Whether a setting's model asks the Strong cap for this job: premium, and not what Auto runs anyway. Pure. */
export function settingNeedsStrongGrant(jobKey: JobKey, model: string | null): boolean {
  return pickNeedsPaidPlan(jobDefinition(jobKey), model)
}

/** Whether an escalation was already granted under `key` (its marker's idempotency key). False when it can't be read. */
export async function strongAlreadyGranted(supabase: SupabaseClient, key: string): Promise<boolean> {
  try {
    const { data, error } = await supabase
      .from('ai_usage_idempotency')
      .select('idempotency_key')
      .eq('idempotency_key', `${ESCALATION_FEATURE}:${key}`)
      .maybeSingle()
    return !error && Boolean(data)
  } catch {
    return false
  }
}

/**
 * Whether the setting's model may run now. A cheaper model: yes, nothing
 * asked. A Strong (or dearer) one: the kill switch and the plan (`plan`),
 * then the daily cap (`daily_cap`; a count that can't be read is refused
 * the same way, as the cap fails closed). The plan is the caller's: the
 * resolver already refused a premium pick on an unpaid plan, so callers pass
 * what they read. Never throws.
 */
export async function gateSettingModel(
  supabase: SupabaseClient,
  jobKey: JobKey,
  model: string | null,
  args: SettingCapArgs & { isPaidPlan: boolean },
  deps: SettingGateDeps = {},
): Promise<SettingGate> {
  if (!settingNeedsStrongGrant(jobKey, model)) return { ok: true, strong: false }
  if (!autoEscalationEnabled(deps.env) || !args.isPaidPlan) return { ok: false, reason: 'plan' }
  if (await (deps.alreadyGranted ?? strongAlreadyGranted)(supabase, args.key)) return { ok: true, strong: true }
  const route = await grantStrong(
    supabase,
    { userId: args.userId, workspaceId: args.workspaceId, isPaidPlan: args.isPaidPlan, key: args.key, surface: args.surface, signals: ['job_setting'] },
    deps,
  )
  if (route.tier === 'strong') return { ok: true, strong: true }
  return { ok: false, reason: route.signals.includes('plan') || route.signals.includes('escalation_off') ? 'plan' : 'daily_cap' }
}
