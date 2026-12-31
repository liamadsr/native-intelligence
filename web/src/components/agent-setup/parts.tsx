'use client'

import type { ReactNode } from 'react'
import { CircleCheck, TriangleAlert } from 'lucide-react'
import { Button, type ButtonProps } from '@/components/ui/button'
import { usePlans } from '@/hooks/use-plans'
import { CHOOSE_PLAN_PAGE, fromPrice } from '@/lib/billing/plans'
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

/** Our agent instead: the page where they choose a plan. The price is the lowest paid plan's, and left out when it can't be read. */
export function SubscribeButton({ say = 'Use our agent', ...props }: Omit<ButtonProps, 'children' | 'asChild'> & { say?: string }) {
  const from = fromPrice(usePlans())
  return (
    <PillButton {...props} asChild>
      <a href={CHOOSE_PLAN_PAGE}>{from ? `${say}, ${from}` : say}</a>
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
