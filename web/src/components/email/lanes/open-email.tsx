'use client'

/**
 * An open email (page "Mail: lanes, snooze and one Send" in the master design
 * file; the look is styles/mail-open.css): its bar, the thread, and the reply
 * that is ready. Who it is with is in the app's own Properties.
 * email-thread-detail.tsx loads the thread and does everything to it; this
 * draws it when Mail is in lanes.
 */
import { useEffect, useRef, useState, type ComponentType, type ReactNode } from 'react'
import { Archive, ArrowLeft, AudioLines, BellOff, Check, ChevronDown, ChevronRight, CircleCheck, Clock, FolderInput, Forward, Link2, Mail as MailIcon, MoreHorizontal, Pencil, Reply, ReplyAll, Send, Star, Tag, Trash2, ShieldAlert } from 'lucide-react'
import { PopoverClose } from '@radix-ui/react-popover'
import { AgentOrb } from '@/components/agent-orb/agent-orb'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { WindowProperties } from '@/components/views/window-properties'
import { formatDealValue } from '@/lib/crm/deal-format'
import { getJsonOnce } from '@/lib/email/inflight-get'
import { dayRange, initials, junkWords, laneTime, peopleIn, usuallyAnswers } from '@/lib/email/lane-words'
import { htmlToPlainText } from '@/lib/email/plain-text-to-html'
import type { MailPerson } from '@/lib/email/mail-person'
import { returnDay, type ReturnKind } from '@/lib/email/returns'
import { SUMMARY_FROM } from '@/lib/email/summary-from'
import { openEntity } from '@/lib/entities/actions'
import { cn } from '@/lib/utils'
import { MailHints, SNOOZE_HINTS, type MailHint } from './mail-hints'
import { useThreadSummary } from './use-thread-summary'
import { fullDate, MessageBody, messageSnippet, recipientsLabel, type EmailMessageData } from '../email-message'

/** What the page knows of the email that the thread itself doesn't say. */
export interface OpenEmailFrame {
  /** The list it was opened from: "Needs you", "Snoozed", a saved view. */
  from: string
  /** Its place among the lines it was opened from. */
  at: { n: number; of: number } | null
  /** The lane it is in, and in Needs you the lane of who it is with. */
  lane?: string | null
  home?: string | null
  back: { kind: ReturnKind; until: string; now: boolean } | null
  /** It is in the mailbox's Spam. */
  inSpam?: boolean
  /** Days an email that asks something waits for its answer; null: it doesn't come back by itself; undefined: not known yet. */
  followUpDays: number | null | undefined
  /** This Mail is the page in front: keys pressed with the focus nowhere are its own. */
  inFront?: () => boolean
  /** Once this one is answered: the one to read after it. */
  next?: { name: string; open: () => void } | null
  /** Other emails with the same person that the page has. */
  others?: ReadonlyArray<{ id: string; subject: string; at: string | null; open: () => void }>
  /** Only where the lanes are behind it. */
  onSnooze?: () => void
  /** To another lane. */
  onMove?: () => void
  /** Back to unread, and to the list. */
  onUnread?: () => void
  /** The snooze times are open. */
  snoozing?: boolean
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
  starred: boolean
  onStar: () => void
  onDelete: () => void
  onTask?: () => void
  onShare: () => void
  onCopyLink: () => void
  /** The rest, behind "…". */
  menu: ReactNode
  /** It looks like phishing: said first, and nothing in it can be pressed. */
  junk?: { inSpam: boolean; onNot: () => Promise<void>; onDelete: () => void } | null
  /** The row of chips under the title. */
  tags: ReactNode
  labels: readonly string[]
  /** What is being written, in the thread's place for it. */
  composer: ReactNode
  /** What Send in it does, for the keys at the bottom. */
  sendWords: string
  /** The thread's draft, waiting for the person. */
  draft: { label: string; first: string; steps: number; onReview: () => void } | null
  /** A draft only the message card can show: one with files, or one that goes later. */
  heldDraft: ReactNode
  /** Nobody answered the person's last email. */
  unanswered: boolean
  /** Nobody answered, and nothing is written yet. */
  onWriteFollowUp?: () => void
  writing: boolean
  onReply: (() => void) | null
  onReplyAll: (() => void) | null
  onReplyTo?: (m: EmailMessageData) => void
  onForward?: (m: EmailMessageData) => void
  /** Under the thread once a reply went: what was done with it. */
  after?: ReactNode
  /** It was answered here just now: no Reply buttons until it is opened again. */
  sent?: boolean
  /** A list it can be taken off: ⇧U does it. */
  canUnsubscribe?: boolean
  foot: ReactNode
  hrefs: (m: EmailMessageData) => Pick<Parameters<typeof MessageBody>[0], 'attachmentHref' | 'inviteHref'>
}

