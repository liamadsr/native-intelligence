'use client'

import { useState, useSyncExternalStore } from 'react'
import { PillButton } from '@/components/agent-setup/parts'
import { BillingWindow, buyCredits, dayLabel, WINDOW_BUTTONS, WindowError } from '@/components/billing/ui'
import { usePlans } from '@/hooks/use-plans'
import { openAppPage } from '@/lib/navigation-events'
import { CHOOSE_PLAN_PATH } from '@/lib/no-ai'
import { closeUsageLimit, getUsageLimitSnapshot, subscribeUsageLimit, type UsageLimitInfo } from '@/lib/usage-limit-store'

/**
 * The window for a paying person who used up the month: when it starts again,
 * and credits to go on now. Mounted once in the account dashboard shell; the fetch
 * interceptor in lib/workspace-fetch.ts opens it. A person with no AI at all
 * gets the pop-up of lib/no-ai.ts instead.
 */
export function UsageLimitDialog() {
  const info = useSyncExternalStore(
    subscribeUsageLimit,
    getUsageLimitSnapshot,
    () => null, // server snapshot — dialog is client-only
  )
  return info ? <UsedUp info={info} /> : null
}

function UsedUp({ info }: { info: UsageLimitInfo }) {
  const plans = usePlans()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const day = dayLabel(info.usageResetDate)
  // The month is over and still used up: its renewal isn't paid.
  const [unpaid] = useState(() => !!info.usageResetDate && Date.parse(info.usageResetDate) <= Date.now())

  async function buy(amount: number) {
    setBusy(true)
    setError(null)
    try {
      await buyCredits(amount)
    } catch (e) {
      setError((e as Error).message)
      setBusy(false)
    }
  }

  return (
    <BillingWindow
      open
      onClose={closeUsageLimit}
      title="You’ve used this month’s AI"
      text={
        unpaid
          ? 'It starts again when your payment goes through. You can check your card in Settings, Billing. Your workspace keeps working, and credits let you use the agent before then.'
          : `It starts again ${day ? `on ${day}` : 'next month'}. Your workspace keeps working. To use the agent before then, buy credits or move up a plan.`
      }
    >
      {plans && (
        <>
          <p className="mb-2 mt-4 text-sm font-medium">Buy credits</p>
          <div className="grid grid-cols-4 gap-2">
            {plans.creditAmounts.map((amount) => (
              <PillButton key={amount} type="button" variant="secondary" className="px-2 tabular-nums" disabled={busy} onClick={() => void buy(amount)}>
                ${amount}
              </PillButton>
            ))}
          </div>
        </>
      )}
      <p className="mt-2.5 text-[13px] text-muted-foreground">Or use your own Claude until then, in Settings, Model providers.</p>
      {error && <WindowError>{error}</WindowError>}
      <div className={WINDOW_BUTTONS}>
        <PillButton type="button" variant="ghost" onClick={closeUsageLimit}>
          Not now
        </PillButton>
        <PillButton
          type="button"
          onClick={() => {
            closeUsageLimit()
            openAppPage(CHOOSE_PLAN_PATH)
          }}
        >
          {unpaid ? 'Open Billing' : 'See plans'}
        </PillButton>
      </div>
    </BillingWindow>
  )
}
