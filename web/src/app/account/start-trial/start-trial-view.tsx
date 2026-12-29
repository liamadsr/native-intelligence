'use client'

import { useEffect, useState } from 'react'
import { Loader2 } from 'lucide-react'
import { hardNavigate } from '@/app/account/onboarding/hard-navigate'
import { PillButton, Serif } from '@/components/agent-setup/parts'
import { billingCall, dayLabel, IntervalPicker } from '@/components/billing/ui'
import { Link } from '@/components/link'
import { Mark } from '@/components/logo'
import type { BillingState } from '@/lib/billing/access'
import { basePlan, money, paidPlans, shortLine, yearlyPerMonth, type Plan, type PlanInterval, type PlansData } from '@/lib/billing/plans'
import { cn } from '@/lib/utils'

interface AccessProps {
  state: BillingState
  hasUsedTrial: boolean
  canSkipPayment: boolean
  hasStripe: boolean
}

/** How a plan is paid when `wanted` is picked: that way, or the only way it is sold. */
const paidHow = (plan: Plan, wanted: PlanInterval): PlanInterval => (plan[wanted] !== null ? wanted : wanted === 'year' ? 'month' : 'year')
const perMonth = (plan: Plan, how: PlanInterval) => (how === 'year' ? yearlyPerMonth(plan.year ?? 0) : (plan.month ?? 0))

/** What is paid today and after, for the two lines above the button. Exported for its test. */
export function whatYouPay(plan: Plan, how: PlanInterval, trial: boolean, now: Date = new Date()): { today: string; then: string } {
  const bill = money(plan[how] ?? 0)
  const stop = 'Stop any time in Settings, Billing.'
  if (trial) {
    const start = new Date(now.getTime() + plan.trialDays * 86_400_000).toISOString()
    return { today: '$0', then: `Free until ${dayLabel(start, now)}, then ${bill} a ${how}. ${stop}` }
  }
  if (how === 'month') return { today: bill, then: `Then the same every month. ${stop}` }
  return { today: bill, then: `That’s ${money(perMonth(plan, 'year'))} a month for a year. It renews in a year. ${stop}` }
}

