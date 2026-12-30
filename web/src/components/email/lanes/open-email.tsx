'use client'

/**
 * An open email with the window to itself (page "Mail: lanes, snooze and one
 * Send" in the master design file; the look is styles/mail-open.css): the
 * thread, the reply that is ready, and one column for who it is with.
 * email-thread-detail.tsx loads the thread and does everything to it; this
 * draws it when Mail is in lanes.
 */
import { useEffect, useRef, useState, type ComponentType, type ReactNode } from 'react'
import { ArrowLeft, BellOff, Check, CircleCheck, Clock, Forward, Link2, MoreHorizontal, Reply, ReplyAll, Send, Star, Tag, Trash2 } from 'lucide-react'
import { AgentOrb } from '@/components/agent-orb/agent-orb'
import { toggleColumn } from '@/app/account/(dashboard)/side-panels/side-panel-store'
import { PopoverClose } from '@radix-ui/react-popover'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { formatDealValue } from '@/lib/crm/deal-format'
import { getJsonOnce } from '@/lib/email/inflight-get'
import { dayRange, junkWords, laneTime, peopleIn, usuallyAnswers } from '@/lib/email/lane-words'
import { htmlToPlainText } from '@/lib/email/plain-text-to-html'
import type { MailPerson } from '@/lib/email/mail-person'
import { sinceDay, type ReturnKind } from '@/lib/email/returns'
import { openEntity } from '@/lib/entities/actions'
import { cn } from '@/lib/utils'
import { useThreadSummary } from './use-thread-summary'
import { fullDate, MessageBody, messageSnippet, recipientsLabel, type EmailMessageData } from '../email-message'

/** What the page knows of the email that the thread itself doesn't say. */
export interface OpenEmailFrame {
  /** Its place among the lines it was opened from. */
  at: { n: number; of: number } | null
  ask: string | null
  back: { kind: ReturnKind; until: string; now: boolean } | null
  /** It is in the mailbox's Spam. */
  inSpam?: boolean
  /** Days an email that asks something waits for its answer; null: it doesn't come back by itself; undefined: not known yet. */
  followUpDays: number | null | undefined
  /** Once this one is answered: the one to read after it. */
  next?: { name: string; open: () => void } | null
  /** Beside the chat closed: the orb opens it. */
  chatButton: boolean
  /** Only where the lanes are behind it. */
  onSnooze?: () => void
  onWait?: (days: number) => void
  onStopWaiting?: () => void
}

/** More earlier emails than this fold into one line. */
const EARLIER_SHOWN = 3

interface OpenEmailProps {
  frame: OpenEmailFrame
  threadId: string
  accountId: string | null
  subject: string
  /** The emails sent, oldest first. */
  messages: readonly EmailMessageData[]
  own: ReadonlySet<string>
  onBack: () => void
  onDone: () => void
  /** The rest, behind "…". */
  menu: ReactNode
  /** It looks like phishing: said first, and nothing in it can be pressed. */
  junk?: { inSpam: boolean; onNot: () => Promise<void>; onDelete: () => void } | null
  /** Tags, warnings and shares, when there are any to show. */
  tags: ReactNode
  /** What is being written, in the thread's place for it. */
  composer: ReactNode
  /** The thread's draft, waiting for the person. */
  draft: { label: string; first: string; onReview: () => void } | null
  /** A draft only the message card can show: one with files, or one that goes later. */
  heldDraft: ReactNode
  /** Nobody answered, and nothing is written yet. */
  onWriteFollowUp?: () => void
  writing: boolean
  onReply: (() => void) | null
  onReplyAll: (() => void) | null
  /** Under the thread once a reply went: what was done with it. */
  after?: ReactNode
  /** It was answered here just now: no Reply buttons until it is opened again. */
  sent?: boolean
  /** In place of who it is with: the day a call is booked on. */
  aside?: ReactNode
  foot: ReactNode
  hrefs: (m: EmailMessageData) => Pick<Parameters<typeof MessageBody>[0], 'attachmentHref' | 'inviteHref'>
}

