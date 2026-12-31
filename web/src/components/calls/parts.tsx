'use client'

/** Small pieces the Calls screens share. */
import * as React from 'react'
import { Check, ChevronDown, Copy } from 'lucide-react'
import { copyTextToClipboard } from '@/lib/clipboard'
import { toast } from '@/lib/toast'
import { cn } from '@/lib/utils'
import { Button } from '@/components/ui/button'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import type { CallTurn } from '@/lib/customer-calls/types'

/** Buttons are a finger's size on a phone. */
export const TOUCH = 'max-md:h-11'

export const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)
export const plural = (kind: string) => (/(s|sh|ch|x)$/.test(kind) ? `${kind}es` : `${kind}s`)
export const telHref = (phone: string) => `tel:${phone.replace(/[^\d+]/g, '')}`

/** A phone number that never breaks over two lines. */
export const Num = ({ children }: { children: React.ReactNode }) => <span className="whitespace-nowrap">{children}</span>

export async function copyWords(words: string): Promise<void> {
  if (await copyTextToClipboard(words)) toast.success('Copied')
  else toast.error('The browser didn’t let it be copied. Select the words instead')
}

export function CopyButton({ words, label }: { words: string; label: string }) {
  return (
    <Button type="button" size="icon" variant="ghost" aria-label={label} title={label} className="size-8 shrink-0 max-md:size-11" onClick={() => void copyWords(words)}>
      <Copy />
    </Button>
  )
}

export function Failed({ children }: { children: React.ReactNode }) {
  if (!children) return null
  return (
    <p role="alert" className="text-sm text-red-600 dark:text-red-400">
      {children}
    </p>
  )
}

/** A settings row: what it is, a line about it, and its control. */
export function Row({ title, line, children }: { title: React.ReactNode; line?: React.ReactNode; children?: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-4 py-3 first:pt-0 last:pb-0 max-sm:flex-wrap max-sm:gap-y-2">
      <div className="min-w-0 max-sm:flex-1 max-sm:basis-40">
        <p className="text-sm font-medium">{title}</p>
        {line && <p className="break-words text-sm text-muted-foreground">{line}</p>}
      </div>
      {children && <div className="flex shrink-0 items-center gap-2">{children}</div>}
    </div>
  )
}

export function Pick({ label, value, options, onPick, disabled }: { label: string; value: string; options: ReadonlyArray<readonly [string, string]>; onPick: (v: string) => void; disabled?: boolean }) {
  return (
    <Select value={value} onValueChange={onPick} disabled={disabled}>
      <SelectTrigger aria-label={label} className="h-8 w-auto min-w-28 text-sm max-md:h-11">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {options.map(([v, l]) => (
          <SelectItem key={v} value={v}>
            {l}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}

/** The choices, and the value in use when it is none of them. */
export const withOwn = (choices: readonly number[], own: number | null): number[] => (own !== null && !choices.includes(own) ? [...choices, own].sort((a, b) => a - b) : [...choices])

/** What was said, turn by turn. The words are a customer's: session replay skips them. */
export function Turns({ turns, caller, className }: { turns: readonly CallTurn[]; caller: string; className?: string }) {
  return (
    <dl className={cn('ph-no-capture space-y-2.5 text-sm leading-relaxed', className)}>
      {turns.map((t, i) => (
        <div key={i} className="grid grid-cols-[58px_minmax(0,1fr)] gap-x-3">
          <dt className="truncate text-muted-foreground">{t.who === 'agent' ? 'Agent' : caller}</dt>
          <dd className="break-words">{t.text}</dd>
        </div>
      ))}
    </dl>
  )
}

/** "Word for word": the whole call, folded until asked for. */
export function WordForWord({ turns, caller, open: first = false }: { turns: readonly CallTurn[]; caller: string; open?: boolean }) {
  const [open, setOpen] = React.useState(first)
  const id = React.useId()
  if (!turns.length) return null
  return (
    <div className="rounded-2xl border border-border px-4 py-2">
      <div className="flex items-center gap-1">
        <p className="flex-1 text-sm font-medium">Word for word</p>
        <CopyButton label="Copy the call" words={turns.map((t) => `${t.who === 'agent' ? 'Agent' : caller}: ${t.text}`).join('\n')} />
        <Button type="button" size="icon" variant="ghost" className="size-8 max-md:size-11" aria-expanded={open} aria-controls={id} aria-label={open ? 'Fold the call' : 'Open the call'} title={open ? 'Fold the call' : 'Open the call'} onClick={() => setOpen(!open)}>
          <ChevronDown className={cn('transition-transform motion-reduce:transition-none', open && 'rotate-180')} />
        </Button>
      </div>
      <div id={id} hidden={!open}>
        <Turns turns={turns} caller={caller} className="pb-3 pt-1.5" />
        <p className="border-t border-border py-2.5 text-xs text-muted-foreground">Only the words are kept. There’s no recording.</p>
      </div>
    </div>
  )
}

/** A numbered step's mark: done, the one to do now, or later. */
export function StepMark({ n, state }: { n: number; state: 'done' | 'now' | 'later' }) {
  return (
    <span
      className={cn(
        'grid size-7 shrink-0 place-items-center rounded-full text-[13px] font-semibold',
        state === 'done' && 'bg-muted',
        state === 'now' && 'bg-primary text-primary-foreground',
        state === 'later' && 'border border-border text-muted-foreground',
      )}
    >
      {state === 'done' ? <Check aria-hidden className="size-3.5 text-green-600 dark:text-green-400" strokeWidth={2.5} /> : <span aria-hidden>{n}</span>}
      <span className="sr-only">{state === 'done' ? `Step ${n}, done:` : `Step ${n}:`}</span>
    </span>
  )
}
