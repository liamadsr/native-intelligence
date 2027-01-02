'use client'

/** The Visitors tab: how many came, what brought them, what they looked at, and who got in touch. */
import * as React from 'react'
import { ChartNoAxesColumn, Check, Globe } from 'lucide-react'
import { AgentOrb } from '@/components/agent-orb/agent-orb'
import { AskCard, Dot, NoteCard, Pill, Row, Rows } from '@/components/keep-website/parts'
import { copyText } from '@/components/keep-website/steps'
import { openTarget } from '@/lib/chat-cards/open-card'
import { openExternalUrl } from '@/lib/open-external'
import { dayIn, lasted, longDay, longMonth, midDay, plainDay, shortMonth, weekDay } from '@/lib/site-visits/days'
import { sourceName } from '@/lib/site-visits/sources'
import type { Counted, PageRow, Range, SourceRow, VisitorsView, YearCounted } from '@/lib/site-visits/types'
import { PRIVACY_SENTENCE } from '@/lib/site-visits/words'
import { cn } from '@/lib/utils'
import { VisitsChart, type Bar } from './chart'
import { BAR, clockIn, many, whenIn, MUTED, Part, ROW, SourceIcon, Stat, Stats, Unread, VisitRows, whole, todayIn } from './parts'
import type { VisitsAct } from './use-visits'

export type VisitPlace = 'visitors' | 'now' | 'visits' | 'touched' | 'from' | 'counted' | 'google'
export interface VisitsNav {
  go: (to: VisitPlace) => void
  openVisit: (id: string) => void
  openSource: (key: string) => void
  toWebsite: (step: 'home' | 'chat') => void
}
/** Opened from here, the website knows its owner's own device and leaves it out. */
export const ownUrl = (url: string) => `${url.split('#')[0]}#ni-own`
export const openSearch = () => openTarget({ type: 'page', slug: 'seo-search' }, { from: 'website' })

const before = (now: number, then: number | undefined, range: Range): string | null => {
  if (then === undefined) return null
  const d = now - then
  const what = range === 'week' ? 'the week before' : 'the 30 days before'
  return d === 0 ? `The same as ${what}` : `${whole(Math.abs(d))} ${d > 0 ? 'more' : 'fewer'} than ${what}`
}
/** What goes under a typical visit's time. */
export const halfWords = (typical: number | null) => (typical === null ? 'No visit has a time yet' : 'Half stayed longer than that')
const listed = (words: string[]) => (words.length < 2 ? (words[0] ?? '') : `${words.slice(0, -1).join(', ')} and ${words.at(-1)}`)

export function dayBars(days: Counted['days'], today: string): Bar[] {
  const week = days.length <= 7
  return days.map((d, i) => ({
    key: d.day,
    visits: d.visits,
    missed: d.missed,
    open: d.day === today && !d.missed,
    tick: week ? weekDay(d.day) : i % 7 === 0 ? midDay(d.day) : null,
    words: d.missed ? `${longDay(d.day)}: not counted` : `${longDay(d.day)}: ${many(d.visits, 'visit')}${d.day === today ? ' so far' : ''}`,
  }))
}
/** "Not counted on January 4 and 5." Only days after counting began: the ones before are no gap. */
export function missedWords(days: Counted['days'], since: string | null): string | null {
  const gone = days.filter((d) => d.missed && (!since || d.day > since)).map((d) => d.day)
  if (!gone.length) return null
  if (gone.length > 3) return `Not counted on ${gone.length} of these days.`
  return `Not counted on ${listed(gone.map((d, i) => (i && d.slice(0, 7) === gone[i - 1].slice(0, 7) ? String(Number(d.slice(8))) : plainDay(d))))}.`
}

