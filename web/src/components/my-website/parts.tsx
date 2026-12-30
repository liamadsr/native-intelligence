'use client'

/** The Website page's small pieces: its cards, the Computer / Phone switch and how a date is said. */
import * as React from 'react'
import { TriangleAlert } from 'lucide-react'
import { AgentOrb } from '@/components/agent-orb/agent-orb'
import { Button, type ButtonProps } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import type { Screen } from './site-frame'

/** The design's round buttons. */
export function Pill({ className, size, ...props }: ButtonProps) {
  return <Button size={size} className={cn('rounded-full shadow-none', !size && 'h-9 px-4', size === 'sm' && 'h-7 px-3', className)} {...props} />
}

/** What the person decides, with their agent's orb asking. */
export function AskCard({ title, children, actions, note, watched }: { title: string; children: React.ReactNode; actions: React.ReactNode; note?: string; watched: boolean }) {
  return (
    <section aria-label={title} data-site-ask="" className="flex flex-col gap-3 rounded-3xl border border-foreground/[0.1] bg-background px-5 py-4 shadow-[0_4px_16px_rgba(0,0,0,0.06)] dark:shadow-none">
      <div className="flex items-center gap-2.5 text-base font-medium leading-6">
        <AgentOrb state="needs" size={20} watched={watched} />
        <h2>{title}</h2>
      </div>
      <div className="text-sm leading-[22px]">{children}</div>
      <div className="flex flex-wrap items-center gap-2">
        {actions}
        {note && <span className="ml-auto text-xs text-muted-foreground">{note}</span>}
      </div>
    </section>
  )
}

/** Something to know, and what can be done about it. */
export function NoteCard({ title, children, actions, warn = false }: { title: string; children: React.ReactNode; actions?: React.ReactNode; warn?: boolean }) {
  return (
    <section aria-label={title} data-site-note="" className="flex flex-col gap-2 rounded-3xl border border-foreground/[0.1] px-5 py-4">
      <h2 className="flex items-center gap-2 text-base font-medium leading-6">
        {warn && <TriangleAlert aria-hidden className="size-4 shrink-0 text-amber-600 dark:text-amber-400" />}
        {title}
      </h2>
      <div className="text-sm leading-[22px] text-muted-foreground">{children}</div>
      {actions && <div className="mt-1 flex flex-wrap gap-2">{actions}</div>}
    </section>
  )
}

export function ScreenSwitch({ value, onChange }: { value: Screen; onChange: (s: Screen) => void }) {
  return (
    <div role="radiogroup" aria-label="See it on" className="flex h-8 shrink-0 items-center rounded-full bg-foreground/[0.06] p-0.5">
      {(['computer', 'phone'] as const).map((s) => (
        <button
          key={s}
          type="button"
          role="radio"
          aria-checked={value === s}
          onClick={() => onChange(s)}
          className="h-7 rounded-full px-3.5 text-[13px] text-muted-foreground transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring aria-checked:bg-background aria-checked:font-medium aria-checked:text-foreground aria-checked:shadow-sm"
        >
          {s === 'computer' ? 'Computer' : 'Phone'}
        </button>
      ))}
    </div>
  )
}

/** The website's own pages, a blue dot on those that change with the next yes. */
export function PagePicker({ pages, value, onChange }: { pages: Array<{ slug: string; title: string; changed?: boolean }>; value: string; onChange: (slug: string) => void }) {
  return (
    <div role="tablist" aria-label="Pages of your website" className="flex min-w-0 gap-0.5 overflow-x-auto [scrollbar-width:none]">
      {pages.map((p) => (
        <button
          key={p.slug}
          type="button"
          role="tab"
          aria-selected={p.slug === value}
          onClick={() => onChange(p.slug)}
          className="flex h-8 shrink-0 items-center gap-1.5 rounded-lg px-3 text-sm transition-colors hover:bg-foreground/[0.05] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring aria-selected:bg-foreground/[0.08] aria-selected:font-medium"
        >
          {p.title}
          {p.changed && <span role="img" aria-label="Not online yet" className="size-[7px] rounded-full bg-[var(--wide-unread,#2563eb)]" />}
        </button>
      ))}
    </div>
  )
}

export function OnlineDot({ children }: { children: React.ReactNode }) {
  return (
    <span className="flex shrink-0 items-center gap-1.5 text-[13px]">
      <span aria-hidden className="size-2 rounded-full bg-emerald-700 dark:bg-emerald-400" />
      {children}
    </span>
  )
}

const TIME: Intl.DateTimeFormatOptions = { hour: 'numeric', minute: '2-digit' }
export const clock = (iso: string) => new Date(iso).toLocaleTimeString('en-US', TIME)
/** "Today at 8:04 AM", "December 15 at 9:20 AM". */
export function when(iso: string, now = new Date()): string {
  const d = new Date(iso)
  const day = d.toDateString() === now.toDateString() ? 'Today' : d.toLocaleDateString('en-US', { month: 'long', day: 'numeric', ...(d.getFullYear() === now.getFullYear() ? {} : { year: 'numeric' }) })
  return `${day} at ${clock(iso)}`
}
