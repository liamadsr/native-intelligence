'use client'

/**
 * A customer's bookings from the business's own website, on their page. The
 * website emails them about each change, and the page says it did only when
 * the website has said so. Nothing here writes to them without a press.
 * Renders nothing for someone who never booked there.
 */
import * as React from 'react'
import { CalendarCheck, CalendarDays, CircleCheck, CircleX, Clock, Loader2, Mail, Phone, Send, TriangleAlert } from 'lucide-react'
import { AgentOrb } from '@/components/agent-orb/agent-orb'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { Failed, TOUCH, cap, plural, telHref } from '@/components/calls/parts'
import { TimesPicker } from '@/components/calls/times-picker'
import { useEntityListSync } from '@/hooks/use-entity-sync'
import { openHomeThread } from '@/lib/chat/home-thread-client'
import { prettyPhone } from '@/lib/customer-calls/types'
import { openEntity } from '@/lib/entities/actions'
import { clockWords, money, whenWords, windowWords, type ClashView, type ContactWebsiteBooking } from '@/lib/website-booking/types'
import { cn } from '@/lib/utils'
import { ask, type Answer } from './api'
import { arrivalFor, endArrival } from './arrival'
import { act, loadTimes, saveMove, type BookingAction } from './booking-actions'
import { useEmailFromHere } from './email-from-here'
import { SureDialog } from './website-dialogs'
import { emailedOffAt, firstName, heldWords, isEmailed, lastMove, lineTime, orderWords, spanWords, splitBookings, thingOf } from './words'

const CARD = 'space-y-3 rounded-xl border border-border bg-muted/30 p-4'
const CHIP = 'inline-flex shrink-0 items-center gap-1.5 rounded-full border border-border/60 bg-muted/40 px-2 py-0.5 text-[11px] font-normal text-muted-foreground whitespace-nowrap'
const TITLE = 'min-w-0 flex-1 text-sm font-medium max-sm:basis-[calc(100%-2rem)]'
const LINES_SHOWN = 6

/** What the page has in front, so nothing beside it says the same: two people at one time to settle, or a booking. */
export type WebsiteFront = 'clash' | 'booked' | null

type Props = { contactId: string; /** A booking or the lead's turn changed with it. */ onChanged?: () => void; onFront?: (front: WebsiteFront) => void }

/** Mount this one with `key={contactId}`. */
export function ContactWebsiteBookings({ contactId, onChanged, onFront }: Props) {
  const [bookings, setBookings] = React.useState<ContactWebsiteBooking[]>([])
  const [said, setSaid] = React.useState('')
  const [now] = React.useState(() => Date.now())
  const [came] = React.useState(() => arrivalFor(contactId))
  const read = React.useRef(0)
  const root = React.useRef<HTMLDivElement>(null)

  const reload = React.useCallback(async () => {
    const mine = ++read.current
    const out = await ask<{ bookings?: ContactWebsiteBooking[] }>(`website-bookings?contact_id=${contactId}`)
    // On a failed read, what is on the page stays; the next change reads again.
    if (mine === read.current && out.ok) setBookings(out.data.bookings ?? [])
  }, [contactId])
  React.useEffect(() => {
    void reload()
    // Whatever is still being read is of no use any more.
    const reads = read
    return () => void reads.current++
  }, [reload])
  useEntityListSync(['contact'], () => void reload(), { debounceMs: 800, match: (d) => d.id === contactId })

  const { shown, earlier } = splitBookings(bookings, now, came?.bookingId ?? null)
  // Someone who can't answer it here can still answer the lead.
  const front: WebsiteFront = shown.some((b) => b.clash && !b.clash.sent_at && b.can_edit) ? 'clash' : shown.some((b) => b.state === 'booked') ? 'booked' : null
  const onFrontRef = React.useRef(onFront)
  React.useEffect(() => {
    onFrontRef.current = onFront
  })
  React.useEffect(() => {
    onFrontRef.current?.(front)
  }, [front])
  React.useEffect(() => () => onFrontRef.current?.(null), [])

  // From an email: its card, in view, once it is drawn.
  const arrived = came?.bookingId ? bookings.some((b) => b.id === came.bookingId) : false
  React.useEffect(() => {
    if (!arrived || !came?.bookingId) return
    endArrival()
    const card = root.current?.querySelector<HTMLElement>(`[data-website-booking="${came.bookingId}"]`)
    card?.scrollIntoView({ block: 'center' })
    if (!came.move) card?.focus({ preventScroll: true })
  }, [arrived, came])

  if (!bookings.length) return null
  const changed = (booking: ContactWebsiteBooking | null, words?: string) => {
    // A read still on its way is older than this.
    read.current++
    if (booking) setBookings((all) => all.map((b) => (b.id === booking.id ? booking : b)))
    else void reload()
    if (words) setSaid(words)
    onChanged?.()
    // The button that was pressed may be gone with the change: the keyboard stays at the card.
    if (booking) {
      setTimeout(() => {
        if (document.activeElement === document.body) root.current?.querySelector<HTMLElement>(`[data-website-booking="${booking.id}"]`)?.focus({ preventScroll: true })
      }, 50)
    }
  }
  const card = (b: ContactWebsiteBooking) => <Booking key={b.id} b={b} now={now} moving={came?.move === true && came.bookingId === b.id} onChanged={changed} />
  return (
    <div ref={root} data-website-bookings="" className="space-y-5">
      <p role="status" className="sr-only">
        {said}
      </p>
      {shown.map(card)}
      {earlier.length > 0 && (
        <details>
          <summary className="flex cursor-pointer items-center rounded-sm text-sm text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring max-md:min-h-11">
            {earlier.length === 1 ? '1 earlier booking from your website' : `${earlier.length} earlier bookings from your website`}
          </summary>
          <div className="mt-4 space-y-5">{earlier.map(card)}</div>
        </details>
      )}
    </div>
  )
}

