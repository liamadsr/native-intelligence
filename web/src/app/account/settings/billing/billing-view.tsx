'use client'

/**
 * Settings › Billing: the person's plan, how much of the month's AI is used,
 * their credits, and the plans to move between. Design: "Pricing: four plans",
 * frames 6 to 8. Paying for a first plan happens on the start page
 * (/account/start-trial); moving, stopping and staying happen here.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { useSearchParams } from 'next/navigation'
import { PillButton } from '@/components/agent-setup/parts'
import { MoveDialog, StopDialog } from '@/components/billing/move-dialogs'
import { ComparePlans, PlanCards } from '@/components/billing/plan-cards'
import { billingCall, buyCredits, dayLabel, StatusChip } from '@/components/billing/ui'
import { invalidateBillingCache } from '@/hooks/use-plan'
import { usePlans } from '@/hooks/use-plans'
import { choosePlanHref, money, paidPlans, priceLine, type Plan, type PlanInterval, type PlansData } from '@/lib/billing/plans'
import type { BillingStatus } from '@/lib/billing/status'
import { cn } from '@/lib/utils'

const BOX = 'rounded-2xl border border-foreground/10'
const H2 = 'text-base font-semibold leading-6'

export function BillingView() {
  const params = useSearchParams()
  const plans = usePlans()
  const [status, setStatus] = useState<BillingStatus | null>(null)
  const [failed, setFailed] = useState(false)
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [moving, setMoving] = useState<{ plan: Plan; interval: PlanInterval } | null>(null)
  const [stopping, setStopping] = useState(false)
  const [comparing, setComparing] = useState(false)
  const compareRef = useRef<HTMLDivElement>(null)
  const upgraded = params.get('upgraded') === '1'
  const sessionId = params.get('session_id')
  const creditsAdded = params.get('credits_added') === '1'

  const load = useCallback(async () => {
    try {
      const res = await fetch('/api/billing/status')
      if (!res.ok) throw new Error(String(res.status))
      setStatus(await res.json())
      setFailed(false)
    } catch {
      setFailed(true)
    }
  }, [])

  useEffect(() => {
    let stop = false
    const first = async () => {
      // Back from paying: write the plan down now, without waiting for Stripe's webhook.
      if (upgraded && sessionId) await billingCall('checkout/confirm', { session_id: sessionId }).catch(() => {})
      if (!stop) await load()
      if (upgraded) invalidateBillingCache()
    }
    void first()
    if (!creditsAdded && !(upgraded && !sessionId)) {
      return () => {
        stop = true
      }
    }
    // Credits (and an old link with no session) do come by webhook, a few seconds later.
    invalidateBillingCache()
    const started = Date.now()
    const poll = setInterval(() => {
      if (Date.now() - started > 15_000) clearInterval(poll)
      else void load()
    }, 2000)
    return () => {
      stop = true
      clearInterval(poll)
    }
  }, [upgraded, sessionId, creditsAdded, load])

  async function run(key: string, work: () => Promise<void>) {
    setBusy(key)
    setError(null)
    try {
      await work()
    } catch (e) {
      setError((e as Error).message)
    }
    setBusy(null)
  }
  const openPortal = () =>
    run('portal', async () => {
      window.location.href = (await billingCall<{ url: string }>('portal')).url
    })
  const keep = () =>
    run('keep', async () => {
      await billingCall('stop', undefined, 'DELETE')
      await load()
    })
  const changed = async () => {
    setMoving(null)
    setStopping(false)
    invalidateBillingCache()
    await load()
  }

  if (!status) {
    if (!failed) return <BillingLoading />
    return (
      <p role="alert" className="text-sm text-muted-foreground">
        We couldn’t load your billing.{' '}
        <button type="button" className="text-foreground underline underline-offset-4" onClick={() => void load()}>
          Try again
        </button>
      </p>
    )
  }

  const sub = status.subscription
  const pays = !!sub?.has_stripe && (sub.status === 'active' || sub.status === 'trialing')
  const pastDue = !!sub?.has_stripe && !pays
  const waiting = pays && (sub.cancel_at_period_end || !!sub.next)
  const shown: PlansData | null = plans && !status.free_open && !status.free_account ? { ...plans, plans: paidPlans(plans) } : plans

  return (
    <div>
      {(upgraded || creditsAdded) && (
        <p role="status" className={cn(BOX, 'mb-5 bg-foreground/[0.04] px-[18px] py-3 text-sm')}>
          {upgraded ? `You’re on ${status.plan.display_name}. Our agent is ready.` : 'Your credits are on their way. They show here within a minute.'}
        </p>
      )}

      <section aria-label="Your plan" className={BOX}>
        <div className="flex flex-wrap items-center justify-between gap-4 p-[18px]">
          <div className="min-w-0 flex-1 basis-64">
            <p className="flex flex-wrap items-center gap-2.5 text-[15px] font-semibold leading-[22px]">
              {status.free_account ? 'Free' : status.plan.display_name}
              <PlanChip status={status} />
            </p>
            <p className="mt-0.5 text-sm text-muted-foreground">{planLine(status, plans)}</p>
          </div>
          {pastDue ? (
            <PillButton type="button" disabled={busy !== null} onClick={() => void openPortal()}>
              Update card
            </PillButton>
          ) : waiting ? (
            <PillButton type="button" variant="secondary" disabled={busy !== null} onClick={() => void keep()}>
              Keep {status.plan.display_name}
            </PillButton>
          ) : pays ? (
            <PillButton type="button" variant="secondary" disabled={busy !== null} onClick={() => void openPortal()}>
              Card and receipts
            </PillButton>
          ) : null}
        </div>
        {!status.free_account && !pastDue && status.usage.percent !== null && (
          <div className="border-t border-foreground/10 px-[18px] pb-[18px] pt-4 text-sm">
            <div className="mb-[9px] flex flex-wrap justify-between gap-x-4">
              <span>AI this month</span>
              <span className="text-muted-foreground">
                {status.usage.percent}% used{startsAgain(status)}
              </span>
            </div>
            <div role="progressbar" aria-label="AI used this month" aria-valuenow={status.usage.percent} aria-valuemin={0} aria-valuemax={100} className="h-2 overflow-hidden rounded-full bg-foreground/10">
              <div className="h-2 rounded-full bg-primary" style={{ width: `${status.usage.percent}%` }} />
            </div>
          </div>
        )}
      </section>
      {error && (
        <p role="alert" className="mt-3 text-sm text-destructive">
          {error}
        </p>
      )}

      {(!status.free_account || status.credits.balance_usd > 0) && (
        <section aria-label="Credits" className="mt-8">
          <h2 className={cn(H2, 'mb-3.5')}>Credits</h2>
          <div className={cn(BOX, 'flex flex-wrap items-center justify-between gap-x-6 gap-y-4 p-[18px]')}>
            <div className="min-w-0 flex-1 basis-60">
              <p className="text-[22px] font-semibold leading-7 tabular-nums">{money(Math.round(status.credits.balance_usd * 100))}</p>
              <p className="mt-0.5 text-sm text-muted-foreground">
                {status.free_account ? 'They wait for you, and are used again when you choose a plan.' : 'Used after your month’s AI runs out. Credits don’t expire.'}
              </p>
            </div>
            {!status.free_account && plans && (
              <div className="grid w-full max-w-[360px] grid-cols-4 gap-2">
                {plans.creditAmounts.map((amount) => (
                  <PillButton key={amount} type="button" variant="secondary" className="px-2 tabular-nums" disabled={busy !== null} onClick={() => void run(`credits-${amount}`, () => buyCredits(amount))}>
                    ${amount}
                  </PillButton>
                ))}
              </div>
            )}
          </div>
        </section>
      )}

      {shown && (
        <section aria-label="Plans" className="mt-8">
          <div className="mb-3.5 flex items-baseline justify-between gap-4">
            <h2 className={H2}>Plans</h2>
            <button
              type="button"
              aria-expanded={comparing}
              className="text-sm text-muted-foreground hover:text-foreground"
              onClick={() => {
                setComparing(!comparing)
                if (!comparing) requestAnimationFrame(() => compareRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }))
              }}
            >
              Compare every feature
            </button>
          </div>
          <PlanCards
            plans={shown}
            size="settings"
            highlight={status.free_account ? (shown.plans.find((p) => p.free)?.id ?? null) : status.plan.id}
            actions={Object.fromEntries(shown.plans.map((p) => [p.id, <PlanAction key={p.id} plan={p} plans={shown} status={status} onMove={(interval) => setMoving({ plan: p, interval })} onStop={() => setStopping(true)} />]))}
          />
          {/* With sign-up closed there is no Free to move to, and stopping still has to be possible. */}
          {(pays || pastDue) && !sub.cancel_at_period_end && (!status.free_open || pastDue) && (
            <button type="button" className="mt-3 text-sm text-muted-foreground underline underline-offset-4 hover:text-foreground" onClick={() => setStopping(true)}>
              Stop {status.plan.display_name}
            </button>
          )}
          {comparing && (
            <div ref={compareRef} className="mt-6 scroll-mt-4">
              <ComparePlans plans={shown} />
            </div>
          )}
        </section>
      )}
      {!plans && <p className="mt-8 text-sm text-muted-foreground">The plans aren’t showing right now. Reload the page in a minute.</p>}

      {moving && (
        <MoveDialog
          to={moving.plan}
          start={moving.interval}
          current={{ id: status.plan.id, name: status.plan.display_name, interval: sub?.interval ?? null }}
          onClose={() => setMoving(null)}
          onMoved={() => void changed()}
        />
      )}
      {stopping && (
        <StopDialog current={status.plan.display_name} until={pays ? sub.current_period_end : null} toFree={status.free_open} onClose={() => setStopping(false)} onStopped={() => void changed()} />
      )}
    </div>
  )
}

