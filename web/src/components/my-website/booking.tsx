'use client'

/**
 * The Website page's Booking tab: whether people can book on the website, what
 * they can book, the calendar it goes on and the emails about it. What can be
 * booked are the owner's booking links, edited in the same dialog as in
 * Settings. Turning it on, and any change to it, waits for the yes the page
 * asks for above (page.tsx Asks); turning it off is confirmed here.
 */
import * as React from 'react'
import { CalendarCheck, CalendarX2, Clock, Copy, FileText, Handshake, Pencil, Plus, type LucideIcon } from 'lucide-react'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import { Switch } from '@/components/ui/switch'
import { askInChat } from '@/lib/chat/ask-in-chat'
import { openExternalUrl } from '@/lib/open-external'
import type { BookingAction, BookingView, ComingUp } from '@/lib/sites/booking/view-types'
import { SITE_LIMITS } from '@/lib/sites/types'
import { toast } from '@/lib/toast'
import { cn } from '@/lib/utils'
import { LinkEditor, type LinkToEdit } from './link-editor'
import { NoteCard, OnlineDot, Pill } from './parts'

const READ_MS = 15_000

/** The tab's own read: again when the website changed, and now and then while it is in front (someone may book). */
export function useBooking(on: boolean, stamp: string) {
  const [view, setView] = React.useState<BookingView | null>(null)
  const [failed, setFailed] = React.useState(false)
  const seq = React.useRef(0)
  const reload = React.useCallback(async () => {
    const n = ++seq.current
    const res = await fetch('/api/account/my-website/booking').catch(() => null)
    const json = res?.ok ? ((await res.json().catch(() => null)) as BookingView | null) : null
    if (n !== seq.current) return
    setFailed(!json)
    if (json) setView((now) => (JSON.stringify(now) === JSON.stringify(json) ? now : json))
  }, [])
  React.useEffect(() => {
    if (!on) return
    void reload()
    const timer = setInterval(() => document.visibilityState === 'visible' && void reload(), READ_MS)
    return () => clearInterval(timer)
  }, [on, stamp, reload])
  return { view, failed, reload }
}

const day = (iso: string, zone: string) => new Intl.DateTimeFormat('en-US', { timeZone: zone, weekday: 'long', month: 'long', day: 'numeric' }).format(new Date(iso))
function span(c: ComingUp, zone: string): string {
  const at = (iso: string) => new Intl.DateTimeFormat('en-US', { timeZone: zone, hour: 'numeric', minute: '2-digit' }).format(new Date(iso)).replace(/\s/g, ' ')
  const [a, b] = [at(c.start), at(c.end)]
  return `${a.slice(-2) === b.slice(-2) ? a.slice(0, -3) : a} to ${b}`
}
const COUNT = ['', '', 'two', 'three', 'four']
const theyStay = (n: number) => (n === 0 ? 'You can turn it on again whenever you like.' : n === 1 ? 'The booking you have stays.' : `The ${COUNT[n] ? `${COUNT[n]} ` : ''}bookings you have stay.`)
const PROVIDER = { google: 'Google Calendar', microsoft: 'Outlook' } as const

function Part({ title, hint, action, children }: { title: string; hint?: string; action?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section aria-label={title}>
      <div className="flex items-end gap-4">
        <div className="min-w-0 flex-1">
          <h2 className="text-sm font-semibold leading-5">{title}</h2>
          {hint && <p className="mt-0.5 text-[13px] leading-[18px] text-muted-foreground">{hint}</p>}
        </div>
        {action}
      </div>
      <ul className="mt-2.5 divide-y divide-foreground/[0.08] rounded-[14px] border border-foreground/[0.1]">{children}</ul>
    </section>
  )
}
function Line({ title, line, children }: { title: string; line: React.ReactNode; children?: React.ReactNode }) {
  return (
    <li className="flex min-h-[58px] items-center gap-3.5 px-4 py-2">
      <div className="min-w-0 flex-1 text-sm leading-5">
        <p className="break-words font-medium">{title}</p>
        <p className="break-words text-[13px] leading-[19px] text-muted-foreground">{line}</p>
      </div>
      {children}
    </li>
  )
}
const ICON = 'relative grid size-7 shrink-0 place-items-center rounded-lg text-muted-foreground transition-colors before:absolute before:-inset-1 hover:bg-foreground/[0.06] hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring'

