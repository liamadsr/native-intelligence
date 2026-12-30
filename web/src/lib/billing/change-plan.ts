/**
 * Moving between plans: which way a move goes. CLIENT-SAFE, and pure.
 *
 * UP starts at once and charges the difference. DOWN, and stopping, start at the
 * end of what has been paid for. Paying yearly for the same plan is up; going
 * back to monthly is down.
 */
import { yearlyPerMonth, type PlanInterval } from './plans'

export interface PlanPrice {
  planId: string
  interval: PlanInterval
  /** One bill, in cents. */
  amount: number
  /** The plan's AI a month, at our cost; null for no limit (the hidden plan). */
  aiLimit: number | null
}

export type Move = 'same' | 'up' | 'down'

const perMonth = (p: PlanPrice) => (p.interval === 'year' ? yearlyPerMonth(p.amount) : p.amount)

export function moveDirection(from: PlanPrice, to: PlanPrice): Move {
  if (from.planId === to.planId) {
    if (from.interval === to.interval) return 'same'
    return to.interval === 'year' ? 'up' : 'down'
  }
  // The bigger plan is the one with more AI, whatever price somebody joined at.
  if (from.aiLimit !== null && to.aiLimit !== null && from.aiLimit !== to.aiLimit) return to.aiLimit > from.aiLimit ? 'up' : 'down'
  return perMonth(to) > perMonth(from) ? 'up' : 'down'
}

/** What /api/billing/change answers when asked what a move would do. */
export interface MovePreview {
  direction: 'up' | 'down'
  plan: { id: string; name: string }
  interval: PlanInterval
  /** One bill of the new price, in cents. */
  amount: number
  /** Up: what Stripe says is charged today, in cents. */
  today: number | null
  /** Up: the second the amount was worked out for. Sent back, so what is charged is what was shown. */
  prorationDate: number | null
  /** Up: the first full bill. Down: the day the new plan starts. */
  date: string | null
  /** Up to more AI: this month they get the extra for the days left in it (migration 749). */
  moreAi: boolean
}