export function OpenEmail(props: OpenEmailProps) {
  const { frame, threadId, accountId, subject, messages, own, onBack, onDone, starred, onStar, onDelete, onTask, onShare, onCopyLink, menu, junk, tags, labels, composer, sendWords, draft, heldDraft, unanswered, onWriteFollowUp, writing, onReply, onReplyAll, onReplyTo, onForward, after, sent, canUnsubscribe, foot, hrefs } = props
  const last = messages[messages.length - 1] ?? null
  const { task } = useMailPerson(threadId, accountId, messages, own)
  const long = !junk && messages.length >= SUMMARY_FROM
  const summary = useThreadSummary(threadId, accountId, junk ? 0 : messages.length, last?.id ?? null)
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
  const isShut = (m: EmailMessageData) => shut[m.id] ?? !(m === last && (!composer || unanswered))
  const earlier = messages.slice(0, -1)
  const folded = earlier.length > EARLIER_SHOWN && !unfolded
  // Reading it, the whole summary; answering it, what is settled on the line of the earlier emails.
  const answering = !!composer || !!sent
  const next = sent ? (frame.next ?? null) : null
  const dock = composer || (sent && !next)
    ? null
    : next
      ? { label: `Next: ${next.name}`, act: next.open }
      : draft
        ? { label: unanswered ? 'Review the follow-up' : 'Review the reply', act: draft.onReview }
        : onWriteFollowUp
          ? { label: writing ? 'Writing…' : 'Write the follow-up', act: onWriteFollowUp }
          : onReply && !heldDraft
            ? { label: 'Reply', act: onReply }
            : null
  const waits = unanswered && !!frame.onWait && !!frame.onStopWaiting
  const waitWords = waits && <WaitWords days={frame.followUpDays ?? 3} onWait={frame.onWait!} onStop={frame.onStopWaiting!} />
  const wide = { own, hrefs, plain: !!junk, onReplyTo: junk ? undefined : onReplyTo, onForward: junk ? undefined : onForward }
  const toggle = (m: EmailMessageData) => () => setShut((s) => ({ ...s, [m.id]: !isShut(m) }))

  const done: MailHint[] = junk?.inSpam ? [] : waits ? [['H', 'Wait longer'], ['E', 'Stop waiting']] : [['E', 'Done'], ...(frame.onSnooze ? [['H', 'Snooze'] as const] : [])]
  const hints: readonly MailHint[] = frame.snoozing ? SNOOZE_HINTS : next
    ? [['↵', `Next in ${frame.from}`], ['Z', 'Undo'], ['Esc', 'Back to the list']]
    : composer && !unanswered
      ? [['mod+↵', sendWords], [';', 'Snippets'], ...(frame.followUpDays !== undefined ? [['mod+⇧H', 'If no answer'] as const] : []), ['Esc', 'Close, keep the draft']]
      : canUnsubscribe
        ? [['⇧U', 'Unsubscribe'], ['E', 'Done'], ['J K', 'Next and previous'], ['mod+K', 'Everything else']]
      : [
          ...(composer ? [['mod+↵', sendWords] as const] : draft ? [['↵', 'Review the reply'] as const] : onWriteFollowUp ? [['↵', 'Write the follow-up'] as const] : []),
          ...(!unanswered && onReply ? [['R', draft ? 'Write your own' : 'Reply'] as const] : []),
          ...done,
          ['J K', 'Next and previous'],
        ]

  return (
    <div className="mo ph-no-capture" data-mail-open="" data-writing={composer && !unanswered ? '' : undefined}>
      <div className="mo-bar" data-mail-bar="">
        <button type="button" className="mo-back" aria-label={`Back to ${frame.from}`} title="Back (Esc)" onClick={onBack}>
          <ArrowLeft aria-hidden />
          <span>{frame.from}</span>
        </button>
        {frame.at && <span className="ml-quiet mo-at">{frame.at.n} of {frame.at.of}</span>}
        <div className="mo-tools">
          <Tool label={starred ? 'Unstar' : 'Star'} on={starred} onClick={onStar} rare><Star aria-hidden /></Tool>
          {/* One in Spam is neither done nor put off. */}
          {!junk?.inSpam && <Tool label="Archive" hint={waits ? undefined : 'E'} name="Done" onClick={onDone}><Archive aria-hidden /></Tool>}
          {!junk?.inSpam && frame.onSnooze && <Tool label="Snooze" hint="H" open={!!frame.snoozing} onClick={frame.onSnooze}><Clock aria-hidden /></Tool>}
          <Tool label="Delete" onClick={onDelete} rare><Trash2 aria-hidden /></Tool>
          {onTask && <Tool label="Make a task" hint="T" onClick={onTask} rare><CircleCheck aria-hidden /></Tool>}
          <Tool label="Share to chat" onClick={onShare} rare><Send aria-hidden /></Tool>
          <Tool label="Copy link" onClick={onCopyLink} rare><Link2 aria-hidden /></Tool>
          <Popover>
            <PopoverTrigger asChild>
              <button type="button" className="ml-icon" aria-label="More" title="More" data-thread-more="">
                <MoreHorizontal aria-hidden />
              </button>
            </PopoverTrigger>
            <PopoverContent align="end" className="mo-menu">{menu}</PopoverContent>
          </Popover>
        </div>
      </div>

      <div ref={scroller} tabIndex={-1} className="mo-scroll">
        <article className="mo-column">
          <h1 className="mo-title">{subject || 'No subject'}</h1>
          {tags}
          {junk && last && <Junk key={threadId} message={last} {...junk} />}
          {long && !answering && !unanswered && summary !== null && (
            <dl className="mo-sum" data-mail-summary="">
              <div className="mo-sum-head"><AgentOrb state={summary ? 'resting' : 'working'} size={18} />{messages.length} emails since {longDay(messages[0].date)}</div>
              {summary ? (
                <>
                  {summary.settled && <><dt>Settled</dt><dd>{summary.settled}</dd></>}
                  {summary.open && <><dt>Still open</dt><dd>{summary.open}</dd></>}
                </>
              ) : (
                <><dt>Settled</dt><dd><span aria-hidden className="ml-wait" /></dd><dt>Still open</dt><dd><span aria-hidden className="ml-wait" /></dd></>
              )}
            </dl>
          )}
          <div className="mo-mails">
            {folded ? (
              <button type="button" className="mo-line" data-earlier="" onClick={() => setUnfolded(true)}>
                <span className="mo-line-who">{earlier.length} earlier emails</span>
                <span className="mo-line-words">{answering && summary?.settled ? `Settled: ${summary.settled}` : peopleIn(earlier, own)}</span>
                <span className="mo-line-when">{dayRange(earlier[0].date, earlier[earlier.length - 1].date)}</span>
              </button>
            ) : (
              earlier.map((m) => <Mail key={m.id} message={m} shut={isShut(m)} onToggle={toggle(m)} {...wide} />)
            )}
            {last && <Mail message={last} shut={isShut(last)} onToggle={messages.length > 1 || composer ? toggle(last) : undefined} {...wide} />}
          </div>

          {heldDraft}
          {composer}
          {!composer && draft && (
            <button type="button" className="mo-card mo-ready" onClick={draft.onReview} data-review-reply="">
              <Pencil aria-hidden />
              <span className="min-w-0 flex-1">
                <b>{draft.label}</b>
                <span className="mo-ready-words">{draft.first}</span>
              </span>
              <span className="ml-btn ml-btn-main" aria-hidden>
                Review <kbd className="ml-k">↵</kbd>
              </span>
            </button>
          )}
          {after}
          {task && !composer && !draft && !heldDraft && !sent && !junk && !unanswered && (
            <div className="mo-card mo-ready" data-mail-task="">
              <CircleCheck aria-hidden />
              <span className="min-w-0 flex-1">
                <b>“{task.title}” is on your to-do list</b>
                {task.due !== 'To do' && <span className="mo-ready-words">Due {task.due.replace(/^By /, '')}</span>}
              </span>
              <button type="button" className="ml-btn" onClick={task.open}>Open the to-do</button>
            </div>
          )}
          {!composer && !draft && !heldDraft && !sent && !junk && (
            <div className="mo-foot mo-foot-bare">
              {onWriteFollowUp ? (
                <button type="button" className="ml-btn ml-btn-main" disabled={writing} onClick={onWriteFollowUp}>
                  <Pencil aria-hidden />{writing ? 'Writing…' : 'Write the follow-up'} <kbd aria-hidden className="ml-k">↵</kbd>
                </button>
              ) : (
                <>
                  {onReply && !canUnsubscribe && <button type="button" className="ml-btn" onClick={onReply}><Reply aria-hidden />Reply</button>}
                  {onReplyAll && <button type="button" className="ml-btn" onClick={onReplyAll}><ReplyAll aria-hidden />Reply all</button>}
                </>
              )}
              {waitWords}
            </div>
          )}
          {foot}
        </article>
      </div>

      <Person
        threadId={threadId}
        accountId={accountId}
        messages={messages}
        own={own}
        frame={frame}
        labels={labels}
        reply={sent ? 'Sent' : draft || composer ? (draft?.steps ? `Written, with ${draft.steps} ${draft.steps === 1 ? 'step' : 'steps'}` : draft ? 'Written' : 'Being written') : null}
      />

      {dock && (
        <div className="mo-dock">
          {!draft && waitWords && <div className="mo-dock-words">{waitWords}</div>}
          <button type="button" className="ml-btn ml-btn-main" disabled={writing} onClick={dock.act}>{dock.label}</button>
          {!sent && !junk?.inSpam && !waits && (
            <>
              {frame.onSnooze && <button type="button" className="ml-btn mo-dock-icon" aria-label="Snooze this email" onClick={frame.onSnooze}><Clock aria-hidden /></button>}
              <button type="button" className="ml-btn mo-dock-icon" aria-label="Done with this email" onClick={onDone}><Check aria-hidden /></button>
            </>
          )}
        </div>
      )}
      <MailHints hints={hints} />
    </div>
  )
}