export interface SiteBookingProps {
  view: BookingView
  canChange: boolean
  busy: boolean
  narrow: boolean
  act: (a: BookingAction) => Promise<boolean>
  reload: () => Promise<void>
  onCalendar: () => void
  onConnect: () => void
  onPages: () => void
  /** The Book page as it would ask for days, under "Until then". */
  preview: React.ReactNode
}

/** People can book: what is coming, what they can book, where it goes. */
function On({ view, canChange, busy, act, reload, onCalendar, onConnect }: SiteBookingProps) {
  const [off, setOff] = React.useState(false)
  const [edit, setEdit] = React.useState<LinkToEdit | null>(null)
  // What was asked for last, until the next read says so: a second switch right after builds on it.
  const [sent, setSent] = React.useState<{ over: BookingView; links: string[] } | null>(null)
  const asked = sent?.over === view ? sent.links : null
  const isOn = (t: BookingView['things'][number]) => (asked ? asked.includes(t.id) : t.on)
  const picked = view.things.filter(isOn)
  const can = canChange && !busy
  const { calendar } = view
  const toggle = (id: string, on: boolean) => {
    const links = on ? [...picked.map((t) => t.id), id] : picked.filter((t) => t.id !== id).map((t) => t.id)
    if (!links.length) return setOff(true)
    if (links.length > SITE_LIMITS.bookable) return void toast.error(`People can pick from ${SITE_LIMITS.bookable} things at most. Take one off first.`)
    void act({ do: 'links', links }).then((ok) => ok && setSent({ over: view, links }))
  }
  return (
    <div className="flex flex-col gap-6">
      <section className="flex flex-wrap items-center gap-x-4 gap-y-3 rounded-2xl border border-foreground/[0.1] px-5 py-[18px]">
        <div className="min-w-[200px] flex-1">
          <h2 className="text-base font-medium leading-6">{view.live ? 'People can book on your website' : 'Booking isn’t online yet'}</h2>
          <p className="break-all text-sm leading-5 text-muted-foreground">{view.host}</p>
        </div>
        <div className="flex shrink-0 items-center gap-4">
          {view.live && <Pill size="sm" variant="secondary" onClick={() => void openExternalUrl(view.url)}>See the page</Pill>}
          <Switch checked={view.on} disabled={!can} aria-label="Booking on your website" onCheckedChange={(on) => (on ? void act({ do: 'on' }) : setOff(true))} />
        </div>
      </section>

      {calendar?.state === 'signed_out' && (
        <NoteCard warn title="Your website can’t see your calendar" actions={view.mine && <Pill onClick={onConnect}>Sign in again</Pill>}>
          Sign in to {PROVIDER[calendar.provider]} again. Until then your Book page asks people which days suit them, so nobody gets a time you can’t keep.
        </NoteCard>
      )}

      {view.coming.length > 0 && (
        <Part title="Coming up" action={<Pill size="sm" variant="ghost" onClick={onCalendar}>See all in Calendar</Pill>}>
          {view.coming.map((c) => (
            <li key={c.id} className="flex min-h-[58px] flex-wrap items-center gap-x-3.5 gap-y-1 px-4 py-2 text-sm leading-5">
              <div className="w-[182px] shrink-0">
                <p className="font-medium">{day(c.start, view.zone)}</p>
                <p className="text-[13px] leading-[19px] text-muted-foreground">{span(c, view.zone)}</p>
              </div>
              <div className="min-w-[150px] flex-1">
                <p className="break-words font-medium">{c.name}</p>
                <p className="break-words text-[13px] leading-[19px] text-muted-foreground">{c.title}{c.onSite && ', booked on your website'}</p>
              </div>
              {c.asked ? <span className="text-[13px] text-muted-foreground">Waits for your yes</span> : <OnlineDot>Booked</OnlineDot>}
            </li>
          ))}
        </Part>
      )}

      <Part
        title="What people can book"
        hint="Each one has its own length, place, hours and questions."
        action={canChange && view.mine && <Pill size="sm" variant="ghost" className="gap-1" onClick={() => setEdit('new')}><Plus aria-hidden className="size-3.5" />Add one</Pill>}
      >
        {view.things.map((t) => (
          <Line key={t.id} title={t.title} line={t.blocked === 'off' ? `${t.line}. Turned off as a booking link.` : t.blocked === 'words' ? 'It can’t be on your website as it is worded.' : t.line}>
            {t.on && view.live && (
              <button type="button" className={ICON} aria-label={`Copy the link to ${t.title}`} title="Copy the link" onClick={() => void navigator.clipboard.writeText(`${view.url}?what=${t.id}`).then(() => toast.success('Link copied'), () => toast.error('The link didn’t copy.'))}>
                <Copy className="size-3.5" strokeWidth={1.75} />
              </button>
            )}
            {canChange && (
              <button type="button" className={ICON} aria-label={`Change ${t.title}`} title="Change it" onClick={() => setEdit(t.id)}>
                <Pencil className="size-3.5" strokeWidth={1.75} />
              </button>
            )}
            <Switch checked={isOn(t)} disabled={!can || (!isOn(t) && !!t.blocked)} aria-label={`${t.title} is on your website`} onCheckedChange={(on) => toggle(t.id, on)} />
          </Line>
        ))}
        {!view.things.length && <Line title="Nothing yet" line="Until there is, your Book page asks people which days suit them." />}
      </Part>

      <Part title={view.mine ? 'Your calendar and your email' : 'The calendar and the emails'}>
        {calendar ? (
          <Line title={`${calendar.label}, ${PROVIDER[calendar.provider]}`} line="Bookings go here, and anything on it takes that time off your website.">
            {view.mine && <Pill size="sm" variant="ghost" onClick={onConnect}>Change</Pill>}
          </Line>
        ) : (
          <Line title="No calendar connected" line="Until there is one, your Book page asks people which days suit them.">
            {view.mine && <Pill size="sm" variant="secondary" onClick={onConnect}>Connect a calendar</Pill>}
          </Line>
        )}
        <Line title={view.mine ? 'Email you about each booking' : 'Email the owner about each booking'} line={view.email.address ?? 'It goes to the website’s owner.'}>
          <Switch checked={view.email.on} disabled={!can} aria-label="Email about each booking" onCheckedChange={(on) => void act({ do: 'email', on }).then(reload)} />
        </Line>
        {picked.length > 0 && (
          <Line title="Ask you before a booking counts" line={picked.every((t) => t.asksFirst) ? 'On, so people wait for your yes.' : picked.some((t) => t.asksFirst) ? 'On for some of them.' : 'Off, so people know right away.'}>
            <Switch checked={picked.every((t) => t.asksFirst)} disabled={!can} aria-label="Ask you before a booking counts" onCheckedChange={(on) => void act({ do: 'ask_first', on }).then(reload)} />
          </Line>
        )}
      </Part>

      <ConfirmDialog
        open={off}
        onOpenChange={setOff}
        title="Turn off booking on your website?"
        description={`The Book page and the button go away. ${theyStay(view.coming.filter((c) => c.onSite).length)}`}
        confirmLabel="Turn it off"
        cancelLabel="Keep it on"
        onConfirm={() => {
          setOff(false)
          void act({ do: 'off' })
        }}
      />
      <LinkEditor
        edit={edit}
        onClose={() => setEdit(null)}
        onSaved={async (made) => {
          // A new one goes on the website with the next yes, while there is room.
          if (made && view.on && picked.length < SITE_LIMITS.bookable) await act({ do: 'links', links: [...picked.map((t) => t.id), made] })
          await reload()
        }}
      />
    </div>
  )
}

