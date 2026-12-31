'use client'

/**
 * The settings of what is picked on a page, in the app's one right column (the
 * Studio's design, 12-30: "the right column holds one thing at a time: the
 * chat, or the settings of what's picked").
 *
 *   Beside the chat   the wide layout with a page in front has one column at
 *                     its right. The settings stand over its tab as the
 *                     agent's properties do (side-panel-store.ts cover 'page'):
 *                     Close, Esc, ⌘\, or a press on a tab gives the chat back,
 *                     and the page is told, so what was picked is let go.
 *   No such column    the Floating layout, a page at full size, a phone: the
 *                     settings stand inside the page, at its right edge, and
 *                     over the whole page where it is narrow. Still one thing.
 *
 * The page owns whether they are open. `front` false (another page in front,
 * the page minimized) takes them away without telling the page: they are back
 * with it.
 */
import * as React from 'react'
import { createPortal } from 'react-dom'
import { ChevronDown, ChevronUp, X } from 'lucide-react'
import { cn } from '@/lib/utils'
import { closePageCover, getServerSidePanelState, getSidePanelState, openPageCover, subscribeSidePanels } from './side-panel-store'
import { pageSettingsHost, subscribePageSettingsHost } from './page-settings-host'

const none = () => null

const BUTTON =
  'grid size-7 shrink-0 place-items-center rounded-full text-muted-foreground transition-colors hover:bg-foreground/[0.06] hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-40 motion-reduce:transition-none'

export interface PageSettingsProps {
  open: boolean
  /** Asked to close: the Close button, Esc, or the column given back to the chat. */
  onClose: () => void
  title: string
  /** A quiet line after the title ("0:14 to 0:17"). */
  detail?: string
  /** Step to the one before and after, where what is picked is one of a row. Null: at that end. */
  steps?: { noun: string; previous: (() => void) | null; next: (() => void) | null }
  /** The page is the one in front. */
  front?: boolean
  /** Around the settings, for a page whose stylesheet is scoped to a class. */
  className?: string
  children: React.ReactNode
}

export function PageSettings({ open, onClose, title, detail, steps, front = true, className, children }: PageSettingsProps) {
  const state = React.useSyncExternalStore(subscribeSidePanels, getSidePanelState, getServerSidePanelState)
  const host = React.useSyncExternalStore(subscribePageSettingsHost, pageSettingsHost, none)
  const beside = state.mainFilled
  const covering = state.cover === 'page'
  const wanted = open && front && beside
  const close = React.useRef(onClose)
  close.current = onClose

  // Asked for once each time it opens (or the column arrives): never again while it is up, so giving the column back sticks.
  React.useLayoutEffect(() => {
    if (!wanted) return
    openPageCover()
    return closePageCover
  }, [wanted])
  // The column was given back to the chat (a tab, Esc, ⌘\): the page lets go of what it had picked.
  const was = React.useRef(false)
  React.useEffect(() => {
    if (was.current && !covering && wanted) close.current()
    was.current = covering && wanted
  }, [covering, wanted])

  // The focus goes in with a pick made from the keyboard only by the person's own Tab: opening never takes it.
  const headingId = React.useId()
  if (!open || !front) return null
  const body = (
    <section
      aria-labelledby={headingId}
      data-page-settings=""
      className="flex min-h-0 flex-1 flex-col text-foreground"
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || event.defaultPrevented) return
        event.preventDefault()
        event.stopPropagation()
        onClose()
      }}
    >
      <header className="flex h-12 shrink-0 items-center gap-1 pl-[18px] pr-2.5">
        <h2 id={headingId} className="min-w-0 truncate text-sm font-semibold">
          {title}
        </h2>
        {detail ? <span className="ml-1 shrink-0 text-[12.5px] tabular-nums text-muted-foreground">{detail}</span> : null}
        <span className="flex-1" />
        {steps ? (
          <>
            <button type="button" className={BUTTON} aria-label={`Previous ${steps.noun}`} title={`Previous ${steps.noun}`} disabled={!steps.previous} onClick={() => steps.previous?.()}>
              <ChevronUp aria-hidden className="size-[17px]" strokeWidth={1.75} />
            </button>
            <button type="button" className={BUTTON} aria-label={`Next ${steps.noun}`} title={`Next ${steps.noun}`} disabled={!steps.next} onClick={() => steps.next?.()}>
              <ChevronDown aria-hidden className="size-[17px]" strokeWidth={1.75} />
            </button>
          </>
        ) : null}
        <button type="button" className={BUTTON} aria-label="Close" title="Close (Esc)" data-page-settings-close="" onClick={onClose}>
          <X aria-hidden className="size-[17px]" strokeWidth={1.75} />
        </button>
      </header>
      <div className={cn('flex min-h-0 flex-1 flex-col', className)}>{children}</div>
    </section>
  )
  if (beside) return host && covering ? createPortal(body, host) : null
  return (
    <aside
      data-page-settings-inline=""
      aria-label={title}
      className="absolute inset-y-0 right-0 z-40 flex w-full flex-col border-l border-border bg-background md:w-[360px]"
    >
      {body}
    </aside>
  )
}