export function Sources({ rows, onOpen }: { rows: readonly SourceRow[]; onOpen: (key: string) => void }) {
  const top = rows.slice(0, rows.length > 7 ? 6 : 7)
  const rest = rows.slice(top.length)
  const most = Math.max(1, ...rows.map((r) => r.people))
  const grid = 'grid w-full grid-cols-[minmax(0,1fr)_56px_84px] items-center gap-3 text-left @2xl:grid-cols-[minmax(0,1fr)_190px_64px_92px]'
  const line = (key: string, name: string, people: number, touched: number) => (
    <>
      <span className="flex min-w-0 items-center gap-[11px]"><SourceIcon source={key} /><span className="truncate text-sm font-medium leading-5">{name}</span></span>
      <span aria-hidden className="hidden @2xl:block"><span className={cn('block h-2 rounded-r', BAR)} style={{ width: `${Math.max(2, (people / most) * 100)}%` }} /></span>
      <span className="text-right text-sm font-medium tabular-nums">{whole(people)}</span>
      <span className="text-right text-sm tabular-nums text-muted-foreground">{whole(touched)}</span>
    </>
  )
  return (
    <>
      <div aria-hidden className={cn(grid, 'pb-1 text-[12.5px] leading-[18px] text-muted-foreground')}><span /><span className="hidden @2xl:block" /><span className="text-right">People</span><span className="text-right">Got in touch</span></div>
      <ul>
        {top.map((r) => (
          <li key={r.key} className="border-t border-foreground/[0.08]">
            <button type="button" aria-label={`${sourceName(r.key)}: ${many(r.people, 'person', 'people')}, ${whole(r.touched)} got in touch`} onClick={() => onOpen(r.key)} className={cn(grid, ROW, 'min-h-[46px] rounded-lg')}>{line(r.key, sourceName(r.key), r.people, r.touched)}</button>
          </li>
        ))}
        {rest.length > 0 && <li className={cn(grid, 'min-h-[46px] border-t border-foreground/[0.08]')}>{line('rest', 'Everywhere else', rest.reduce((n, r) => n + r.people, 0), rest.reduce((n, r) => n + r.touched, 0))}</li>}
      </ul>
    </>
  )
}

export function Pages({ rows, time = true }: { rows: readonly PageRow[]; time?: boolean }) {
  // Where there is room for two numbers, the time goes before who got in touch.
  const grid = cn('grid items-center gap-3', time ? 'grid-cols-[minmax(0,1fr)_56px_96px] @lg:grid-cols-[minmax(0,1fr)_56px_96px_84px]' : 'grid-cols-[minmax(0,1fr)_56px_84px]')
  const touched = cn('text-right', time && 'hidden @lg:block')
  return (
    <>
      <div aria-hidden className={cn(grid, 'pb-1 text-[12.5px] leading-[18px] text-muted-foreground')}><span /><span className="text-right">People</span>{time && <span className="text-right">Time on it</span>}<span className={touched}>Got in touch</span></div>
      <ul>
        {rows.slice(0, 6).map((p) => (
          <li key={p.path} className={cn(grid, 'min-h-[42px] border-t border-foreground/[0.08] text-sm')}>
            <span className="truncate font-medium" title={p.path}>{p.title ?? p.path}</span>
            <span className="text-right font-medium tabular-nums">{whole(p.people)}<span className="sr-only">{p.people === 1 ? ' person' : ' people'}</span></span>
            {time && <span className="whitespace-nowrap text-right tabular-nums text-muted-foreground">{p.typical === null ? '' : <>{lasted(p.typical)}<span className="sr-only"> on it</span></>}</span>}
            <span className={cn(touched, 'tabular-nums text-muted-foreground')}>{whole(p.touched)}<span className="sr-only"> got in touch</span></span>
          </li>
        ))}
      </ul>
    </>
  )
}

function Shares({ rows }: { rows: ReadonlyArray<{ name: string; people: number }> }) {
  const all = rows.reduce((n, r) => n + r.people, 0) || 1
  return (
    <ul>
      {rows.map((r) => (
        <li key={r.name} className="grid min-h-[34px] grid-cols-[minmax(0,1fr)_48px_44px] items-center gap-2.5 border-t border-foreground/[0.08] text-sm">
          <span className="truncate">{r.name}</span>
          <span className="text-right font-medium tabular-nums">{whole(r.people)}<span className="sr-only">{r.people === 1 ? ' person' : ' people'}</span></span>
          <span className="text-right text-[13px] tabular-nums text-muted-foreground">{Math.round((r.people / all) * 100)}%</span>
        </li>
      ))}
    </ul>
  )
}
const DEVICES = { phone: 'Phone', computer: 'Computer', tablet: 'Tablet' } as const

