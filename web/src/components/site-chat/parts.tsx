'use client'

/** The small parts the website chat's screens share. */
import type { ReactNode } from 'react'
import { AgentOrb } from '@/components/agent-orb/agent-orb'
import { cn } from '@/lib/utils'
import { initials, type Tone } from './words'

export const PILL = 'inline-flex h-9 shrink-0 items-center justify-center gap-2 rounded-full px-4 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50 motion-reduce:transition-none [&_svg]:size-4'
export const PILL_MAIN = cn(PILL, 'bg-foreground text-background hover:bg-foreground/90')
export const PILL_SOFT = cn(PILL, 'bg-foreground/[0.06] text-foreground hover:bg-foreground/[0.1]')
export const COUNT = 'inline-flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-[var(--wide-selected,#dfe9fd)] px-[5px] text-[11px] font-semibold tabular-nums text-[var(--wide-selected-ink,#1a4fc4)] dark:bg-[var(--wide-selected,#1c2f57)] dark:text-[var(--wide-selected-ink,#a9c6ff)]'
/** The page's own side margin. */
export const SIDE = 'px-[22px] max-md:px-4'

const DOT: Record<Tone, string> = {
  amber: 'bg-amber-700 dark:bg-amber-400',
  blue: 'bg-blue-600 dark:bg-blue-400',
  green: 'bg-green-700 dark:bg-green-500',
  gray: 'bg-muted-foreground/60',
}
export function State({ tone, children, className }: { tone: Tone; children: ReactNode; className?: string }) {
  return (
    <span data-site-chat-state={tone} className={cn('inline-flex min-w-0 items-center gap-2 text-[13px]', className)}>
      <span aria-hidden className={cn('size-2 shrink-0 rounded-full', DOT[tone])} />
      <span className="truncate">{children}</span>
    </span>
  )
}
export function Face({ name, size = 36 }: { name: string | null; size?: 32 | 36 }) {
  return (
    <span aria-hidden className={cn('flex shrink-0 items-center justify-center rounded-full bg-foreground/[0.08] text-xs font-medium text-foreground', size === 36 ? 'size-9' : 'size-8')}>
      {initials(name)}
    </span>
  )
}
/** The agent's own answer to who is who: its orb, where a person has initials. */
export function AgentFace() {
  return (
    <span aria-hidden className="flex size-9 shrink-0 items-center justify-center">
      <AgentOrb state="resting" size={28} watched={false} />
    </span>
  )
}
/** One line above the field that says what is going on, with its one button. */
export function Band({ icon, children, action, label }: { icon?: ReactNode; children: ReactNode; action?: ReactNode; label: string }) {
  return (
    <section aria-label={label} data-site-chat-band="" className="flex min-h-[60px] flex-wrap items-center gap-x-3 gap-y-2 rounded-[24px] border border-border px-4 py-3">
      {icon && <span aria-hidden className="flex shrink-0 text-muted-foreground [&_svg]:size-4">{icon}</span>}
      <div className="min-w-0 flex-1 basis-52 text-sm leading-5">{children}</div>
      {action}
    </section>
  )
}
