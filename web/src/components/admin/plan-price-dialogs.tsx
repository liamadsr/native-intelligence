'use client'

/** What happens to the people on the old price, asked before a new one is saved; and every price a plan has had. */
import { useState } from 'react'
import { PillButton } from '@/components/agent-setup/parts'
import { BillingWindow, WINDOW_BUTTONS } from '@/components/billing/ui'
import type { AdminPrice } from '@/lib/billing/admin-plans'
import { priceLine, type PlanInterval } from '@/lib/billing/plans'
import { cn } from '@/lib/utils'

export interface PriceChange {
  interval: PlanInterval
  from: number
  /** Null: no longer sold this way. */
  to: number | null
  people: number
}

const day = (d: Date) => d.toLocaleDateString('en-US', { month: 'long', day: 'numeric' })
const peoplePay = (n: number, price: string) => `${n === 1 ? '1 person pays' : `${n} people pay`} ${price} today.`

export function ConfirmPrices({ plan, changes, onClose, onConfirm }: { plan: string; changes: PriceChange[]; onClose: () => void; onConfirm: (move: boolean) => Promise<void> }) {
  const priced = changes.filter((c): c is PriceChange & { to: number } => c.to !== null)
  const down = priced.length > 0 && priced.every((c) => c.to < c.from)
  const people = priced.reduce((n, c) => n + c.people, 0)
  const [move, setMove] = useState(down)
  const [noticeEnds] = useState(() => new Date(Date.now() + 30 * 86_400_000))
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState<string | null>(null)

  async function confirm() {
    setBusy(true)
    try {
      await onConfirm(move && people > 0)
    } catch (e) {
      setFailed((e as Error).message)
      setBusy(false)
    }
  }

  const olds = priced.map((c) => priceLine(c.from, c.interval)).join(' or ')
  const news = priced.map((c) => priceLine(c.to, c.interval)).join(' or ')
  const gone = changes.filter((c) => c.to === null)

  if (failed) {
    return (
      <BillingWindow wide open onClose={onClose} title="The price didn’t change" text={`${failed} The website still shows ${changes.map((c) => priceLine(c.from, c.interval)).join(' and ')}, and so does checkout.`}>
        <div className={WINDOW_BUTTONS}>
          <PillButton type="button" variant="ghost" onClick={onClose}>
            Close
          </PillButton>
          <PillButton
            type="button"
            onClick={() => {
              setFailed(null)
              void confirm()
            }}
          >
            Try again
          </PillButton>
        </div>
      </BillingWindow>
    )
  }

  const keep = { value: false, title: 'Keep their price', line: down ? `They go on paying ${olds}.` : `They pay ${olds} until they change plan or stop.` }
  const moveOn = down
    ? { value: true, title: 'Give them the lower price', line: `They pay ${news} from their next bill.` }
    : { value: true, title: 'Move them', line: `They get an email today, and pay ${news} from their first bill after ${day(noticeEnds)}.` }

  return (
    <BillingWindow
      wide
      open
      onClose={onClose}
      title={priced.length ? `Change ${plan} to ${news}?` : `Stop selling ${plan} ${gone.map((c) => (c.interval === 'year' ? 'yearly' : 'monthly')).join(' and ')}?`}
      text={[
        priced.length ? `New people pay ${news} from now on.` : null,
        ...priced.filter((c) => c.people > 0).map((c) => peoplePay(c.people, priceLine(c.from, c.interval))),
        ...gone.map((c) => `Nobody new can pay ${priceLine(c.from, c.interval)}.${c.people ? ` The ${c.people === 1 ? 'one person who does keeps it' : `${c.people} people who do keep it`}.` : ''}`),
      ]
        .filter(Boolean)
        .join(' ')}
    >
      {people > 0 && (
        <div role="radiogroup" aria-label="The people who pay the old price" className="mt-4">
          {(down ? [moveOn, keep] : [keep, moveOn]).map((o) => (
            <label key={o.title} className={cn('mt-2 flex cursor-pointer gap-3 rounded-2xl border px-4 py-3.5 focus-within:ring-2 focus-within:ring-ring', move === o.value ? 'border-foreground bg-foreground/[0.04]' : 'border-foreground/10')}>
              <input type="radio" name="people" checked={move === o.value} onChange={() => setMove(o.value)} className="sr-only" />
              <span aria-hidden className={cn('mt-0.5 size-[18px] shrink-0 rounded-full', move === o.value ? 'border-[5px] border-primary' : 'border border-foreground/30')} />
              <span>
                <span className="block text-[15px] font-semibold leading-[22px]">{o.title}</span>
                <span className="block text-sm text-muted-foreground">{o.line}</span>
              </span>
            </label>
          ))}
        </div>
      )}
      <div className={WINDOW_BUTTONS}>
        <PillButton type="button" variant="ghost" onClick={onClose}>
          Cancel
        </PillButton>
        <PillButton type="button" disabled={busy} onClick={() => void confirm()}>
          {busy ? 'Saving…' : priced.length ? 'Change price' : 'Stop selling it'}
        </PillButton>
      </div>
    </BillingWindow>
  )
}

/** Every price it has had, newest first. Nothing here is ever deleted. */
export function PriceHistory({ prices }: { prices: AdminPrice[] }) {
  if (!prices.length) return null
  return (
    <table className="mt-8 w-full text-left text-sm tabular-nums">
      <caption className="mb-1 text-left font-medium">Every price it has had</caption>
      <thead className="text-muted-foreground">
        <tr>
          {['Price', 'When', 'People on it'].map((h) => (
            <th key={h} scope="col" className="py-2 pr-4 font-normal">
              {h}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {prices.map((p) => (
          <tr key={p.id} className="border-t border-foreground/10">
            <td className="py-2 pr-4" title={p.stripePriceId ?? 'Not in Stripe yet'}>
              {priceLine(p.amount, p.interval)}
            </td>
            <td className="py-2 pr-4 text-muted-foreground">
              {p.retiredAt ? `${day(new Date(p.createdAt))} to ${day(new Date(p.retiredAt))}` : `From ${day(new Date(p.createdAt))}${p.createdBy ? `, by ${p.createdBy}` : ''}`}
            </td>
            <td className="py-2">{p.people}</td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}