function PlanChip({ status }: { status: BillingStatus }) {
  const sub = status.subscription
  if (sub?.has_stripe && sub.status !== 'active' && sub.status !== 'trialing') return <StatusChip color="red">Payment didn’t go through</StatusChip>
  if (sub?.cancel_at_period_end) return <StatusChip color="amber">Ends {dayLabel(sub.current_period_end)}</StatusChip>
  if (sub?.next) return <StatusChip color="amber">Changes {dayLabel(sub.current_period_end)}</StatusChip>
  return <StatusChip color="green">{sub?.status === 'trialing' && sub.has_stripe ? 'Free trial' : 'Active'}</StatusChip>
}

function startsAgain({ usage, subscription }: BillingStatus): string {
  if (subscription?.cancel_at_period_end) return ''
  if (usage.waits_for_payment) return '. Starts again when your payment goes through.'
  const day = dayLabel(usage.resets_at)
  return day ? `. Starts again ${day}.` : ''
}

/** The line under the plan's name: what they pay, and when. Exported for its test. */
export function planLine(status: BillingStatus, plans: PlansData | null): string {
  const sub = status.subscription
  if (status.staff) return 'You work here, so everything is included.'
  if (status.free_account || !sub) return 'Your agent runs in your own Claude Code. No card, no end date.'
  const pays = sub.amount !== null && sub.interval ? priceLine(sub.amount, sub.interval) : null
  const day = dayLabel(sub.current_period_end)
  if (!sub.has_stripe) return 'You were given our agent, at no cost.'
  if (sub.status !== 'active' && sub.status !== 'trialing') {
    return `We couldn’t charge your card${sub.amount !== null ? ` for ${money(sub.amount)}` : ''}. Update it to keep our agent. Your next month of AI starts when the payment goes through, and your workspace stays either way.`
  }
  if (sub.cancel_at_period_end) {
    const credits = status.credits.balance_usd > 0 ? ` Your ${money(Math.round(status.credits.balance_usd * 100))} in credits waits for you.` : ''
    return `${status.free_open ? 'Then you’re on Free' : 'Then our agent stops'}, with everything still here.${credits}`
  }
  if (sub.next) return `Then ${sub.next.plan_id === status.plan.id ? 'you pay' : `${sub.next.plan_name}, at`} ${priceLine(sub.next.amount, sub.next.interval)}.`
  if (sub.status === 'trialing') return `Free until ${day}${pays ? `, then ${pays}` : ''}.`
  const now = plans?.plans.find((p) => p.id === status.plan.id)?.[sub.interval ?? 'month'] ?? null
  if (pays && now !== null && sub.amount !== now) return `${pays}, your earlier price. New accounts pay ${money(now)}.`
  return `${pays ? `${pays}. ` : ''}${day ? `Renews ${day}.` : ''}`.trim()
}

