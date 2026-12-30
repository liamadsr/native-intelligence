'use client'

/**
 * An email in the inbox, two ways (page "Mail: lanes, snooze and one Send" in
 * the master design file; the look is styles/mail-lanes.css). In Needs you:
 * who, what they want in larger type, what is ready, and one button. In every
 * other list: one row with a small picture, the subject and its first words.
 * On a phone, a push to the side is Done.
 */
import { memo, useRef, type ReactNode } from 'react'
import { Check, Clock, Paperclip, Pencil, Star, type LucideIcon } from 'lucide-react'
import { backTime, dayBeforeDue, firstName, initials, isAway, laneTime, lineWords, needTime, rowTime, senderName } from '@/lib/email/lane-words'
import { returnDay } from '@/lib/email/returns'
import { cn } from '@/lib/utils'
import type { LaneThread } from './use-lanes'

/** A push this far to the side is Done. */
const SWIPE_PX = 96

export interface RowDo {
  open: (t: LaneThread) => void
  done: (t: LaneThread) => void
  snooze: (t: LaneThread) => void
  /** Straight to a day, with no question asked. */
  snoozeTo: (t: LaneThread, at: Date) => void
  unsubscribe: (t: LaneThread) => void
  notJunk: (t: LaneThread) => void
  /** From Archive or Trash, to the inbox. */
  putBack: (t: LaneThread) => void
}

function Row({ thread: t, current, className, label, act, children }: { thread: LaneThread; current: boolean; className: string; label: string; act: RowDo; children: ReactNode }) {
  const away = isAway(t)
  const start = useRef<{ x: number; y: number; sideways: boolean } | null>(null)
  const swiped = useRef(false)
  const shift = (el: HTMLElement, px: number) => el.style.setProperty('--ml-push', px ? `${px}px` : '0px')
  return (
    <div
      role="listitem"
      data-lane-row={t.provider_thread_id}
      data-current={current ? '' : undefined}
      data-unread={t.is_unread ? '' : undefined}
      className={className}
      onTouchStart={(e) => {
        const p = e.touches[0]
        start.current = { x: p.clientX, y: p.clientY, sideways: false }
        swiped.current = false
      }}
      onTouchMove={(e) => {
        const s = start.current
        if (!s || away) return
        const p = e.touches[0]
        const dx = p.clientX - s.x
        if (!s.sideways && Math.abs(dx) > 12 && Math.abs(dx) > 2 * Math.abs(p.clientY - s.y)) s.sideways = true
        if (!s.sideways) return
        swiped.current = true
        shift(e.currentTarget, dx)
      }}
      onTouchEnd={(e) => {
        const el = e.currentTarget
        const dx = parseFloat(el.style.getPropertyValue('--ml-push')) || 0
        shift(el, 0)
        start.current = null
        if (Math.abs(dx) > SWIPE_PX) act.done(t)
      }}
      onTouchCancel={(e) => {
        shift(e.currentTarget, 0)
        start.current = null
      }}
    >
      {/* The whole row opens it: its own buttons stand above this one. */}
      <button
        type="button"
        className="ml-row-press"
        aria-label={label}
        aria-current={current ? 'true' : undefined}
        onClick={() => {
          if (!swiped.current) act.open(t)
          swiped.current = false
        }}
      />
      {children}
    </div>
  )
}

const said = (...parts: Array<string | false | null | undefined>) => parts.filter(Boolean).join('. ')

export const NeedRow = memo(function NeedRow({ thread: t, current, act }: { thread: LaneThread; current: boolean; act: RowDo }) {
  const words = lineWords(t)
  const who = senderName(t)
  const time = needTime(t)
  const late = time.late
  const before = t.held ? null : dayBeforeDue(t.ask)
  const about = t.ask ? words?.rest : ''
  const beside = [about, t.message_count && t.message_count > 1 ? `${t.message_count} emails` : ''].filter(Boolean).join(', ')
  const ready = t.held ? (late ? 'Follow-up written' : 'Reply written') : null
  return (
    <Row thread={t} current={current} act={act} className="ml-need" label={said(who, words?.main, about, ready, time.text, t.is_unread && 'Unread')}>
      <span aria-hidden className="ml-av">{initials(who)}</span>
      <div className="min-w-0">
        <div className="ml-who">
          <b>{who}</b>
          {beside && <span>{beside}</span>}
        </div>
        <p className="ml-ask">{words ? words.main : <span aria-hidden className="ml-wait" />}</p>
        {(ready || t.has_attachments || (t.back?.now && t.back.kind === 'snooze')) && (
          <div className="ml-bits">
            {ready && <span><Pencil aria-hidden />{ready}</span>}
            {t.back?.now && t.back.kind === 'snooze' && <span><Clock aria-hidden />Snoozed until now</span>}
            {t.has_attachments && <span><Paperclip aria-hidden />File attached</span>}
          </div>
        )}
      </div>
      <div className="ml-end">
        <time className={cn('ml-time', late && 'ml-late')} dateTime={t.last_message_at ?? undefined}>{time.text}</time>
        <button type="button" className={cn('ml-btn', current && 'ml-btn-main')} onClick={() => (before ? act.snoozeTo(t, before) : act.open(t))}>
          {before ? `Snooze to ${before.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}` : t.held ? 'Review' : 'Open'}
          {current && !before && <kbd className="ml-k">↵</kbd>}
        </button>
      </div>
    </Row>
  )
})

/** Which of an email's facts a row shows (View settings › Display properties). */
export type RowShows = ReadonlySet<string>

