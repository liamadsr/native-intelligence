import { fromPrice } from '@/lib/billing/plans'
import { getPlans } from '@/lib/billing/plans.server'

/**
 * What our agent costs, inside a sentence of a help page (MDX): `<PlanPrice />`
 * is ", from … a month", and nothing when the prices can't be read. A price is
 * never typed in a page.
 */
export async function PlanPrice() {
  const from = fromPrice(await getPlans())
  return from ? <>, {from}</> : null
}
