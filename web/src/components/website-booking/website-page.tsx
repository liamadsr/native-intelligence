'use client'

/**
 * "Your website" (/account/settings/availability/website), a place inside
 * Availability: how the connection is doing, what it books, whether the owner
 * is asked first and emailed, what happened lately, and its key.
 */
import * as React from 'react'
import { ArrowLeft, CalendarDays, Mail, TriangleAlert } from 'lucide-react'
import { CardHeaderTrail, useCardHeaderSlots } from '@/components/chat-cards/card-header-slot'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { Switch } from '@/components/ui/switch'
import { Failed, TOUCH, cap, copyWords, plural } from '@/components/calls/parts'
import { TimesPicker } from '@/components/calls/times-picker'
import { openEntity } from '@/lib/entities/actions'
import { openAppPage } from '@/lib/navigation-events'
import { ALONE_HOURS, type WebsiteConnectionView, type WebsitePageView } from '@/lib/website-booking/types'
import { ask } from './api'
import { arrivalFor, endArrival } from './arrival'
import { ConnectDialog } from './connect-dialog'
import { loadTimes, saveMove } from './booking-actions'
import { useEmailFromHere } from './email-from-here'
import { useWebsitePage, type WebsiteStore } from './use-website-page'
import { DisconnectDialog, EmailToDialog, NewKeyDialog, TurnOffDialog } from './website-dialogs'
import { DidntLoad, HOURS_PATH, OffRow, Status, Tile } from './website-section'
import { SWITCH_STEP, atWords, dateWords, firstName, heardWithKey, isEmailed, lineTime, sinceWords, thingOf, troubleNote, unheardWords } from './words'

const CARD = 'rounded-2xl border border-border bg-card px-5 py-[18px] max-sm:px-4'
const LINE = 'text-[13px] leading-[18px] text-muted-foreground'

export function WebsitePage({ onBack }: { onBack: () => void }) {
  const store = useWebsitePage()
  const inCard = !!useCardHeaderSlots()
  // Held here: it goes on while the page under it turns from no website into one.
  const [connecting, setConnecting] = React.useState(false)
  const [said, setSaid] = React.useState('')
  const { view } = store
  return (
    <div className="flex h-full min-h-0 flex-col outline-none" data-website-page="" tabIndex={-1} role="group" aria-label="Your website">
      <CardHeaderTrail onBack={onBack} backLabel="Back to Availability">
        <span className="min-w-0 truncate font-medium">Your website</span>
      </CardHeaderTrail>
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto max-w-2xl space-y-4 px-5 py-6 max-sm:px-4">
          {!inCard && (
            <Button size="sm" variant="ghost" className={`-ml-3 ${TOUCH}`} onClick={onBack}>
              <ArrowLeft />
              Availability
            </Button>
          )}
          <p role="status" className="sr-only">
            {said}
          </p>
          {connecting && view && (
            <ConnectDialog
              view={view}
              store={store}
              onClose={() => setConnecting(false)}
              onTurnedOn={() => {
                setConnecting(false)
                setSaid(`${view.connection?.host} books here now`)
              }}
            />
          )}
          {store.failed && !view && <DidntLoad store={store} />}
          {!view && !store.failed && (
            <div role="status" aria-label="Loading your website" className="space-y-4">
              <Skeleton className="h-20 w-full rounded-2xl" />
              <Skeleton className="h-52 w-full rounded-2xl" />
            </div>
          )}
          {view && !view.can_edit && <p className="text-sm text-muted-foreground">Only workspace admins can change these.</p>}
          {view && !view.connection && (
            <div>
              <h2 className="text-sm font-medium">Your website</h2>
              <p className="mt-0.5 text-xs text-muted-foreground">Customers pick a time on your own site, and it lands on this calendar.</p>
              <OffRow view={view} onConnect={() => setConnecting(true)} />
            </div>
          )}
          {view?.connection && <Connected view={view} connection={view.connection} store={store} onConnect={() => setConnecting(true)} say={setSaid} />}
          {view && <MoveOnArrival view={view} store={store} />}
        </div>
      </div>
    </div>
  )
}

