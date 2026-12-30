'use client'

/**
 * The row under a thread's subject: what the app worked out about it, the
 * tags the person gave it, and who is on it.
 *
 *  - One automatic label, marked as such (a sparkle): "To respond" when triage
 *    says the thread wants a reply; else why it is important (migration 745),
 *    or the category its sender is filed under
 *    (email_thread_index.auto_classified). The last two open a menu that says
 *    why the email is in Incoming, or only in Mail, and corrects it
 *    (./incoming-label.tsx).
 *  - The Suspicious mark, and on a mailing list's email its Unsubscribe
 *    (unsubscribe-button.tsx), which a phone draws on a line of its own, last.
 *  - The person's own tags (the workspace's labels, as before), each removable,
 *    and "+ Add tags", which opens the same label picker the header's tag
 *    button does.
 *  - The people on the thread as chips: "Me" for the person's own addresses,
 *    the first few shown and the rest behind "+N more".
 */
import { useMemo, useState, type ReactNode } from 'react'
import { Plus, Sparkles, Tag, X } from 'lucide-react'
import { cn } from '@/lib/utils'
import { REASON_WORD, TO_RESPOND_WORD, type IncomingAction, type ThreadIncoming } from '@/lib/email/important'
import { IncomingLabel, LABEL_PILL } from './incoming-label'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { SuspiciousChip } from './email-thread-item'

export interface ThreadTagLabel {
  id: string
  name: string
  color: string
}

export interface ThreadPerson {
  name: string | null
  email: string
}

/** People shown before "+N more". */
export const PEOPLE_SHOWN = 5

/** Amber for why an email is important, blue for one to answer: the words' colors on Incoming's rows too. */
export const IMPORTANT_TEXT = 'text-[#a34a05] max-md:text-[#853903] dark:text-[#fbbf24] max-md:dark:text-[#fbbf24]'
export const RESPOND_TEXT = 'text-[#1a56c4] max-md:text-[#1547a3] dark:text-[#7db0ff] max-md:dark:text-[#7db0ff]'
const IMPORTANT_TONE = `${IMPORTANT_TEXT} bg-amber-500/[0.14] dark:bg-amber-500/[0.16]`
const RESPOND_TONE = `${RESPOND_TEXT} bg-blue-500/[0.12] dark:bg-blue-500/20`

const CATEGORY: Record<string, { label: string; tone: string }> = {
  important: { label: 'Important', tone: IMPORTANT_TONE },
  personal: { label: 'Personal', tone: 'text-emerald-600 bg-emerald-500/10 dark:text-emerald-400' },
  newsletter: { label: 'Newsletter', tone: 'text-violet-600 bg-violet-500/10 dark:text-violet-400' },
  notification: { label: 'Notification', tone: 'text-sky-600 bg-sky-500/10 dark:text-sky-400' },
  transactional: { label: 'Receipt', tone: 'text-slate-600 bg-slate-500/10 dark:text-slate-300' },
}

export interface AutomaticLabel {
  key: string
  label: string
  tone: string
}

/** The thread's automatic label: to respond, else why it is important, else its category (an unknown one under its own name), else none. Pure. */
export function automaticLabel(metadata: { needs_reply?: boolean | null; auto_classified?: string | null }, incoming?: ThreadIncoming | null): AutomaticLabel | null {
  if (metadata.needs_reply) return { key: 'needs_reply', label: TO_RESPOND_WORD, tone: RESPOND_TONE }
  if (incoming?.reason) return { key: `important:${incoming.reason}`, label: REASON_WORD[incoming.reason], tone: IMPORTANT_TONE }
  const category = metadata.auto_classified?.trim().toLowerCase()
  if (!category) return null
  const known = CATEGORY[category]
  return {
    key: `category:${category}`,
    label: known?.label ?? category.charAt(0).toUpperCase() + category.slice(1).replace(/_/g, ' '),
    tone: known?.tone ?? 'text-muted-foreground bg-muted',
  }
}

/**
 * Everyone on the thread, once each, in the order they first appear (senders
 * before the people they wrote to), the person's own addresses as "Me". Pure.
 */
export function threadPeople(
  messages: ReadonlyArray<{ from: ThreadPerson; to: readonly ThreadPerson[]; cc: readonly ThreadPerson[] }>,
  own: ReadonlySet<string>,
): Array<ThreadPerson & { me: boolean; label: string }> {
  const seen = new Map<string, ThreadPerson & { me: boolean; label: string }>()
  const add = (person: ThreadPerson | null | undefined) => {
    const email = person?.email?.trim().toLowerCase()
    if (!email) return
    const existing = seen.get(email)
    const name = person?.name?.trim() || null
    if (existing) {
      // A later message may carry the name an earlier one lacked.
      if (!existing.name && name && !existing.me) {
        existing.name = name
        existing.label = name.split(/\s+/)[0]
      }
      return
    }
    const me = own.has(email)
    seen.set(email, { email, name, me, label: me ? 'Me' : name ? name.split(/\s+/)[0] : email.split('@')[0] })
  }
  for (const m of messages) add(m.from)
  for (const m of messages) {
    for (const p of m.to) add(p)
    for (const p of m.cc) add(p)
  }
  return [...seen.values()]
}

