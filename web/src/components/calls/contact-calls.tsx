'use client'

/**
 * A contact's calls to the business, on their page: the job a call booked or
 * left for the owner, what to tell them about a change, and the calls
 * themselves. Nothing here reaches the customer but "Text …", pressed.
 * Renders nothing for someone who never called.
 */
import * as React from 'react'
import { AlertTriangle, CalendarCheck, CircleCheck, Loader2, Phone, Send } from 'lucide-react'
import { AgentOrb } from '@/components/agent-orb/agent-orb'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { useEntityListSync } from '@/hooks/use-entity-sync'
import { toast } from '@/lib/toast'
import { betweenWords, dayWords, firstNameOf, itemsWords, lengthWords, money, prettyPhone, sizesWords, type ContactCall, type WaitReason } from '@/lib/customer-calls/types'
import { FixDialog, OffDialog, TimesDialog, postBooking } from './booking-dialogs'
import { Failed, TOUCH, WordForWord, cap, copyWords, telHref } from './parts'

const CARD = 'space-y-3 rounded-xl border border-border bg-muted/30 p-4'
const CHIP = 'inline-flex shrink-0 items-center gap-1.5 rounded-full border border-border/60 bg-muted/40 px-2 py-0.5 text-[11px] font-normal text-muted-foreground whitespace-nowrap'
/** A call going on is read again this often. */
const LIVE_POLL_MS = 10_000

const CONFIRMED = 'confirmed'
const booked = (c: ContactCall) => c.booking?.state === CONFIRMED
/** A job the agent took down and didn't book. */
const leftForOwner = (c: ContactCall) => !c.booking && c.state === 'ended' && (c.outcome === 'left' || c.details.wait === 'not_saved')

/** The calls whose job still matters: what is coming, what waits, and anything they haven't been told. Newest first. Pure. */
export function jobCalls(calls: readonly ContactCall[], now: number): ContactCall[] {
  const seen = new Set<string>()
  return calls.filter((c, i) => {
    if (c.booking) {
      // Two calls can be about one booking: the newest speaks for it.
      if (seen.has(c.booking.id) && !c.tell) return false
      seen.add(c.booking.id)
      return !!c.tell || i === 0 || (booked(c) && Date.parse(c.booking.ends_at) > now)
    }
    // An earlier call's job is out of date once they called again about one.
    return leftForOwner(c) && !calls.slice(0, i).some((newer) => newer.booking || leftForOwner(newer))
  })
}

function useContactCalls(contactId: string) {
  const [calls, setCalls] = React.useState<ContactCall[]>([])
  const read = React.useRef(0)
  const reload = React.useCallback(async () => {
    const mine = ++read.current
    try {
      const res = await fetch(`/api/account/calls/contact/${contactId}`)
      if (!res.ok) return
      const json = (await res.json()) as { calls?: ContactCall[] }
      if (mine === read.current) setCalls(json.calls ?? [])
    } catch {
      // What is on the page stays; the next change reads again.
    }
  }, [contactId])
  React.useEffect(() => {
    setCalls([])
    void reload()
    // Whatever is still being read is of no use any more.
    const reads = read
    return () => void reads.current++
  }, [reload])
  useEntityListSync(['contact'], () => void reload(), { debounceMs: 800, match: (d) => d.id === contactId })
  const live = calls.some((c) => c.state !== 'ended')
  React.useEffect(() => {
    if (!live) return
    const t = setInterval(() => {
      if (document.visibilityState === 'visible') void reload()
    }, LIVE_POLL_MS)
    return () => clearInterval(t)
  }, [live, reload])
  return { calls, reload }
}

/** Mount this one with `key={contactId}`. */
export function ContactCalls({ contactId, name, onChanged }: { contactId: string; name: string; /** A booking or the lead's turn changed with it. */ onChanged?: () => void }) {
  const { calls, reload } = useContactCalls(contactId)
  const [now] = React.useState(() => Date.now())
  if (!calls.length) return null
  const changed = async () => {
    await reload()
    onChanged?.()
  }
  // A contact nobody named goes by their number, which is no first name.
  const known = /\p{L}/u.test(name) ? firstNameOf(name) : null
  const [latest, ...earlier] = calls
  return (
    <div data-contact-calls="" className="space-y-5">
      {jobCalls(calls, now).map((c) => (
        <Job key={c.id} call={c} who={firstNameOf(c.details.name) ?? known} onChanged={changed} />
      ))}
      <CallCard call={latest} who={firstNameOf(latest.details.name) ?? known} now={now} title="The call" />
      {earlier.length > 0 && (
        <details className="group">
          <summary className="flex cursor-pointer items-center text-sm text-muted-foreground hover:text-foreground max-md:min-h-11">
            {earlier.length === 1 ? '1 earlier call' : `${earlier.length} earlier calls`}
          </summary>
          <div className="mt-4 space-y-5">
            {earlier.map((c) => (
              <CallCard key={c.id} call={c} who={firstNameOf(c.details.name) ?? known} now={now} title="A call" />
            ))}
          </div>
        </details>
      )}
    </div>
  )
}