type Changed = (booking: ContactWebsiteBooking | null, words?: string) => void
type CardProps = { b: ContactWebsiteBooking; now: number; who: string; thing: string; onChanged: Changed; onAsk: (what: 'move' | 'off') => void }

/** One booking: its card for the state it is in, the order, and what happened. */
function Booking({ b, now, moving, onChanged }: { b: ContactWebsiteBooking; now: number; moving: boolean; onChanged: Changed }) {
  const past = Date.parse(b.end) < now
  const canMove = b.can_edit && (b.state === 'clash' || (b.state === 'booked' && !past))
  const [asking, setAsking] = React.useState<'move' | 'off' | null>(moving && canMove ? 'move' : null)
  const who = firstName(b.detail.name)
  const thing = thingOf(b.kind)
  const load = React.useCallback(() => loadTimes(b.id), [b.id])
  const root = React.useRef<HTMLDivElement>(null)
  const close = () => {
    setAsking(null)
    // Opened from an email, there is no button to go back to: the card has the keyboard.
    setTimeout(() => {
      if (document.activeElement === document.body) root.current?.focus({ preventScroll: true })
    }, 50)
  }
  const props: CardProps = { b, now, who, thing, onChanged, onAsk: setAsking }
  const State = b.state === 'clash' && b.clash ? ClashCards : b.state === 'waiting' ? WaitingCard : b.state === 'cancelled' ? OffCard : BookedCard
  return (
    <div ref={root} data-website-booking={b.id} data-state={b.state} role="group" tabIndex={-1} aria-label={`${cap(b.kind)} from your website`} className="scroll-m-6 space-y-5 rounded-xl outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-4 focus-visible:ring-offset-background">
      <State {...props} />
      {b.state !== 'cancelled' && b.state !== 'waiting' && <TheOrder b={b} />}
      <WhatHappened b={b} now={now} />
      {asking === 'move' && (
        <TimesPicker
          title={`Move ${who}’s ${thing}`}
          line="These are the open times your website shows too."
          next={`Your website emails ${who}.`}
          none="Nothing is open in the days you take bookings. Change them in Settings, Calls."
          booked={b.state === 'booked' ? b.start : null}
          button={(to) => (to ? `Move to ${to}` : 'Move it')}
          load={load}
          save={(start) =>
            saveMove(b.id, start, (booking) => onChanged(booking, booking ? `Moved to ${whenWords(booking.start, booking.time_zone, true)}` : 'Moved'))
          }
          onClose={close}
          onDone={() => setAsking(null)}
        />
      )}
      {asking === 'off' && (
        <SureDialog
          title={`Call off ${who}’s ${thing}?`}
          lines={[...(b.state === 'booked' ? [`${whenWords(b.start, b.time_zone)} opens up again, here and on your website.`] : []), `Your website emails ${who} as soon as you press it.`]}
          keep="Keep it"
          act="Call it off"
          onAct={async () => {
            const out = await act(b.id, { action: 'call_off' })
            if (!out.ok) return out.error
            setAsking(null)
            onChanged(out.data.booking, 'Called off')
            return true
          }}
          onClose={close}
        />
      )}
    </div>
  )
}