function initial(person: { label: string }): string {
  return person.label.charAt(0).toUpperCase()
}

export function EmailThreadTags({
  metadata,
  incoming,
  onIncoming,
  labels,
  onRemoveLabel,
  picker,
  messages,
  ownAddresses,
  trust,
  unsubscribe,
  first,
  lane,
  bare = false,
  children,
}: {
  metadata: { needs_reply?: boolean | null; auto_classified?: string | null }
  /** Why it is in Incoming, or only in Mail; null when it can't be there (the label is then plain). */
  incoming?: ThreadIncoming | null
  onIncoming?: (action: IncomingAction) => void
  labels: readonly ThreadTagLabel[]
  onRemoveLabel: (labelId: string) => void
  /** The label picker, drawn inside "+ Add tags". */
  picker: ReactNode
  messages: ReadonlyArray<{ from: ThreadPerson; to: readonly ThreadPerson[]; cc: readonly ThreadPerson[] }>
  ownAddresses: ReadonlySet<string>
  /** email.trust's mark on the newest message. */
  trust?: 'suspicious' | 'injection' | null
  /** The mailing list's Unsubscribe (UnsubscribeButton). */
  unsubscribe?: ReactNode
  /** In place of the automatic label: what this email waits for (Mail's lanes). */
  first?: ReactNode
  /** The lane it is in. */
  lane?: string | null
  /** Without "Add tags": it is asked for in the "…" menu. */
  bare?: boolean
  /** More chips for the row (the linked contact, the shares). */
  children?: ReactNode
}) {
  const [allPeople, setAllPeople] = useState(false)
  const auto = automaticLabel(metadata, incoming)
  const people = useMemo(() => threadPeople(messages, ownAddresses), [messages, ownAddresses])
  const shownPeople = allPeople ? people : people.slice(0, PEOPLE_SHOWN)

  return (
    <div className="mt-1.5 flex flex-wrap items-center gap-1.5" data-email-thread-tags="">
      {first ? first : auto && incoming && onIncoming && !metadata.needs_reply ? (
        <IncomingLabel label={auto.label} tone={auto.tone} labelKey={auto.key} category={metadata.auto_classified} incoming={incoming} onPick={onIncoming} />
      ) : auto ? (
        <span data-auto-label={auto.key} title="Added automatically" className={cn(LABEL_PILL, auto.tone)}>
          <Sparkles aria-hidden />
          {auto.label}
        </span>
      ) : null}

      {lane && (
        <span data-thread-lane="" className="inline-flex items-center gap-1 rounded-full border border-border/70 py-0.5 pl-2 pr-2 text-xs">
          <span aria-hidden className="inline-block h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--wide-unread,#2563eb)]" />
          {lane}
        </span>
      )}

      {trust && <SuspiciousChip trust={trust} />}
      {unsubscribe}

      {labels.map((label) => (
        <span
          key={label.id}
          data-thread-label={label.id}
          className="inline-flex max-w-[30ch] items-center gap-1 rounded-full border border-border/70 py-0.5 pl-2 pr-0.5 text-xs"
        >
          <span className="inline-block h-1.5 w-1.5 shrink-0 rounded-full" style={{ backgroundColor: label.color }} />
          <span className="truncate">{label.name}</span>
          <button
            type="button"
            onClick={() => onRemoveLabel(label.id)}
            aria-label={`Remove ${label.name}`}
            className="rounded-full p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground"
          >
            <X className="h-2.5 w-2.5" />
          </button>
        </span>
      ))}

      {!bare && <Popover>
        <PopoverTrigger asChild>
          <button
            type="button"
            data-add-tags=""
            aria-label="Add tags"
            className="inline-flex items-center gap-1 rounded-full border border-dashed border-border px-2 py-0.5 text-xs text-muted-foreground transition-colors hover:border-solid hover:bg-muted hover:text-foreground"
          >
            {labels.length === 0 ? (
              <>
                <Tag className="h-3 w-3" />
                Add tags
              </>
            ) : (
              <Plus className="h-3 w-3" />
            )}
          </button>
        </PopoverTrigger>
        <PopoverContent className="w-56 p-2" align="start">
          {picker}
        </PopoverContent>
      </Popover>}

      {children}

      {!lane && people.length > 0 && <span className="mx-0.5 h-3.5 w-px bg-border" aria-hidden />}
      {shownPeople.map((person) => (
        <span
          key={person.email}
          data-thread-person={person.email}
          title={person.name ? `${person.name} <${person.email}>` : person.email}
          className="inline-flex items-center gap-1 rounded-full border border-border/70 py-0.5 pl-0.5 pr-2 text-xs"
        >
          <span className="inline-flex h-4 w-4 items-center justify-center rounded-full bg-muted text-[9px] font-medium">{initial(person)}</span>
          {person.label}
        </span>
      ))}
      {people.length > PEOPLE_SHOWN && (
        <button
          type="button"
          data-more-people=""
          onClick={() => setAllPeople((v) => !v)}
          className="rounded-full px-1.5 py-0.5 text-xs text-muted-foreground hover:bg-muted hover:text-foreground"
        >
          {allPeople ? 'Show fewer' : `+${people.length - PEOPLE_SHOWN} more`}
        </button>
      )}
    </div>
  )
}