function Footer({ leftOut, nav }: { leftOut: number | null; nav: VisitsNav }) {
  return (
    <div className="flex flex-wrap items-center gap-3.5 pt-0.5">
      <p className={cn('min-w-[240px] flex-1', MUTED)}>
        No cookies, and {leftOut ? `${many(leftOut, 'robot')} ${leftOut === 1 ? 'is' : 'are'} left out` : 'robots are left out'}. Towns by <a href="https://db-ip.com" target="_blank" rel="noreferrer" className="underline underline-offset-2">DB-IP</a>, which can be a town or two off.
      </p>
      <Pill size="sm" variant="secondary" onClick={() => nav.go('counted')}>What’s counted</Pill>
    </div>
  )
}

function CountedPage({ v, c, range, nav }: { v: VisitorsView; c: Counted; range: Range; nav: VisitsNav }) {
  const today = todayIn(v.zone)
  const since = v.since ? dayIn(Date.parse(v.since), v.zone) : null
  const started = since && c.days[0] && since > c.days[0].day ? `Since counting began on ${plainDay(since)}` : null
  const until = v.gone?.since ?? v.stoppedAt
  const paused = until ? `Until ${whenIn(until, v.zone)}` : null
  const device = (Object.keys(DEVICES) as Array<keyof typeof DEVICES>).filter((k) => c.devices[k]).map((k) => ({ name: DEVICES[k], people: c.devices[k]! }))
  const mostUsed = [...device].sort((a, b) => b.people - a.people)[0]
  const devicesAll = device.reduce((n, d) => n + d.people, 0)
  const missed = missedWords(c.days, since)
  return (
    <>
      <Stats>
        <Stat value={whole(c.people)} label={c.people === 1 ? 'person came' : 'people came'} line={paused ?? before(c.people, c.earlier?.people, range) ?? started ?? (range === 'week' ? 'In the last 7 days' : 'In the last 30 days')} />
        <Stat value={c.typical === null ? 'None yet' : lasted(c.typical)} label="on a typical visit" line={halfWords(c.typical)} />
        <Stat value={whole(c.touched)} label="got in touch" line={paused ? 'Forms and calls still reach you' : (before(c.touched, c.earlier?.touched, range) ?? started ?? 'By form, chat, booking or phone')} onOpen={() => nav.go('touched')} />
        {!paused && <Stat dot={v.now.people > 0} value={whole(v.now.people)} label="on it right now" line={v.now.waiting ? `${v.now.waiting === 1 ? 'One is' : `${v.now.waiting} are`} waiting for you` : v.now.people ? 'Nobody is waiting for you' : 'They show up within seconds'} onOpen={() => nav.go('now')} />}
      </Stats>
      <section aria-label="Visits each day" className="rounded-3xl border border-foreground/[0.1] px-[18px] py-4">
        <div className="mb-5 flex items-end gap-4">
          <div className="min-w-0 flex-1">
            <h2 className="text-sm font-semibold leading-5">Visits each day</h2>
            <p className="mt-0.5 text-[13px] leading-[18px] text-muted-foreground">{missed ?? `${whole(c.visits)} in all.${c.visits > c.people ? ' Some people came more than once.' : ''}`}</p>
          </div>
          {v.state !== 'empty' && <Pill size="sm" variant="ghost" onClick={() => nav.go('visits')}>Every visit</Pill>}
        </div>
        <VisitsChart label="Visits each day" bars={dayBars(c.days, today)} />
      </section>
      {c.sources.length > 0 && <Part title="Where they came from"><Sources rows={c.sources} onOpen={nav.openSource} /></Part>}
      {range !== 'week' && c.pages.length > 0 && <Part title="What they looked at" line="The time is how long half of them stayed on that page, or longer."><Pages rows={c.pages} /></Part>}
      {range !== 'week' && v.touchedRows.length > 0 && (
        <Part title="Who got in touch" line={`${many(c.touched, 'person', 'people')}. Names show once somebody leaves one.`} action={<Pill size="sm" variant="ghost" onClick={() => nav.go('touched')}>See everyone</Pill>}>
          <VisitRows days rows={v.touchedRows} zone={v.zone} onOpen={nav.openVisit} />
        </Part>
      )}
      {range !== 'week' && (c.places.length > 0 || device.length > 0) && (
        <div className="flex flex-col gap-6 @2xl:flex-row @2xl:gap-8">
          {c.places.length > 0 && <Part className="flex-1" title="Where they were" line="Going by their internet connection"><Shares rows={c.places} /></Part>}
          {device.length > 0 && <Part className="flex-1" title="What they used" line={mostUsed && mostUsed.people > devicesAll / 2 ? `Most people see the ${mostUsed.name.toLowerCase()} version` : undefined}><Shares rows={device} /></Part>}
        </div>
      )}
      <Footer leftOut={c.leftOut} nav={nav} />
    </>
  )
}