/** One of the bar's buttons. `rare`: on a phone it is behind "…". */
function Tool({ label, name = label, hint, on, open, rare, onClick, children }: { label: string; name?: string; hint?: string; on?: boolean; open?: boolean; rare?: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button type="button" className="ml-icon" aria-label={name} aria-pressed={on} aria-expanded={open} data-mail-snooze={open === undefined ? undefined : ''} data-rare={rare ? '' : undefined} title={hint ? `${label} (${hint})` : label} onClick={onClick}>
      {children}
    </button>
  )
}

/** Beside Send follow-up: wait longer, or not at all. */
export function WaitWords({ days, onWait, onStop }: { days: number; onWait: (days: number) => void; onStop: () => void }) {
  return (
    <>
      <button type="button" className="ml-btn ml-btn-quiet ml-btn-small" onClick={() => onWait(days)}>
        Wait {days === 1 ? 'one more day' : `${days} more days`} <kbd aria-hidden className="ml-k">H</kbd>
      </button>
      <button type="button" className="ml-btn ml-btn-quiet ml-btn-small" onClick={onStop}>
        Stop waiting <kbd aria-hidden className="ml-k">E</kbd>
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
      <div className="mo-junk-why">
        <ShieldAlert aria-hidden />
        <p><strong>{lead}</strong>{why}</p>
      </div>
      <div className="mo-junk-do">
        <button type="button" className="ml-btn" disabled={busy} onClick={() => { setBusy(true); void onNot().finally(() => setBusy(false)) }}>Not junk</button>
        <button type="button" className="ml-btn ml-btn-quiet" onClick={onDelete}>Delete now</button>
      </div>
      <p className="ml-quiet">“Not junk” puts it back and trusts this sender next time.</p>
    </div>
  )
}