export function OpenEmail({ frame, threadId, accountId, subject, messages, own, onBack, onDone, menu, junk, tags, composer, draft, heldDraft, onWriteFollowUp, writing, onReply, onReplyAll, after, sent, aside, foot, hrefs }: OpenEmailProps) {
  const isOwn = (m: EmailMessageData) => own.has(m.from.email?.trim().toLowerCase() ?? '')
  const last = messages[messages.length - 1] ?? null
  const unanswered = !!frame.back?.now && frame.back.kind === 'follow_up' && !!last && isOwn(last)
  // A long thread says where it stands; a short one, what the sender wants.
  const line = useThreadSummary(threadId, accountId, junk ? 0 : messages.length, last?.id ?? null) ?? frame.ask
  const [unfolded, setUnfolded] = useState(false)
  // The line that was pressed is gone: the keys, and the space bar, are the email's now.
  const scroller = useRef<HTMLDivElement>(null)
  const [shut, setShut] = useState<Record<string, boolean>>({})
  useEffect(() => {
    setUnfolded(false)
    setShut({})
    const at = document.activeElement
    if (!at || at === document.body || at.closest('[hidden]') || at.closest('[data-mail-lanes]')) scroller.current?.focus({ preventScroll: true })
    if (scroller.current) scroller.current.scrollTop = 0
  }, [threadId])
  // The newest reads in full, until its answer is being written.
  const isShut = (m: EmailMessageData) => shut[m.id] ?? !(m === last && !composer && !unanswered)
  const earlier = messages.slice(0, -1)
  const folded = earlier.length > EARLIER_SHOWN && !unfolded
  const dock = composer || (sent && !frame.next)
    ? null
    : sent && frame.next
    ? { label: `Next: ${frame.next.name}`, act: frame.next.open }
    : draft
      ? { label: unanswered ? 'Review the follow-up' : 'Review the reply', act: draft.onReview }
      : onWriteFollowUp
        ? { label: writing ? 'Writing…' : 'Write the follow-up', act: onWriteFollowUp }
        : onReply && !heldDraft
          ? { label: 'Reply', act: onReply }
          : null
  const waitWords = unanswered && frame.onWait && frame.onStopWaiting && <WaitWords days={frame.followUpDays ?? 3} onWait={frame.onWait} onStop={frame.onStopWaiting} />

  return (
    <div className="mo ph-no-capture" data-mail-open="" data-writing={composer ? '' : undefined}>
      <header className="mo-bar" data-mail-bar="" data-tauri-drag-region="">
        <button type="button" className="ml-icon" aria-label="Back to the list" title="Back (Esc)" onClick={onBack}>
          <ArrowLeft aria-hidden />
        </button>
        {frame.at && <span className="ml-quiet">{frame.at.n} of {frame.at.of}</span>}
      </header>
      <div className="mo-tools">
        {/* One in Spam is neither done nor put off. */}
        {!junk?.inSpam && (
          <>
            <button type="button" className="ml-icon" aria-label="Done" title="Done (E)" onClick={onDone}>
              <Check aria-hidden />
            </button>
            {frame.onSnooze && (
              <button type="button" className="ml-icon" aria-label="Snooze" title="Snooze (H)" onClick={frame.onSnooze}>
                <Clock aria-hidden />
              </button>
            )}
          </>
        )}
        <Popover>
          <PopoverTrigger asChild>
            <button type="button" className="ml-icon" aria-label="More" data-thread-more="">
              <MoreHorizontal aria-hidden />
            </button>
          </PopoverTrigger>
          <PopoverContent align="end" className="mo-menu">{menu}</PopoverContent>
        </Popover>
        {frame.chatButton && (
          <button type="button" className="ml-icon mo-orb" aria-label="Open the chat" title="Chat" onClick={() => toggleColumn()}>
            <AgentOrb state="resting" size={30} />
          </button>
        )}
      </div>

      <div ref={scroller} tabIndex={-1} className="mo-scroll">
        <article className="mo-column">
          <h1 className="mo-title">{subject || 'No subject'}</h1>
          {unanswered ? <p className="mo-sub mo-late">No answer since {sinceDay(last.date)}</p> : !junk && line && <p className="mo-sub">{line}</p>}
          {junk && last && <Junk key={threadId} message={last} {...junk} />}
          {tags}
          <div className="mo-mails">
            {folded ? (
              <button type="button" className="mo-line" data-earlier="" onClick={() => setUnfolded(true)}>
                <span className="mo-line-who">{earlier.length} earlier emails</span>
                <span className="mo-line-words">{peopleIn(earlier, own)}</span>
                <span className="mo-line-when">{dayRange(earlier[0].date, earlier[earlier.length - 1].date)}</span>
              </button>
            ) : (
              earlier.map((m) => <Mail key={m.id} message={m} own={own} shut={isShut(m)} onToggle={() => setShut((s) => ({ ...s, [m.id]: !isShut(m) }))} hrefs={hrefs} plain={!!junk} />)
            )}
            {last && <Mail message={last} own={own} shut={isShut(last)} onToggle={messages.length > 1 || composer ? () => setShut((s) => ({ ...s, [last.id]: !isShut(last) })) : undefined} hrefs={hrefs} plain={!!junk} />}
          </div>

          {heldDraft}
          {composer}
          {!composer && draft && (
            <button type="button" className="mo-ready" onClick={draft.onReview} data-review-reply="">
              <span className="min-w-0 flex-1">
                <span className="mo-ready-label">{draft.label}</span>
                <span className="mo-ready-words">{draft.first}</span>
              </span>
              <span className="mo-go" aria-hidden>
                Review <kbd>↵</kbd>
              </span>
            </button>
          )}
          {after}
          {!composer && !draft && !heldDraft && !sent && !junk && (
            <div className="mo-foot mo-foot-bare">
              {onWriteFollowUp ? (
                <button type="button" className="mo-go" disabled={writing} onClick={onWriteFollowUp}>
                  {writing ? 'Writing…' : 'Write the follow-up'} <kbd aria-hidden>↵</kbd>
                </button>
              ) : (
                <>
                  {onReply && <button type="button" className="mo-word" onClick={onReply}>Reply</button>}
                  {onReplyAll && <button type="button" className="mo-word" onClick={onReplyAll}>Reply all</button>}
                </>
              )}
              {waitWords}
            </div>
          )}
          {foot}
        </article>
      </div>

      {aside ?? <Person key={threadId} threadId={threadId} accountId={accountId} messages={messages} own={own} />}

      {dock && (
        <div className="mo-dock">
          {!draft && waitWords && <div className="mo-dock-words">{waitWords}</div>}
          <button type="button" className="mo-go" disabled={writing} onClick={dock.act}>{dock.label}</button>
        </div>
      )}
    </div>
  )
}