type Asking = 'off' | 'key' | 'disconnect' | 'email' | null

function Connected({ view, connection: c, store, onConnect, say }: { view: WebsitePageView; connection: WebsiteConnectionView; store: WebsiteStore; onConnect: () => void; say: (words: string) => void }) {
  const [asking, setAsking] = React.useState<Asking>(null)
  const [now, setNow] = React.useState(() => Date.now())
  const [busy, setBusy] = React.useState(false)
  const [failed, setFailed] = React.useState<{ at: 'once' | 'email'; words: string | null } | null>(null)
  React.useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 60_000)
    return () => clearInterval(t)
  }, [])
  const edit = view.can_edit
  const thing = thingOf(view.link?.title ?? '')
  const things = cap(plural(thing))
  const count = c.booked.count ? `${c.booked.count} ${c.booked.count === 1 ? thing : plural(thing)} booked in ${c.booked.month}.` : `No ${plural(thing)} booked in ${c.booked.month} yet.`
  const read = c.status === 'not_answering' ? c.last_read_at && `Last read your open times ${atWords(c.last_read_at, now, undefined, 'at ')}.` : c.last_read_at && `Read your open times ${sinceWords(c.last_read_at, now)}.`

  const change = async (at: 'once' | 'email', body: { book_without_asking?: boolean; email_owner?: boolean }) => {
    setBusy(true)
    setFailed(null)
    // The switch shows it at once, and goes back if it isn't saved.
    store.setView({ ...view, connection: { ...c, ...body } })
    const out = await ask<WebsitePageView>('website-booking', 'PATCH', body)
    setBusy(false)
    if (out.ok) return store.setView(out.data)
    store.setView(view)
    setFailed({ at, words: out.error })
  }
  const done = (words: string) => (page: WebsitePageView) => {
    store.setView(page)
    setAsking(null)
    say(words)
  }
  const close = () => setAsking(null)
  const id = React.useId()

  const emails = React.useRef<HTMLDivElement>(null)
  React.useEffect(() => {
    // "Change what you're emailed about", in an email.
    if (!arrivalFor(null)?.emails) return
    endArrival()
    emails.current?.scrollIntoView({ block: 'center' })
    emails.current?.querySelector<HTMLElement>('button')?.focus()
  }, [])

  return (
    <>
      {c.enabled && c.status === 'not_answering' && <Trouble view={view} connection={c} store={store} things={plural(thing)} now={now} say={say} />}
      <section className={CARD} aria-labelledby={`${id}-host`}>
        <div className="flex flex-wrap items-start gap-3">
          <Tile />
          <div className="min-w-0 flex-1 basis-48">
            <h2 id={`${id}-host`} className="break-words text-base font-semibold leading-6">
              {c.host}
            </h2>
            <p className={`${LINE} mt-0.5 flex flex-wrap gap-x-2.5`}>
              <Status of={c} />
              <span>{c.enabled ? [read, count].filter(Boolean).join(' ') : c.practice?.state === 'worked' ? 'It goes by its own list of times.' : 'It keeps its own list of times until you finish connecting it.'}</span>
            </p>
          </div>
          {edit && (c.enabled || c.practice?.state === 'worked') && <Switch aria-label={`${c.host} books here`} className="mt-1.5" checked={c.enabled} onCheckedChange={() => (c.enabled ? setAsking('off') : onConnect())} />}
          {edit && !c.enabled && c.practice?.state !== 'worked' && (
            <Button size="sm" className={TOUCH} onClick={onConnect}>
              Finish connecting
            </Button>
          )}
        </div>
        {c.enabled && c.site_mode === 'watch' && (
          <div role="note" className="mt-4 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-[14px] bg-muted/60 px-3.5 py-3">
            <div className="min-w-0 flex-1 basis-60">
              <p className="text-sm font-medium">Your website isn’t using this calendar yet</p>
              <p className={LINE}>It still books from its own list. Whoever looks after it does the last step: {SWITCH_STEP.charAt(0).toLowerCase() + SWITCH_STEP.slice(1)}</p>
            </div>
            {edit && (
              <Button size="sm" variant="secondary" className={TOUCH} onClick={() => void copyWords(`${c.host}: ${SWITCH_STEP}`)}>
                Copy the step
              </Button>
            )}
          </div>
        )}
      </section>

      <section className={CARD} aria-labelledby={`${id}-books`}>
        <h3 id={`${id}-books`} className="text-sm font-semibold">
          What it books
        </h3>
        <div className="mt-1 divide-y divide-border">
          {view.link && (
            <Item title={view.link.title} line={view.link.hours}>
              {edit && (
                <Button size="sm" variant="secondary" className={TOUCH} onClick={() => openAppPage(HOURS_PATH)}>
                  Change the times
                </Button>
              )}
            </Item>
          )}
          {c.differs.length > 0 && (
            <div className="py-3" data-website-differs="">
              <p className="text-sm font-medium">Its own rules are different</p>
              <p className={LINE}>When it can’t reach your calendar, it goes by these. Ask whoever looks after the site to match them.</p>
              <ul className="mt-1.5 list-disc space-y-0.5 pl-4 text-[13px] leading-[18px]">
                {c.differs.map((d) => (
                  <li key={d}>{cap(d)}</li>
                ))}
              </ul>
            </div>
          )}
          <Item title="Book without asking you" line={c.book_without_asking ? 'Customers know right away' : 'Each one waits for your yes'} failed={failed?.at === 'once' ? failed.words : null}>
            {edit ? <Switch aria-label="Book without asking you" checked={c.book_without_asking} disabled={busy} onCheckedChange={(on) => void change('once', { book_without_asking: on })} /> : <OnOff on={c.book_without_asking} />}
          </Item>
          <div ref={emails}>
            <Item
              title="An email for every booking"
              line={
                <>
                  {c.owner_email ? <span className="ph-no-capture">To {c.owner_email}</span> : 'There’s no address to send them to yet'}
                  {!c.email_owner && <span className="block">You’ll still get one when two people have the same time, or your website stops answering.</span>}
                </>
              }
              failed={failed?.at === 'email' ? failed.words : null}
            >
              {edit && (
                <Button size="sm" variant="ghost" aria-label="Change where the emails go" className={TOUCH} onClick={() => setAsking('email')}>
                  Change
                </Button>
              )}
              {edit ? <Switch aria-label="An email for every booking" checked={c.email_owner} disabled={busy} onCheckedChange={(on) => void change('email', { email_owner: on })} /> : <OnOff on={c.email_owner} />}
            </Item>
          </div>
        </div>
      </section>

      {c.lately.length > 0 && (
        <section className={CARD} aria-labelledby={`${id}-lately`}>
          <h3 id={`${id}-lately`} className="text-sm font-semibold">
            Lately
          </h3>
          <ul className="ph-no-capture mt-1.5">
            {c.lately.map((l) => {
              const Icon = isEmailed(l) ? Mail : CalendarDays
              return (
                <li key={l.id} className="flex min-h-10 items-center gap-2.5 text-[13px] leading-[18px]">
                  <Icon aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
                  {l.contact_id ? (
                    <button type="button" onClick={() => openEntity({ type: 'contact', id: l.contact_id!, label: 'Contact' })} className="min-w-0 flex-1 rounded-sm py-1 text-left hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                      {l.words}
                    </button>
                  ) : (
                    <span className="min-w-0 flex-1 py-1">{l.words}</span>
                  )}
                  <time dateTime={l.at} className="shrink-0 text-xs text-muted-foreground">
                    {lineTime(l.at, now)}
                  </time>
                </li>
              )
            })}
          </ul>
        </section>
      )}

      <section className={CARD} aria-labelledby={`${id}-sees`}>
        <h3 id={`${id}-sees`} className="text-sm font-semibold">
          What the website can see
        </h3>
        <p className={`${LINE} mt-0.5`}>Which times are open. It can’t see who has the others, or anything else on your calendar.</p>
        <div className="mt-2 divide-y divide-border border-t border-border">
          <Item title="Its key" line={`Ends in ${c.key_last4}, made ${dateWords(c.key_made_at)}${heardWithKey(c) ? '' : '. Your website hasn’t used it yet'}`}>
            {edit && (
              <Button size="sm" variant="secondary" className={TOUCH} onClick={() => setAsking('key')}>
                Make a new key
              </Button>
            )}
          </Item>
          {edit && (
            <Item title="Disconnect this website" line={`Its key stops working. Booked ${plural(thing)} stay.`}>
              <Button size="sm" variant="ghost" className={`text-red-600 hover:text-red-600 dark:text-red-400 dark:hover:text-red-400 ${TOUCH}`} onClick={() => setAsking('disconnect')}>
                Disconnect
              </Button>
            </Item>
          )}
        </div>
      </section>

      {asking === 'off' && <TurnOffDialog connection={c} things={things} onClose={close} onPage={done(`${c.host} is off`)} />}
      {asking === 'key' && <NewKeyDialog connection={c} onClose={close} onMade={() => void store.reload()} />}
      {asking === 'disconnect' && <DisconnectDialog connection={c} things={things} onClose={close} onPage={done('Disconnected')} />}
      {asking === 'email' && <EmailToDialog connection={c} onClose={close} onPage={done('Saved')} />}
    </>
  )
}