function Mail({ message: m, own, shut, onToggle, hrefs, plain, onReplyTo, onForward }: { plain: boolean; message: EmailMessageData; own: ReadonlySet<string>; shut: boolean; onToggle?: () => void; hrefs: OpenEmailProps['hrefs']; onReplyTo?: (m: EmailMessageData) => void; onForward?: (m: EmailMessageData) => void }) {
  const mine = own.has(m.from.email?.trim().toLowerCase() ?? '')
  const name = m.from.name || m.from.email
  const who = mine ? 'You' : name
  if (shut) {
    return (
      <button type="button" className="mo-line" data-email-message-id={m.id} aria-expanded={false} onClick={onToggle}>
        <span aria-hidden className="ml-av ml-av-small">{initials(name)}</span>
        <span className="mo-line-who">{who}</span>
        <span className="mo-line-words">{messageSnippet(m)}</span>
        <span className="mo-line-when">{laneTime(m.date)}</span>
      </button>
    )
  }
  const to = recipientsLabel(m.to, m.cc, own)
  return (
    <section className="mo-mail" data-email-message-id={m.id}>
      <header>
        <span aria-hidden className="ml-av">{initials(name)}</span>
        <div className="mo-from">
          <p>
            {onToggle ? <button type="button" className="mo-from-name" title={m.from.email} aria-expanded onClick={onToggle}>{who}</button> : <b title={m.from.email}>{who}</b>}
            {!mine && m.from.name && <span className="ml-quiet">{m.from.email}</span>}
          </p>
          {to && <p className="ml-quiet" title={[...m.to, ...m.cc].map((r) => r.email).join(', ')}>to {to}</p>}
        </div>
        {onReplyTo && <button type="button" className="ml-icon" aria-label={`Reply to ${mine ? 'your email' : name}`} title="Reply" onClick={() => onReplyTo(m)}><Reply aria-hidden /></button>}
        {onForward && <button type="button" className="ml-icon" aria-label={`Forward ${mine ? 'your email' : `the email from ${name}`}`} title="Forward" onClick={() => onForward(m)}><Forward aria-hidden /></button>}
        <time className="ml-time" title={fullDate(m.date)}>{laneTime(m.date)}</time>
      </header>
      <div className="mo-words">
        {plain ? <p className="mo-plain">{plainWords(m)}</p> : <MessageBody message={m} ownAddresses={own} {...hrefs(m)} />}
      </div>
    </section>
  )
}