function Chip({ dot, children }: { dot: 'good' | 'warn' | 'off'; children: React.ReactNode }) {
  return (
    <span className={CHIP}>
      <span aria-hidden className={cn('size-1.5 rounded-full', dot === 'good' ? 'bg-green-500' : dot === 'warn' ? 'bg-amber-500' : 'bg-muted-foreground/50')} />
      {children}
    </span>
  )
}

function Card({ icon, title, chip, children, name }: { icon?: React.ReactNode; title: string; chip: React.ReactNode; children: React.ReactNode; name: string }) {
  return (
    <section aria-label={name} className={CARD}>
      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1.5">
        {icon}
        <h2 className={TITLE}>{title}</h2>
        {chip}
      </div>
      {children}
    </section>
  )
}

function Facts({ b, order = false }: { b: ContactWebsiteBooking; order?: boolean }) {
  const d = b.detail
  const what = order ? orderWords(d) : null
  const rows: Array<[string, string]> = []
  if (what) rows.push(['What', what])
  if (!order && d.address) rows.push(['Where', d.address])
  if (!order && d.phone) rows.push(['Phone', `${prettyPhone(d.phone)}, ${d.phone_checked ? 'checked by text' : 'not checked'}`])
  if (!order && d.note) rows.push(['Note', d.note])
  if (!rows.length) return null
  return (
    <dl className="ph-no-capture grid grid-cols-[84px_minmax(0,1fr)] gap-x-3 gap-y-1.5 text-sm max-sm:grid-cols-[56px_minmax(0,1fr)]">
      {rows.map(([label, words]) => (
        <React.Fragment key={label}>
          <dt className="text-muted-foreground">{label}</dt>
          <dd className="break-words">{words}</dd>
        </React.Fragment>
      ))}
    </dl>
  )
}

const Quiet = ({ children }: { children: React.ReactNode }) => <p className="text-sm text-muted-foreground">{children}</p>

const NEWS = { moved: 'the new time', booked: 'the booking', cancelled: 'that it’s cancelled' } as const

/** The website hasn't emailed them the last change yet: wait for it, or write to them from here. */
function useUnheard({ b, who, onChanged }: Pick<CardProps, 'b' | 'who' | 'onChanged'>) {
  const [wait, setWait] = React.useState(false)
  const email = useEmailFromHere((booking) => onChanged(booking))
  const mail = (how: 'instead' | 'again' | 'new') => void email.start({ bookingId: b.id, name: b.detail.name, email: b.detail.email, how })
  const asks = !!b.unheard?.failing && b.can_edit && !wait
  const line = b.unheard ? (
    <Quiet>{b.unheard.failing ? 'The email goes out when your website is back.' : `Your website will email ${who} ${NEWS[b.unheard.what]}.`}</Quiet>
  ) : b.can_edit && email.unsent(b.id) ? (
    <div className="flex flex-wrap items-center gap-2 text-sm">
      <p>Your email to {who} isn’t sent yet.</p>
      <Button size="sm" variant="secondary" className={TOUCH} disabled={!!email.busy} onClick={() => mail('again')}>
        Open it
      </Button>
    </div>
  ) : null
  const buttons = asks ? (
    <>
      <Button size="sm" variant="secondary" className={TOUCH} disabled={!!email.busy} onClick={() => mail('instead')}>
        {email.busy && <Loader2 className="animate-spin motion-reduce:animate-none" />}
        Email {who} from here
      </Button>
      <Button size="sm" variant="ghost" className={TOUCH} onClick={() => setWait(true)}>
        Wait for the website
      </Button>
    </>
  ) : null
  return { line, buttons, failed: email.failed, node: email.node, mail, busy: !!email.busy }
}

