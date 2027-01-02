'use client'

/** What every Site audit screen is made of (styles/site-audit.css). */
import * as React from 'react'
import { Circle, CircleCheck, Copy } from 'lucide-react'
import { AgentOrb } from '@/components/agent-orb/agent-orb'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'
import { copyTextToClipboard } from '@/lib/clipboard'
import { toast } from '@/lib/toast'
import { cn } from '@/lib/utils'

/** The page's first lines: the agent, what it has to say, and a line under it. */
export function Head({ title, sub, working }: { title: string; sub: string; working?: boolean }) {
  return (
    <div className="sa-head">
      <AgentOrb state={working ? 'working' : 'resting'} size={40} />
      {/* Said again when it changes: the state is in these words. */}
      <div role="status" aria-live="polite">
        <h1 className="sa-h">{title}</h1>
        <p className="sa-s">{sub}</p>
      </div>
    </div>
  )
}

type ButtonProps = React.ButtonHTMLAttributes<HTMLButtonElement> & { look?: 'main' | 'quiet' | 'stop' }

export const B = React.forwardRef<HTMLButtonElement, ButtonProps>(function B({ look, className, ...props }, ref) {
  return <button ref={ref} type="button" {...props} className={cn('sa-b', look && `is-${look}`, className)} />
})

export function MainButton(props: Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, 'className'>) {
  return <button type="button" {...props} className="sa-main" />
}

export function Note({ icon, warn, title, children, acts, ...data }: { icon: React.ReactNode; warn?: boolean; title: string; children?: React.ReactNode; acts?: React.ReactNode } & { [attr: `data-${string}`]: string }) {
  return (
    <div {...data} className={cn('sa-note', warn && 'is-warn')}>
      {icon}
      <div>
        <p>
          <b>{title}</b>
        </p>
        {children ? <p>{children}</p> : null}
        {acts ? <div className="sa-acts">{acts}</div> : null}
      </div>
    </div>
  )
}

export function CopyButton({ text, children = 'Copy', look }: { text: string | (() => string); children?: React.ReactNode; look?: 'quiet' }) {
  return (
    <B
      look={look}
      onClick={() => {
        void copyTextToClipboard(typeof text === 'string' ? text : text()).then((ok) => (ok ? toast('Copied.') : toast.error('I couldn’t copy that.')))
      }}
    >
      <Copy aria-hidden />
      {children}
    </B>
  )
}

/** A step of something going on: done, on now, or still to come. */
export function Step({ state, children, side }: { state: 'done' | 'now' | 'next'; children: React.ReactNode; side?: React.ReactNode }) {
  return (
    <li className={cn('sa-st', state === 'next' && 'is-next')} aria-current={state === 'now' ? 'step' : undefined}>
      {state === 'done' ? <CircleCheck aria-hidden /> : state === 'next' ? <Circle aria-hidden /> : <span className="sa-orb"><AgentOrb state="working" size={18} /></span>}
      <span>
        {children}
        <span className="sr-only">{state === 'done' ? ', done' : state === 'now' ? ', now' : ', not yet'}</span>
      </span>
      {side ? <small>{side}</small> : null}
    </li>
  )
}

/** A question before something that changes the website, or takes something away. */
export function Ask({
  open,
  onClose,
  title,
  children,
  no,
  yes,
  stop,
  busy,
  onYes,
}: {
  open: boolean
  onClose: () => void
  title: string
  children: React.ReactNode
  no: string
  yes: string
  /** It deletes: the yes is red. */
  stop?: boolean
  busy?: boolean
  onYes: () => void
}) {
  return (
    <Dialog open={open} onOpenChange={(next) => !next && !busy && onClose()}>
      <DialogContent className="sa-skin w-[min(26rem,calc(100vw-2rem))] gap-0 rounded-3xl border-0 p-6 sm:rounded-3xl">
        <DialogTitle className="pr-6 text-base font-semibold">{title}</DialogTitle>
        <DialogDescription className="mt-2 text-sm leading-relaxed">{children}</DialogDescription>
        <div className="mt-5 flex justify-end gap-2">
          <B look="quiet" disabled={busy} onClick={onClose}>
            {no}
          </B>
          <B look={stop ? 'stop' : 'main'} disabled={busy} onClick={onYes}>
            {yes}
          </B>
        </div>
      </DialogContent>
    </Dialog>
  )
}

export interface TabItem {
  value: string
  label: string
  count?: number
}

/** The audit's four parts: one tab stop, arrows move between them. */
export function Tabs({ items, value, onChange }: { items: readonly TabItem[]; value: string; onChange: (value: string) => void }) {
  const refs = React.useRef<Record<string, HTMLButtonElement | null>>({})
  const go = (e: React.KeyboardEvent) => {
    const at = items.findIndex((i) => i.value === value)
    const next = { ArrowRight: (at + 1) % items.length, ArrowLeft: (at - 1 + items.length) % items.length, Home: 0, End: items.length - 1 }[e.key]
    if (next === undefined) return
    e.preventDefault()
    onChange(items[next].value)
    refs.current[items[next].value]?.focus()
  }
  return (
    <div role="tablist" aria-label="This check" className="sa-tabs" onKeyDown={go}>
      {items.map((i) => (
        <button
          key={i.value}
          ref={(el) => {
            refs.current[i.value] = el
          }}
          type="button"
          role="tab"
          id={`sa-tab-${i.value}`}
          aria-controls="sa-panel"
          aria-selected={i.value === value}
          tabIndex={i.value === value ? 0 : -1}
          data-seo-tab={i.value}
          className="sa-tab"
          onClick={() => onChange(i.value)}
        >
          {i.label}
          {i.count ? <i>{i.count.toLocaleString()}</i> : null}
        </button>
      ))}
    </div>
  )
}

export function Good({ children = 'Good' }: { children?: React.ReactNode }) {
  return (
    <span className="sa-ok">
      <CircleCheck aria-hidden />
      {children}
    </span>
  )
}
