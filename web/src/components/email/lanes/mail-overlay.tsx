'use client'

/** What opens over Mail: the lane picker, the keys, what's done. One look (styles/mail-lanes.css `.ml-over`); Esc and a press outside close it. */
import * as Dialog from '@radix-ui/react-dialog'
import { useMemo, useRef, useState, type ReactNode } from 'react'
import { cn } from '@/lib/utils'
import { useModKeyLabel } from '@/lib/hotkeys'

export function MailOverlay({ label, onClose, children, className }: { label: string; onClose: () => void; children: ReactNode; className?: string }) {
  return (
    <Dialog.Root open onOpenChange={(open) => !open && onClose()}>
      <Dialog.Portal>
        <Dialog.Overlay className="ml-veil" />
        <Dialog.Content aria-describedby={undefined} className={cn('ml-over ph-no-capture', className)}>
          <Dialog.Title className="sr-only">{label}</Dialog.Title>
          {children}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}

export interface PickItem {
  id: string
  label: string
  hint?: string
  /** Stays, whatever is typed. */
  always?: boolean
  onPick: () => void
}

/** A field and its answers: type to narrow, arrows and Return, or a press. */
export function MailPicker({ label, placeholder, items, onClose, match, none = 'Nothing by that name', onKey, children }: {
  label: string
  placeholder: string
  items: readonly PickItem[]
  onClose: () => void
  /** What the typed words make on their own (a date), before the list. */
  match?: (typed: string) => PickItem | null
  /** Said when nothing fits what was typed. */
  none?: string
  /** A key of its own while it is open. True: it was taken. */
  onKey?: (e: KeyboardEvent) => boolean
  /** Under the answers. */
  children?: ReactNode
}) {
  const [typed, setTyped] = useState('')
  const [at, setAt] = useState(0)
  const listRef = useRef<HTMLDivElement>(null)
  const shown = useMemo(() => {
    const words = typed.trim().toLowerCase()
    const own = words && match ? match(words) : null
    const left = words ? items.filter((i) => i.always || i.label.toLowerCase().includes(words)) : items
    return own ? [own, ...left.filter((i) => i.id !== own.id)] : left
  }, [typed, items, match])
  const picked = Math.min(at, shown.length - 1)
  const pick = (item: PickItem | undefined) => {
    if (!item) return
    onClose()
    item.onPick()
  }
  return (
    <MailOverlay label={label} onClose={onClose}>
      <input
        autoFocus
        value={typed}
        placeholder={placeholder}
        aria-label={label}
        role="combobox"
        aria-expanded
        aria-controls="ml-pick"
        aria-activedescendant={shown[picked] ? `ml-pick-${shown[picked].id}` : undefined}
        className="ml-over-field"
        onChange={(e) => {
          setTyped(e.target.value)
          setAt(0)
        }}
        onKeyDown={(e) => {
          if (onKey?.(e.nativeEvent)) e.preventDefault()
          else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault()
            const next = Math.max(0, Math.min(shown.length - 1, picked + (e.key === 'ArrowDown' ? 1 : -1)))
            setAt(next)
            listRef.current?.children[next]?.scrollIntoView({ block: 'nearest' })
          } else if (e.key === 'Enter') {
            e.preventDefault()
            pick(shown[picked])
          }
        }}
      />
      <div ref={listRef} id="ml-pick" role="listbox" aria-label={label} className="ml-over-list">
        {shown.map((item, i) => (
          <button key={item.id} id={`ml-pick-${item.id}`} type="button" role="option" aria-selected={i === picked} tabIndex={-1} className="ml-over-item" onMouseMove={() => setAt(i)} onClick={() => pick(item)}>
            <span className="min-w-0 flex-1 truncate">{item.label}</span>
            {item.hint && <span className="ml-hint">{item.hint}</span>}
          </button>
        ))}
        {!shown.length && <p className="ml-over-none">{none}</p>}
      </div>
      {children}
    </MailOverlay>
  )
}

const KEYS: ReadonlyArray<readonly [string, string]> = [
  ['Move', 'J K'], ['Open', '↵'], ['Done', 'E'], ['Snooze', 'H'], ['Undo', 'Z'], ['Reply', 'R'], ['Reply all', 'A'], ['Forward', 'F'], ['New email', 'C'],
  ['Lanes', '1 to 9'], ['Move to a lane', 'L'], ['Make a task', 'T'], ['Star', 'S'], ['Mark unread', 'U'], ['Search', '/'], ['Snoozed', 'G S'],
]

export function MailKeys({ onClose }: { onClose: () => void }) {
  const send = useModKeyLabel('↵')
  const find = useModKeyLabel('K')
  const back = useModKeyLabel('⇧H')
  return (
    <MailOverlay label="Mail keys" onClose={onClose} className="ml-over-pad">
      <dl className="ml-keys">
        {[...KEYS, ['Send', send] as const, ['Bring back if no answer', back] as const].map(([what, key]) => (
          <div key={what}>
            <dt>{what}</dt>
            <dd>{key}</dd>
          </div>
        ))}
      </dl>
      <p className="ml-quiet mt-5">{find} shows what you can do here, with its key.</p>
    </MailOverlay>
  )
}