export function googleSpan(months: YearCounted['months']): string | null {
  const g = months.filter((m) => m.google).map((m) => longMonth(m.month))
  return g.length ? `${g.length === 1 ? g[0] : `${g[0]} to ${g.at(-1)}`} came from Google Analytics` : null
}
function YearPage({ v, y, nav }: { v: VisitorsView; y: YearCounted; nav: VisitsNav }) {
  const thisMonth = todayIn(v.zone).slice(0, 7)
  return (
    <>
      <Stats>
        <Stat value={whole(y.visits)} label="visits" line="Over a year we count visits, not people" />
        <Stat value={y.typical === null ? 'None yet' : lasted(y.typical)} label="on a typical visit" line={halfWords(y.typical)} />
        <Stat value={whole(y.touched)} label="got in touch" line={`Since counting began in ${longMonth(y.since)}`} />
        {v.state !== 'stopped' && !v.gone && <Stat dot={v.now.people > 0} value={whole(v.now.people)} label="on it right now" line={v.now.waiting ? `${v.now.waiting === 1 ? 'One is' : `${v.now.waiting} are`} waiting for you` : 'They show up within seconds'} onOpen={() => nav.go('now')} />}
      </Stats>
      <section aria-label="Visits each month" className="rounded-3xl border border-foreground/[0.1] px-[18px] py-4">
        <h2 className="text-sm font-semibold leading-5">Visits each month</h2>
        <p className="mb-5 mt-0.5 text-[13px] leading-[18px] text-muted-foreground">{googleSpan(y.months) ?? `Counting began in ${longMonth(y.since)}`}</p>
        <VisitsChart label="Visits each month" bars={y.months.map((m) => ({ key: m.month, visits: m.visits, tick: shortMonth(m.month), open: m.month === thisMonth, words: `${shortMonth(m.month)}: ${many(m.visits, 'visit')}${m.google ? ', from Google Analytics' : m.month === thisMonth ? ' so far' : ''}` }))} />
      </section>
      {y.stoodOut.length > 0 && (
        <Part title="The months that stood out">
          <ul>{y.stoodOut.map((m) => <li key={m.month} className="flex min-h-[50px] items-center gap-4 border-t border-foreground/[0.08] text-sm"><span className="w-10 shrink-0 text-muted-foreground">{shortMonth(m.month)}</span><span><span className="block font-medium leading-5">{m.title}</span><span className={cn('block', MUTED)}>{m.line}</span></span></li>)}</ul>
        </Part>
      )}
      {v.google !== 'on' && v.canChange && <Rows><Row icon={ChartNoAxesColumn} title="Google Analytics" line={v.google ? 'Its connection stopped working, so the earlier months are missing.' : 'Fill in the months before you started counting here.'}><Pill size="sm" variant="secondary" onClick={() => nav.go('google')}>{v.google ? 'Connect again' : 'Connect'}</Pill></Row></Rows>}
      <Footer leftOut={null} nav={nav} />
    </>
  )
}

// ── Before there is anything to show ─────────────────────────────────────────

const Empty = ({ title, children, actions, orb = true }: { title: string; children: React.ReactNode; actions?: React.ReactNode; orb?: boolean }) => (
  <div className="mx-auto flex w-full max-w-[560px] flex-col items-center pt-8 text-center">
    {orb && <AgentOrb state="resting" size={56} watched />}
    <h1 className="mt-5 text-balance font-heading text-[28px] font-light leading-9 sm:text-[32px] sm:leading-10">{title}</h1>
    <p className="mb-6 mt-3 max-w-[460px] text-[15px] leading-[23px] text-muted-foreground">{children}</p>
    {actions && <div className="flex flex-wrap justify-center gap-2">{actions}</div>}
  </div>
)
const OWNER = 'An owner or admin of the workspace can turn it on.'

