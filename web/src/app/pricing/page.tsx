import type { Metadata } from 'next'
import { CompareLinks } from '@/components/compare-links'
import { ComparePlans, PlanCards } from '@/components/billing/plan-cards'
import { PillButton } from '@/components/agent-setup/parts'
import { Footer } from '@/components/footer'
import { PageLayout, type Section } from '@/components/page-layout'
import { appUrl } from '@/lib/app-url'
import { openSignupOn } from '@/lib/billing/free-account.server'
import { basePlan, choosePlanHref, fromPrice, paidPlans, type Plan, type PlansData } from '@/lib/billing/plans'
import { seller } from '@/lib/sites/buy/seller'
import { getPlans } from '@/lib/billing/plans.server'

// Rendered when asked for: the plans are rows an admin changes with no release (lib/billing/plans.server.ts).
export const dynamic = 'force-dynamic'

const SECTIONS: Section[] = [
  { id: 'plans', label: 'Plans' },
  { id: 'compare', label: 'Compare' },
  { id: 'questions', label: 'Questions' },
]

/** The plans this page may offer: the free one only while sign-up without paying is open (migration 740). */
async function offered(): Promise<{ plans: PlansData | null; free: boolean }> {
  const [plans, free] = await Promise.all([getPlans(), openSignupOn()])
  return { free, plans: plans && !free ? { ...plans, plans: paidPlans(plans) } : plans }
}

export async function generateMetadata(): Promise<Metadata> {
  const { plans, free } = await offered()
  const from = fromPrice(plans)
  const description = [
    free && 'Free with your own Claude, with no card.',
    `Paid plans add our agent, with AI included every month${from ? `, ${from} for each person` : ''}.`,
  ]
    .filter(Boolean)
    .join(' ')
  return {
    title: 'Pricing',
    description,
    alternates: { canonical: '/pricing' },
    openGraph: { title: 'Pricing – Native Intelligence', description, url: `${appUrl()}/pricing`, type: 'website' },
  }
}

const signUpHref = (redirect?: string) => `/login?mode=signup${redirect ? `&redirect=${encodeURIComponent(redirect)}` : ''}`

function ChooseButton({ plan, plans }: { plan: Plan; plans: PlansData }) {
  return (
    <PillButton asChild variant={plan.id === basePlan(plans)?.id ? 'default' : 'secondary'} className="h-11 w-full @3xl:h-9">
      {/* Signed in already, the sign-in page sends them on to choosing the plan. */}
      <a href={plan.free ? signUpHref() : signUpHref(choosePlanHref(plan.id))}>{plan.button}</a>
    </PillButton>
  )
}

/** "Business has 3 times that, and Max has 10 times." Nothing when no plan is a whole number of times the first. */
function timesLine(plans: PlansData): string {
  const times = paidPlans(plans).flatMap((p) => (p.ai.kind === 'times' ? [{ name: p.name, times: p.ai.times }] : []))
  const parts = times.map((t, i) => `${t.name} has ${t.times} times${i === 0 ? ' that' : ''}`)
  if (!parts.length) return ''
  return ` ${parts.length === 1 ? parts[0] : `${parts.slice(0, -1).join(', ')}, and ${parts.at(-1)}`}.`
}

