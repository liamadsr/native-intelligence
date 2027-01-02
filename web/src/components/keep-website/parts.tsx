'use client'

/** The Website page's small pieces: its cards, its lists of rows and how a date is said. */
import * as React from 'react'
import { TriangleAlert, type LucideIcon } from 'lucide-react'
import { AgentOrb } from '@/components/agent-orb/agent-orb'
import { Button, type ButtonProps } from '@/components/ui/button'
import { cn } from '@/lib/utils'

/** The design's round buttons. `big`: the one a step ends with. */
export function Pill({ className, size, big = false, ...props }: ButtonProps & { big?: boolean }) {
  return <Button size={size} className={cn('rounded-full shadow-none', !size && !big && 'h-9 px-4', size === 'sm' && 'h-7 px-3', big && 'h-11 px-[22px] text-base font-normal', className)} {...props} />
}

/** What the person decides, with their agent's orb asking. */
export function AskCard({ title, children, actions, watched }: { title: string; children: React.ReactNode; actions: React.ReactNode; watched: boolean }) {
  return (
    <section aria-label={title} data-keep-ask="" className="flex flex-col gap-3 rounded-3xl border border-foreground/[0.1] bg-background px-5 py-4 shadow-[0_4px_16px_rgba(0,0,0,0.06)] dark:shadow-none">
      <div className="flex items-center gap-2.5 text-base font-medium leading-6">
        <AgentOrb state="needs" size={20} watched={watched} />
        <h2>{title}</h2>
      </div>
      <div className="text-sm leading-[22px]">{children}</div>
      <div className="flex flex-wrap items-center gap-2">{actions}</div>
    </section>
  )
}

/** Something to know, and what can be done about it. */
export function NoteCard({ title, children, actions, warn = false }: { title?: string; children: React.ReactNode; actions?: React.ReactNode; warn?: boolean }) {
  const icon = warn && <TriangleAlert aria-hidden className="mt-[3px] size-4 shrink-0 text-amber-600 dark:text-amber-400" />
  return (
    <section aria-label={title} className="flex flex-col gap-2 rounded-3xl border border-foreground/[0.1] px-5 py-4">
      {title && <h2 className="flex gap-2 text-base font-medium leading-6">{icon}{title}</h2>}
      <div className={cn('flex gap-3 text-sm leading-[22px]', title && 'text-muted-foreground')}>
        {!title && icon}
        <div className="min-w-0">{children}</div>
      </div>
      {actions && <div className="mt-1 flex flex-wrap gap-2">{actions}</div>}
    </section>
  )
}

export type DotTone = 'good' | 'warn' | 'idle'
export function Dot({ tone, children }: { tone: DotTone; children: React.ReactNode }) {
  return (
    <span className="flex shrink-0 items-center gap-1.5 text-[13px]">
      <span aria-hidden className={cn('size-2 rounded-full', tone === 'good' ? 'bg-emerald-700 dark:bg-emerald-400' : tone === 'warn' ? 'bg-amber-600 dark:bg-amber-400' : 'bg-muted-foreground')} />
      {children}
    </span>
  )
}

export function Section({ title, line, action, children }: { title: string; line?: string; action?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section aria-label={title} className="flex flex-col gap-2.5">
      <div className="flex items-end gap-3">
        <div className="min-w-0 flex-1">
          <h2 className="text-sm font-semibold leading-5">{title}</h2>
          {line && <p className="mt-0.5 text-[13px] leading-[18px] text-muted-foreground">{line}</p>}
        </div>
        {action}
      </div>
      {children}
    </section>
  )
}

export function Rows({ children }: { children: React.ReactNode }) {
  return <ul className="divide-y divide-foreground/[0.08] rounded-3xl border border-foreground/[0.1]">{children}</ul>
}

export function Row({ icon: Icon, tint, lead, title, line, children }: { icon?: LucideIcon; tint?: string; lead?: React.ReactNode; title: string; line?: React.ReactNode; children?: React.ReactNode }) {
  return (
    <li className="flex min-h-[58px] flex-wrap items-center gap-x-3.5 gap-y-1.5 px-4 py-2.5">
      {Icon && <Icon aria-hidden className={cn('size-4 shrink-0 text-muted-foreground', tint)} strokeWidth={1.75} />}
      {lead}
      <div className="min-w-[160px] flex-1 leading-5">
        <p className="break-words text-sm font-medium">{title}</p>
        {line && <p className="break-words text-[13px] leading-[18px] text-muted-foreground">{line}</p>}
      </div>
      {children && <div className="ml-auto flex shrink-0 items-center gap-1.5">{children}</div>}
    </li>
  )
}

/** A step's heading, on its own screen. */
export function StepHead({ title, children, side }: { title: string; children: React.ReactNode; side?: React.ReactNode }) {
  return (
    <div className="flex flex-wrap items-end gap-3">
      <div className="min-w-[240px] flex-1">
        <h1 className="text-balance font-heading text-[28px] font-light leading-9 sm:text-[32px] sm:leading-10">{title}</h1>
        <p className="mt-1.5 max-w-[680px] text-[15px] leading-[23px] text-muted-foreground">{children}</p>
      </div>
      {side}
    </div>
  )
}

export function Switcher<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: ReadonlyArray<{ id: T; label: string }>; onChange: (v: T) => void }) {
  return (
    <div role="radiogroup" aria-label={label} className="flex h-8 shrink-0 items-center rounded-full bg-foreground/[0.06] p-0.5">
      {options.map((o) => (
        <button
          key={o.id}
          type="button"
          role="radio"
          aria-checked={value === o.id}
          onClick={() => value !== o.id && onChange(o.id)}
          className="h-7 whitespace-nowrap rounded-full px-3 text-[13px] text-muted-foreground transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring aria-checked:bg-background aria-checked:font-medium aria-checked:text-foreground aria-checked:shadow-sm sm:px-3.5"
        >
          {o.label}
        </button>
      ))}
    </div>
  )
}

const TIME: Intl.DateTimeFormatOptions = { hour: 'numeric', minute: '2-digit' }
export const clock = (iso: string) => new Date(iso).toLocaleTimeString('en-US', TIME)
const isToday = (iso: string, now: Date) => new Date(iso).toDateString() === now.toDateString()
/** "today at 9:12 AM", "on December 28". */
export const when = (iso: string, now = new Date()) => (isToday(iso, now) ? `today at ${clock(iso)}` : `on ${dayOf(iso)}`)
/** "December 28". */
export const dayOf = (iso: string) => new Date(iso).toLocaleDateString('en-US', { month: 'long', day: 'numeric' })
/** "Dec 30", or "Today". */
export const shortDay = (iso: string, now = new Date()) => (isToday(iso, now) ? 'Today' : new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric' }))
