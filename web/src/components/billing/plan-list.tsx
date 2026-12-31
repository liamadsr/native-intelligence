import { basePlan, madeLines, money, paidPlans, yearlyPerMonth } from '@/lib/billing/plans'
import { getPlans } from '@/lib/billing/plans.server'

/** Every paid plan with its price, one a line. Nothing when they can't be read: the page links to /pricing. */
export async function PlanList() {
  const plans = await getPlans()
  const paid = paidPlans(plans)
  if (!paid.length) return null
  return (
    <ul>
      {paid.map((p) => (
        <li key={p.id}>
          <strong>{p.name}</strong>:{' '}
          {[
            p.month !== null && `${money(p.month)} per person a month`,
            p.year !== null && `${money(yearlyPerMonth(p.year))} a month, paid yearly`,
          ]
            .filter(Boolean)
            .join(', or ')}
          . {madeLines(p, basePlan(plans))[0] ?? p.description}
        </li>
      ))}
    </ul>
  )
}
