/**
 * The plans side by side, and the list that compares them: the pricing page
 * (`size="page"`) and Settings › Billing (`size="settings"`) show the same ones,
 * from the same rows. Design: "Pricing: four plans", frames 2 to 4 and 6.
 *
 * The caller gives each plan's button by plan id (`actions`), because that is what
 * differs: signing up, choosing, moving, or already being on it.
 */
import { Fragment, type ReactNode } from 'react'
import { Check } from 'lucide-react'
import { basePlan, compareTable, madeLines, money, yearlyPerMonth, type CompareCell, type Plan, type PlansData } from '@/lib/billing/plans'
import { cn } from '@/lib/utils'

const LINE = 'border-foreground/10'

/** What a plan costs, in the parts the two layouts put in different places. A plan sold by the year alone leads with that. */
function priceParts(plan: Plan) {
  if (plan.free) return { amount: '$0', per: 'No card, no end date', or: null, short: 'no card' }
  if (plan.month !== null) {
    return {
      amount: money(plan.month),
      per: 'per person a month',
      or: plan.year === null ? null : `or ${money(yearlyPerMonth(plan.year))} a month, paid yearly`,
      short: 'a month',
    }
  }
  return { amount: money(yearlyPerMonth(plan.year ?? 0)), per: 'per person a month, paid yearly', or: null, short: 'a month, paid yearly' }
}

function Features({ plan, base, className }: { plan: Plan; base: Plan | null; className?: string }) {
  return (
    <ul className={cn('flex flex-col', className)}>
      {[...plan.features, ...madeLines(plan, base)].map((line) => (
        <li key={line} className="flex gap-[9px]">
          <Check aria-hidden className="mt-[3px] size-[15px] shrink-0 text-muted-foreground" />
          <span>{line}</span>
        </li>
      ))}
    </ul>
  )
}

export function PlanCards({ plans, actions, highlight, size, base }: { plans: PlansData; actions: Record<string, ReactNode>; highlight?: string | null; size: 'page' | 'settings'; base?: Plan | null }) {
  const page = size === 'page'
  // The plan the others' AI is compared with: the first paid one, unless this is a single card out of its list.
  const first = base === undefined ? basePlan(plans) : base
  const lit = highlight === undefined ? basePlan(plans)?.id : highlight
  return (
    <div className="@container">
      {/* A phone, and the settings beside their menu: one under the other. */}
      <div className="flex flex-col gap-3 @3xl:hidden">
        {plans.plans.map((plan) => {
          const price = priceParts(plan)
          return (
            <section key={plan.id} aria-label={plan.name} data-plan={plan.name} className={cn('rounded-2xl border p-5', LINE, plan.id === lit && 'bg-foreground/[0.04]')}>
              <div className="flex items-start justify-between gap-4">
                <div className="min-w-0">
                  <h3 className="text-base font-semibold">{plan.name}</h3>
                  <p className="mt-0.5 text-sm text-muted-foreground">{plan.description}</p>
                </div>
                <p className="shrink-0 text-right">
                  <span className="block font-heading text-4xl font-light leading-[42px] tracking-[-0.03em] tabular-nums">{price.amount}</span>
                  <span className="block max-w-[110px] text-[13px] leading-5 text-muted-foreground">{price.short}</span>
                </p>
              </div>
              {price.or && <p className="mt-2 text-sm text-muted-foreground">{`${price.or[0].toUpperCase()}${price.or.slice(1)}.`}</p>}
              <Features plan={plan} base={first} className="mt-4 gap-2.5 text-[15px] leading-[21px]" />
              <div className="mt-5">{actions[plan.id]}</div>
            </section>
          )
        })}
      </div>

      <div
        className={cn('hidden overflow-hidden border @3xl:grid', LINE, page ? 'rounded-3xl' : 'rounded-2xl')}
        style={{ gridTemplateColumns: `repeat(${plans.plans.length}, minmax(0, 1fr))` }}
      >
        {plans.plans.map((plan, i) => {
          const price = priceParts(plan)
          return (
            <section
              key={plan.id}
              aria-label={plan.name}
              data-plan={plan.name}
              className={cn('flex flex-col', i > 0 && `border-l ${LINE}`, plan.id === lit && 'bg-foreground/[0.04]', page ? 'px-5 pb-[26px] pt-6' : 'px-4 pb-5 pt-[18px]')}
            >
              <h3 className={cn('font-semibold leading-6', page ? 'text-base' : 'text-[15px]')}>{plan.name}</h3>
              <p className={cn('font-heading font-light tracking-[-0.03em] tabular-nums', page ? 'mt-2.5 text-[44px] leading-[52px]' : 'mt-1 text-[32px] leading-[38px]')}>{price.amount}</p>
              <p className={cn('mt-0.5 text-muted-foreground', page ? 'min-h-10 text-[13px] leading-5' : 'min-h-9 text-xs leading-[18px]')}>
                {price.per}
                {price.or && (
                  <>
                    <br />
                    {price.or}
                  </>
                )}
              </p>
              {page && <p className="mt-3.5 min-h-[42px] text-sm leading-[21px]">{plan.description}</p>}
              <div className={page ? 'mt-[18px]' : 'mt-3'}>{actions[plan.id]}</div>
              <Features plan={plan} base={first} className={page ? 'mt-[30px] gap-2.5 text-sm leading-5' : 'mt-[22px] gap-2 text-[13px] leading-[18px]'} />
            </section>
          )
        })}
      </div>
    </div>
  )
}

