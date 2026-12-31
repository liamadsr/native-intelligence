'use client'

/**
 * The app's pop-up messages. Every one is shown through here, never through
 * Sonner itself (eslint.config.mjs says so), which only stacks them: one look
 * (components/toast/toast-card.tsx), and a time that goes by kind.
 *
 *   6 seconds    done, notes and plain ones, with or without Undo / Open / View
 *   10 seconds   errors and warnings with no button, and news
 *   until acted  an error or a warning with a button (the button is its fix),
 *                and anything shown with `duration: Infinity`
 *   until        working (`loading`): its result replaces it, under the same id
 *   replaced
 *
 * A call's own `duration` wins, but for `loading`. The clock stands still while
 * the pointer or the keyboard is on the list and while the window is hidden;
 * `exact` keeps it running (a "Sending…" lasts exactly as long as its Undo).
 *
 * Design: "Pop-up messages" in the master design file.
 */
import type { ReactNode } from 'react'
import { toast as sonner } from 'sonner'
import { saysNoAi } from '@/lib/no-ai'
import { ToastCard, type ToastButton, type ToastIcon, type ToastKind } from '@/components/toast/toast-card'

export interface ToastOptions {
  /** The same id again replaces the message in its place. */
  id?: string | number
  description?: ReactNode
  /** ms. Left out, the kind's own. */
  duration?: number
  /** Its time runs even while pointed at. */
  exact?: boolean
  /** Closes the message, unless its onClick prevents the event's default. */
  action?: ToastButton
  /** A second, quieter button. */
  cancel?: ToastButton
  /** Closed by the person, or by code (`toast.dismiss`). Not by its button, nor by its time. */
  onDismiss?: () => void
  /** Its time ran out. */
  onAutoClose?: () => void
}

export interface ToastNews {
  id: string | number
  title: ReactNode
  description?: ReactNode
  icon: ToastIcon
  /** The message itself was pressed (which closes it). */
  onOpen: () => void
  /** The person closed it. Not called when it leaves by itself, or when code takes it away. */
  onClose: () => void
}

export const TOAST_MS = 6_000
export const TOAST_LONG_MS = 10_000

/** Its button is the fix: drawn under the words, and the message waits for the person. */
function hasFix(kind: ToastKind, opts: ToastOptions): boolean {
  return !!opts.action && (kind === 'error' || kind === 'warning' || opts.duration === Infinity)
}

export function toastDuration(kind: ToastKind, opts: ToastOptions = {}): number {
  if (kind === 'working') return Infinity
  if (opts.duration !== undefined) return opts.duration
  if (hasFix(kind, opts)) return Infinity
  return kind === 'error' || kind === 'warning' || kind === 'news' ? TOAST_LONG_MS : TOAST_MS
}

/** Why a message is leaving, when it isn't the person closing it. */
type Leaving = 'time' | 'button' | 'code'
const leaving = new Map<string | number, Leaving>()
let count = 0

function leave(id: string | number, why?: Leaving) {
  if (why) leaving.set(id, why)
  sonner.dismiss(id)
}

function show(kind: ToastKind, title: ReactNode, opts: ToastOptions = {}, news?: ToastNews): string | number {
  // A refusal the app has shown already (lib/no-ai.ts): never a second message
  // about it, whatever a caller makes of its error.
  if ((kind === 'error' || kind === 'warning') && (saysNoAi(title) || saysNoAi(opts.description))) {
    if (opts.id !== undefined) leave(opts.id, 'code')
    return opts.id ?? ''
  }
  const id = opts.id ?? `ni-toast-${count + 1}`
  const stamp = ++count
  leaving.delete(id)
  sonner.custom(
    () => (
      <ToastCard
        id={id}
        stamp={stamp}
        kind={kind}
        title={title}
        description={opts.description}
        icon={news?.icon}
        action={opts.action}
        cancel={opts.cancel}
        fix={hasFix(kind, opts)}
        duration={toastDuration(kind, opts)}
        exact={opts.exact}
        onOpen={
          news &&
          (() => {
            news.onOpen()
            leave(id, 'button')
          })
        }
        onClose={() => leave(id)}
        onDone={() => leave(id, 'button')}
        onTimeUp={() => leave(id, 'time')}
      />
    ),
    {
      id,
      // The card keeps the time (toast-card.tsx).
      duration: Infinity,
      onDismiss: () => {
        const why = leaving.get(id)
        leaving.delete(id)
        if (why === 'time') opts.onAutoClose?.()
        else if (why !== 'button') opts.onDismiss?.()
        if (!why) news?.onClose()
      },
    },
  )
  return id
}

export const toast = Object.assign((title: ReactNode, opts?: ToastOptions) => show('note', title, opts), {
  message: (title: ReactNode, opts?: ToastOptions) => show('note', title, opts),
  info: (title: ReactNode, opts?: ToastOptions) => show('note', title, opts),
  success: (title: ReactNode, opts?: ToastOptions) => show('done', title, opts),
  error: (title: ReactNode, opts?: ToastOptions) => show('error', title, opts),
  warning: (title: ReactNode, opts?: ToastOptions) => show('warning', title, opts),
  loading: (title: ReactNode, opts?: ToastOptions) => show('working', title, opts),
  /** News from the app: pressing the message opens it. */
  news: (news: ToastNews) => show('news', news.title, { id: news.id, description: news.description }, news),
  dismiss: (id?: string | number) => {
    for (const each of id === undefined ? sonner.getToasts().map((t) => t.id) : [id]) leave(each, 'code')
  },
})
