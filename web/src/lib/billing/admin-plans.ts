/** What the admin page "Plans and prices" reads and sends. CLIENT-SAFE. */
import type { CompareSection, PlanInterval } from './plans'

export interface AdminPrice {
  id: string
  interval: PlanInterval
  amount: number
  stripePriceId: string | null
  active: boolean
  createdAt: string
  createdBy: string | null
  retiredAt: string | null
  /** How many pay it now. */
  people: number
}

export interface AdminPlan {
  id: string
  name: string
  button: string
  description: string
  features: string[]
  /** The free plan has no price, no AI of ours and no trial. */
  kind: 'free' | 'paid' | 'hidden'
  shown: boolean
  trialDays: number
  /** Dollars of AI a month, at our cost. */
  aiLimit: number | null
  people: number
  /** Newest first, old ones included. */
  prices: AdminPrice[]
}

export interface AdminSettings {
  creditAmounts: number[]
  percentAdded: number
  compare: CompareSection[]
}

export interface AdminPlansData {
  plans: AdminPlan[]
  settings: AdminSettings
  /** Whether this environment's Stripe can be reached for a new price. */
  stripeReady: boolean
}

export interface SavePlanInput {
  id: string
  name: string
  button: string
  description: string
  features: string[]
  shown: boolean
  trialDays: number
  aiLimit: number | null
  /** Cents of one bill, or null for not sold that way. `move`: what happens to the people on the old price. */
  prices: Record<PlanInterval, { amount: number | null; move: boolean }>
}

export const activePrice = (plan: AdminPlan, interval: PlanInterval): AdminPrice | null => plan.prices.find((p) => p.active && p.interval === interval) ?? null

/**
 * What is left of a month's price when all its AI is used, in whole dollars:
 * after the card and billing fees (3.6% and 30 cents a charge) and the AI,
 * before hosting.
 */
export function leftOver(cents: number | null, interval: PlanInterval, aiLimit: number | null): number | null {
  if (cents === null || aiLimit === null) return null
  const months = interval === 'year' ? 12 : 1
  return Math.round((cents / 100 - (cents / 100) * 0.036 - 0.3) / months - aiLimit)
}
