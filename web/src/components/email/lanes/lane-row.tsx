'use client'

/**
 * One email on one line: who, what they want, its subject, how it stands, when.
 * On a phone, three lines (styles/mail-lanes.css). No buttons at rest: with the
 * pointer on it, unsubscribe (newsletters) and done stand where the time was;
 * on a phone, a push to the side is done.
 */
import { memo, useRef } from 'react'
import { BellOff, Check, Clock } from 'lucide-react'
import { firstName, isAway, laneTime, lineStatus, lineWords, senderName } from '@/lib/email/lane-words'
import { returnDay } from '@/lib/email/returns'
import { cn } from '@/lib/utils'
import type { LaneThread } from './use-lanes'

const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)

/** A push this far to the side is Done. */
const SWIPE_PX = 96

export const LaneRow = memo(function LaneRow({ thread: t, current, onOpen, onDone, onUnsubscribe, onSnooze, waiting = false }: {
  thread: LaneThread
  current: boolean
  onOpen: (t: LaneThread) => void
  onDone: (t: LaneThread) => void
  onUnsubscribe?: (t: LaneThread) => void
  onSnooze: (t: LaneThread) => void
  /** In the Snoozed list: what it waits for, and the day it is back. */
  waiting?: boolean
}) {
  const own = lineWords(t)
  const words = waiting && t.back?.kind === 'follow_up' ? { main: `If ${firstName(t)} doesn’t answer`, rest: (t.subject ?? '').trim() } : own
  const who = senderName(t)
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
      className={cn('ml-row', away && 'ml-row-tidied')}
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
        if (Math.abs(dx) > SWIPE_PX) onDone(t)
      }}
      onTouchCancel={(e) => {
        shift(e.currentTarget, 0)
        start.current = null
      }}
    >
      <button
        type="button"
        className="ml-row-press"
        aria-current={current ? 'true' : undefined}
        onClick={() => {
          if (!swiped.current) onOpen(t)
          swiped.current = false
        }}
      >
        {t.is_unread && <span className="ml-dot"><span className="sr-only">Unread</span></span>}
        <span className="ml-who">{who}</span>
        <span className="ml-line">
          {words ? (
            <>
              <span className="ml-main">{words.main}</span>
              {words.rest && <span className="ml-rest">{words.rest}</span>}
            </>
          ) : (
            <span aria-hidden className="ml-wait" />
          )}
        </span>
        <span className={cn('ml-status', t.back && !t.back.now && !t.held && 'ml-quiet')}>{waiting ? '' : lineStatus(t)}</span>
        <time className="ml-time" dateTime={t.last_message_at ?? undefined}>{waiting && t.back ? capital(returnDay(t.back.until)) : laneTime(t.last_message_at)}</time>
      </button>
      {!away && (
        <span className="ml-acts">
          {onUnsubscribe && (
            <button type="button" aria-label={`Unsubscribe from ${who}`} title="Unsubscribe" onClick={() => onUnsubscribe(t)}>
              <BellOff aria-hidden />
            </button>
          )}
          <button type="button" aria-label={waiting ? `Another day for ${who}` : `Snooze ${who}`} title="Snooze (H)" onClick={() => onSnooze(t)}>
            <Clock aria-hidden />
          </button>
          <button type="button" aria-label={`Done with ${who}`} title="Done (E)" onClick={() => onDone(t)}>
            <Check aria-hidden />
          </button>
        </span>
      )}
    </div>
  )
})
