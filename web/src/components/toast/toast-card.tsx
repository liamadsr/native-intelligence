'use client'

/**
 * One pop-up message: its icon, its words, its button and its close button,
 * dark on a light app and light on a dark one (styles: `.ni-toast`,
 * styles/tailwind.css). It keeps its own time, because Sonner's stops for the
 * pointer only: here it also stops for the keyboard, for the whole list at
 * once, and while a message waits out of sight behind three newer ones.
 *
 * Shown through `toast` (lib/toast.tsx), which decides its kind and its time.
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useSyncExternalStore, type ComponentType, type MouseEvent, type ReactNode } from 'react'
import { CircleAlert, CircleCheck, Info, LoaderCircle, TriangleAlert, X } from 'lucide-react'
import { cn } from '@/lib/utils'

export type ToastKind = 'done' | 'note' | 'error' | 'warning' | 'working' | 'news'
export type ToastIcon = ComponentType<{ className?: string; strokeWidth?: number; 'aria-hidden'?: boolean }>
export interface ToastButton {
  label: ReactNode
  onClick: (event: MouseEvent<HTMLButtonElement>) => void
}

/** At most this many are shown; an older one waits until there's room. */
export const VISIBLE_TOASTS = 3

const ICONS: Record<Exclude<ToastKind, 'news'>, ToastIcon> = {
  done: CircleCheck,
  note: Info,
  error: CircleAlert,
  warning: TriangleAlert,
  working: LoaderCircle,
}

// ── The list: which messages are up, oldest first, and what holds their time ──

let order: readonly (string | number)[] = []
const holds = new Set<string>()
const listeners = new Set<() => void>()
const changed = () => listeners.forEach((l) => l())
const subscribe = (listener: () => void) => {
  listeners.add(listener)
  document.addEventListener('visibilitychange', listener)
  return () => {
    listeners.delete(listener)
    document.removeEventListener('visibilitychange', listener)
  }
}
function hold(key: string, on: boolean) {
  if (on === holds.has(key)) return
  if (on) holds.add(key)
  else holds.delete(key)
  changed()
}

/** Whether this message's time runs now. */
function useRunning(id: string | number, exact: boolean): boolean {
  return useSyncExternalStore(
    subscribe,
    () => exact || (holds.size === 0 && !document.hidden && order.indexOf(id) >= order.length - VISIBLE_TOASTS),
    () => false,
  )
}

/** Calls `onEnd` once `duration` has run; a new `stamp` starts it over. */
function useClock(duration: number, stamp: number, running: boolean, onEnd: () => void) {
  const left = useRef(duration)
  const end = useRef(onEnd)
  end.current = onEnd
  useEffect(() => {
    left.current = duration
  }, [duration, stamp])
  useEffect(() => {
    if (!running || duration === Infinity) return
    const from = Date.now()
    const timer = setTimeout(() => end.current(), Math.max(0, left.current))
    return () => {
      clearTimeout(timer)
      left.current -= Date.now() - from
    }
  }, [running, duration, stamp])
}

/** Focus put there by the keyboard, not by a click on the words. */
function byKeyboard(target: EventTarget | null): boolean {
  try {
    return target instanceof Element && target.matches(':focus-visible')
  } catch {
    return false
  }
}

export interface ToastCardProps {
  id: string | number
  /** New on every showing: the same id shown again starts its time over. */
  stamp: number
  kind: ToastKind
  title: ReactNode
  description?: ReactNode
  /** News: its own icon. */
  icon?: ToastIcon
  action?: ToastButton
  cancel?: ToastButton
  /** The button is the fix: under the words, in full strength. */
  fix: boolean
  duration: number
  exact?: boolean
  /** News: the message itself is pressed. */
  onOpen?: () => void
  onClose: () => void
  /** One of its buttons was pressed. */
  onDone: () => void
  onTimeUp: () => void
}

export function ToastCard({ id, stamp, kind, title, description, icon, action, cancel, fix, duration, exact = false, onOpen, onClose, onDone, onTimeUp }: ToastCardProps) {
  const card = useRef<HTMLDivElement>(null)
  const words = useRef<HTMLDivElement>(null)

  useLayoutEffect(() => {
    order = [...order.filter((o) => o !== id), id]
    changed()
    return () => {
      order = order.filter((o) => o !== id)
      // A removed element sends no pointerleave and no blur.
      holds.delete(`pointer:${id}`)
      holds.delete(`focus:${id}`)
      changed()
    }
  }, [id])

  // The keyboard can be on Sonner's own row around the card too.
  useEffect(() => {
    const row = card.current?.closest('li')
    if (!row) return
    const onIn = (e: FocusEvent) => hold(`focus:${id}`, byKeyboard(e.target))
    const onOut = () => hold(`focus:${id}`, false)
    row.addEventListener('focusin', onIn)
    row.addEventListener('focusout', onOut)
    return () => {
      row.removeEventListener('focusin', onIn)
      row.removeEventListener('focusout', onOut)
    }
  }, [id])

  useClock(duration, stamp, useRunning(id, exact), onTimeUp)

  // Two buttons don't fit beside the words.
  const below = fix || !!cancel
  const long = !!description || below || !!onOpen
  // One sentence that runs onto a second line takes the long one's shape. On
  // the element, not in state: Sonner measures the row right after this.
  useLayoutEffect(() => {
    const el = card.current
    const text = words.current
    if (!el || !text) return
    el.removeAttribute('data-long')
    if (long || text.offsetHeight > parseFloat(getComputedStyle(text).lineHeight) * 1.5) el.setAttribute('data-long', '')
  }, [long, title, action, stamp])

  const press = useCallback(
    (button: ToastButton) => (e: MouseEvent<HTMLButtonElement>) => {
      button.onClick(e)
      if (!e.defaultPrevented) onDone()
    },
    [onDone],
  )

  const Icon = kind === 'news' ? (icon ?? Info) : ICONS[kind]
  const buttons = (
    <>
      {action && (
        <button type="button" className={cn('ni-toast-button', fix && 'ni-toast-fix')} onClick={press(action)}>
          {action.label}
        </button>
      )}
      {cancel && (
        <button type="button" className="ni-toast-button" onClick={press(cancel)}>
          {cancel.label}
        </button>
      )}
    </>
  )

  return (
    <div
      ref={card}
      className="ni-toast"
      data-kind={kind}
      role={kind === 'error' ? 'alert' : 'status'}
      onPointerEnter={() => hold(`pointer:${id}`, true)}
      onPointerLeave={() => hold(`pointer:${id}`, false)}
    >
      <span className="ni-toast-icon">
        <Icon aria-hidden strokeWidth={1.75} className={cn('size-5', kind === 'working' && 'animate-spin motion-reduce:animate-none')} />
      </span>
      <div className="ni-toast-words">
        <div ref={words} className={cn(description && 'font-semibold')}>
          {onOpen ? (
            <button type="button" className="ni-toast-open" onClick={onOpen}>
              {title}
            </button>
          ) : (
            title
          )}
        </div>
        {description && <div className="ni-toast-more">{description}</div>}
        {below && <div className="ni-toast-buttons">{buttons}</div>}
      </div>
      {!below && buttons}
      <button type="button" className="ni-toast-close" aria-label="Close" onClick={onClose}>
        <X aria-hidden strokeWidth={1.75} className="size-4" />
      </button>
    </div>
  )
}