/** The sentence for their privacy page, read before anything is counted. */
export function PrivacySentence({ v, act, busy, changing }: { v: VisitorsView; act: VisitsAct; busy: string | null; changing: boolean }) {
  const [asked, setAsked] = React.useState(false)
  return (
    <div className="flex flex-col gap-2.5">
      <blockquote className="rounded-2xl bg-foreground/[0.04] px-4 py-3 text-sm leading-[22px]">{PRIVACY_SENTENCE}</blockquote>
      <div className="flex flex-wrap items-center gap-2">
        <Pill size="sm" variant="secondary" onClick={() => copyText(PRIVACY_SENTENCE, 'Sentence copied')}>Copy it</Pill>
        {v.github && v.canChange && !asked && !changing && <Pill size="sm" variant="secondary" disabled={!!busy} onClick={() => void act({ do: 'privacy' }).then((ok) => ok && setAsked(true))}>Put it on my website</Pill>}
        {asked && <span className={MUTED}>{v.agent} is writing the change. It waits for your yes before it’s online.</span>}
      </div>
    </div>
  )
}

function Ask({ v, act, busy, changing }: { v: VisitorsView; act: VisitsAct; busy: string | null; changing: boolean }) {
  const [read, setRead] = React.useState(false)
  const later = v.state === 'later'
  if (!v.canChange) return <Empty title="Your visitors show up here">{OWNER}</Empty>
  const facts = [
    ['It counts', 'Pages opened, how long they stay, where they came from, their town, and whether they wrote, booked or tapped your number'],
    ['It doesn’t', 'Set cookies, follow people to other websites, or see what they type'],
    ['Your privacy page', v.github ? 'Gets one sentence that says so. You can read it first.' : 'Needs one sentence that says so. You can read it here.'],
  ]
  return (
    <>
      <AskCard
        title="Count the visits to your website?"
        watched
        actions={
          <>
            <Pill disabled={!!busy} onClick={() => void act({ do: 'start' })}>Start counting</Pill>
            <Pill variant="secondary" aria-expanded={read} onClick={() => setRead(!read)}>{read ? 'Hide the sentence' : 'Read the sentence'}</Pill>
            {!later && <Pill variant="ghost" disabled={!!busy} onClick={() => void act({ do: 'not_now' })}>Not now</Pill>}
            <span className={cn('ml-auto', MUTED)}>You can stop any time</span>
          </>
        }
      >
        <p>Your chat’s line of code can do this too, so there’s nothing else to put on.</p>
        <dl className="my-3 flex flex-col gap-2">{facts.map(([t, d]) => <div key={t} className="grid gap-x-4 @xl:grid-cols-[130px_1fr]"><dt className="text-muted-foreground">{t}</dt><dd>{d}</dd></div>)}</dl>
        {read && <PrivacySentence v={v} act={act} busy={busy} changing={changing} />}
      </AskCard>
      <p className="py-10 text-center text-sm text-muted-foreground">Your visitors show up here.</p>
    </>
  )
}