function Cell({ value }: { value: CompareCell }) {
  if (value === true) {
    return (
      <>
        <Check aria-hidden className="mx-auto size-4" />
        <span className="sr-only">Yes</span>
      </>
    )
  }
  if (value === false) return <span className="text-muted-foreground/60">No</span>
  return <>{value}</>
}

function Table({ columns, sections, className }: { columns: string[]; sections: { title: string; rows: { label: string; cells: CompareCell[] }[] }[]; className?: string }) {
  return (
    <table className={cn('w-full border-collapse text-sm leading-5', className)}>
      <thead>
        <tr>
          <th className="@3xl:w-[27%]" />
          {columns.map((name) => (
            <th key={name} scope="col" className="px-2 py-2.5 text-center font-semibold">
              {name}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {sections.map((section) => (
          <Fragment key={section.title}>
            <tr>
              <th scope="rowgroup" colSpan={columns.length + 1} className="pb-2.5 pt-[26px] text-left font-semibold">
                {section.title}
              </th>
            </tr>
            {section.rows.map((row) => (
              <tr key={row.label} className={cn('border-t', LINE)}>
                <th scope="row" className="py-2.5 pr-2 text-left font-normal text-muted-foreground">
                  {row.label}
                </th>
                {row.cells.map((value, i) => (
                  <td key={columns[i]} className="px-2 py-2.5 text-center">
                    <Cell value={value} />
                  </td>
                ))}
              </tr>
            ))}
          </Fragment>
        ))}
      </tbody>
    </table>
  )
}

/** Every feature, a column for each plan. A phone has two columns: Free, and the paid plans, which have the same list. */
export function ComparePlans({ plans }: { plans: PlansData }) {
  const free = plans.plans.some((p) => p.free)
  return (
    <div className="@container">
      <Table
        className="@3xl:hidden"
        columns={free ? ['Free', 'Paid plans'] : ['Paid plans']}
        sections={plans.compare.map((s) => ({ title: s.title, rows: s.rows.map((r) => ({ label: r.label, cells: free ? [r.free, r.paid] : [r.paid] })) }))}
      />
      <Table className="hidden table-fixed @3xl:table" columns={plans.plans.map((p) => p.name)} sections={compareTable(plans)} />
    </div>
  )
}
