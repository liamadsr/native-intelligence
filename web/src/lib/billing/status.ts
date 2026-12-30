import type { PlanInterval } from './plans'

/** What GET /api/billing/status answers. CLIENT-SAFE. */
export interface BillingStatus {
  plan: { id: string | null; name: string; display_name: string }
  /** A subscription that runs, or one whose last payment failed (`past_due`). */
  subscription: {
    status: string
    cancel_at_period_end: boolean
    current_period_end: string | null
    /** False for free access somebody was given. */
    has_stripe: boolean
    interval: PlanInterval | null
    /** What they pay, in cents a bill: their own price, which may be an earlier one. */
    amount: number | null
    /** A move that starts at the end of the paid period. */
    next: { plan_id: string; plan_name: string; interval: PlanInterval; amount: number } | null
  } | null
  /** How much of the month's AI is used, and when it starts again. Null with no limit. */
  usage: {
    percent: number | null
    resets_at: string | null
    /** The month is over, and the next one starts when its payment goes through. */
    waits_for_payment?: boolean
  }
  free_account: boolean
  /** Whether somebody who stops goes to a free account (open sign-up, migration 740). */
  free_open: boolean
  staff: boolean
  credits: { balance_usd: number }
}