function BookedCard({ b, now, who, onAsk, onChanged }: CardProps) {
  const zone = b.time_zone
  const unheard = useUnheard({ b, who, onChanged })
  const move = b.moved ? lastMove(b.events) : null
  const past = Date.parse(b.end) < now
  const chip = b.unheard ? (
    <Chip dot="warn">{who} doesn’t know yet</Chip>
  ) : (
    <Chip dot="good">{move ? (move.by === 'customer' ? `Moved by ${who}` : 'Moved') : b.came_by === 'assistant' ? 'Booked by an assistant on your website' : 'Booked on your website'}</Chip>
  )
  const line =
    move?.by === 'customer'
      ? `${who} moved it${move.from ? ` from ${move.from}` : ''}. Nothing for you to do.`
      : move
        ? move.from && !b.unheard && `${move.from} is open again, here and on your website.`
        : !past && !b.unheard && `Nothing for you to do. ${who} can move or cancel it from the email.`
  const actions = b.can_edit && !past
  return (
    <Card name={cap(b.kind)} icon={<CircleCheck aria-hidden className={cn('size-[18px] shrink-0', b.unheard ? 'text-muted-foreground' : 'text-green-600 dark:text-green-400')} />} title={windowWords(b.start, b.end, zone)} chip={chip}>
      <Facts b={b} />
      {line && <Quiet>{line}</Quiet>}
      {unheard.line}
      <Failed>{unheard.failed}</Failed>
      {(unheard.buttons || actions || b.on_calendar) && (
        <div className="flex flex-wrap items-center gap-2">
          {unheard.buttons ??
            (actions && (
              <>
                <Button size="sm" variant="secondary" className={TOUCH} onClick={() => onAsk('move')}>
                  Move it
                </Button>
                <Button size="sm" variant="ghost" className={TOUCH} onClick={() => onAsk('off')}>
                  Call it off
                </Button>
              </>
            ))}
          {b.on_calendar && (
            <span className="ml-auto flex items-center gap-1.5 text-xs text-muted-foreground">
              <CalendarCheck aria-hidden className="size-3.5" />
              On your calendar
            </span>
          )}
        </div>
      )}
      {unheard.node}
    </Card>
  )
}

function OffCard({ b, now, who, onChanged }: CardProps) {
  const unheard = useUnheard({ b, who, onChanged })
  const emailed = b.cancelled_by === 'owner' && !b.unheard ? emailedOffAt(b.events) : null
  const chip = b.unheard ? (
    <Chip dot="warn">{who} doesn’t know yet</Chip>
  ) : (
    <Chip dot="off">{b.cancelled_by === 'customer' ? `Cancelled by ${who}` : b.cancelled_by === 'owner' ? 'Called off by you' : 'Cancelled'}</Chip>
  )
  return (
    <Card name={cap(b.kind)} icon={<CircleX aria-hidden className="size-[18px] shrink-0 text-muted-foreground" />} title={`Was ${spanWords(b.start, b.end, b.time_zone)}`} chip={chip}>
      <Facts b={b} order />
      {emailed ? (
        <Quiet>
          Your website emailed {who} {emailedAt(emailed, now, b.time_zone)}.
        </Quiet>
      ) : (
        !b.unheard && b.cancelled_by === 'customer' && Date.parse(b.start) > now && <Quiet>That hour is open again, here and on your website.</Quiet>
      )}
      {unheard.line}
      <Failed>{unheard.failed}</Failed>
      {unheard.buttons ? (
        <div className="flex flex-wrap items-center gap-2">{unheard.buttons}</div>
      ) : (
        b.can_edit &&
        b.cancelled_by === 'customer' &&
        b.detail.email && (
          <Button size="sm" variant="secondary" className={TOUCH} disabled={unheard.busy} onClick={() => unheard.mail('new')}>
            Email {who}
          </Button>
        )
      )}
      {unheard.node}
    </Card>
  )
}

/** "at 9:20 AM", "yesterday", "on Dec 29". */
const emailedAt = (iso: string, now: number, zone: string) => {
  const at = lineTime(iso, now, zone)
  return at === 'Yesterday' ? 'yesterday' : /\d [AP]M$/.test(at) ? `at ${at}` : `on ${at}`
}

/** It waits for the owner's yes, which is asked for in their agent's chat: this points there, and asks nothing itself. */
function WaitingCard({ b, now, who }: CardProps) {
  return (
    <Card name="Waiting for your yes" icon={<AgentOrb state="resting" />} title={`Book ${who} for ${whenWords(b.start, b.time_zone)}?`} chip={b.held_until && <Chip dot="warn">Held {heldWords(b.held_until, now, b.time_zone)}</Chip>}>
      <Facts b={b} order />
      <Facts b={b} />
      <Quiet>{who} knows the time isn’t confirmed yet. {b.can_edit ? 'Your agent asked you about it in your chat.' : 'The owner is asked about it in their chat.'}</Quiet>
      {b.can_edit && (
        <Button size="sm" className={TOUCH} onClick={() => openHomeThread()}>
          Answer in your chat
        </Button>
      )}
    </Card>
  )
}

