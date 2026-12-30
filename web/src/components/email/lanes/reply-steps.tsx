'use client'

/** The steps under a reply, before Send and after it; and the day a call is booked on, beside them. The look: styles/mail-open.css. */
import { useEffect, useMemo, useRef, useState } from 'react'
import { CalendarDays, Check, ChevronLeft, ChevronRight, CircleAlert, CircleCheck, Loader2, Table2 } from 'lucide-react'
import { useCalendarRangeEvents } from '@/calendar/hooks/use-calendar-events'
import { hourLabel, dayBlocks } from '@/lib/email/day-blocks'
import type { MailStep, StepTool } from '@/lib/email/steps'
import { cn } from '@/lib/utils'
import type { StepsModel } from './use-steps'

const STEP_ICON: Readonly<Record<StepTool, typeof Check>> = { create_calendar_event: CalendarDays, write_rows: Table2, create_action: CircleCheck }

/** What Send will do, each with its tick. `off`: why it can't be done with this reply as it is now; null: it can. */
export function StepTicks({ steps, ticked, off, onTick }: { steps: readonly MailStep[]; ticked: (s: MailStep) => boolean; off: (s: MailStep) => string | null; onTick: (id: string, on: boolean) => void }) {
  return (
    <div className="mo-steps">
      <p className="ml-quiet">When you send</p>
      <ul aria-label="Done when you send">
        {steps.map((s) => {
          const Icon = STEP_ICON[s.tool] ?? CircleCheck
          return (
            <li key={s.id}>
              <label data-off={off(s) ? '' : undefined}>
                <input type="checkbox" checked={ticked(s)} disabled={!!off(s)} onChange={(e) => onTick(s.id, e.target.checked)} />
                <Check aria-hidden className="mo-tick" />
                <Icon aria-hidden className="mo-step-icon" />
                <span>
                  <b>{s.title}</b> <small>{off(s) ?? s.detail}</small>
                </span>
              </label>
            </li>
          )
        })}
      </ul>
    </div>
  )
}

/** How they went. `going`: ticked, and waiting for the email to go. */
/** What it says when it couldn't be done. */
const notDone = (s: MailStep) => (s.tool === 'create_calendar_event' ? 'The call isn’t booked' : s.tool === 'create_action' ? 'The task isn’t added' : `${s.title.replace(/^Change /, '')} isn’t changed`)

export function StepResults({ going, model }: { going: readonly MailStep[]; model: StepsModel }) {
  const shown = [...going.filter((g) => !model.settled.some((s) => s.id === g.id)), ...model.settled.filter((s) => s.status !== 'left' && s.status !== 'offered')]
  // One that goes wrong while the person waits comes into view: on a phone it is under the fold.
  const list = useRef<HTMLUListElement>(null)
  const waited = useRef(new Set<string>())
  const failed = shown.find((s) => (s.status === 'failed' || s.status === 'unknown') && waited.current.has(s.id))?.id
  useEffect(() => {
    for (const s of shown) if (s.status !== 'failed' && s.status !== 'unknown') waited.current.add(s.id)
  })
  useEffect(() => {
    if (failed) list.current?.querySelector(`[data-step-id="${failed}"]`)?.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' })
  }, [failed])
  if (!shown.length) return null
  return (
    <ul ref={list} className="mo-results" aria-live="polite">
      {shown.map((s) => {
        const wrong = s.status === 'failed' || s.status === 'unknown'
        const busy = !wrong && s.status !== 'done'
        const Icon = STEP_ICON[s.tool] ?? CircleCheck
        return (
          <li key={s.id} data-step={s.status} data-step-id={s.id}>
            {busy || model.trying === s.id ? <Loader2 aria-hidden className="animate-spin" /> : wrong ? <CircleAlert aria-hidden /> : <Check aria-hidden className="mo-done" />}
            <Icon aria-hidden className="mo-step-icon" />
            <div>
              <b>{s.status === 'done' ? s.done : s.status === 'failed' ? notDone(s) : s.title}</b>
              {!wrong && <small>{s.detail}</small>}
              {wrong && (
                <>
                  <small>{s.problem}{s.status === 'failed' ? ' Your reply did go.' : ''}</small>
                  <p className="mo-fix">
                    {s.status === 'failed' && /sign in/.test(s.problem ?? '') && <a className="ml-btn ml-btn-small" href="/account/settings/connectors" target="_blank" rel="noreferrer">Sign in</a>}
                    {s.status === 'failed' && <button type="button" className="ml-btn ml-btn-small" disabled={!!model.trying} onClick={() => void model.retry(s.id)}>Try again</button>}
                    <button type="button" className="ml-btn ml-btn-quiet ml-btn-small" onClick={() => model.leave(s.id)}>{s.status === 'failed' ? 'Leave it' : 'Hide'}</button>
                  </p>
                </>
              )}
            </div>
          </li>
        )
      })}
    </ul>
  )
}