function Nobody({ v, nav }: { v: VisitorsView; nav: VisitsNav }) {
  return (
    <>
      <Empty title="Nobody yet" actions={<>{v.website && <Pill onClick={() => void openExternalUrl(v.website!)}>Open my website</Pill>}<Pill variant="ghost" onClick={() => nav.go('counted')}>What’s counted</Pill></>}>
        Counting started {v.since && dayIn(Date.parse(v.since), v.zone) !== todayIn(v.zone) ? `on ${plainDay(dayIn(Date.parse(v.since), v.zone))}` : `at ${v.since ? clockIn(v.since, v.zone) : ''}`}. A visit shows up here a few seconds after it starts. Open your website on your phone to try it.
      </Empty>
      <Rows>
        <Row icon={v.seenAt ? Check : Globe} title={v.gone ? 'The line is gone from your website' : v.seenAt ? 'The line is on your website' : 'We haven’t seen the line on your website yet'} line={v.seenAt ? `Last heard from it ${dayIn(Date.parse(v.seenAt), v.zone) === todayIn(v.zone) ? '' : `on ${plainDay(dayIn(Date.parse(v.seenAt), v.zone))} `}at ${clockIn(v.seenAt, v.zone)}` : 'It can take a few minutes after you put it on.'}><Dot tone={v.gone ? 'warn' : v.seenAt ? 'good' : 'idle'}>{v.gone ? 'Needs a look' : v.seenAt ? 'Working' : 'Waiting'}</Dot></Row>
        {!v.google && v.canChange && <Row icon={ChartNoAxesColumn} title="Google Analytics" line="Fill in the months before today. You sign in to Google once."><Pill size="sm" variant="secondary" onClick={() => nav.go('google')}>Connect</Pill></Row>}
      </Rows>
    </>
  )
}

function Gone({ v, act, busy, nav, onLater }: { v: VisitorsView; act: VisitsAct; busy: string | null; nav: VisitsNav; onLater: () => void }) {
  const g = v.gone!
  return (
    <AskCard
      title="Put the line back on your website?"
      watched
      actions={
        <>
          {v.canChange && <Pill disabled={!!busy} onClick={() => (v.github ? void act({ do: 'put_back' }) : nav.toWebsite('chat'))}>Put it back</Pill>}
          {v.website && <Pill variant="secondary" onClick={() => void openExternalUrl(ownUrl(v.website!))}>Show me the page</Pill>}
          <Pill variant="ghost" onClick={onLater}>Not now</Pill>
        </>
      }
    >
      Nobody has been counted {g.since ? `since ${whenIn(g.since, v.zone)}` : 'for a while'}{g.usual ? `, and you usually get about ${many(g.usual, 'visit')} a day` : ''}. Our line is no longer on your page, which happens when somebody changes the website.{g.chat ? ' The chat is gone for the same reason.' : ''}
    </AskCard>
  )
}

/** `changing`: a change to the website waits for an answer, and a second one can't start. `later`: they said not now to putting the line back. */
export function VisitorsMain({ v, failed, range, act, busy, nav, onRetry, changing = false, later = false, onLater }: { v: VisitorsView | null; failed: boolean; range: Range; act: VisitsAct; busy: string | null; nav: VisitsNav; onRetry: () => void; changing?: boolean; later?: boolean; onLater: () => void }) {
  if (!v) return <Unread failed={failed} onRetry={onRetry} />
  if (v.state === 'no_website')
    return <Empty title="See who comes to your website" actions={v.canChange && <Pill onClick={() => nav.toWebsite('home')}>Connect my website</Pill>}>How many people came, what brought them, and which of them wrote, called or booked. It needs a website first.</Empty>
  if (v.state === 'no_line')
    return <Empty title="See who comes to your website" actions={v.canChange && <Pill onClick={() => nav.toWebsite('chat')}>Set up the chat</Pill>}>{v.canChange ? 'It’s counted by the same line of code as your website’s chat, and that line isn’t on your website yet.' : OWNER}</Empty>
  if (v.state === 'ask' || v.state === 'later') return <Ask v={v} act={act} busy={busy} changing={changing} />
  return (
    <>
      {v.gone && !later && !changing && <Gone v={v} act={act} busy={busy} nav={nav} onLater={onLater} />}
      {v.state === 'stopped' && <NoteCard title="Counting is stopped" actions={v.canChange && <><Pill disabled={!!busy} onClick={() => void act({ do: 'start' })}>Start again</Pill><Pill variant="ghost" onClick={() => nav.go('counted')}>What’s counted</Pill></>}>What was counted stays here until you delete it.</NoteCard>}
      {v.full && <NoteCard warn>Today is unusually busy. Everyone still counts in the totals, but not every visit is listed by itself until tomorrow.</NoteCard>}
      {v.counted ? <CountedPage v={v} c={v.counted} range={range} nav={nav} /> : v.year ? <YearPage v={v} y={v.year} nav={nav} /> : v.state === 'empty' ? <Nobody v={v} nav={nav} /> : null}
    </>
  )
}