type CardProps = { call: ContactCall; who: string | null; onChanged: () => Promise<void> }

function Job(props: CardProps) {
  const { call } = props
  return (
    <>
      {/* The words are of one change: another change starts them afresh. */}
      {call.tell && call.can_edit && <TellCard key={call.details.after?.at} {...props} tell={call.tell} />}
      {booked(call) ? <BookingCard {...props} /> : call.booking ? <OffCard {...props} /> : <WaitingCard {...props} />}
    </>
  )
}

const zoneOf = (call: ContactCall) => call.details.time_zone ?? Intl.DateTimeFormat().resolvedOptions().timeZone
const clockOf = (at: string, timeZone: string) => new Intl.DateTimeFormat('en-US', { timeZone, hour: 'numeric', minute: '2-digit' }).format(new Date(at)).replace(/:00| [AP]M/g, '')
const dayAt = (at: string, zone: string) => `${dayWords(at, zone)} at ${clockOf(at, zone)}`

/** Where, what and the price. */
function Facts({ call, kind, address }: { call: ContactCall; kind: string | null; address: string | null }) {
  const d = call.details
  const sizes = sizesWords(d.items)
  const trip = d.fee_cents ? null : d.miles !== null ? `${kind ? cap(kind) : 'The trip'} is free here.` : null
  const rows: Array<[string, string]> = []
  if (address) rows.push(['Where', `${address}${trip ? `${/[.!?]$/.test(address) ? '' : '.'} ${trip}` : ''}`])
  if (d.items.length) rows.push(['What', `${cap(itemsWords(d.items))}${sizes ? `, ${sizes}` : ''}`])
  const price = [d.total_cents !== null && d.items.length ? `${money(d.total_cents)}${call.plus_tax ? ' plus tax' : ''}` : null, d.fee_cents ? `${money(d.fee_cents)} for the ${kind ?? 'trip'}` : null].filter(Boolean)
  if (price.length) rows.push(['Price', price.join(', and ')])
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

function BookingCard({ call, who, onChanged }: CardProps) {
  const [open, setOpen] = React.useState<'move' | 'fix' | 'off' | null>(null)
  const b = call.booking!
  const zone = zoneOf(call)
  const after = call.details.after
  const them = who ?? 'the caller'
  const [past] = React.useState(() => Date.parse(b.ends_at) < Date.now())
  const chip = after?.what === 'moved' ? 'Moved' : after?.what === 'booked' ? 'Booked by you' : call.outcome === 'changed' ? 'Moved on the call' : 'Booked on the call'
  const close = () => setOpen(null)
  const done = () => {
    close()
    void onChanged()
  }
  // The caller's yes is for the time they heard: after a move it says nothing about the new one.
  const yes = !!call.details.read_back?.yes && !after
  return (
    <section data-call-booking="" aria-label={cap(b.kind)} className={CARD}>
      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1.5">
        <CircleCheck aria-hidden className="size-[18px] shrink-0 text-green-600 dark:text-green-400" />
        <h2 className="min-w-0 flex-1 text-sm font-medium max-sm:basis-[calc(100%-2rem)]">
          {dayWords(b.starts_at, zone, true)}, {betweenWords(b.starts_at, b.ends_at, zone, true)}
        </h2>
        <span className={CHIP}>
          <span aria-hidden className="size-1.5 rounded-full bg-green-500" />
          {chip}
        </span>
      </div>
      <Facts call={call} kind={b.kind} address={b.address ?? call.details.address} />
      {yes && (
        <p className="text-sm text-muted-foreground">
          Your agent read this back, and {them} said yes.{call.details.wait ? '' : ' Nothing for you to do.'}
        </p>
      )}
      {after?.what === 'moved' && after.from && (
        <p className="text-sm text-muted-foreground">
          You moved it from {dayAt(after.from, zone)}.{b.on_calendar ? ' Your calendar has the new time.' : ''}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-2">
        {call.can_edit && !past && (
          <>
            <Button size="sm" variant="secondary" className={TOUCH} onClick={() => setOpen('move')}>
              Move it
            </Button>
            <Button size="sm" variant="secondary" className={TOUCH} onClick={() => setOpen('fix')}>
              Fix a detail
            </Button>
            <Button size="sm" variant="ghost" className={TOUCH} onClick={() => setOpen('off')}>
              Call it off
            </Button>
          </>
        )}
        {b.on_calendar && (
          <span className="ml-auto flex items-center gap-1.5 text-xs text-muted-foreground">
            <CalendarCheck aria-hidden className="size-3.5" />
            On your calendar
          </span>
        )}
      </div>
      {open === 'move' && <TimesDialog call={call} mode="move" who={them} kind={b.kind} onClose={close} onDone={done} />}
      {open === 'fix' && (
        <FixDialog
          call={call}
          onClose={() => {
            close()
            // "Saved here, but your calendar still shows the old details": the page has the new ones.
            void onChanged()
          }}
          onDone={done}
        />
      )}
      {open === 'off' && <OffDialog call={call} who={them} kind={b.kind} when={cap(dayAt(b.starts_at, zone))} onClose={close} onDone={done} />}
    </section>
  )
}

function OffCard({ call, who }: CardProps) {
  const b = call.booking!
  return (
    <section data-call-off="" aria-label={cap(b.kind)} className={CARD}>
      <h2 className="text-sm font-medium">
        {who ? `${who}’s` : 'The caller’s'} {b.kind} is off
      </h2>
      <p className="text-sm text-muted-foreground">
        It was {dayWords(b.starts_at, zoneOf(call), true)}, {betweenWords(b.starts_at, b.ends_at, zoneOf(call), true)}.
      </p>
    </section>
  )
}

/** Why the agent didn't book it. */
function waitLine(call: ContactCall, them: string): string {
  const { wait, miles, message } = call.details
  const lines: Partial<Record<WaitReason, string>> = {
    asked_first: 'You say yes to each booking, so this one’s yours.',
    too_soon: 'They wanted it sooner than your agent can book, so this one’s yours.',
    too_late: 'They wanted it further ahead than your agent can book, so this one’s yours.',
    day_full: 'There was no open time to give them, so this one’s yours.',
    too_far: miles !== null ? `It’s about ${miles} miles out, further than your agent can book, so this one’s yours.` : 'It’s further out than your agent can book, so this one’s yours.',
    big_job: 'A job this size waits for you.',
    no_place: 'Your agent couldn’t place the address, so check it before you book.',
    no_price: 'There’s no price set for this, so the price is yours to give.',
    damage: 'This is about something that went wrong, so your agent left it for you.',
    wants_person: `${cap(them)} asked for you.`,
    question: 'Your agent didn’t know the answer.',
    change: 'They want to change a booking.',
  }
  return (wait && lines[wait]) || message || 'Your agent took the details, and the rest is yours.'
}

/** A job left for the owner, and one the agent promised but couldn't save. */
function WaitingCard({ call, who, onChanged }: CardProps) {
  const [picking, setPicking] = React.useState(false)
  const [busy, setBusy] = React.useState(false)
  const [failed, setFailed] = React.useState<string | null>(null)
  const d = call.details
  const zone = zoneOf(call)
  const them = who ?? 'the caller'
  const unsaved = d.wait === 'not_saved'
  const [asked] = React.useState(() => (d.start && Date.parse(d.start) > Date.now() ? d.start : null))
  const bookNow = async () => {
    if (!asked) return
    setBusy(true)
    setFailed(null)
    const out = await postBooking(call.id, { action: 'book', start: asked })
    setBusy(false)
    if (out.ok) await onChanged()
    else setFailed(out.error)
  }
  const when = d.start && d.end ? `${dayWords(d.start, zone)} ${betweenWords(d.start, d.end, zone)}` : null
  const callThem = call.phone && (
    <Button size="sm" variant="ghost" className={TOUCH} asChild>
      <a href={telHref(call.phone)}>
        <Phone />
        Call {who ?? 'them'}
      </a>
    </Button>
  )
  return (
    <section data-call-waiting={d.wait ?? 'left'} aria-label="Waiting for you" className={CARD}>
      <div className="flex items-center gap-2.5">
        {unsaved ? <AlertTriangle aria-hidden className="size-[18px] shrink-0 text-amber-600 dark:text-amber-400" /> : <AgentOrb state="resting" />}
        <h2 className="min-w-0 flex-1 text-sm font-medium">{unsaved ? `${cap(them)} isn’t booked yet` : `${who ? `${who}’s` : 'This'} job waits for you`}</h2>
      </div>
      <p className="ph-no-capture text-sm text-muted-foreground">
        {unsaved ? `The booking couldn’t be saved, so nothing is on your calendar.${when ? ` ${cap(them)} was told you’d confirm ${when}.` : ''}` : waitLine(call, them)}
      </p>
      {/* What the business calls its visits comes with a booking, and there is none yet. */}
      <Facts call={call} kind={null} address={d.address} />
      {!unsaved && when && <p className="text-sm text-muted-foreground">They asked for {when}.</p>}
      <Failed>{failed}</Failed>
      <div className="flex flex-wrap items-center gap-2">
        {call.can_edit && unsaved && asked && (
          <Button size="sm" className={TOUCH} disabled={busy} onClick={() => void bookNow()}>
            {busy && <Loader2 className="animate-spin" />}
            Book it now
          </Button>
        )}
        {call.can_edit && (
          <Button size="sm" variant={unsaved && asked ? 'secondary' : 'default'} className={TOUCH} disabled={busy} onClick={() => setPicking(true)}>
            {unsaved && asked ? 'Pick another time' : 'Book it'}
          </Button>
        )}
        {callThem}
      </div>
      {picking && (
        <TimesDialog
          call={call}
          mode="book"
          who={them}
          kind="job"
          onClose={() => setPicking(false)}
          onDone={() => {
            setPicking(false)
            void onChanged()
          }}
        />
      )}
    </section>
  )
}

/** The words about a change the customer hasn't heard of. */
function TellCard({ call, who, tell, onChanged }: CardProps & { tell: string }) {
  const [words, setWords] = React.useState(tell)
  const [editing, setEditing] = React.useState(false)
  const [busy, setBusy] = React.useState<'text' | 'told' | null>(null)
  const [failed, setFailed] = React.useState<string | null>(null)
  const [unsent, setUnsent] = React.useState(false)
  const [calling, setCalling] = React.useState(false)
  const after = call.details.after
  const zone = zoneOf(call)
  const them = who ?? 'the caller'
  const Them = cap(them)
  const phone = prettyPhone(call.phone)
  const byText = call.can_text && !!call.phone
  const off = after?.what === 'called_off'

  const title = unsent
    ? `Your text didn’t reach ${them}`
    : byText
      ? off
        ? `Text ${them} that it’s off?`
        : after?.what === 'booked'
          ? `Text ${them} the time?`
          : `Text ${them} the new time?`
      : off
        ? `${Them} doesn’t know it’s off yet`
        : `${Them} doesn’t know about ${after?.to ? dayWords(after.to, zone) : 'it'} yet`

  const act = async (kind: 'text' | 'told') => {
    setBusy(kind)
    setFailed(null)
    const out = await postBooking(call.id, kind === 'text' ? { action: 'text', body: words.trim() } : { action: 'told' })
    if (out.ok) {
      if (kind === 'text') toast.success(`Sent to ${them}`)
      await onChanged()
    } else {
      setFailed(out.error)
      if (kind === 'text' && out.code === 'NOT_SENT') {
        setUnsent(true)
        setEditing(false)
      }
    }
    setBusy(null)
  }

  const callThem = (main: boolean) =>
    call.phone && (
      <Button size="sm" variant={main ? 'default' : 'secondary'} className={TOUCH} asChild>
        <a href={telHref(call.phone)}>
          <Phone />
          Call {who ?? 'them'}
        </a>
      </Button>
    )
  const copy = (
    <Button size="sm" variant="secondary" className={TOUCH} onClick={() => void copyWords(words)}>
      {unsent ? 'Copy the words' : 'Copy the text'}
    </Button>
  )
  const told = (
    <Button size="sm" variant="ghost" className={TOUCH} disabled={!!busy} onClick={() => void act('told')}>
      I told them
    </Button>
  )
  const edit = !editing && (
    <Button size="sm" variant="secondary" className={TOUCH} disabled={!!busy} onClick={() => setEditing(true)}>
      Edit
    </Button>
  )

  return (
    <section data-call-tell={byText ? 'text' : 'told'} aria-label={title} className={CARD}>
      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1.5">
        {unsent ? <AlertTriangle aria-hidden className="size-[18px] shrink-0 text-amber-600 dark:text-amber-400" /> : <AgentOrb state="resting" />}
        <h2 className="min-w-0 flex-1 text-sm font-medium max-sm:basis-[calc(100%-2rem)]">{title}</h2>
        {byText && <span className={CHIP}>{Them} doesn’t know yet</span>}
      </div>
      {!call.can_text && <p className="text-sm text-muted-foreground">Texts to customers come from your answering number. The phone companies have to approve that first, about one to two weeks.</p>}
      {unsent && <p className="text-sm text-muted-foreground">Your words are still here, and it’s still your turn.</p>}
      {editing ? (
        <Textarea aria-label={`What to tell ${them}`} autoFocus value={words} maxLength={480} onChange={(e) => setWords(e.target.value)} className="ph-no-capture min-h-24 bg-background text-sm leading-relaxed" />
      ) : (
        <p data-call-tell-words="" className="ph-no-capture whitespace-pre-wrap break-words text-sm leading-relaxed">
          {words}
        </p>
      )}
      {failed && <Failed>{failed}</Failed>}
      <div className="flex flex-wrap items-center gap-2">
        {!byText || unsent ? (
          <>
            {callThem(true)}
            {copy}
            {edit}
            {told}
          </>
        ) : calling ? (
          <>
            {callThem(true)}
            {told}
            <Button size="sm" variant="ghost" className={TOUCH} onClick={() => setCalling(false)}>
              Text instead
            </Button>
          </>
        ) : (
          <>
            <Button size="sm" className={TOUCH} disabled={!!busy || !words.trim()} onClick={() => void act('text')}>
              {busy === 'text' ? <Loader2 className="animate-spin" /> : <Send />}
              Text {who ?? 'them'}
            </Button>
            {edit}
            <Button size="sm" variant="ghost" className={TOUCH} disabled={!!busy} onClick={() => setCalling(true)}>
              I’ll call instead
            </Button>
          </>
        )}
        {phone && <span className="ml-auto whitespace-nowrap text-xs text-muted-foreground">To {phone}</span>}
      </div>
      {off && byText && !unsent && <p className="text-xs text-muted-foreground">{Them} is told only when you press the button.</p>}
    </section>
  )
}

/** "Today at 9:12 AM", on the reader's own clock. */
function whenWords(at: string, now: number): string {
  const d = new Date(at)
  const day = (t: number) => new Date(t).toDateString()
  const time = d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })
  if (day(now) === d.toDateString()) return `Today at ${time}`
  if (day(now - 86_400_000) === d.toDateString()) return `Yesterday at ${time}`
  return `${d.toLocaleDateString('en-US', { month: 'long', day: 'numeric', ...(d.getFullYear() === new Date(now).getFullYear() ? {} : { year: 'numeric' }) })} at ${time}`
}

function CallCard({ call, who, now, title }: { call: ContactCall; who: string | null; now: number; title: string }) {
  const live = call.state !== 'ended'
  const nothing = call.outcome === 'hung_up' && !call.booking
  // They called and there is no job card to answer from.
  const back = !live && !call.booking && !leftForOwner(call) && !!call.phone && ['hung_up', 'question', 'message'].includes(call.outcome ?? '')
  return (
    <section data-call-card={call.state} aria-label={title} className="space-y-3">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3">
        <h2 className="text-sm font-medium">{title}</h2>
        <p className="text-xs text-muted-foreground">
          {whenWords(call.started_at, now)}
          {live ? '' : `, ${lengthWords(call.seconds)}`}
        </p>
      </div>
      {live ? (
        <p className="flex items-center gap-2.5 text-sm">
          <AgentOrb state="speaking" />
          On the phone with your agent now
        </p>
      ) : (
        call.summary && <p className="ph-no-capture break-words text-sm leading-relaxed">{call.summary}</p>
      )}
      {nothing && <p className="text-sm text-muted-foreground">Nothing is booked{call.turns.length ? ', and what they said is kept' : ''}.</p>}
      {back && (
        <Button size="sm" variant="secondary" className={TOUCH} asChild>
          <a href={telHref(call.phone!)}>
            <Phone />
            Call back
          </a>
        </Button>
      )}
      <WordForWord turns={call.turns} caller={who ?? 'Caller'} />
    </section>
  )
}