function clashStory(b: ContactWebsiteBooking, c: ClashView): string {
  const at = clockWords(c.taken_at, b.time_zone)
  const start = `Your website couldn’t reach your calendar at ${at}, so it took ${whenWords(b.start, b.time_zone)} from its last list.`
  if (!c.with) return `${start} Something else on your calendar has that hour.`
  const how = { phone: ' by phone', website: ' on your website', other: '' }[c.with.by]
  return `${start} ${c.with.name} had that hour${c.with.booked_at ? `, booked${how} at ${clockWords(c.with.booked_at, b.time_zone)}` : how && `, booked${how}`}.`
}

/** Two people, one hour: the written offer, and every other way out of it. */
function ClashCards({ b, now, who, thing, onChanged, onAsk }: CardProps) {
  const c = b.clash!
  const zone = b.time_zone
  const [text, setText] = React.useState(c.text)
  const [editing, setEditing] = React.useState(false)
  const [busy, setBusy] = React.useState<BookingAction['action'] | null>(null)
  const [failed, setFailed] = React.useState<string | null>(null)
  const other = c.with
  const title = c.sent_at ? `Waiting for ${who}’s answer` : c.offer ? `Offer ${who} ${whenWords(c.offer, zone)}?` : other ? `${who} and ${firstName(other.name)} have the same time` : `${who}’s time is taken`

  const run = async (action: BookingAction, words: string) => {
    if (busy) return
    setBusy(action.action)
    setFailed(null)
    const out: Answer<{ booking: ContactWebsiteBooking | null }> = await act(b.id, action)
    setBusy(null)
    if (!out.ok) return setFailed(out.error)
    setEditing(false)
    onChanged(out.data.booking, words)
  }
  const both = b.can_edit && (
    <Button size="sm" variant="ghost" className={TOUCH} disabled={!!busy} onClick={() => void run({ action: 'take_both' }, `Both are booked ${whenWords(b.start, zone)}`)}>
      {other ? `Take both at ${clockWords(b.start, zone)}` : 'Book it anyway'}
    </Button>
  )
  return (
    <>
      <Card name="Two people at one time" icon={<AgentOrb state="resting" />} title={title} chip={<Chip dot="warn">{other ? `Two ${plural(thing)} at one time` : 'That time is taken'}</Chip>}>
        <p className="ph-no-capture text-sm">{clashStory(b, c)}</p>
        {c.sent_at ? (
          <>
            <p className="ph-no-capture whitespace-pre-wrap break-words rounded-[14px] bg-muted px-3.5 py-3 text-sm">{c.text}</p>
            <Quiet>You emailed {who} this {emailedAt(c.sent_at, now, zone)}. When they answer, pick the time below.</Quiet>
          </>
        ) : editing ? (
          <Textarea aria-label={`Email to ${who}`} autoFocus value={text} maxLength={4000} onChange={(e) => setText(e.target.value)} className="ph-no-capture min-h-40 rounded-[14px] bg-background px-3.5 py-3 text-sm" />
        ) : text.trim() ? (
          <p className="ph-no-capture whitespace-pre-wrap break-words rounded-[14px] bg-muted px-3.5 py-3 text-sm">{text}</p>
        ) : null}
        {!c.sent_at && !c.to && <Quiet>{who} left no email address{b.detail.phone ? ', so call them instead' : ''}.</Quiet>}
        <Failed>{failed}</Failed>
        <div className="flex flex-wrap items-center gap-2">
          {b.can_edit && !c.sent_at && c.to && (
            <>
              <Button size="sm" className={TOUCH} disabled={!!busy || !text.trim()} onClick={() => void run({ action: 'send_offer', text: text.trim() }, `Sent to ${who}`)}>
                {busy === 'send_offer' ? <Loader2 className="animate-spin motion-reduce:animate-none" /> : <Send />}
                Email {who}
              </Button>
              <Button size="sm" variant="secondary" className={TOUCH} disabled={!!busy} onClick={() => setEditing(!editing)}>
                {editing ? 'Done' : 'Edit'}
              </Button>
            </>
          )}
          {b.can_edit && !c.sent_at && !c.to && b.detail.phone && (
            <Button size="sm" className={TOUCH} asChild>
              <a href={telHref(b.detail.phone)}>
                <Phone />
                Call {who}
              </a>
            </Button>
          )}
          {both}
          {other?.contact_id && (
            <Button size="sm" variant="ghost" className={TOUCH} onClick={() => openEntity({ type: 'contact', id: other.contact_id!, label: other.name })}>
              See {firstName(other.name)}
            </Button>
          )}
          {!c.sent_at && c.to && <span className="ph-no-capture ml-auto min-w-0 break-words text-xs text-muted-foreground">To {c.to}</span>}
        </div>
      </Card>
      <Card name={cap(b.kind)} icon={<Clock aria-hidden className="size-[18px] shrink-0 text-muted-foreground" />} title={windowWords(b.start, b.end, zone)} chip={<Chip dot="warn">Not confirmed</Chip>}>
        <Facts b={b} />
        <Quiet>{who} knows the time isn’t confirmed yet.</Quiet>
        {b.can_edit && (
          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm" variant="secondary" className={TOUCH} disabled={!!busy} onClick={() => onAsk('move')}>
              Pick another time
            </Button>
            <Button size="sm" variant="ghost" className={TOUCH} disabled={!!busy} onClick={() => onAsk('off')}>
              Call it off
            </Button>
          </div>
        )}
      </Card>
    </>
  )
}

