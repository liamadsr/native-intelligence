'use client'

/** The steps under a reply, before Send and after it; and the day a call is booked on, beside them. The look: styles/mail-open.css. */
import { useEffect, useMemo, useRef, useState } from 'react'
import { Check, ChevronLeft, ChevronRight, CircleAlert, CircleCheck, Loader2 } from 'lucide-react'
import { useCalendarRangeEvents } from '@/calendar/hooks/use-calendar-events'
import { hourLabel, dayBlocks } from '@/lib/email/day-blocks'
import type { MailStep } from '@/lib/email/steps'
import { cn } from '@/lib/utils'
import type { StepsModel } from './use-steps'

/** What Send will do, each with its tick. `off`: why it can't be done with this reply as it is now; null: it can. */
export function StepTicks({ steps, ticked, off, onTick }: { steps: readonly MailStep[]; ticked: (s: MailStep) => boolean; off: (s: MailStep) => string | null; onTick: (id: string, on: boolean) => void }) {
  return (
    <ul className="mo-steps" aria-label="Done when you send">
      {steps.map((s) => (
        <li key={s.id}>
          <label data-off={off(s) ? '' : undefined}>
            <input type="checkbox" checked={ticked(s)} disabled={!!off(s)} onChange={(e) => onTick(s.id, e.target.checked)} />
            <Check aria-hidden className="mo-tick" />
            <span className="mo-step-words">
              <span className="font-medium">{s.title}</span> <span className="ml-quiet">{off(s) ?? s.detail}</span>
            </span>
          </label>
        </li>
      ))}
    </ul>
  )
}

/** How they went. `going`: ticked, and waiting for the email to go. */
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
        return (
          <li key={s.id} data-step={s.status} data-step-id={s.id}>
            {busy || model.trying === s.id ? <Loader2 aria-hidden className="animate-spin" /> : wrong ? <CircleAlert aria-hidden /> : <CircleCheck aria-hidden />}
            <div className="min-w-0 flex-1">
              {s.status === 'done' ? s.done : <><span className="font-medium">{s.title}</span> <span className="ml-quiet ml-1.5">{wrong ? (s.status === 'failed' ? 'It isn’t done.' : '') : s.detail}</span></>}
              {wrong && (
                <>
                  <p className="ml-quiet">{s.problem}</p>
                  <p className="mo-fix">
                    {s.status === 'failed' && /sign in/.test(s.problem ?? '') && <a className="mo-word" href="/account/settings/connectors" target="_blank" rel="noreferrer">Sign in</a>}
                    {s.status === 'failed' && <button type="button" className="mo-word" disabled={!!model.trying} onClick={() => void model.retry(s.id)}>Try again</button>}
                    <button type="button" className="mo-word" onClick={() => model.leave(s.id)}>{s.status === 'failed' ? 'Leave it' : 'Hide'}</button>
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

const HOUR = 62
const midnight = (d: Date, add = 0) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + add)

/** The person's own day, read only, with the time the reply holds. */
export function DayBeside({ at, who, state }: { at: { start: string; end: string }; who: string; /** null: the time isn't taken by this reply (unticked, or it didn't work). */ state: 'held' | 'booked' | null }) {
  const [moved, setMoved] = useState(0)
  const day = useMemo(() => midnight(new Date(at.start), moved), [at.start, moved])
  const { events, loading, error } = useCalendarRangeEvents(day.toISOString(), midnight(day, 1).toISOString(), null)
  const booked = state === 'booked'
  const held = moved === 0 && state ? { start: at.start, end: at.end } : null
  const { from, to, blocks } = useMemo(() => dayBlocks(events, day, held && { ...held, booked }), [events, day, held?.start, held?.end, booked]) // eslint-disable-line react-hooks/exhaustive-deps
  const allDay = events.filter((e) => e.isAllDay)
  return (
    <aside className="mo-side" aria-label="Your day" data-day-beside="">
      <div className="mo-day-head">
        <p className="mo-name">{day.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' })}</p>
        <button type="button" className="ml-icon" aria-label="The day before" onClick={() => setMoved((n) => n - 1)}><ChevronLeft aria-hidden /></button>
        <button type="button" className="ml-icon" aria-label="The day after" onClick={() => setMoved((n) => n + 1)}><ChevronRight aria-hidden /></button>
      </div>
      {error && <p className="ml-quiet">Your calendar didn’t load.</p>}
      {allDay.map((e) => <p key={e.id} className="ml-quiet truncate">All day: {e.title}</p>)}
      <div className="mo-day" style={{ height: (to - from) * HOUR + 1 }} aria-busy={loading}>
        {Array.from({ length: to - from + 1 }, (_, i) => (
          <div key={i} className="mo-hour" style={{ top: i * HOUR }}><span>{hourLabel(from + i)}</span></div>
        ))}
        {blocks.map((b) => (
          <div key={b.id} className={cn('mo-event', b.held && 'mo-event-held')} style={{ top: (b.from - from) * HOUR + 2, height: Math.max(22, (b.to - b.from) * HOUR - 4), left: `calc(30px + (100% - 30px) * ${b.lane / b.lanes})`, width: `calc((100% - 30px) / ${b.lanes} - 2px)` }}>
            <span>{b.held ? who : b.title}</span>
            {b.held && <span>{new Date(at.start).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}, {booked ? 'booked' : 'held'}</span>}
          </div>
        ))}
      </div>
    </aside>
  )
}