function PlanAction({ plan, plans, status, onMove, onStop }: { plan: Plan; plans: PlansData; status: BillingStatus; onMove: (interval: PlanInterval) => void; onStop: () => void }) {
  const small = 'h-8 w-full px-2.5 text-[13px] max-md:h-11 max-md:text-sm'
  const sub = status.subscription
  const pays = !!sub?.has_stripe && (sub.status === 'active' || sub.status === 'trialing')
  const mine = status.free_account ? plan.free : plan.id === status.plan.id
  if (status.staff) return null
  if (mine) {
    const other: PlanInterval | null = pays && !sub.next && !sub.cancel_at_period_end ? (sub.interval === 'year' ? (plan.month !== null ? 'month' : null) : plan.year !== null ? 'year' : null) : null
    return (
      <>
        <p className={cn('flex items-center justify-center font-medium', small)}>Your plan</p>
        {other && (
          <button type="button" className="mt-1 w-full text-center text-[13px] text-muted-foreground underline underline-offset-4 hover:text-foreground max-md:h-11" onClick={() => onMove(other)}>
            {other === 'year' ? 'Pay yearly' : 'Pay monthly'}
          </button>
        )}
      </>
    )
  }
  // A failed payment comes first; free access somebody was given has nothing to stop.
  if (sub?.has_stripe && !pays) return null
  if (plan.free) {
    if (!pays || sub.cancel_at_period_end) return null
    return (
      <PillButton type="button" variant="secondary" className={small} onClick={onStop}>
        Move to {plan.name}
      </PillButton>
    )
  }
  // The next plan up from theirs leads, or the first paid one.
  const at = plans.plans.findIndex((p) => (status.free_account ? p.free : p.id === status.plan.id))
  const variant = plans.plans.findIndex((p, i) => !p.free && i > at) === plans.plans.indexOf(plan) ? 'default' : 'secondary'
  if (!pays) {
    return (
      <PillButton asChild variant={variant} className={small}>
        <a href={choosePlanHref(plan.id)}>{plan.button}</a>
      </PillButton>
    )
  }
  const interval: PlanInterval = sub.interval && plan[sub.interval] !== null ? sub.interval : plan.month !== null ? 'month' : 'year'
  return (
    <PillButton type="button" variant={variant} className={small} onClick={() => onMove(interval)}>
      Move to {plan.name}
    </PillButton>
  )
}

export function BillingLoading() {
  return (
    <div aria-label="Loading" className="space-y-8">
      <div className="h-32 animate-pulse rounded-2xl bg-muted" />
      <div className="h-64 animate-pulse rounded-2xl bg-muted" />
    </div>
  )
}