/** Amounts line up on the right; the total is what the customer saw. */
function TheOrder({ b }: { b: ContactWebsiteBooking }) {
  const d = b.detail
  if (!d.lines.length) return null
  const row = 'border-t border-border'
  return (
    <section aria-label="The order" className="ph-no-capture">
      <h3 className="pb-2 text-sm font-medium">The order</h3>
      <table className="w-full text-[13px] leading-[18px]">
        <caption className="sr-only">What {firstName(d.name)} ordered</caption>
        <thead className="sr-only">
          <tr>
            <th scope="col">What</th>
            <th scope="col">Detail</th>
            <th scope="col">Price</th>
          </tr>
        </thead>
        <tbody>
          {d.lines.map((l, i) => (
            <tr key={i} className={row}>
              <td className="break-words py-[9px] pr-3 align-top">{l.quantity > 1 ? `${l.quantity} × ${l.what}` : l.what}</td>
              <td className="py-[9px] pr-3 align-top text-muted-foreground">{l.detail}</td>
              <td className="whitespace-nowrap py-[9px] text-right align-top tabular-nums">{l.cents === null ? 'No price yet' : money(l.cents)}</td>
            </tr>
          ))}
          {!!d.tax_cents && (
            <tr className={row}>
              <td className="py-[9px] text-muted-foreground" colSpan={2}>
                Tax
              </td>
              <td className="py-[9px] text-right tabular-nums text-muted-foreground">{money(d.tax_cents)}</td>
            </tr>
          )}
          {d.total_cents !== null && (
            <tr className={cn(row, 'font-semibold')}>
              <td className="py-[9px]" colSpan={2}>
                Total
              </td>
              <td className="py-[9px] text-right tabular-nums">{money(d.total_cents)}</td>
            </tr>
          )}
        </tbody>
      </table>
    </section>
  )
}

function WhatHappened({ b, now }: { b: ContactWebsiteBooking; now: number }) {
  const [all, setAll] = React.useState(false)
  if (!b.events.length) return null
  const shown = all ? b.events : b.events.slice(0, LINES_SHOWN)
  return (
    <section aria-label="What happened" className="ph-no-capture">
      <h3 className="pb-1 text-sm font-medium">What happened</h3>
      <ul>
        {shown.map((e) => {
          const Icon = isEmailed(e) ? Mail : / time was taken/.test(e.words) ? TriangleAlert : CalendarDays
          return (
            <li key={e.id} className="flex min-h-8 items-center gap-2.5 py-1 text-[13px] leading-[18px]">
              <Icon aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
              <span className="min-w-0 flex-1 break-words">{e.words}</span>
              <time dateTime={e.at} className="shrink-0 text-xs text-muted-foreground">
                {lineTime(e.at, now, b.time_zone)}
              </time>
            </li>
          )
        })}
      </ul>
      {!all && b.events.length > LINES_SHOWN && (
        <Button size="sm" variant="ghost" className={`-ml-3 ${TOUCH}`} onClick={() => setAll(true)}>
          Show all {b.events.length}
        </Button>
      )}
    </section>
  )
}