function Setup({ icon: Icon, title, line, children }: { icon: LucideIcon; title: string; line: string; children?: React.ReactNode }) {
  return (
    <li className="flex min-h-14 items-center gap-3 border-t border-foreground/[0.08] py-2.5">
      <Icon aria-hidden className="size-4 shrink-0 text-muted-foreground" strokeWidth={1.75} />
      <div className="min-w-0 flex-1 text-sm leading-5">
        <p className="break-words font-medium">{title}</p>
        <p className="break-words text-muted-foreground">{line}</p>
      </div>
      {children}
    </li>
  )
}

/** Booking is off, and there is a calendar: what the agent would set up, and one button. */
function Start({ view, canChange, busy, act, reload, onPages }: SiteBookingProps) {
  const [edit, setEdit] = React.useState<LinkToEdit | null>(null)
  const ready = view.things.filter((t) => !t.blocked).slice(0, SITE_LIMITS.bookable)
  const first = ready[0]
  const change = (what: string, run: () => void) =>
    canChange && (
      <Pill size="sm" variant="secondary" aria-label={`Change: ${what}`} onClick={run}>
        Change
      </Pill>
    )
  const editFirst = () => (first ? setEdit(first.id) : askInChat('People should be able to book…'))
  return (
    <div className="mx-auto flex w-full max-w-[600px] flex-col pb-10 pt-8">
      <h2 className="text-balance text-center font-heading text-[30px] font-light leading-9 sm:text-4xl sm:leading-[42px]">Let people book a time on your website</h2>
      <p className="mx-auto mt-3 max-w-[440px] text-center text-base leading-[25px] text-muted-foreground">They pick a free time on your own pages. It goes on your calendar, and you get an email.</p>
      <h3 className="mt-8 pb-2 text-sm font-semibold">What your agent would set up</h3>
      <ul>
        {ready.length ? (
          ready.map((t) => (
            <Setup key={t.id} icon={Handshake} title={t.title} line={t.line}>
              {change(t.title, () => setEdit(t.id))}
            </Setup>
          ))
        ) : (
          view.first && <Setup icon={Handshake} title={view.first.title} line={view.first.line}>{change(view.first.title, editFirst)}</Setup>
        )}
        <Setup icon={Clock} title={view.hours} line={view.ahead}>{change('the hours', editFirst)}</Setup>
        <Setup icon={CalendarCheck} title={view.calendar ? `${view.calendar.label}, ${PROVIDER[view.calendar.provider]}` : 'Your calendar'} line="Connected. Times you’re busy don’t show.">
          <OnlineDot>Ready</OnlineDot>
        </Setup>
        <Setup icon={FileText} title="A Book page, and a button on every page" line="Your form stays where it is" />
      </ul>
      {canChange ? (
        <div className="mt-7 flex flex-wrap justify-center gap-2">
          <Pill className="h-11 px-6" disabled={busy} onClick={() => void act({ do: 'on' })}>Show me the page</Pill>
          <Pill variant="ghost" className="h-11 px-5" onClick={onPages}>Not now</Pill>
        </div>
      ) : (
        <p className="mt-7 text-center text-sm text-muted-foreground">The workspace’s owner or an admin can turn it on.</p>
      )}
      <LinkEditor edit={edit} onClose={() => setEdit(null)} onSaved={reload} />
    </div>
  )
}