const longDay = (iso: string) => new Date(iso).toLocaleDateString('en-US', { month: 'long', day: 'numeric' })
const shortDay = (iso: string) => new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })

/** The other side of the thread, and what the workspace has on them. */
export function useMailPerson(threadId: string, accountId: string | null, messages: readonly EmailMessageData[], own: ReadonlySet<string>) {
  const [held, setHeld] = useState<{ thread: string; person: MailPerson } | null>(null)
  useEffect(() => {
    let here = true
    void getJsonOnce<MailPerson>(`/api/account/email/threads/${encodeURIComponent(threadId)}/person${accountId ? `?account=${encodeURIComponent(accountId)}` : ''}`)
      .then((p) => here && p && 'contact' in p && setHeld({ thread: threadId, person: p }))
      .catch(() => {})
    return () => {
      here = false
    }
  }, [threadId, accountId])
  const person = held?.thread === threadId ? held.person : null
  const mine = (e: string | null | undefined) => own.has(e?.trim().toLowerCase() ?? '')
  const theirs = [...messages].reverse().find((m) => !mine(m.from.email))?.from
  const other = theirs ?? messages[messages.length - 1]?.to.find((r) => !mine(r.email))
  const contact = person?.contact ?? null
  const name = contact?.name || other?.name || other?.email || null
  const usually = usuallyAnswers(messages.map((m) => ({ date: m.date, mine: mine(m.from.email) })))
  const { last_call: call, deal, task } = person ?? {}
  const openContact = contact ? () => void openEntity({ type: 'contact', id: contact.id, label: contact.name }) : null
  return {
    name,
    first: name?.split(/[\s@]/)[0] ?? '',
    email: other?.email ?? null,
    role: [contact?.title, contact?.company?.name].filter(Boolean).join(', '),
    openContact,
    usually,
    call: call ? { title: call.title || 'Call', day: shortDay(call.at), words: `${longDay(call.at)}${call.minutes ? `, ${call.minutes} ${call.minutes === 1 ? 'minute' : 'minutes'}` : ''}`, open: () => void openEntity({ type: 'capture', id: call.id, label: call.title }) } : null,
    deal: deal ? { words: [deal.name, formatDealValue(deal.value, deal.currency)].filter(Boolean).join(', '), open: () => void openEntity({ type: 'data_row', id: deal.id, label: deal.name }) } : null,
    task: task ? { title: task.title, due: task.due ? `By ${shortDay(task.due)}` : 'To do', open: () => void openEntity({ type: 'action', id: task.id, label: task.title }) } : null,
  }
}

