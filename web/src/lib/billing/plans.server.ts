// Server-only: reads with the service client. Client components take the plans
// from their page or from usePlans() (@/hooks/use-plans).
import { revalidateTag, unstable_cache } from 'next/cache'
import { connection } from 'next/server'
import type { SupabaseClient } from '@supabase/supabase-js'
import { getServiceClient } from '@/lib/supabase/service'
import { compareAi, type CompareSection, type PlansData } from './plans'

/** Cleared by every save on the admin page "Plans and prices". */
export const PLANS_TAG = 'plans'

interface PlanRow {
  id: string
  display_name: string
  description: string | null
  cta_label: string | null
  feature_highlights: string[] | null
  is_default: boolean
  trial_days: number
  monthly_cost_limit_usd: number | string | null
  plan_prices: { interval: 'month' | 'year'; amount_cents: number; active: boolean }[]
}

/** The plans, straight from the database. Throws when they can't be read. */
export async function readPlans(service: SupabaseClient = getServiceClient()): Promise<PlansData> {
  const [plans, settings] = await Promise.all([
    service
      .from('ai_plan_definitions')
      .select('id, display_name, description, cta_label, feature_highlights, is_default, trial_days, monthly_cost_limit_usd, plan_prices(interval, amount_cents, active)')
      .eq('is_visible', true)
      .or('is_default.eq.true,purchase_action.eq.plan')
      .order('sort_order', { ascending: true }),
    service.from('billing_settings').select('credit_amounts_usd, compare').maybeSingle(),
  ])
  if (plans.error) throw new Error(`plans: ${plans.error.message}`)
  if (settings.error || !settings.data) throw new Error(`billing_settings: ${settings.error?.message ?? 'no row'}`)

  // A paid plan with no price isn't one anybody can choose.
  const rows = (plans.data as unknown as PlanRow[]).filter((p) => p.is_default || p.plan_prices.some((r) => r.active))
  const limit = (p: PlanRow) => (p.monthly_cost_limit_usd === null ? null : Number(p.monthly_cost_limit_usd))
  const base = rows.find((p) => !p.is_default)
  return {
    plans: rows
      .map((p) => {
        const price = (interval: 'month' | 'year') => p.plan_prices.find((r) => r.active && r.interval === interval)?.amount_cents ?? null
        return {
          id: p.id,
          name: p.display_name,
          description: p.description ?? '',
          button: p.cta_label ?? `Choose ${p.display_name}`,
          features: p.feature_highlights ?? [],
          free: p.is_default,
          trialDays: p.trial_days,
          ai: p.is_default ? ({ kind: 'none' } as const) : compareAi(limit(p), base ? limit(base) : null),
          month: p.is_default ? null : price('month'),
          year: p.is_default ? null : price('year'),
        }
      })
      .sort((a, b) => Number(b.free) - Number(a.free)),
    creditAmounts: settings.data.credit_amounts_usd as number[],
    compare: settings.data.compare as CompareSection[],
  }
}

// The minute is for the other processes of the app: a save clears the tag in
// the one that took it.
const cachedPlans = unstable_cache(() => readPlans(), ['plans-v1'], { tags: [PLANS_TAG], revalidate: 60 })

/**
 * The plans for a page or a route, or null when they can't be read: then show no
 * price and send people to Billing. Never a number from the code.
 *
 * Whoever calls this is rendered when it is asked for (`connection()`): the image
 * is built without a database, and a page made there would have no prices in it.
 */
export async function getPlans(): Promise<PlansData | null> {
  await connection()
  try {
    return await cachedPlans()
  } catch (err) {
    console.error('[plans] not readable:', err instanceof Error ? err.message : err)
    return null
  }
}

/** After a save: the next reader sees the new plans. */
export function clearPlansCache(): void {
  revalidateTag(PLANS_TAG, { expire: 0 })
}
