'use client'

/** The small parts Billing, its windows and the start page share. Design: "Pricing: four plans", frames 5 to 8. */
import type { ReactNode } from 'react'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'
import { cn } from '@/lib/utils'
import type { PlanInterval } from '@/lib/billing/plans'

/** "January 14", with the year when it isn't this one. */
export function dayLabel(iso: string | null | undefined, now: Date = new Date()): string | null {
  const d = iso ? new Date(iso) : null
  if (!d || Number.isNaN(d.getTime())) return null
  return d.toLocaleDateString('en-US', { month: 'long', day: 'numeric', ...(d.getFullYear() === now.getFullYear() || d.getTime() - now.getTime() < 180 * 86_400_000 ? {} : { year: 'numeric' }) })
}

export const monthLabel = (iso: string | null | undefined): string | null => (iso ? new Date(iso).toLocaleDateString('en-US', { month: 'long' }) : null)

/** A window with a question and its buttons: 440px, or as wide as a phone allows. */
export function BillingWindow({ title, text, open, onClose, children, wide, className }: { title: string; text?: ReactNode; open: boolean; onClose: () => void; children?: ReactNode; wide?: boolean; className?: string }) {
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        {...(text ? {} : { 'aria-describedby': undefined })}
        className={cn('block w-[calc(100%-2rem)] rounded-3xl p-6 sm:rounded-3xl [&>button.absolute]:hidden', wide ? 'max-w-[480px]' : 'max-w-[440px]', className)}
      >
        <DialogTitle className="text-lg font-semibold leading-[26px] tracking-normal">{title}</DialogTitle>
        {text && <DialogDescription className="mt-1.5 text-[15px] leading-[23px]">{text}</DialogDescription>}
        {children}
      </DialogContent>
    </Dialog>
  )
}

export const WINDOW_BUTTONS = 'mt-5 flex flex-wrap justify-end gap-2'

export function WindowError({ children }: { children: ReactNode }) {
  return (
    <p role="alert" className="mt-3 text-sm text-destructive">
      {children}
    </p>
  )
}

/** Monthly or yearly. */
export function IntervalPicker({ value, onChange, className }: { value: PlanInterval; onChange: (v: PlanInterval) => void; className?: string }) {
  return (
    <div role="radiogroup" aria-label="How often you pay" className={cn('inline-flex rounded-full bg-foreground/[0.06] p-0.5', className)}>
      {(['month', 'year'] as const).map((v) => (
        <button
          key={v}
          type="button"
          role="radio"
          aria-checked={value === v}
          onClick={() => onChange(v)}
          className={cn('h-8 rounded-full px-4 text-sm transition-colors max-md:h-10', value === v ? 'bg-background font-medium shadow-sm dark:bg-foreground/15' : 'text-muted-foreground hover:text-foreground')}
        >
          {v === 'month' ? 'Monthly' : 'Yearly'}
        </button>
      ))}
    </div>
  )
}

const DOT = { green: 'bg-entity-green', amber: 'bg-entity-amber', red: 'bg-entity-red' } as const

export function StatusChip({ color, children }: { color: keyof typeof DOT; children: ReactNode }) {
  return (
    <span className="inline-flex h-[22px] items-center gap-1.5 whitespace-nowrap rounded-full bg-foreground/[0.06] px-2 text-xs font-normal">
      <span aria-hidden className={cn('size-1.5 rounded-full', DOT[color])} />
      {children}
    </span>
  )
}

/** POST to a billing route. Throws the sentence it answered with. */
export async function billingCall<T>(path: string, body?: unknown, method: 'POST' | 'DELETE' = 'POST'): Promise<T> {
  let res: Response
  try {
    res = await fetch(`/api/billing/${path}`, { method, ...(body === undefined ? {} : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }) })
  } catch {
    throw new Error('We couldn’t reach the server. Check your connection and try again.')
  }
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error((data as { error?: string }).error ?? 'That didn’t work. Try again.')
  return data as T
}

/** Go to Stripe to buy credits. */
export async function buyCredits(amountUsd: number): Promise<void> {
  const { url } = await billingCall<{ url: string }>('credits/checkout', { amount_usd: amountUsd })
  window.location.href = url
}