/** Beside a follow-up: who it goes to. */
export function PersonBeside({ threadId, accountId, messages, own }: { threadId: string; accountId: string | null; messages: readonly EmailMessageData[]; own: ReadonlySet<string> }) {
  const p = useMailPerson(threadId, accountId, messages, own)
  if (!p.name) return null
  return (
    <aside className="mo-beside mo-who" aria-label="Who this is with">
      <div className="mo-who-head">
        <span aria-hidden className="ml-av">{initials(p.name)}</span>
        <div>
          <b>{p.name}</b>
          <p className="ml-quiet">{p.role || (p.name !== p.email && p.email)}</p>
        </div>
      </div>
      <dl>
        {p.usually && <Fact label="Usually answers">{p.usually}</Fact>}
        {p.call && <Fact label="Last call" open={p.call.open}>{p.call.day}</Fact>}
        {p.deal && <Fact label="Open deal" open={p.deal.open}>{p.deal.words}</Fact>}
        {p.task && <Fact label={`You owe ${p.first}`} open={p.task.open}>{p.task.title}</Fact>}
      </dl>
      {p.openContact && <button type="button" className="ml-btn ml-btn-quiet ml-btn-small" onClick={p.openContact}>Open contact</button>}
    </aside>
  )
}

function Fact({ label, open, children }: { label: string; open?: () => void; children: ReactNode }) {
  return (
    <div>
      <dt>{label}</dt>
      <dd>{open ? <button type="button" onClick={open}>{children}</button> : children}</dd>
    </div>
  )
}