/** Choose a plan, then pay in Stripe. Design: "Pricing: four plans", frame 5. */
export function StartTrialView({
  access,
  plans,
  chosen,
  stay,
  sessionId,
  email,
}: {
  access: AccessProps
  plans: PlansData | null
  /** The plan they came for. */
  chosen: string | null
  /** How to leave without paying: to their free account, back to the app, or not at all. */
  stay: 'free' | 'back' | null
  sessionId: string | null
  email: string
}) {
  const paid = paidPlans(plans)
  const [planId, setPlanId] = useState((paid.find((p) => p.id === chosen) ?? paid[0])?.id ?? null)
  const [interval, setInterval] = useState<PlanInterval>('month')
  const [busy, setBusy] = useState<'checkout' | 'skip' | 'portal' | 'confirm' | null>(sessionId ? 'confirm' : null)
  const [error, setError] = useState('')
  const plan = paid.find((p) => p.id === planId) ?? null
  const pastDue = access.state === 'past_due' && access.hasStripe

  // Back from Stripe: record the subscription now rather than waiting for
  // the webhook, then go in. hardNavigate (not router.replace) because the
  // dashboard layout's server-side gate must re-run against the new row.
  useEffect(() => {
    if (!sessionId) return
    let cancelled = false
    billingCall('checkout/confirm', { session_id: sessionId }).then(
      () => !cancelled && hardNavigate('/account'),
      () => {
        if (cancelled) return
        setError('We couldn’t confirm your payment yet. Reload this page to try again.')
        setBusy(null)
      },
    )
    return () => {
      cancelled = true
    }
  }, [sessionId])

  async function go(kind: 'checkout' | 'skip' | 'portal', work: () => Promise<void>) {
    setBusy(kind)
    setError('')
    try {
      await work()
    } catch (e) {
      setError((e as Error).message)
      setBusy(null)
    }
  }
  const pay = () =>
    go('checkout', async () => {
      const { url } = await billingCall<{ url: string }>('checkout', { plan_id: plan!.id, interval: paidHow(plan!, interval), return: 'start-trial' })
      window.location.href = url
    })
  const updateCard = () =>
    go('portal', async () => {
      window.location.href = (await billingCall<{ url: string }>('portal')).url
    })
  const skip = () =>
    go('skip', async () => {
      await billingCall('invite-access')
      hardNavigate('/account')
    })

  const trial = !!plan && plan.trialDays > 0 && !access.hasUsedTrial
  const lines = plan && whatYouPay(plan, paidHow(plan, interval), trial)
  const confirming = busy === 'confirm'

  return (
    <div className="flex min-h-dvh justify-center bg-background text-foreground sm:items-center sm:p-6">
      <main className="w-full px-5 py-10 sm:max-w-[504px] sm:rounded-3xl sm:border sm:border-foreground/10 sm:p-8 sm:shadow-lg">
        <Link href="/" title="Home" className="flex items-center gap-[9px] font-semibold">
          <Mark className="h-7 fill-foreground" />
          Native Intelligence
        </Link>
        <Serif className="mt-6 text-[32px] leading-[38px]">{confirming ? 'Setting up your account…' : pastDue ? 'Your payment didn’t go through' : 'Choose your plan'}</Serif>

        {error && (
          <p role="alert" className="mt-4 text-sm text-destructive">
            {error}
          </p>
        )}

        {confirming ? (
          <div role="status" className="flex items-center gap-2 py-8 text-muted-foreground">
            <Loader2 aria-hidden className="size-5 animate-spin" />
            One moment while we confirm your payment.
          </div>
        ) : pastDue ? (
          <>
            <p className="mt-3 text-muted-foreground">We couldn’t charge the card on file. Update it to keep our agent.</p>
            <PillButton type="button" size="lg" className="mt-6 w-full" disabled={busy !== null} onClick={() => void updateCard()}>
              Update card
            </PillButton>
          </>
        ) : plan && lines ? (
          <>
            {paid.some((p) => p.year !== null) && paid.some((p) => p.month !== null) && <IntervalPicker value={interval} onChange={setInterval} className="mt-[22px]" />}
            <div role="radiogroup" aria-label="Plan" className="mt-3.5">
              {paid.map((p) => {
                const how = paidHow(p, interval)
                const on = p.id === plan.id
                return (
                  <label
                    key={p.id}
                    className={cn('mt-2 flex cursor-pointer gap-3 rounded-2xl border px-4 py-3.5 focus-within:ring-2 focus-within:ring-ring', on ? 'border-foreground bg-foreground/[0.04]' : 'border-foreground/10 hover:bg-foreground/[0.02]')}
                  >
                    <input type="radio" name="plan" value={p.id} checked={on} onChange={() => setPlanId(p.id)} className="sr-only" />
                    <span aria-hidden className={cn('mt-0.5 size-[18px] shrink-0 rounded-full', on ? 'border-[5px] border-primary' : 'border border-foreground/30')} />
                    <span className="min-w-0 flex-1">
                      <span className="flex justify-between gap-3 text-[15px] font-semibold leading-[22px]">
                        <span>{p.name}</span>
                        <span className="font-normal">
                          <span className="text-base font-semibold tabular-nums">{money(perMonth(p, how))}</span>
                          <span className="text-[13px] text-muted-foreground"> a month</span>
                        </span>
                      </span>
                      <span className="block text-sm text-muted-foreground">
                        {shortLine(p, basePlan(plans))}
                        {how !== interval && (how === 'month' ? '. Paid monthly.' : '. Paid yearly.')}
                      </span>
                    </span>
                  </label>
                )
              })}
            </div>
            <p className="mt-5 flex justify-between text-[15px]">
              <span>Today</span>
              <span className="font-semibold tabular-nums">{lines.today}</span>
            </p>
            <p className="mt-1 text-sm text-muted-foreground">{lines.then}</p>
            <PillButton type="button" size="lg" className="mt-[18px] w-full" disabled={busy !== null} onClick={() => void pay()}>
              {busy === 'checkout' ? 'One moment…' : 'Go to payment'}
            </PillButton>
          </>
        ) : (
          <p className="mt-4 text-muted-foreground">We can’t show the plans right now. Reload this page in a minute.</p>
        )}

        {!confirming && (
          <div className="mt-3.5 text-center text-sm text-muted-foreground">
            {access.canSkipPayment && !pastDue ? (
              <button type="button" className="text-foreground underline-offset-4 hover:underline" disabled={busy !== null} onClick={() => void skip()}>
                Continue without adding a card
              </button>
            ) : stay ? (
              <p>
                Not yet?{' '}
                {/* A document load: without a free account yet, this page starts one and sends them in. */}
                <a href={stay === 'free' ? '/account/start-trial' : '/account'} className="text-foreground underline-offset-4 hover:underline">
                  {stay === 'free' ? 'Stay on Free' : 'Back to the app'}
                </a>
              </p>
            ) : (
              <p>
                Signed in as {email}.{' '}
                <a href="/sign-out" className="text-foreground underline-offset-4 hover:underline">
                  Sign out
                </a>
              </p>
            )}
          </div>
        )}
      </main>
    </div>
  )
}
