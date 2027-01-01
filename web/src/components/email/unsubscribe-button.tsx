'use client'

/**
 * Unsubscribe on an open mailing list email: the button in the row under the
 * subject, and the same row in the subject's "…" menu. Once done, a quiet
 * "Unsubscribed" takes the button's place. On a phone it has a line of its own
 * under the tags, and is taller. What it does: lib/email/unsubscribe-flow.ts.
 *
 * Design: page "Unsubscribe" in the master design file.
 */
import { useEffect, useRef } from 'react'
import { ArrowUpRight, Check, LoaderCircle, MailMinus } from 'lucide-react'
import { cn } from '@/lib/utils'
import type { UnsubscribeStatus } from '@/lib/email/unsubscribe-flow'
import { unsubscribeSender, type UnsubscribeOffer } from '@/lib/email/unsubscribe-offer'

interface Props {
  offer: UnsubscribeOffer
  status: UnsubscribeStatus
  onUnsubscribe: () => void
}

const doneLabel = (status: Extract<UnsubscribeStatus, { state: 'done' }>) => (status.way === 'mailto' ? 'Unsubscribe sent' : 'Unsubscribed')

function doneTitle(at: string): string {
  const day = new Date(at)
  const when = Number.isNaN(day.getTime()) ? '' : `${day.toLocaleDateString('en-US', { month: 'long', day: 'numeric' })}. `
  return `${when}Mail already on its way can still arrive for a few days.`
}

const ICON = 'h-3.5 w-3.5 max-md:h-4 max-md:w-4'

export function UnsubscribeButton({ offer, status, onUnsubscribe }: Props) {
  const place = useRef<HTMLSpanElement>(null)
  const pressed = useRef(false)
  // The button leaves once it is done: the focus stays where it was.
  useEffect(() => {
    if (status.state !== 'done' || !pressed.current) return
    pressed.current = false
    if (document.activeElement === document.body || !document.activeElement) place.current?.focus({ preventScroll: true })
  }, [status.state])

  const working = status.state === 'working'
  return (
    <span ref={place} tabIndex={-1} data-unsubscribe={status.state} className="inline-flex shrink-0 max-md:order-last max-md:mt-1 max-md:basis-full">
      {status.state === 'done' ? (
        <span
          title={doneTitle(status.at)}
          className="inline-flex h-6 items-center gap-1 px-1 text-xs font-medium text-muted-foreground max-md:h-9 max-md:gap-1.5 max-md:px-1.5 max-md:text-sm"
        >
          <Check className={ICON} aria-hidden />
          {doneLabel(status)}
        </span>
      ) : (
        <button
          type="button"
          // Not `disabled`: that would drop the focus while it works.
          aria-disabled={working || undefined}
          title={offer.kind === 'link' && offer.host ? `Opens ${offer.host}` : `Stop emails from ${unsubscribeSender(offer.sender)}`}
          onClick={() => {
            if (working) return
            pressed.current = true
            onUnsubscribe()
          }}
          className={cn(
            'relative inline-flex h-6 shrink-0 items-center gap-1 rounded-full bg-foreground/[0.06] px-2.5 text-xs font-medium text-foreground transition-colors',
            'max-md:h-9 max-md:gap-1.5 max-md:px-3.5 max-md:text-sm max-md:before:absolute max-md:before:inset-x-0 max-md:before:-inset-y-1',
            working ? 'cursor-default opacity-60' : 'hover:bg-foreground/10',
          )}
        >
          {working ? <LoaderCircle className={cn(ICON, 'animate-spin motion-reduce:animate-none')} aria-hidden /> : <MailMinus className={ICON} aria-hidden />}
          {working ? 'Unsubscribing…' : 'Unsubscribe'}
          {!working && offer.kind === 'link' && <ArrowUpRight className={ICON} aria-hidden />}
        </button>
      )}
    </span>
  )
}

/** The same in the subject's "…" menu, under Delete. */
export function UnsubscribeMenuItem({ offer, status, onUnsubscribe }: Props) {
  const offered = status.state === 'offered'
  const Icon = offered ? MailMinus : status.state === 'working' ? LoaderCircle : Check
  return (
    <button
      type="button"
      data-unsubscribe-menu={status.state}
      aria-disabled={!offered || undefined}
      title={status.state === 'done' ? doneTitle(status.at) : undefined}
      onClick={offered ? onUnsubscribe : undefined}
      className={cn(
        'flex w-full items-center gap-2 rounded-sm px-2 py-1.5 text-left text-sm transition-colors',
        offered ? 'hover:bg-accent hover:text-accent-foreground' : 'cursor-default text-muted-foreground',
      )}
    >
      <Icon className={cn('h-3.5 w-3.5 text-muted-foreground', status.state === 'working' && 'animate-spin motion-reduce:animate-none')} aria-hidden />
      <span className="flex-1">{offered ? 'Unsubscribe' : status.state === 'working' ? 'Unsubscribing…' : doneLabel(status)}</span>
      {offered && offer.kind === 'link' && <ArrowUpRight className="h-3 w-3 text-muted-foreground" aria-hidden />}
    </button>
  )
}