/** No calendar, or one that signed out: nothing can be offered as free, so the page can only ask. */
function NoCalendar({ view, canChange, busy, act, onConnect, preview }: SiteBookingProps) {
  const ended = view.calendar
  return (
    <div className="flex flex-col gap-6">
      <section aria-label="Connect a calendar" className="flex flex-col gap-3 rounded-3xl border border-foreground/[0.1] px-5 py-4">
        <h2 className="flex items-center gap-2.5 text-base font-medium leading-6">
          <CalendarX2 aria-hidden className="size-5 shrink-0" strokeWidth={1.75} />
          {ended ? `Sign in to ${PROVIDER[ended.provider]} again to take bookings` : 'Connect a calendar to take bookings'}
        </h2>
        <p className="text-sm leading-[22px] text-muted-foreground">Your website has to know when you’re busy, or two people could get the same hour.</p>
        {view.mine ? (
          <div className="flex flex-wrap gap-2">
            {ended ? (
              <Pill onClick={onConnect}>Sign in again</Pill>
            ) : (
              <>
                <Pill onClick={onConnect}>Connect Google Calendar</Pill>
                <Pill variant="secondary" onClick={onConnect}>Connect Outlook</Pill>
              </>
            )}
          </div>
        ) : (
          <p className="text-sm">The website’s owner connects theirs in Settings, Connectors.</p>
        )}
      </section>
      <Part title="Until then">
        <Line title="People ask for a time" line="Your Book page asks which days suit them. Each one lands in Leads, and you write back.">
          <Switch checked={view.on} disabled={!canChange || busy} aria-label="People ask for a time" onCheckedChange={(on) => void act({ do: on ? 'on' : 'off' })} />
        </Line>
      </Part>
      {preview}
    </div>
  )
}

export function SiteBooking(props: SiteBookingProps) {
  const { view } = props
  if (view.on || view.live) return <On {...props} />
  return view.calendar?.state === 'ready' ? <Start {...props} /> : <NoCalendar {...props} />
}

export function BookingFailed({ onAgain, className }: { onAgain: () => void; className?: string }) {
  return (
    <div className={cn('flex items-center gap-3 text-sm text-muted-foreground', className)}>
      Booking didn’t load.
      <Pill size="sm" variant="secondary" onClick={onAgain}>Try again</Pill>
    </div>
  )
}