export default async function PricingPage() {
  const { plans, free } = await offered()
  const base = basePlan(plans)
  const covers = base && `${base.name}’s AI covers about 30 messages a workday and 10 hours of calls a month.`
  const questions = [
    {
      q: 'What uses the AI?',
      a: `Messages to the agent, the drafts and check-ins it writes, and turning calls into words.${covers ? ` ${covers}` : ''}${plans ? timesLine(plans) : ''}`,
    },
    {
      q: 'What happens when it runs out?',
      a: 'Your workspace keeps working. Buy credits, move up a plan, or use your own Claude until your AI starts again next month. A new month starts once it’s paid. Credits don’t expire.',
    },
    { q: 'Does everyone on a team need the same plan?', a: 'No. Each person picks their own, and free accounts can work beside paid ones.' },
    {
      q: 'Can I change or stop?',
      a: 'Any time, in Settings, Billing. Moving up starts right away, and you get the extra AI for the days left that month. Moving down or stopping starts when the time you paid for ends, and you keep a free account with everything in it.',
    },
  ]

  return (
    <PageLayout sections={plans ? SECTIONS : SECTIONS.filter((s) => s.id === 'questions')}>
      <main className="mx-auto max-w-5xl px-4 pb-24 pt-9 sm:px-8 lg:pt-[72px]">
        <h1 className="text-balance font-heading text-[34px] font-light leading-10 tracking-[-0.02em] lg:text-center lg:text-5xl lg:leading-[54px]">
          {free ? (
            <>
              Free with your own Claude.
              <br />
              Or use our agent.
            </>
          ) : (
            'Your workspace, with our agent.'
          )}
        </h1>
        <p className="mt-3 text-base leading-6 text-muted-foreground lg:mx-auto lg:mt-[18px] lg:max-w-[600px] lg:text-center lg:text-lg lg:leading-7">
          {free ? 'Every plan has the whole workspace. Paid plans add our agent, with AI included every month.' : 'Every plan has the whole workspace and our agent, with AI included every month.'}
        </p>

        {plans ? (
          <>
            <section id="plans" aria-label="Plans" className="mt-6 scroll-mt-20 lg:mt-11">
              <PlanCards plans={plans} size="page" actions={Object.fromEntries(plans.plans.map((p) => [p.id, <ChooseButton key={p.id} plan={p} plans={plans} />]))} />
              <p className="mt-4 text-sm text-muted-foreground lg:text-center">
                {covers} Your own Claude needs a Mac. <span className="max-lg:hidden">The workspace works on Windows too.</span>
              </p>
            </section>
            <section id="compare" className="mt-11 scroll-mt-20 lg:mt-[72px]">
              <h2 className="text-xl font-medium leading-7 lg:text-2xl lg:leading-8">Compare the plans</h2>
              <div className="mt-1.5 lg:mt-3.5">
                <ComparePlans plans={plans} />
              </div>
            </section>
          </>
        ) : (
          <div className="mt-11 rounded-2xl border border-foreground/10 p-6 lg:text-center">
            <p>We can’t show the prices right now. You’ll find them in Settings, Billing.</p>
            <PillButton asChild className="mt-4">
              <a href="/account/settings/billing">Open Billing</a>
            </PillButton>
          </div>
        )}

        <section id="questions" className="mt-11 scroll-mt-20 lg:mt-[72px]">
          <h2 className="mb-3 text-xl font-medium leading-7 lg:mb-[18px] lg:text-2xl lg:leading-8">Questions</h2>
          {questions.map((item) => (
            <div key={item.q} className="border-t border-foreground/10 py-[18px]">
              <h3 className="font-semibold">{item.q}</h3>
              <p className="mt-1.5 text-[15px] leading-6 text-muted-foreground">{item.a}</p>
            </div>
          ))}
        </section>

        {seller() && <p className="border-t border-foreground/10 py-[18px] text-[15px] leading-6 text-muted-foreground">A web address of your own costs what the registrar charges. <a className="underline underline-offset-2" href="/pricing/addresses">See those prices</a></p>}

        <div className="mt-5 flex flex-col gap-3.5 rounded-2xl border border-foreground/10 p-5 sm:flex-row sm:items-center sm:justify-between lg:mt-7 lg:px-6">
          <p>A whole company? Write to us and we’ll set it up with you.</p>
          <PillButton asChild variant="secondary" className="max-sm:h-11">
            <a href="mailto:liam@dial8.ai">Contact us</a>
          </PillButton>
        </div>

        {/* Every comparison one click from pricing (the home page links here). */}
        <div className="mt-12">
          <CompareLinks label="Switching tools? See how Native Intelligence compares with" centered />
        </div>
        <p className="mt-6 text-[13px] text-muted-foreground lg:mt-9">Native Intelligence isn’t made or endorsed by Anthropic.</p>
      </main>
      <Footer />
    </PageLayout>
  )
}
