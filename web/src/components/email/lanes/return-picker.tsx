'use client'

/** When an email comes back: a snooze, or a wait for an answer. Pick a time, type one ("fri 3pm", "in 3 days"), or take a day. */
import { useState } from 'react'
import { BellOff, CalendarDays, CornerUpLeft, Sparkles, Sun, Sunrise, Sunset, type LucideIcon } from 'lucide-react'
import { choiceTime, dueDay, followUpChoices, parseWhen, snoozeChoices } from '@/lib/email/returns'
import { minPickValue, pickedSendAt } from '@/lib/email/send-later'
import { MailPicker, type Near, type PickItem } from './mail-overlay'

const ICON: Record<string, LucideIcon> = { due: Sparkles, afternoon: Sun, evening: Sunset, tomorrow: Sunrise, week: CalendarDays }

const typed = (words: string, onPick: (at: Date) => void): PickItem | null => {
  const at = parseWhen(words)
  return at ? { id: 'typed', Icon: CalendarDays, label: at.toLocaleString('en-US', { weekday: 'long', month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit' }), onPick: () => onPick(at) } : null
}

/** A day and time from the system's own picker. */
function DayField({ now, does, onPick }: { now: Date; does: string; onPick: (at: Date) => void }) {
  const [day, setDay] = useState('')
  const at = pickedSendAt(day, now)
  return (
    <div className="ml-over-type">
      <input
        autoFocus
        type="datetime-local"
        aria-label="Pick a day"
        className="ml-over-field"
        min={minPickValue(now)}
        value={day}
        onChange={(e) => setDay(e.target.value)}
        onKeyDown={(e) => e.key === 'Enter' && at && onPick(at)}
      />
      <button type="button" className="ml-btn ml-btn-small" disabled={!at} onClick={() => at && onPick(at)}>{does}</button>
    </div>
  )
}

export function SnoozePicker({ who, ask, near, onPick, onClose }: {
  /** Their first name, for "Sooner, if Owen writes". */
  who: string
  /** The email's own line: it may name a day it is due. */
  ask: string | null
  near?: Near
  onPick: (at: Date, sooner: boolean) => void
  onClose: () => void
}) {
  const [sooner, setSooner] = useState(true)
  const [now] = useState(() => new Date())
  const [byDay, setByDay] = useState(false)
  const pick = (at: Date) => onPick(at, sooner)
  const due = dueDay(ask, now)
  const before = due && new Date(due.getFullYear(), due.getMonth(), due.getDate() - 1, 8)
  const items: PickItem[] = [
    ...(before && before > now ? [{ id: 'due', label: 'The day before it’s due', at: before }] : []),
    ...snoozeChoices(now),
  ].map((c) => ({ id: c.id, label: c.label, Icon: ICON[c.id], hint: choiceTime(c.at, now), onPick: () => pick(c.at) }))
  return (
    <MailPicker
      label="Snooze until"
      title="Snooze until"
      placeholder="Or type it, like “fri 3pm”"
      none="Not a time I know. Try “fri 3pm” or “jan 14”"
      items={items}
      match={(words) => typed(words, pick)}
      near={near}
      onClose={onClose}
      field={byDay ? <DayField now={now} does="Snooze" onPick={(at) => { onClose(); pick(at) }} /> : undefined}
      beside={<button type="button" className="ml-icon" aria-label="Pick a day" onClick={() => setByDay(true)}><CalendarDays aria-hidden /></button>}
    >
      <label className="ml-over-switch">
        <span>Sooner, if {who} writes</span>
        <input type="checkbox" role="switch" checked={sooner} onChange={(e) => setSooner(e.target.checked)} />
      </label>
    </MailPicker>
  )
}

export function FollowUpPicker({ days, on, near, onPick, onClose }: {
  /** The wait the person's settings name. */
  days: number
  /** It comes back already: offer to stop that. */
  on: boolean
  near?: Near
  /** `always`: on that day, answered or not. */
  onPick: (at: Date | null, always: boolean) => void
  onClose: () => void
}) {
  const [now] = useState(() => new Date())
  const [byDay, setByDay] = useState(false)
  const items: PickItem[] = followUpChoices(now, days).map((c) => ({ id: c.id, label: c.label, Icon: CornerUpLeft, hint: choiceTime(c.at, now), onPick: () => onPick(c.at, false) }))
  items.push({ id: 'day', label: 'On a day, answered or not', Icon: CalendarDays, hint: 'Pick', stay: true, onPick: () => setByDay(true) })
  if (on) items.push({ id: 'never', label: 'Don’t bring it back', Icon: BellOff, onPick: () => onPick(null, false) })
  return (
    <MailPicker
      label="Bring this back"
      title="Bring this back"
      placeholder="If no answer, like “in 5 days”"
      none="Not a time I know. Try “in 5 days”"
      items={items}
      match={(words) => typed(words, (at) => onPick(at, false))}
      near={near}
      onClose={onClose}
      field={byDay ? <DayField now={now} does="Bring back" onPick={(at) => { onClose(); onPick(at, true) }} /> : undefined}
    />
  )
}
