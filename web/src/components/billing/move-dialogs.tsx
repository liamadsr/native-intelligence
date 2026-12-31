'use client'

/** Moving up, moving down and stopping, each asked once with its date and amount. Every amount comes from the server or Stripe. */
import { useEffect, useState } from 'react'
import { PillButton } from '@/components/agent-setup/parts'
import type { MovePreview } from '@/lib/billing/change-plan'
import { money, priceLine, type Plan, type PlanInterval } from '@/lib/billing/plans'
import { billingCall, BillingWindow, dayLabel, IntervalPicker, monthLabel, WINDOW_BUTTONS, WindowError } from './ui'

export interface CurrentPlan {
  id: string | null
  name: string
  interval: PlanInterval | null
}

export function MoveDialog({ to, start, current, onClose, onMoved }: { to: Plan; start: PlanInterval; current: CurrentPlan; onClose: () => void; onMoved: () => void }) {
  const same = to.id === current.id
  const [interval, setInterval] = useState<PlanInterval>(start)
  const [preview, setPreview] = useState<MovePreview | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    let stale = false
    billingCall<MovePreview>('change', { plan_id: to.id, interval }).then(
      (p) => !stale && setPreview(p),
      (e: Error) => !stale && setError(e.message),
    )
    return () => {
      stale = true
    }
  }, [to.id, interval])

  const pick = (v: PlanInterval) => {
    if (v === interval) return
    setPreview(null)
    setError(null)
    setInterval(v)
  }

  async function move() {
    if (!preview) return
    setBusy(true)
    setError(null)
    try {
      const { url } = await billingCall<{ url?: string }>('change', { plan_id: to.id, interval, confirm: true, proration_date: preview.prorationDate })
      if (url) window.location.href = url
      else onMoved()
    } catch (e) {
      setError((e as Error).message)
      setBusy(false)
    }
  }

  const day = dayLabel(preview?.date)
  const down = preview?.direction === 'down'
  const title = same
    ? interval === 'year'
      ? `Pay yearly for ${to.name}?`
      : `Pay monthly from ${monthLabel(preview?.date) ?? 'your next bill'}?`
    : down
      ? `Move to ${to.name} in ${monthLabel(preview?.date) ?? 'the next month'}?`
      : `Move to ${to.name}?`
  const text = !preview
    ? 'Working out the amount…'
    : down
      ? same
        ? `Your year runs until ${day}. After that you pay ${priceLine(preview.amount, preview.interval)}.`
        : `You keep ${current.name} until ${day}, the end of the time you paid for. After that it’s ${to.name}, at ${priceLine(preview.amount, preview.interval)}.`
      : `${same ? '' : `You get ${to.name} right away${preview.moreAi ? ', with more AI for the days left this month' : ''}. `}${
          interval !== current.interval ? `Today you pay for a ${interval}, less what’s left of the time you paid for.` : `Today you pay the difference for the rest of this ${interval}.`
        }`

  return (
    <BillingWindow open onClose={onClose} title={title} text={error && !preview ? undefined : text}>
      {!same && to.month !== null && to.year !== null && <IntervalPicker value={interval} onChange={pick} className="mt-4" />}
      {preview && !down && (
        <dl className="mt-3.5 text-sm">
          {[
            ['Today', money(preview.today ?? 0)],
            [`Every ${preview.interval} from ${day}`, money(preview.amount)],
          ].map(([label, value]) => (
            <div key={label} className="flex justify-between gap-4 border-t border-foreground/10 py-[9px]">
              <dt>{label}</dt>
              <dd className="tabular-nums">{value}</dd>
            </div>
          ))}
        </dl>
      )}
      {error && <WindowError>{error}</WindowError>}
      <div className={WINDOW_BUTTONS}>
        <PillButton type="button" variant="ghost" onClick={onClose}>
          Cancel
        </PillButton>
        <PillButton type="button" disabled={!preview || busy} onClick={() => void move()}>
          {busy ? 'One moment…' : down ? `Move on ${day}` : same ? 'Pay yearly' : `Move to ${to.name}`}
        </PillButton>
      </div>
    </BillingWindow>
  )
}

export function StopDialog({ current, until, toFree, onClose, onStopped }: { current: string; until: string | null; toFree: boolean; onClose: () => void; onStopped: () => void }) {
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  // No date: the last payment failed, so there is no paid time to wait for.
  const day = dayLabel(until)
  const after = toFree ? 'you’re on Free, with everything still here' : 'our agent stops, and everything in your workspace stays'

  async function stop() {
    setBusy(true)
    setError(null)
    try {
      await billingCall('stop')
      onStopped()
    } catch (e) {
      setError((e as Error).message)
      setBusy(false)
    }
  }

  return (
    <BillingWindow
      open
      onClose={onClose}
      title={toFree ? (day ? `Move to Free in ${monthLabel(until)}?` : 'Move to Free?') : `Stop ${current}?`}
      text={day ? `You keep ${current} until ${day}, the end of the time you paid for. After that ${after}.` : `${current} ends now, and we stop charging your card. Then ${after}.`}
    >
      {error && <WindowError>{error}</WindowError>}
      <div className={WINDOW_BUTTONS}>
        <PillButton type="button" variant="ghost" onClick={onClose}>
          Cancel
        </PillButton>
        <PillButton type="button" disabled={busy} onClick={() => void stop()}>
          {busy ? 'One moment…' : toFree ? (day ? `Move on ${day}` : 'Move to Free') : day ? `Stop on ${day}` : `Stop ${current}`}
        </PillButton>
      </div>
    </BillingWindow>
  )
}
