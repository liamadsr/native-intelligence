'use client'

/** The gray line over a list: what is running, or how it ended and what to do next. */
import type { ReactNode } from 'react'
import { Check, X } from 'lucide-react'
import { AgentOrb, type OrbState } from '@/components/agent-orb/agent-orb'
import { PRESS_STEPS } from '@/lib/prospecting/press-view'
import { cn } from '@/lib/utils'
import { AMBER, FILL, SMALL_GRAY } from './look'

export function ListBanner({
  title,
  line,
  orb = 'resting',
  step = null,
  trouble = false,
  live = false,
  two = false,
  children,
  onDismiss,
  className,
}: {
  title: ReactNode
  line?: ReactNode
  orb?: OrbState
  /** The step a search is on; the ones before it are done. */
  step?: number | null
  trouble?: boolean
  /** Its line changes as it goes: read out politely, not every number. */
  live?: boolean
  /** Two buttons: a line of their own when the column is narrow. */
  two?: boolean
  children?: ReactNode
  onDismiss?: () => void
  className?: string
}) {
  return (
    <section
      aria-label={live ? 'Search under way' : 'Result'}
      data-list-banner={live ? 'live' : 'ended'}
      className={cn('@container mx-3.5 mb-2 mt-1.5 shrink-0 rounded-[18px] py-3 pl-4 pr-3', trouble ? AMBER : FILL, className)}
    >
      <div className="flex flex-wrap items-center gap-x-3.5 gap-y-2.5">
      <AgentOrb state={orb} size={28} />
      <div className="min-w-[12rem] flex-1">
        <p role="status" className="text-sm font-semibold leading-5">
          {title}
        </p>
        {line && <p className="text-[13px] leading-[19px] tabular-nums text-muted-foreground">{line}</p>}
      </div>
      {step !== null && (
        <ol className="flex shrink-0 items-center gap-1 text-[12.5px] text-muted-foreground">
          {PRESS_STEPS.map((name, i) => (
            <li
              key={name}
              aria-current={i === step ? 'step' : undefined}
              className={cn('inline-flex items-center gap-[5px] rounded-full px-[9px] py-[3px]', i === step && 'bg-background font-medium text-foreground dark:bg-foreground/[0.13]')}
            >
              {i < step && <Check aria-label="Done:" className="size-[13px]" />}
              {name}
            </li>
          ))}
        </ol>
      )}
      {children && <div className={cn('flex shrink-0 flex-wrap items-center gap-x-3.5 gap-y-2', two && '@max-[680px]:order-last @max-[680px]:w-full @max-[680px]:pl-[42px]')}>{children}</div>}
      {onDismiss && (
        <button
          type="button"
          onClick={onDismiss}
          aria-label="Close"
          className="grid size-8 shrink-0 place-items-center rounded-full text-muted-foreground outline-none transition-colors hover:bg-foreground/[0.09] focus-visible:ring-2 focus-visible:ring-ring"
        >
          <X className="size-[15px]" />
        </button>
      )}
      </div>
    </section>
  )
}

export function StopButton({ stopping, onStop }: { stopping: boolean; onStop: () => void }) {
  return (
    <button type="button" data-stop-search="" disabled={stopping} onClick={onStop} className={SMALL_GRAY}>
      {stopping ? 'Stopping' : 'Stop'}
    </button>
  )
}

/** Rows on their way. */
export function GhostRows({ count }: { count: number }) {
  return (
    <div aria-hidden data-ghost-rows="">
      {Array.from({ length: count }, (_, i) => (
        <div key={i} className="flex h-10 items-center gap-3 pl-7 pr-4">
          <i className="size-3.5 animate-pulse rounded-full bg-foreground/[0.09] motion-reduce:animate-none dark:bg-foreground/[0.13]" />
          <i style={{ width: [168, 132, 190, 150, 118][i % 5] }} className="h-[9px] animate-pulse rounded-full bg-foreground/[0.09] motion-reduce:animate-none dark:bg-foreground/[0.13]" />
          <i style={{ width: [210, 250, 180, 230, 200][i % 5] }} className="h-[9px] animate-pulse rounded-full bg-foreground/[0.05] motion-reduce:animate-none dark:bg-foreground/[0.07]" />
          <i className="ml-auto h-[9px] w-16 animate-pulse rounded-full bg-foreground/[0.09] motion-reduce:animate-none dark:bg-foreground/[0.13]" />
        </div>
      ))}
    </div>
  )
}