/** What stands at the end of a row in a folder, over what a lane would say. */
export interface RowNote {
  chip?: { words: string; tone: 'line' | 'amber'; Icon?: LucideIcon } | null
  button?: { words: string; strong?: boolean; act: 'open' | 'notJunk' | 'putBack' }
}

export const MailRow = memo(function MailRow({ thread: t, current, act, shows, place = 'lane', words: ownWords, note }: {
  thread: LaneThread
  current: boolean
  act: RowDo
  shows: RowShows
  /** In the Snoozed list: what it waits for, and the day it is back. */
  place?: 'lane' | 'snoozed'
  /** Beside the subject, in place of its first words. */
  words?: string
  /** Outside the lanes: its chip and its one button. */
  note?: RowNote
}) {
  const plain = lineWords({ ...t, ask: null })
  const who = senderName(t)
  const away = isAway(t)
  const waits = !!t.back && !t.back.now
  const day = waits ? returnDay(t.back!.until) : ''
  const on = /^(tomorrow|\d)/.test(day) ? day : `on ${day}`
  const rest = ownWords ?? t.ask ?? plain?.rest
  const time = place === 'snoozed' && t.back ? backTime(t.back.until) : rowTime(t.last_message_at)
  const chip = !waits || (ownWords && place === 'snoozed') ? null : t.back!.kind === 'follow_up' ? (place === 'snoozed' ? `Follow-up ${on}` : `Back ${day}`) : place === 'snoozed' ? null : `Back ${day}`
  const Chip = place === 'snoozed' ? Pencil : Clock
  const showsTime = place === 'snoozed' || shows.has('last_message_at')
  const says = note ? note.chip?.words : chip
  return (
    <Row thread={t} current={current} act={act} className="ml-row" label={said(who, plain?.main, rest, says, showsTime && time, t.is_unread && 'Unread')}>
      {t.is_unread && shows.has('is_unread') && <span aria-hidden className="ml-dot" />}
      <span aria-hidden className="ml-av ml-av-small">{initials(who)}</span>
      {shows.has('from_email') && <span className="ml-name">{who}</span>}
      <span className="ml-words">
        {plain ? (
          <>
            <b>{plain.main}</b>
            {rest}
          </>
        ) : (
          <span aria-hidden className="ml-wait" />
        )}
      </span>
      {t.is_starred && shows.has('is_starred') && <Star aria-label="Starred" className="ml-star" />}
      {shows.has('message_count') && !!t.message_count && <span className="ml-chip ml-chip-line">{t.message_count === 1 ? '1 email' : `${t.message_count} emails`}</span>}
      {shows.has('auto_classified') && t.auto_classified && <span className="ml-chip ml-chip-line">{t.auto_classified.charAt(0).toUpperCase() + t.auto_classified.slice(1)}</span>}
      {shows.has('labels') && t.labels?.slice(0, 2).map((l) => (
        <span key={l.id} className="ml-chip ml-chip-line"><i style={{ background: l.color }} />{l.name}</span>
      ))}
      {shows.has('folder') && t.folder && t.folder !== 'inbox' && place === 'lane' && !note && !t.tidied && t.group !== 'junk' && !waits && <span className="ml-chip ml-chip-line">{t.folder.charAt(0).toUpperCase() + t.folder.slice(1)}</span>}
      {shows.has('created_at') && t.created_at && <span className="ml-chip ml-chip-line">Created {laneTime(t.created_at)}</span>}
      {note?.chip && <span className={cn('ml-chip', note.chip.tone === 'amber' ? 'ml-chip-amber' : 'ml-chip-line')}>{note.chip.Icon && <note.chip.Icon aria-hidden />}{note.chip.words}</span>}
      {note?.button && (
        <button type="button" className={cn('ml-btn ml-btn-small', !note.button.strong && 'ml-btn-quiet')} aria-label={`${note.button.words}: ${who}`} onClick={() => act[note.button!.act](t)}>{note.button.words}</button>
      )}
      {!note && t.held && !waits && <span className="ml-chip ml-chip-blue">{t.back?.now ? 'Follow-up written' : 'Reply written'}</span>}
      {!note?.chip && chip && <span className="ml-chip"><Chip aria-hidden />{chip}</span>}
      {!note && t.group === 'newsletters' && !away && (
        <button type="button" className="ml-btn ml-btn-quiet ml-btn-small" aria-label={`Unsubscribe from ${who}`} title="Unsubscribe (⇧U)" onClick={() => act.unsubscribe(t)}>Unsubscribe</button>
      )}
      {!note && t.group === 'junk' && t.folder === 'spam' && (
        <button type="button" className="ml-btn ml-btn-quiet ml-btn-small" aria-label={`Not junk: ${who}`} onClick={() => act.notJunk(t)}>Not junk</button>
      )}
      <span className="ml-row-end">
        {showsTime && <time className="ml-time" dateTime={t.last_message_at ?? undefined}>{time}</time>}
        {!away && (
          <span className="ml-acts">
            <button type="button" aria-label={place === 'snoozed' ? `Another day for ${firstName(t)}` : `Snooze ${who}`} title={place === 'snoozed' ? 'Change the day (H)' : 'Snooze (H)'} onClick={() => act.snooze(t)}>
              <Clock aria-hidden />
            </button>
            <button type="button" aria-label={`Done with ${who}`} title="Done (E)" onClick={() => act.done(t)}>
              <Check aria-hidden />
            </button>
          </span>
        )}
      </span>
    </Row>
  )
})
