/**
 * The no-card trial (migration 740): what it is called and what it says.
 * CLIENT-SAFE: constants only. Reading the switch and starting a trial are in
 * ./open-trial.server.ts.
 */

/** check_ai_usage_limit's reasons for a person on a no-card trial. */
export const OPEN_TRIAL_REASON = 'open_trial'
export const OPEN_TRIAL_LIMIT_REASON = 'open_trial_limit_exceeded'

/**
 * Shown when AI stops on a no-card trial: the person's own cap or the one for
 * everyone together was reached. agents/chat-agent/hooks/usage-limit-gate.ts
 * holds the same words (it can't import from src; a test compares them).
 */
export const OPEN_TRIAL_LIMIT_MESSAGE =
  'The AI included in your free trial has run out. Everything you made is still here. Subscribe in Settings → Billing to keep going.'

/** Shown for what is paid for outside the AI usage log, so no trial cap could hold it. */
export const NEEDS_SEAT_MESSAGE =
  "This isn't included in the free trial. Subscribe in Settings → Billing to use it."
/** The code the refusal carries. */
export const NEEDS_SEAT_CODE = 'SUBSCRIPTION_REQUIRED'
