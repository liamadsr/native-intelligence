'use client'

/** When an email comes back: a snooze, or a wait for an answer. Type it ("fri 3pm", "in 3 days"), or pick. */
import { useState } from 'react'
import { choiceTime, dueDay, followUpChoices, parseWhen, snoozeChoices } from '@/lib/email/returns'
import { minPickValue, pickedSendAt } from '@/lib/email/send-later'
import { MailPicker, type PickItem } from './mail-overlay'

const typed = (words: string, onPick: (at: Date) => void): PickItem | null => {
  const at = parseWhen(words)
  return at ? { id: 'typed', label: at.toLocaleString('en-US', { weekday: 'long', month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit' }), onPick: () => onPick(at) } : null
}

export function SnoozePicker({ who, ask, onPick, onClose }: {
  /** Their first name, for "Sooner, if Owen writes". */
  who: string
  /** The email's own line: it may name a day it is due. */
  ask: string | null
  onPick: (at: Date, sooner: boolean) => void
  onClose: () => void
}) {
  const [sooner, setSooner] = useState(true)
  const [now] = useState(() => new Date())
  const [day, setDay] = useState('')
  const dayAt = pickedSendAt(day, now)
  const pickDay = () => {
    if (!dayAt) return
    onClose()
    pick(dayAt)
  }
  const due = dueDay(ask, now)
  const before = due && new Date(due.getFullYear(), due.getMonth(), due.getDate() - 1, 8)
  const pick = (at: Date) => onPick(at, sooner)
  const items: PickItem[] = [
    ...(before && before > now ? [{ id: 'due', label: 'The day before it’s due', at: before }] : []),
    ...snoozeChoices(now),
  ].map((c) => ({ id: c.id, label: c.label, hint: choiceTime(c.at, now), onPick: () => pick(c.at) }))
  return (
    <MailPicker label="Snooze until" placeholder="Snooze until, like “fri 3pm”" none="Not a time I know. Try “fri 3pm” or “jan 14”" items={items} match={(words) => typed(words, pick)} onClose={onClose}>
      <div className="ml-over-day">
        <span>Pick a day</span>
        <input
          type="datetime-local"
          aria-label="Pick a day"
          min={minPickValue(now)}
          value={day}
          onChange={(e) => setDay(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && pickDay()}
        />
        {dayAt && <button type="button" className="mo-word" onClick={pickDay}>Snooze</button>}
      </div>
      <label className="ml-over-switch">
        <span>Sooner, if {who} writes</span>
        <input type="checkbox" role="switch" checked={sooner} onChange={(e) => setSooner(e.target.checked)} />
      </label>
    </MailPicker>
  )
}

export function FollowUpPicker({ days, on, onPick, onClose }: {
  /** The wait the person's settings name. */
  days: number
  /** It comes back already: offer to stop that. */
  on: boolean
  onPick: (at: Date | null) => void
  onClose: () => void
}) {
  const [now] = useState(() => new Date())
  const items: PickItem[] = followUpChoices(now, days).map((c) => ({ id: c.id, label: c.label, hint: choiceTime(c.at, now), onPick: () => onPick(c.at) }))
  if (on) items.push({ id: 'never', label: 'Don’t bring it back', onPick: () => onPick(null) })
  return <MailPicker label="Bring it back" placeholder="Bring it back, like “in 3 days”" none="Not a time I know. Try “in 3 days”" items={items} match={(words) => typed(words, onPick)} onClose={onClose} />
}
