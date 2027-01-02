'use client'

/** The Visitors page's small pieces. */
import * as React from 'react'
import { AtSign, ChevronRight, Ellipsis, Globe, Keyboard, Mail, MapPin, Search, Sparkles, User, type LucideIcon } from 'lucide-react'
import { Pill } from '@/components/keep-website/parts'
import { dayIn, dayPlus, longDay, midDay, plainDay } from '@/lib/site-visits/days'
import { dayHead, dayWords, initialsOf } from '@/lib/site-visits/words'
import { isSearch } from '@/lib/site-visits/sources'
import { TOUCH_LABEL, type VisitRow } from '@/lib/site-visits/types'
import { cn } from '@/lib/utils'

export const MUTED = 'text-[13px] leading-[19px] text-muted-foreground'
export const BAR = 'bg-[#858585] dark:bg-[#7d7d7d]'
export const ROW = 'transition-colors hover:bg-foreground/[0.03] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring'
export const clockIn = (iso: string, zone: string) => new Date(iso).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: zone })
/** The business's day it is now. */
export const todayIn = (zone: string) => dayIn(Date.now(), zone)
export const headOf = (day: string, zone: string) => dayHead(day, Date.now(), zone)
export const agoWords = (iso: string, zone: string) => dayWords(iso, Date.now(), zone)
/** "Sunday at 4:10 PM" within the week, "December 7 at 4:10 PM" before it. */
export function whenIn(iso: string, zone: string): string {
  const day = dayIn(Date.parse(iso), zone)
  const today = todayIn(zone)
  const name = day > dayPlus(today, -7) ? longDay(day).split(',')[0] : `${plainDay(day)}${day.slice(0, 4) === today.slice(0, 4) ? '' : `, ${day.slice(0, 4)},`}`
  return `${name} at ${clockIn(iso, zone)}`
}
export const whole = (n: number) => n.toLocaleString('en-US')
export const many = (n: number, one: string, more = `${one}s`) => `${whole(n)} ${n === 1 ? one : more}`

export function Part({ title, line, action, children, className }: { title: string; line?: React.ReactNode; action?: React.ReactNode; children: React.ReactNode; className?: string }) {
  return (
    <section aria-label={title} className={cn('min-w-0', className)}>
      <div className="flex items-end gap-4">
        <div className="min-w-0 flex-1">
          <h2 className="text-sm font-semibold leading-5">{title}</h2>
          {line && <p className="mt-0.5 text-[13px] leading-[18px] text-muted-foreground">{line}</p>}
        </div>
        {action}
      </div>
      <div className="mt-2">{children}</div>
    </section>
  )
}

/** One number and what it means. With `onOpen`, the way to what is behind it. */
export function Stat({ value, label, line, dot, onOpen }: { value: string; label: string; line: string; dot?: boolean; onOpen?: () => void }) {
  const inside = (
    <>
      <span className="flex items-center gap-2 whitespace-nowrap text-xl font-semibold leading-8 tracking-[-0.02em] tabular-nums @md:text-2xl @3xl:text-[26px]">
        {dot && <span aria-hidden className="size-2 rounded-full bg-emerald-700 dark:bg-emerald-400" />}
        {value}
      </span>
      <span className="mt-0.5 block text-sm font-medium leading-5">{label}</span>
      <span className="mt-0.5 block text-[13px] leading-[18px] text-muted-foreground">{line}</span>
    </>
  )
  const look = 'flex min-w-0 flex-col items-start justify-start rounded-2xl border border-foreground/[0.1] px-4 py-3.5 text-left'
  return onOpen ? <button type="button" onClick={onOpen} className={cn(look, ROW)}>{inside}</button> : <div className={look}>{inside}</div>
}
export const Stats = ({ children }: { children: React.ReactNode }) => <div className={cn('grid grid-cols-2 gap-2.5', React.Children.toArray(children).length === 3 ? '@max-2xl:[&>*:last-child]:col-span-2 @2xl:grid-cols-3' : '@2xl:grid-cols-4')}>{children}</div>