const HOUR = 44
const midnight = (d: Date, add = 0) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + add)

/** A phone's day beside a reply: the half of it the call is in, on one line. */
function DayStrip({ start, title, blocks }: { start: string; title: string; blocks: ReadonlyArray<{ id: string; title: string; from: number; to: number; held?: boolean }> }) {
  const at = new Date(start)
  const late = at.getHours() >= 17
  const [from, to, part] = late ? [17, 22, 'evening'] : at.getHours() >= 12 ? [12, 17, 'afternoon'] : [Math.min(8, at.getHours()), 12, 'morning']
  const hour = (h: number) => String(h % 12 || 12)
  const word = title.split(' ').at(-1)
  return (
    <div className="mo-strip">
      <p><b>Your {at.toLocaleDateString('en-US', { weekday: 'long' })} {part}</b><span className="ml-quiet">{hour(from)} to {hour(to)}</span></p>
      <div>
        {blocks.filter((b) => b.to > from && b.from < to).map((b) => (
          <span key={b.id} className={cn('mo-event', b.held && 'mo-event-held')} style={{ left: `${(Math.max(0, b.from - from) / (to - from)) * 100}%`, width: `${((Math.min(to, b.to) - Math.max(from, b.from)) / (to - from)) * 100}%` }}>
            <span>{b.held ? `${word}, ${hour(at.getHours())}${at.getMinutes() ? `:${String(at.getMinutes()).padStart(2, '0')}` : ''}` : b.title}</span>
          </span>
        ))}
      </div>
    </div>
  )
}

/** The person's own day in the reply's card, read only, with the time the reply holds. */
export function DayBeside({ at, title, state }: { at: { start: string; end: string }; /** "Call with Dana". */ title: string; /** null: the time isn't taken by this reply (unticked, or it didn't work). */ state: 'held' | 'booked' | null }) {
  const [moved, setMoved] = useState(0)
  const day = useMemo(() => midnight(new Date(at.start), moved), [at.start, moved])
  const { events, loading, error } = useCalendarRangeEvents(day.toISOString(), midnight(day, 1).toISOString(), null)
  const booked = state === 'booked'
  const held = moved === 0 && state ? { start: at.start, end: at.end } : null
  const { from, to, blocks } = useMemo(() => dayBlocks(events, day, held && { ...held, booked }), [events, day, held?.start, held?.end, booked]) // eslint-disable-line react-hooks/exhaustive-deps
  const allDay = events.filter((e) => e.isAllDay)
  return (
    <aside className="mo-beside mo-dayside" aria-label="Your day" data-day-beside="">
      <div className="mo-day-head">
        <b>{day.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' })}</b>
        <button type="button" className="ml-icon" aria-label="The day before" onClick={() => setMoved((n) => n - 1)}><ChevronLeft aria-hidden /></button>
        <button type="button" className="ml-icon" aria-label="The day after" onClick={() => setMoved((n) => n + 1)}><ChevronRight aria-hidden /></button>
      </div>
      <DayStrip start={at.start} title={title} blocks={moved === 0 ? blocks : []} />
      {error && <p className="ml-quiet">Your calendar didn’t load.</p>}
      {allDay.map((e) => <p key={e.id} className="ml-quiet truncate">All day: {e.title}</p>)}
      <div className="mo-day" style={{ height: (to - from) * HOUR + 1 }} aria-busy={loading}>
        {Array.from({ length: to - from + 1 }, (_, i) => (
          <div key={i} className="mo-hour" style={{ top: i * HOUR }}><span>{hourLabel(from + i)}</span></div>
        ))}
        {blocks.map((b) => (
          <div key={b.id} className={cn('mo-event', b.held && 'mo-event-held')} style={{ top: (b.from - from) * HOUR + 2, height: Math.max(24, (b.to - b.from) * HOUR - 4), left: `calc(32px + (100% - 32px) * ${b.lane / b.lanes})`, width: `calc((100% - 32px) / ${b.lanes} - ${b.lanes > 1 ? 2 : 0}px)` }}>
            <span>{b.held ? title : b.title}</span>
            {b.held && <span>{new Date(at.start).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}, {booked ? 'booked' : 'held'}</span>}
          </div>
        ))}
      </div>
    </aside>
  )
}