/** Beside Send follow-up: wait longer, or not at all. */
export function WaitWords({ days, onWait, onStop }: { days: number; onWait: (days: number) => void; onStop: () => void }) {
  return (
    <>
      <button type="button" className="mo-word" onClick={() => onWait(days)}>
        Wait {days === 1 ? 'one more day' : `${days} more days`}
      </button>
      <button type="button" className="mo-word" onClick={onStop}>
        Stop waiting
      </button>
    </>
  )
}

/** The email's words alone: no links, no pictures, no files. */
const plainWords = (m: EmailMessageData) =>
  m.bodyText?.trim() ? m.bodyText : htmlToPlainText((m.bodyHtml ?? '').replace(/<(style|script|head)[\s\S]*?<\/\1>/gi, ' '))

function Junk({ message, inSpam, onNot, onDelete }: { message: EmailMessageData; inSpam: boolean; onNot: () => Promise<void>; onDelete: () => void }) {
  const [busy, setBusy] = useState(false)
  const { lead, why } = junkWords({ from: message.from.email, text: plainWords(message), inSpam })
  return (
    <div className="mo-junk" role="note">
      <p><strong>{lead}</strong> {why}</p>
      <div>
        <button type="button" className="mo-go" disabled={busy} onClick={() => { setBusy(true); void onNot().finally(() => setBusy(false)) }}>Not junk</button>
        <button type="button" className="mo-word" onClick={onDelete}>Delete now</button>
      </div>
    </div>
  )
}

function Mail({ message: m, own, shut, onToggle, hrefs, plain }: { plain: boolean; message: EmailMessageData; own: ReadonlySet<string>; shut: boolean; onToggle?: () => void; hrefs: OpenEmailProps['hrefs'] }) {
  const who = own.has(m.from.email?.trim().toLowerCase() ?? '') ? 'You' : m.from.name || m.from.email
  if (shut) {
    return (
      <button type="button" className="mo-line" data-email-message-id={m.id} aria-expanded={false} onClick={onToggle}>
        <span className="mo-line-who">{who}</span>
        <span className="mo-line-words">{messageSnippet(m)}</span>
        <span className="mo-line-when">{laneTime(m.date)}</span>
      </button>
    )
  }
  const to = recipientsLabel(m.to, m.cc, own).replace(/^Me\b/, 'you').replace(/^([^,+]+), ([^,+]+)$/, '$1 and $2')
  return (
    <section className="mo-mail" data-email-message-id={m.id}>
      <header onClick={onToggle} className={cn(onToggle && 'cursor-pointer')}>
        {onToggle ? (
          <button type="button" className="mo-line-who" title={m.from.email} aria-expanded>{who}</button>
        ) : (
          <span className="mo-line-who" title={m.from.email}>{who}</span>
        )}
        {to && <span className="mo-line-words" title={[...m.to, ...m.cc].map((r) => r.email).join(', ')}>to {to}</span>}
        <time className="mo-line-when" title={fullDate(m.date)}>{laneTime(m.date)}</time>
      </header>
      {plain ? <p className="mo-plain">{plainWords(m)}</p> : <MessageBody message={m} ownAddresses={own} {...hrefs(m)} />}
    </section>
  )
}

