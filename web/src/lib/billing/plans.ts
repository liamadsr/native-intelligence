/**
 * The plans as everyone sees them, and the words made from their numbers.
 *
 * Prices are rows (plan_prices, migration 749), set on the admin page "Plans and
 * prices" and nowhere else. The server reads them with getPlans()
 * (./plans.server.ts); a client component gets them from its page or from
 * usePlans() (@/hooks/use-plans). Never type a price: a test fails on one
 * (./__tests__/no-typed-prices.test.ts). When the plans can't be read there is
 * no price to show, so every function here takes that as an answer.
 *
 * CLIENT-SAFE. What the AI costs us is not in here: a plan says how it compares
 * with the first paid plan, never the dollars.
 */

/** Where a person without a paid plan chooses one, then pays. `?plan=<id>` opens it on that plan. */
export const CHOOSE_PLAN_PAGE = '/account/start-trial?choose=1'
export const choosePlanHref = (planId: string): string => `/account/start-trial?plan=${planId}`

export type PlanInterval = 'month' | 'year'

/** How a plan's AI compares with the first paid plan's. */
export type PlanAi = { kind: 'none' } | { kind: 'included' } | { kind: 'times'; times: number } | { kind: 'more' }

export interface Plan {
  id: string
  name: string
  description: string
  button: string
  /** What an admin typed, one a line. The lines with numbers are made (madeLines). */
  features: string[]
  free: boolean
  trialDays: number
  ai: PlanAi
  /** Cents of one bill, or null when it isn't sold that way. */
  month: number | null
  year: number | null
}

export type CompareCell = boolean | string
export interface CompareSection {
  title: string
  rows: { label: string; free: CompareCell; paid: CompareCell }[]
}

export interface PlansData {
  /** The plans on the pricing page, in order: the free one first. */
  plans: Plan[]
  /** What credits are sold in, in dollars. */
  creditAmounts: number[]
  compare: CompareSection[]
}

/** "$38", "$38.50", "$1,250". */
export function money(cents: number): string {
  const whole = cents % 100 === 0
  return `$${(cents / 100).toLocaleString('en-US', { minimumFractionDigits: whole ? 0 : 2, maximumFractionDigits: whole ? 0 : 2 })}`
}

/** What a month of a yearly price comes to. */
export const yearlyPerMonth = (year: number): number => Math.round(year / 12)

/** What one bill of a price says: an amount "a month" or "a year". */
export const priceLine = (cents: number, interval: PlanInterval): string => `${money(cents)} a ${interval}`

export const paidPlans = (data: PlansData | null | undefined): Plan[] => data?.plans.filter((p) => !p.free) ?? []
export const freePlan = (data: PlansData | null | undefined): Plan | null => data?.plans.find((p) => p.free) ?? null
/** The plan the others' AI is compared with. */
export const basePlan = (data: PlansData | null | undefined): Plan | null => paidPlans(data)[0] ?? null

/** The least a month of our agent costs, in cents: the lowest price paid monthly, or a yearly one's month. */
export function lowestMonthly(data: PlansData | null | undefined): number | null {
  const plans = paidPlans(data)
  const monthly = plans.flatMap((p) => (p.month === null ? [] : [p.month]))
  const all = monthly.length ? monthly : plans.flatMap((p) => (p.year === null ? [] : [yearlyPerMonth(p.year)]))
  return all.length ? Math.min(...all) : null
}

/** "from … a month", or null when there is no price to show. */
export function fromPrice(data: PlansData | null | undefined): string | null {
  const cents = lowestMonthly(data)
  return cents === null ? null : `from ${money(cents)} a month`
}

/** What a year paid at once saves, in cents; null when it saves nothing. */
export function yearlySaving(plan: Pick<Plan, 'month' | 'year'>): number | null {
  if (plan.month === null || plan.year === null) return null
  const saved = plan.month * 12 - plan.year
  return saved > 0 ? saved : null
}

/** "3 times the AI of Pro", "More AI than Pro", or null for the first paid plan and the free one. */
export function aiLine(plan: Plan, base: Plan | null): string | null {
  if (!base) return null
  if (plan.ai.kind === 'times') return `${plan.ai.times} times the AI of ${base.name}`
  if (plan.ai.kind === 'more') return `More AI than ${base.name}`
  return null
}

/** The lines with a number in them, after what an admin typed. */
export function madeLines(plan: Plan, base: Plan | null): string[] {
  const saved = yearlySaving(plan)
  return [aiLine(plan, base), saved === null ? null : `Pay yearly and save ${money(saved)}`].filter((l): l is string => l !== null)
}

/** One line for a plan in a short list: its AI, or for the first paid plan its line about the AI. */
export const shortLine = (plan: Plan, base: Plan | null): string => aiLine(plan, base) ?? plan.features.find((f) => /\bAI\b/.test(f)) ?? plan.description

function aiCell(plan: Plan, base: Plan | null): string {
  switch (plan.ai.kind) {
    case 'none':
      return 'Your own Claude'
    case 'times':
      return `${plan.ai.times} times ${base?.name ?? ''}`.trim()
    case 'more':
      return `More than ${base?.name ?? ''}`.trim()
    default:
      return 'Included'
  }
}

/** The whole compare list, a cell for each plan: the AI rows made from the plans, then what the admin wrote. */
export function compareTable(data: PlansData): { title: string; rows: { label: string; cells: CompareCell[] }[] }[] {
  const base = basePlan(data)
  return [
    {
      title: 'AI',
      rows: [
        { label: 'AI every month', cells: data.plans.map((p) => aiCell(p, base)) },
        { label: 'When it runs out', cells: data.plans.map((p) => (p.free ? 'Your Claude plan’s limits' : 'Buy credits')) },
      ],
    },
    ...data.compare.map((s) => ({
      title: s.title,
      rows: s.rows.map((r) => ({ label: r.label, cells: data.plans.map((p) => (p.free ? r.free : r.paid)) })),
    })),
  ]
}

/** Compare a plan's AI with the first paid plan's. Both in dollars a month; null is no limit. */
export function compareAi(limit: number | null, base: number | null): PlanAi {
  if (limit === base) return { kind: 'included' }
  if (limit === null) return { kind: 'more' }
  if (base === null || base <= 0) return { kind: 'included' }
  const times = limit / base
  if (times < 1) return { kind: 'included' }
  return Number.isInteger(times) ? { kind: 'times', times } : { kind: 'more' }
}