const OnOff = ({ on }: { on: boolean }) => <span className="text-sm text-muted-foreground">{on ? 'On' : 'Off'}</span>

function Item({ title, line, failed, children }: { title: string; line: React.ReactNode; failed?: string | null; children?: React.ReactNode }) {
  return (
    <div className="flex min-h-12 items-center justify-between gap-x-4 gap-y-2 py-2.5 max-sm:flex-wrap">
      <div className="min-w-0 max-sm:flex-1 max-sm:basis-44">
        <p className="text-sm font-medium">{title}</p>
        <div className={`${LINE} break-words`}>{line}</div>
        <Failed>{failed}</Failed>
      </div>
      {children && <div className="flex shrink-0 items-center gap-2">{children}</div>}
    </div>
  )
}

/** "Try again" queues a pass: its answer is looked for this often, this many times. */
const LOOK_MS = 3_000
const LOOKS = 5

/** It has stopped answering: what that means for customers, and what the owner can do now. */
function Trouble({ view, connection: c, store, things, now, say }: { view: WebsitePageView; connection: WebsiteConnectionView; store: WebsiteStore; things: string; now: number; say: (words: string) => void }) {
  const [trying, setTrying] = React.useState(false)
  const [said, setSaid] = React.useState<string | null>(null)
  const [failed, setFailed] = React.useState<string | null>(null)
  const { reload } = store
  const email = useEmailFromHere(() => void reload())
  const alive = React.useRef(true)
  React.useEffect(() => {
    alive.current = true
    return () => void (alive.current = false)
  }, [])
  const tryAgain = async () => {
    setTrying(true)
    setFailed(null)
    setSaid(`Asking ${c.host}`)
    const out = await ask<{ ok: true }>('website-booking/try', 'POST')
    if (!out.ok) {
      setTrying(false)
      setSaid(null)
      return setFailed(out.error)
    }
    for (let i = 0; i < LOOKS; i++) {
      await new Promise((r) => setTimeout(r, LOOK_MS))
      if (!alive.current) return
      const page = await reload()
      if (page?.connection && page.connection.status !== 'not_answering') return say(`${c.host} answers again`)
      if (!alive.current) return
    }
    setTrying(false)
    setSaid('It still doesn’t answer. It’s tried again every 5 minutes.')
  }
  const over = !!c.alone_until && Date.parse(c.alone_until) <= now
  const waiting = c.unheard
  return (
    <section data-website-trouble="" aria-labelledby="website-trouble" className="space-y-3 rounded-2xl border border-border bg-card px-5 py-[18px] shadow-sm max-sm:px-4">
      <div className="flex items-start gap-2.5">
        <TriangleAlert aria-hidden className="mt-0.5 size-[18px] shrink-0 text-amber-600 dark:text-amber-400" />
        <h2 id="website-trouble" className="min-w-0 flex-1 text-base font-medium leading-6">
          Your website hasn’t answered{c.failing_since ? ` since ${atWords(c.failing_since, now)}` : ''}
        </h2>
      </div>
      <p className="text-sm">
        {over ? `It has stopped taking ${things} until it can read your open times again.` : `It can take ${things} for ${ALONE_HOURS} hours from the open times it read last. Customers are told they’ll hear once the time is confirmed.`}
      </p>
      {waiting.length === 1 && <p className="ph-no-capture text-sm">One email is waiting on it: {unheardWords(waiting[0])}.</p>}
      {waiting.length > 1 && (
        <div className="text-sm">
          <p>{waiting.length} emails are waiting on it:</p>
          <ul className="ph-no-capture mt-1 divide-y divide-border">
            {waiting.map((u) => (
              <li key={u.booking_id} className="flex min-h-11 flex-wrap items-center justify-between gap-x-3 gap-y-1 py-1.5">
                <span className="min-w-0 flex-1 basis-52">{unheardWords(u)}</span>
                {view.can_edit && (
                  <Button size="sm" variant="secondary" className={TOUCH} disabled={!!email.busy} onClick={() => void email.start({ bookingId: u.booking_id, name: u.name, email: null, how: 'instead' })}>
                    Email {firstName(u.name)} from here
                  </Button>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
      <p role="status" className="text-sm text-muted-foreground empty:hidden">
        {said}
      </p>
      <Failed>{failed}</Failed>
      <Failed>{email.failed}</Failed>
      {view.can_edit && (
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" className={TOUCH} disabled={trying} onClick={() => void tryAgain()}>
            Try again
          </Button>
          {waiting.length === 1 && (
            <Button size="sm" variant="secondary" className={TOUCH} disabled={!!email.busy} onClick={() => void email.start({ bookingId: waiting[0].booking_id, name: waiting[0].name, email: null, how: 'instead' })}>
              Email {firstName(waiting[0].name)} from here
            </Button>
          )}
          <Button size="sm" variant="ghost" className={TOUCH} onClick={() => void copyWords(troubleNote(c, now))}>
            Copy a note for whoever runs the site
          </Button>
        </div>
      )}
      {email.node}
    </section>
  )
}

/** An email's "Move it", for a booking with no contact to open. */
function MoveOnArrival({ view, store }: { view: WebsitePageView; store: WebsiteStore }) {
  const [booking, setBooking] = React.useState<string | null>(null)
  const [said, setSaid] = React.useState('')
  const edit = view.can_edit
  React.useEffect(() => {
    const came = arrivalFor(null)
    if (!came?.bookingId) return
    endArrival()
    if (came.move && edit) setBooking(came.bookingId)
  }, [edit])
  const load = React.useCallback(() => loadTimes(booking!), [booking])
  const name = view.connection?.unheard.find((u) => u.booking_id === booking)?.name
  const who = name ? `${firstName(name)}’s` : 'this'
  return (
    <>
      <p role="status" className="sr-only">
        {said}
      </p>
      {booking && (
        <TimesPicker
          title={`Move ${who} ${thingOf(view.link?.title ?? '')}`}
          line="These are the open times your website shows too."
          next={`Your website emails ${name ? firstName(name) : 'the customer'}.`}
          none="Nothing is open in the days you take bookings. Change them in Settings, Calls."
          button={(to) => (to ? `Move to ${to}` : 'Move it')}
          load={load}
          save={(start) => saveMove(booking, start)}
          onClose={() => setBooking(null)}
          onDone={() => {
            setBooking(null)
            setSaid('Moved')
            void store.reload()
          }}
        />
      )}
    </>
  )
}
