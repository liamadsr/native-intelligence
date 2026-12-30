'use client'

/** The one quiet row at the bottom of Mail: the keys of the screen it is on (styles/mail-lanes.css). Not on a phone. */
import { Fragment } from 'react'
import { useModKeyLabel } from '@/lib/hotkeys'

export type MailHint = readonly [keys: string, what: string]

/** While the snooze times are open. */
export const SNOOZE_HINTS: readonly MailHint[] = [['↑ ↓', 'Choose'], ['↵', 'Snooze'], ['Esc', 'Close']]

/** `keys` are caps with spaces between: "J K", "1 to 4", "mod+↵" for ⌘ or Ctrl. */
export function MailHints({ hints }: { hints: readonly MailHint[] }) {
  const mod = useModKeyLabel('')
  return (
    <div className="ml-hints" aria-hidden data-mail-hints="">
      {hints.map(([keys, what]) => (
        <span key={what}>
          {keys.split(' ').map((k, i) => (
            <Fragment key={i}>{k === 'to' ? 'to' : <kbd className="ml-k">{k.replace('mod+', mod)}</kbd>}</Fragment>
          ))}
          {what}
        </span>
      ))}
    </div>
  )
}