export function Face({ name, size = 32 }: { name: string | null; size?: number }) {
  return name ? (
    <span aria-hidden className="grid shrink-0 place-items-center rounded-full bg-foreground/[0.08] font-medium" style={{ width: size, height: size, fontSize: size > 40 ? 14 : 11 }}>{initialsOf(name)}</span>
  ) : (
    <span aria-hidden className="grid shrink-0 place-items-center rounded-full border border-dashed border-foreground/25 text-muted-foreground" style={{ width: size, height: size }}><User style={{ width: size * 0.45, height: size * 0.45 }} strokeWidth={1.75} /></span>
  )
}

const ICONS: Record<string, LucideIcon> = { direct: Keyboard, maps: MapPin, email: Mail, assistant: Sparkles, rest: Ellipsis }
const SOCIAL = new Set(['instagram', 'facebook', 'tiktok', 'youtube', 'pinterest', 'linkedin', 'x', 'nextdoor'])
export function SourceIcon({ source }: { source: string }) {
  const Icon = ICONS[source] ?? (isSearch(source) ? Search : SOCIAL.has(source) ? AtSign : Globe)
  return <Icon aria-hidden className="size-4 shrink-0 text-muted-foreground" strokeWidth={1.75} />
}

/** `days`: a list of more than one day, with no headings to say which. */
export function VisitRows({ rows, zone, onOpen, days = false }: { rows: readonly VisitRow[]; zone: string; onOpen: (id: string) => void; days?: boolean }) {
  const today = todayIn(zone)
  return (
    <ul>
      {rows.map((r) => (
        <li key={r.id} className="border-t border-foreground/[0.08]">
          <button type="button" onClick={() => onOpen(r.id)} className={cn('-mx-2 flex min-h-[58px] w-[calc(100%+16px)] items-center gap-3 rounded-lg px-2 py-1.5 text-left', ROW)}>
            <Face name={r.name} />
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm font-medium leading-5">{r.who}</span>
              <span className={cn('block @2xl:truncate', MUTED)}>{r.line}</span>
            </span>
            <span className="flex shrink-0 flex-col items-end gap-1 @md:flex-row @md:items-center @md:gap-3">
            {r.touch && <span className="shrink-0 whitespace-nowrap rounded-full bg-foreground/[0.06] px-2.5 text-xs leading-6">{TOUCH_LABEL[r.touch]}</span>}
            <span className="w-[62px] shrink-0 text-right text-[13px] tabular-nums text-muted-foreground">{days && r.day !== today ? midDay(r.day) : clockIn(r.at, zone)}</span>
            </span>
          </button>
        </li>
      ))}
    </ul>
  )
}
/** The same, under the day each was on. */
export function DayRows({ rows, ...rest }: { rows: readonly VisitRow[]; zone: string; onOpen: (id: string) => void }) {
  const days = [...new Set(rows.map((r) => r.day))]
  return days.map((day) => (
    <Part key={day} title={headOf(day, rest.zone)}>
      <VisitRows rows={rows.filter((r) => r.day === day)} {...rest} />
    </Part>
  ))
}

/** Waiting, or it didn't load. */
export function Unread({ failed, onRetry }: { failed: boolean; onRetry: () => void }) {
  return failed ? (
    <div role="alert" className="flex flex-col items-center gap-3 py-16 text-sm text-muted-foreground">
      This didn’t load.
      <Pill size="sm" variant="secondary" onClick={onRetry}>Try again</Pill>
    </div>
  ) : (
    <div role="status" aria-label="Loading your visitors" className="flex animate-pulse flex-col gap-6 motion-reduce:animate-none">
      <div className="grid grid-cols-2 gap-2.5 @2xl:grid-cols-4">{[0, 1, 2, 3].map((n) => <div key={n} className="h-[104px] rounded-2xl bg-foreground/[0.05]" />)}</div>
      <div className="h-[200px] rounded-3xl bg-foreground/[0.05]" />
      <div className="flex flex-col gap-2">{[0, 1, 2, 3].map((n) => <div key={n} className="h-9 rounded-lg bg-foreground/[0.05]" />)}</div>
    </div>
  )
}

export function Crumbs({ onVisitors, children }: { onVisitors: () => void; children: React.ReactNode }) {
  return (
    <span className="flex min-w-0 items-center gap-1.5 text-[13px]">
      <button type="button" onClick={onVisitors} className="shrink-0 rounded text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">Visitors</button>
      <ChevronRight aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
      <span className="truncate font-medium">{children}</span>
    </span>
  )
}
