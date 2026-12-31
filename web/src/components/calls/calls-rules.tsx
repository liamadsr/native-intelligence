'use client'

/** What the agent can book by itself. The same rows are step 2 of the setup and a part of the page afterwards. */
import * as React from 'react'
import { Button } from '@/components/ui/button'
import { Switch } from '@/components/ui/switch'
import { cn } from '@/lib/utils'
import { money, type CallsPage } from '@/lib/customer-calls/types'
import { Pick, Row, TOUCH, cap, plural, withOwn } from './parts'
import type { CallsStore } from './use-calls-page'

const DAYS = [
  [1, 'M', 'Monday'],
  [2, 'T', 'Tuesday'],
  [3, 'W', 'Wednesday'],
  [4, 'T', 'Thursday'],
  [5, 'F', 'Friday'],
  [6, 'S', 'Saturday'],
  [0, 'S', 'Sunday'],
] as const

/** "9 AM", "9:30 AM", of "09:30". Pure. */
export function clockLabel(at: string): string {
  const [h, m] = at.split(':').map(Number)
  return `${h % 12 === 0 ? 12 : h % 12}${m ? `:${String(m).padStart(2, '0')}` : ''} ${h % 24 < 12 ? 'AM' : 'PM'}`
}
const clocks = (own: string) => {
  const all = Array.from({ length: 24 }, (_, h) => `${String(h).padStart(2, '0')}:00`)
  return all.includes(own) ? all : [...all, own].sort()
}
const slotWords = (minutes: number) => (minutes === 60 ? 'one hour' : minutes % 60 === 0 ? `${minutes / 60} hours` : minutes < 60 ? `${minutes} minutes` : `${Math.floor(minutes / 60)} h ${minutes % 60} min`)
const aheadWords = (days: number) => (days % 7 === 0 ? (days === 7 ? '1 week' : `${days / 7} weeks`) : days === 1 ? '1 day' : `${days} days`)
const NEVER = 'never'

/** "Every day", "Monday to Friday", "Monday, Wednesday". Pure. */
export function daysWords(days: readonly number[]): string {
  const on = DAYS.filter(([d]) => days.includes(d))
  if (on.length === 7) return 'Every day'
  const at = on.map(([d]) => DAYS.findIndex(([x]) => x === d))
  if (on.length > 2 && at.every((a, i) => !i || a === at[i - 1] + 1)) return `${on[0][2]} to ${on.at(-1)![2]}`
  return on.map(([, , name]) => name).join(', ')
}

/** The rules in a line, for the setup. Pure. */
export function rulesLine({ settings: s, hours: h }: Pick<CallsPage, 'settings' | 'hours'>): string {
  return `${daysWords(h.days)}, ${clockLabel(h.start)} to ${clockLabel(h.end)}, up to ${s.per_day} ${s.per_day === 1 ? h.kind : plural(h.kind)}, ${s.max_miles} miles`
}

const Always = () => <span className="text-sm text-muted-foreground">Always</span>
const Sub = ({ children }: { children: React.ReactNode }) => <h3 className="pb-2 pt-5 text-xs font-medium text-muted-foreground">{children}</h3>