/** In the app's Properties: who the email is with, where it stands, and what else there is. */
function Person({ threadId, accountId, messages, own, frame, labels, reply }: { threadId: string; accountId: string | null; messages: readonly EmailMessageData[]; own: ReadonlySet<string>; frame: OpenEmailFrame; labels: readonly string[]; reply: string | null }) {
  const p = useMailPerson(threadId, accountId, messages, own)
  if (!p.name) return null
  const { call, task, deal } = p
  return (
    <WindowProperties title={p.name} fallbackVisible={false}>
      <div className="mo-props ph-no-capture" data-mail-person="">
        <div className="mo-who-head">
          <span aria-hidden className="ml-av mo-av-large">{initials(p.name)}</span>
          <div>
            <b>{p.name}</b>
            {p.role && <p className="ml-quiet">{p.role}</p>}
          </div>
          {p.openContact && <button type="button" className="ml-btn ml-btn-small" onClick={p.openContact}>Open contact</button>}
        </div>
        <Facts title={`About ${p.first}`}>
          {p.email && <Fact label="Email">{p.email}</Fact>}
          {p.usually && <Fact label="Usually answers">{p.usually}</Fact>}
          {call && <Fact label="Last call" open={call.open}>{call.words}</Fact>}
          {deal && <Fact label="Open deal" open={deal.open}>{deal.words}</Fact>}
        </Facts>
        <Facts title="This email">
          {frame.lane && <Fact label="Lane">{frame.lane}</Fact>}
          {labels.length > 0 && <Fact label="Labels">{labels.join(', ')}</Fact>}
          {reply && <Fact label="Reply">{reply}</Fact>}
          {frame.back && !frame.back.now && <Fact label={frame.back.kind === 'follow_up' ? 'If no answer' : 'Snoozed'}>Back {returnDay(frame.back.until)}</Fact>}
        </Facts>
        {(call || task || !!frame.others?.length) && (
          <Section title="Together">
            <ul>
              {call && <Item icon={AudioLines} color="var(--section-captures, #d9674a)" title={call.title} when={call.day} open={call.open} />}
              {task && <Item icon={CircleCheck} color="var(--section-actions, #2f9e5b)" title={task.title} when={task.due} open={task.open} />}
              {frame.others?.map((o) => <Item key={o.id} icon={MailIcon} color="var(--section-mail, #2563eb)" title={o.subject} when={o.at ? shortDay(o.at) : ''} open={o.open} />)}
            </ul>
          </Section>
        )}
      </div>
    </WindowProperties>
  )
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  const [open, setOpen] = useState(true)
  return (
    <section>
      <button type="button" className="mo-props-title" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
        {title}
        <ChevronDown aria-hidden />
      </button>
      {open && children}
    </section>
  )
}

const Facts = ({ title, children }: { title: string; children: ReactNode }) => (
  <Section title={title}>
    <dl>{children}</dl>
  </Section>
)

function Item({ icon: Icon, color, title, when, open }: { icon: ComponentType<{ style?: { color: string } }>; color: string; title: string; when: string; open: () => void }) {
  return (
    <li>
      <button type="button" onClick={open}>
        <Icon style={{ color }} />
        <span>{title}</span>
        <time className="ml-quiet">{when}</time>
      </button>
    </li>
  )
}

export const OPEN_ICONS = { reply: Reply, replyAll: ReplyAll, forward: Forward, star: Star, trash: Trash2, unsubscribe: BellOff, task: CircleCheck, share: Send, link: Link2, tags: Tag, snooze: Clock, move: FolderInput, unread: MailIcon, archive: Archive }

/** A line of the "…" menu. */
export function OpenMenuItem({ icon: Icon, label, hint, onClick }: { icon: ComponentType<{ className?: string }>; label: string; hint?: string; onClick: () => void }) {
  return (
    <PopoverClose asChild>
      <button type="button" onClick={onClick} className="mo-menu-item">
        <Icon aria-hidden />
        <span className="min-w-0 flex-1">{label}</span>
        {hint && <kbd className="ml-k">{hint}</kbd>}
      </button>
    </PopoverClose>
  )
}

/** The tags, beside the "…" menu: a tick on each it has. */
export function OpenMenuTags({ picker, onMore }: { picker: ReactNode; /** The email's own row of tags and agents. */ onMore?: () => void }) {
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button type="button" className="mo-menu-item" data-open-tags="">
          <Tag aria-hidden />
          <span className="min-w-0 flex-1">Tags</span>
          <ChevronRight aria-hidden />
        </button>
      </PopoverTrigger>
      <PopoverContent side="left" align="start" sideOffset={12} className="mo-menu mo-menu-tags">
        {picker}
        {onMore && (
          <>
            <hr className="mo-menu-line" />
            <button type="button" className="mo-menu-item" onClick={onMore}>
              <span className="min-w-0 flex-1">Show tags and agents</span>
            </button>
          </>
        )}
      </PopoverContent>
    </Popover>
  )
}