const monthDay = (iso: string) => new Date(iso).toLocaleDateString('en-US', { month: 'long', day: 'numeric' })

/** Who the email is with, from the workspace; at least their name and address. */
function Person({ threadId, accountId, messages, own }: { threadId: string; accountId: string | null; messages: readonly EmailMessageData[]; own: ReadonlySet<string> }) {
  const [person, setPerson] = useState<MailPerson | null>(null)
  useEffect(() => {
    let here = true
    void getJsonOnce<MailPerson>(`/api/account/email/threads/${encodeURIComponent(threadId)}/person${accountId ? `?account=${encodeURIComponent(accountId)}` : ''}`)
      .then((p) => here && p && 'contact' in p && setPerson(p))
      .catch(() => {})
    return () => {
      here = false
    }
  }, [threadId, accountId])
  const theirs = [...messages].reverse().find((m) => !own.has(m.from.email?.trim().toLowerCase() ?? ''))?.from
  const other = theirs ?? messages[messages.length - 1]?.to.find((r) => !own.has(r.email?.trim().toLowerCase() ?? ''))
  const contact = person?.contact
  const name = contact?.name || other?.name || other?.email
  if (!name) return null
  const usually = usuallyAnswers(messages.map((m) => ({ date: m.date, mine: own.has(m.from.email?.trim().toLowerCase() ?? '') })))
  const { last_call: call, deal, task } = person ?? {}
  const role = [contact?.title, contact?.company?.name].filter(Boolean).join(', ') || (name !== other?.email ? other?.email : '')
  const facts: Array<{ label: string; words: string; open?: () => void }> = []
  if (task) facts.push({ label: 'On your to-do list', words: `${task.title}${task.due ? `, by ${monthDay(task.due)}` : ''}`, open: () => openEntity({ type: 'action', id: task.id, label: task.title }) })
  if (usually) facts.push({ label: 'Usually answers', words: usually })
  if (call) facts.push({ label: 'Last call', words: `${monthDay(call.at)}${call.minutes ? `, ${call.minutes} ${call.minutes === 1 ? 'minute' : 'minutes'}` : ''}`, open: () => openEntity({ type: 'capture', id: call.id, label: call.title }) })
  if (deal) facts.push({ label: 'Open deal', words: [deal.name, formatDealValue(deal.value, deal.currency)].filter(Boolean).join(', '), open: () => openEntity({ type: 'data_row', id: deal.id, label: deal.name }) })
  return (
    <aside className="mo-side" aria-label="Who this is with">
      <p className="mo-name">
        {contact ? <button type="button" onClick={() => openEntity({ type: 'contact', id: contact.id, label: contact.name })}>{name}</button> : name}
      </p>
      {role && <p className="ml-quiet">{role}</p>}
      <dl>
        {facts.map((f) => (
          <div key={f.label}>
            <dt>{f.label}</dt>
            <dd>{f.open ? <button type="button" onClick={f.open}>{f.words}</button> : f.words}</dd>
          </div>
        ))}
      </dl>
    </aside>
  )
}

export const OPEN_ICONS = { reply: Reply, replyAll: ReplyAll, forward: Forward, star: Star, trash: Trash2, unsubscribe: BellOff, task: CircleCheck, share: Send, link: Link2, tags: Tag }

/** A line of the "…" menu. */
export function OpenMenuItem({ icon: Icon, label, hint, onClick }: { icon: ComponentType<{ className?: string }>; label: string; hint?: string; onClick: () => void }) {
  return (
    <PopoverClose asChild>
      <button type="button" onClick={onClick} className="mo-menu-item">
        <Icon aria-hidden />
        <span className="min-w-0 flex-1">{label}</span>
        {hint && <kbd>{hint}</kbd>}
      </button>
    </PopoverClose>
  )
}
