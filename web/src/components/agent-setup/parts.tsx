'use client'

import { useState, type ReactNode } from 'react'
import { CircleCheck, TriangleAlert } from 'lucide-react'
import { Button, type ButtonProps } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { MarkShape } from '@/components/logo'

/** The design's round button (44px `lg`, 36px otherwise). */
export function PillButton({ className, variant = 'default', size, ...props }: ButtonProps) {
  return (
    <Button
      variant={variant}
      {...props}
      className={cn('rounded-full px-4 shadow-none', size === 'lg' && 'h-11 px-[22px] text-base', variant === 'secondary' && 'bg-foreground/[0.06] hover:bg-foreground/10', variant === 'ghost' && 'hover:bg-foreground/[0.06]', className)}
    />
  )
}

/** Checkout for our agent: charged at once, no trial. */
export function SubscribeButton({ children, ...props }: ButtonProps) {
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const go = async () => {
    setBusy(true)
    setFailed(false)
    try {
      const res = await fetch('/api/billing/checkout', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ return: 'billing' }) })
      const { url } = (await res.json()) as { url?: string }
      if (!url) throw new Error('no checkout')
      window.location.href = url
    } catch {
      setFailed(true)
      setBusy(false)
    }
  }
  return (
    <PillButton {...props} type="button" disabled={busy} onClick={() => void go()}>
      {failed ? 'That didn’t open. Try again' : children}
    </PillButton>
  )
}

export function AgentMark({ className }: { className?: string }) {
  return <MarkShape className={cn('shrink-0', className)} />
}

const SERIF = 'font-heading font-light tracking-[-0.02em] [text-wrap:balance]'
export function Serif({ as: As = 'h1', className, children }: { as?: 'h1' | 'h2' | 'h3'; className?: string; children: ReactNode }) {
  return <As className={cn(SERIF, className)}>{children}</As>
}

export function DoneIcon() {
  return <CircleCheck aria-hidden className="size-6 shrink-0 text-emerald-600 dark:text-emerald-400" />
}

export function TroubleIcon() {
  return <TriangleAlert aria-hidden className="size-6 shrink-0 text-amber-600 dark:text-amber-400" />
}