export function RulesRows({ page, store, onOpenSettings }: { page: CallsPage; store: CallsStore; onOpenSettings: (sub: string) => void }) {
  const { settings: s, hours: h, can_edit, calendar } = page
  const off = !can_edit
  const change = (patch: Parameters<CallsStore['change']>[0]) => void store.change(patch)
  const numbers = (choices: readonly number[], own: number, words: (n: number) => string) => withOwn(choices, own).map((n): [string, string] => [String(n), words(n)])
  const toggleDay = (day: number) => {
    const days = h.days.includes(day) ? h.days.filter((d) => d !== day) : [...h.days, day].sort((a, b) => a - b)
    if (days.length) change({ hours: { days } })
  }
  return (
    <div>
      <div className="divide-y divide-border">
        <Row title="Book without asking you" line="When this is off, your agent takes the details and you book">
          <Switch aria-label="Book without asking you" checked={s.self_book} onCheckedChange={(v) => change({ self_book: v })} disabled={off} />
        </Row>
        <Row title="Days">
          <div role="group" aria-label={`${cap(h.kind)} days`} className="flex gap-1 max-sm:-mx-1">
            {DAYS.map(([d, letter, name]) => {
              const on = h.days.includes(d)
              return (
                <button
                  key={d}
                  type="button"
                  aria-label={name}
                  aria-pressed={on}
                  disabled={off}
                  onClick={() => toggleDay(d)}
                  className={cn(
                    'grid size-[30px] place-items-center rounded-full text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60 max-md:h-11 max-md:w-10',
                    on ? 'bg-primary text-primary-foreground' : 'border border-border text-muted-foreground hover:bg-muted',
                  )}
                >
                  {letter}
                </button>
              )
            })}
          </div>
        </Row>
        <Row title="Hours" line={`Each ${h.kind} gets ${slotWords(h.slot_minutes)}`}>
          <Pick label="From" value={h.start} disabled={off} options={clocks(h.start).filter((c) => c < h.end).map((c) => [c, clockLabel(c)] as const)} onPick={(v) => change({ hours: { start: v } })} />
          <span className="text-sm text-muted-foreground">to</span>
          <Pick label="To" value={h.end} disabled={off} options={clocks(h.end).filter((c) => c > h.start).map((c) => [c, clockLabel(c)] as const)} onPick={(v) => change({ hours: { end: v } })} />
        </Row>
        <Row title={`${cap(plural(h.kind))} in a day`}>
          <Pick label={`${cap(plural(h.kind))} in a day`} value={String(s.per_day)} disabled={off} options={numbers([1, 2, 3, 4, 5, 6, 8, 10, 12], s.per_day, (n) => `Up to ${n}`)} onPick={(v) => change({ per_day: Number(v) })} />
        </Row>
        <Row title="Soonest" line="So you always see a booking before the day">
          <Pick label="Soonest" value={String(h.lead_hours)} disabled={off} options={numbers([0, 2, 4, 12, 24, 48, 72], h.lead_hours, (n) => (n === 0 ? 'Right away' : `${n} hours after the call`))} onPick={(v) => change({ hours: { lead_hours: Number(v) } })} />
        </Row>
        <Row title="Furthest ahead">
          <Pick label="Furthest ahead" value={String(h.horizon_days)} disabled={off} options={numbers([7, 14, 21, 28, 42, 56], h.horizon_days, aheadWords)} onPick={(v) => change({ hours: { horizon_days: Number(v) } })} />
        </Row>
        <Row
          title="Distance"
          line={
            s.base
              ? `From ${s.base.address}.${s.fee_cents && s.free_miles ? ` Past ${s.free_miles} miles, your agent adds the ${money(s.fee_cents)}.` : ''}`
              : 'Every booking waits for you until your agent knows where you start from. Add it under what your agent can tell people.'
          }
        >
          <Pick label="Distance" value={String(s.max_miles)} disabled={off} options={numbers([5, 10, 20, 30, 40, 50, 75, 100], s.max_miles, (n) => `Up to ${n} miles`)} onPick={(v) => change({ max_miles: Number(v) })} />
        </Row>
        <Row title="Your calendar" line={calendar.connected ? `${calendar.label ?? 'Your calendar'}. Your agent never books over what’s there.` : 'Your agent can’t see when you’re busy yet, so it can’t book.'}>
          {calendar.connected ? (
            <span className="text-sm text-muted-foreground">Connected</span>
          ) : (
            <Button size="sm" variant="secondary" className={TOUCH} onClick={() => onOpenSettings('connectors')}>
              Connect it
            </Button>
          )}
        </Row>
      </div>
      <Sub>Waits for your yes</Sub>
      <div className="divide-y divide-border">
        <Row title="Big jobs">
          <Pick
            label="Big jobs"
            value={s.big_job_cents === null ? NEVER : String(s.big_job_cents)}
            disabled={off}
            options={[...withOwn([25_000, 50_000, 100_000, 150_000, 250_000, 500_000], s.big_job_cents).map((c): [string, string] => [String(c), `Over ${money(c)}`]), [NEVER, 'Any size is fine']]}
            onPick={(v) => change({ big_job_cents: v === NEVER ? null : Number(v) })}
          />
        </Row>
        <Row title="Complaints, damage and refunds">
          <Always />
        </Row>
        <Row title="Anything your agent isn’t sure about">
          <Always />
        </Row>
      </div>
      <Sub>Before it books</Sub>
      <Row title="Reads the booking back" line="The day, the time, the address and the price. Your agent books only after a yes.">
        <Always />
      </Row>
    </div>
  )
}
