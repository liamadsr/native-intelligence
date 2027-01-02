'use client'

/** What the agent couldn't answer, with answers written for them: pick one, read it, send it. */
import { useId, useRef, useState, type KeyboardEvent } from 'react'
import { Mail, Send } from 'lucide-react'
import { AgentOrb } from '@/components/agent-orb/agent-orb'
import { Textarea } from '@/components/ui/textarea'
import type { Need } from '@/lib/site-chat/types'
import { cn } from '@/lib/utils'
import { PILL_MAIN, PILL_SOFT } from './parts'

export function NeedCard({ need, name, byEmail, busy, onSend }: { need: Need; name: string; byEmail: boolean; busy: boolean; onSend: (text: string) => void }) {
  const [at, setAt] = useState(0)
  const [edit, setEdit] = useState<string | null>(null)
  const tabs = useRef<(HTMLButtonElement | null)[]>([])
  const id = useId()
  const option = need.options[Math.min(at, need.options.length - 1)]
  const text = edit ?? option?.text ?? ''
  const pick = (i: number) => {
    setAt(i)
    setEdit(null)
  }
  const onKey = (e: KeyboardEvent) => {
    const step = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0
    if (!step) return
    e.preventDefault()
    const next = (at + step + need.options.length) % need.options.length
    pick(next)
    tabs.current[next]?.focus()
  }
  return (
    <section data-site-chat-need="" aria-label={byEmail ? `Answer ${name} by email` : `Answer ${name}`} className="flex flex-col gap-3 rounded-[24px] border border-border px-5 py-4 max-md:px-4">
      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
        <AgentOrb state="needs" size={20} />
        <h2 className="min-w-0 flex-1 basis-48 break-words text-base font-medium leading-6">{need.question}</h2>
        {(byEmail || need.note) && <span className="text-[13px] text-muted-foreground">{byEmail ? 'Goes by email now' : need.note}</span>}
      </div>
      {option && (
        <>
          {need.options.length > 1 && (
            <div role="tablist" aria-label="Your answer" onKeyDown={onKey} className="flex max-w-full gap-0.5 overflow-x-auto rounded-full bg-foreground/[0.05] p-0.5">
              {need.options.map((o, i) => (
                <button key={o.label} ref={(el) => void (tabs.current[i] = el)} type="button" role="tab" id={`${id}-${i}`} aria-controls={`${id}-text`} aria-selected={i === at} tabIndex={i === at ? 0 : -1} onClick={() => pick(i)} className="h-7 shrink-0 rounded-full px-3.5 text-[13px] text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring aria-selected:bg-background aria-selected:font-medium aria-selected:text-foreground aria-selected:shadow-sm motion-reduce:transition-none">
                  {o.label}
                </button>
              ))}
            </div>
          )}
          <div role={need.options.length > 1 ? 'tabpanel' : undefined} id={`${id}-text`} aria-labelledby={need.options.length > 1 ? `${id}-${at}` : undefined}>
            {edit !== null ? (
              <Textarea aria-label="Your answer" autoFocus value={edit} maxLength={4000} onChange={(e) => setEdit(e.target.value)} className="min-h-20 rounded-[18px] bg-background px-3.5 py-3 text-sm leading-[22px]" />
            ) : (
              <p className="whitespace-pre-wrap break-words rounded-[18px] bg-foreground/[0.05] px-3.5 py-3 text-sm leading-[22px]">{text}</p>
            )}
          </div>
          <div className="flex flex-wrap gap-2">
            <button type="button" className={cn(PILL_MAIN)} disabled={busy || !text.trim()} onClick={() => onSend(text.trim())}>
              {byEmail ? <Mail /> : <Send />}
              {byEmail ? `Email ${name}` : 'Send it'}
            </button>
            <button type="button" className={PILL_SOFT} disabled={busy} onClick={() => setEdit(edit === null ? text : null)}>
              {edit === null ? 'Edit' : 'Undo my changes'}
            </button>
          </div>
        </>
      )}
    </section>
  )
}
