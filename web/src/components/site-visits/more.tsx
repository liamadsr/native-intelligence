'use client'

/** The screens behind the Visitors tab: right now, every visit, one visit, one source, and what's counted. */
import * as React from 'react'
import { CalendarCheck, FileText, Globe, MapPin, MessagesSquare, MousePointerClick, CircleStop, ShieldCheck, Smartphone, Timer, Trash2, ChartNoAxesColumn } from 'lucide-react'
import { Dot, Pill, Row, Rows, Switcher } from '@/components/keep-website/parts'
import { copyText } from '@/components/keep-website/steps'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import { DropdownMenu, DropdownMenuContent, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { openTarget } from '@/lib/chat-cards/open-card'
import { openExternalUrl } from '@/lib/open-external'
import { dayIn, lasted, plainDay } from '@/lib/site-visits/days'
import { sourceName } from '@/lib/site-visits/sources'
import { KEEP_DAYS, type NowRow, type Range, type SourceView, type VisitorsView, type VisitRow, type VisitStep, type VisitView } from '@/lib/site-visits/types'
import { howWords } from '@/lib/site-visits/words'
import { toast } from '@/lib/toast'
import { cn } from '@/lib/utils'
import { halfWords, openSearch, ownUrl, Pages, PrivacySentence, type VisitsNav } from './main'
import { BAR, clockIn, DayRows, Face, headOf, many, MUTED, Part, ROW, Stat, Stats, Unread, VisitRows, whole, todayIn } from './parts'
import { useRead, VISITS_URL, type VisitsAct } from './use-visits'

const Nothing = ({ children }: { children: React.ReactNode }) => <p className="py-12 text-center text-sm text-muted-foreground">{children}</p>

// ── Right now ────────────────────────────────────────────────────────────────

export function NowPage({ inFront, nav }: { inFront: boolean; nav: VisitsNav }) {
  const { data, failed, reload } = useRead<{ here: NowRow[]; earlier: VisitRow[]; zone: string }>(`${VISITS_URL}?now=1`, inFront)
  if (!data) return <Unread failed={failed} onRetry={() => void reload()} />
  const grid = 'grid w-[calc(100%+16px)] grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3.5 text-left @2xl:grid-cols-[minmax(0,1fr)_150px_86px_130px]'
  return (
    <>
      <section aria-label="On your website right now">
        {data.here.length > 0 && <div aria-hidden className={cn(grid, '-mx-2 hidden px-2 pb-1.5 text-[12.5px] leading-[18px] text-muted-foreground @2xl:grid')}><span /><span>Reading</span><span>Here for</span><span /></div>}
        <ul>
          {data.here.map((r) => (
            <li key={r.id} className="border-t border-foreground/[0.08]">
              <button type="button" onClick={() => nav.openVisit(r.id)} className={cn(grid, '-mx-2 min-h-[62px] rounded-lg px-2 py-[7px]', ROW)}>
                <span className="flex min-w-0 items-center gap-3">
                  <Face name={r.name} />
                  <span className="min-w-0">
                    <span className="block truncate text-sm font-medium leading-5">{r.who}</span>
                    <span className={cn('block truncate', MUTED)}>{r.line}</span>
                    <span className={cn('block truncate @2xl:hidden', MUTED)}>Reading {r.reading}, {lasted(r.seconds)}</span>
                  </span>
                </span>
                <span className="hidden truncate text-sm @2xl:block">{r.reading}</span>
                <span className="hidden text-sm tabular-nums text-muted-foreground @2xl:block">{lasted(r.seconds)}</span>
                <span className="flex justify-end">{r.state && <Dot tone={r.state === 'waiting' ? 'warn' : 'good'}>{r.state === 'waiting' ? 'Waiting for you' : 'In the chat'}</Dot>}</span>
              </button>
            </li>
          ))}
        </ul>
        {!data.here.length && <Nothing>Nobody is on your website this minute.</Nothing>}
      </section>
      {data.earlier.length > 0 && <Part title="Earlier today" action={<Pill size="sm" variant="ghost" onClick={() => nav.go('visits')}>Every visit</Pill>}><VisitRows rows={data.earlier} zone={data.zone} onOpen={nav.openVisit} /></Part>}
      <p className={MUTED}>People leave this list a minute after they close your website.</p>
    </>
  )
}

// ── Every visit ──────────────────────────────────────────────────────────────

type List = { rows: VisitRow[]; total: number; only: number; more: string | null; zone: string }
export function ListPage({ inFront, touched, range, nav }: { inFront: boolean; touched: boolean; range: Range; nav: VisitsNav }) {
  const span = range === 'week' ? 'week' : 'month'
  const url = `${VISITS_URL}?list=${touched ? 'touched' : 'all'}&range=${span}`
  const { data, failed, reload } = useRead<List>(url, inFront)
  const [older, setOlder] = React.useState<{ url: string; list: List } | null>(null)
  const [busy, setBusy] = React.useState(false)
  const past = older?.url === url ? older.list : null
  const seen = new Set(data?.rows.map((r) => r.id))
  const rows = data ? [...data.rows, ...(past?.rows.filter((r) => !seen.has(r.id)) ?? [])] : []
  const more = past ? past.more : data?.more
  const next = async () => {
    if (!more) return
    setBusy(true)
    const got = (await fetch(`${url}&before=${encodeURIComponent(more)}`).then((r) => (r.ok ? r.json() : null)).catch(() => null)) as List | null
    setBusy(false)
    if (!got) toast.error('The older ones didn’t load. Try again.')
    // What the first page held when it was asked is kept: a new visit moves its end.
    if (got) setOlder({ url, list: { ...got, rows: [...(past?.rows ?? data?.rows ?? []), ...got.rows] } })
  }
  return (
    <>
      <div className="flex flex-wrap items-center gap-3">
        <Switcher label="Which visits" value={touched ? 'touched' : 'all'} options={[{ id: 'all', label: 'Everyone' }, { id: 'touched', label: 'Got in touch' }]} onChange={(v) => nav.go(v === 'all' ? 'visits' : 'touched')} />
        {data && <span className={cn('ml-auto', MUTED)}>{touched ? many(data.total, 'person', 'people') : many(data.total, 'visit')} in {span === 'week' ? '7' : '30'} days</span>}
      </div>
      {!data ? <Unread failed={failed} onRetry={() => void reload()} /> : rows.length ? <DayRows rows={rows} zone={data.zone} onOpen={nav.openVisit} /> : <Nothing>{touched ? 'Nobody has got in touch in these days.' : 'Nobody came in these days.'}</Nothing>}
      {!!data?.only && <p className={MUTED}>{whole(data.only)} more {data.only === 1 ? 'is' : 'are'} in the totals only, such as visitors in Europe.</p>}
      {more && <div className="flex justify-center"><Pill size="sm" variant="secondary" disabled={busy} onClick={() => void next()}>{busy ? 'Loading…' : 'Show older ones'}</Pill></div>}
    </>
  )
}

// ── One visit ────────────────────────────────────────────────────────────────

const Cell = ({ label, children }: { label: string; children: React.ReactNode }) => (
  <div className="min-w-0 rounded-[14px] border border-foreground/[0.1] px-3.5 py-3"><dt className="text-[13px] leading-[18px] text-muted-foreground">{label}</dt><dd className="mt-0.5 break-words text-sm font-medium leading-5">{children}</dd></div>
)
function Steps({ steps, zone }: { steps: readonly VisitStep[]; zone: string }) {
  return (
    <ol className="mt-3">
      {steps.map((s, i) => (
        <li key={`${s.at}-${i}`} className="relative grid grid-cols-[62px_20px_minmax(0,1fr)_auto] gap-x-3 pb-[18px] last:pb-0 @2xl:grid-cols-[74px_20px_minmax(0,1fr)_90px]">
          <span className="whitespace-nowrap text-right text-[13px] leading-[22px] tabular-nums text-muted-foreground">{clockIn(s.at, zone)}</span>
          <span aria-hidden className="flex flex-col items-center">
            <span className={cn('mt-1.5 size-2.5 shrink-0 rounded-full', s.open ? 'bg-emerald-700 dark:bg-emerald-400' : s.kind === 'page' || s.kind === 'came' ? BAR : 'bg-foreground')} />
            {i < steps.length - 1 && <span className="absolute -bottom-1.5 top-5 w-[1.5px] bg-foreground/[0.1]" />}
          </span>
          <span className="min-w-0 text-sm leading-[22px]">
            <span className="break-words font-medium">{s.title}</span>
            {s.line && <span className={cn('block break-words', MUTED)}>{s.line}</span>}
          </span>
          <span className="text-right text-[13px] leading-[22px] tabular-nums text-muted-foreground">{s.seconds === null ? '' : `${lasted(s.seconds)}${s.open ? ' so far' : ''}`}</span>
        </li>
      ))}
    </ol>
  )
}
export function VisitPage({ v, missing, failed, onRetry }: { v: VisitView | null; missing: boolean; failed: boolean; onRetry: () => void }) {
  if (!v) return missing ? <Nothing>That visit isn’t here any more.</Nothing> : <Unread failed={failed} onRetry={onRetry} />
  const zone = v.zone
  const first = v.name?.split(/\s+/)[0]
  return (
    <>
      <div className="ph-no-capture flex flex-wrap items-center gap-3.5">
        <Face name={v.name} size={44} />
        <div className="min-w-[160px] flex-1">
          <h1 className="text-lg font-semibold leading-6">{v.who}</h1>
          <p className="text-sm leading-5 text-muted-foreground">{v.reading ? `On your website now, reading ${v.reading}` : `Left ${dayIn(Date.parse(v.lastAt), zone) === todayIn(zone) ? '' : `on ${plainDay(dayIn(Date.parse(v.lastAt), zone))} `}at ${clockIn(v.lastAt, zone)}`}</p>
        </div>
        {v.threadId && <Pill onClick={() => openTarget({ type: 'website_chat', id: v.threadId! }, { from: 'website' })}>Open the chat</Pill>}
        {v.contactId && <Pill variant="secondary" onClick={() => openTarget({ type: 'contact', id: v.contactId!, title: v.name }, { from: 'website' })}>{v.lead ? 'Open in Leads' : 'Open the contact'}</Pill>}
      </div>
      <dl className="grid grid-cols-2 gap-2.5 @2xl:grid-cols-4">
        <Cell label="Came from">{sourceName(v.source)}</Cell>
        <Cell label={v.reading ? 'Has read' : 'Read'}>{many(v.pages, 'page')}, {lasted(v.seconds)}</Cell>
        <Cell label="Near">{v.near ?? 'We don’t know'}</Cell>
        <Cell label="Using">{v.using ?? 'We don’t know'}</Cell>
      </dl>
      {v.days.map((d) => (
        <section key={d.day} aria-label={headOf(d.day, zone)}>
          <h2 className="text-sm font-semibold leading-5">{headOf(d.day, zone)}</h2>
          <Steps steps={d.steps} zone={zone} />
        </section>
      ))}
      {v.until ? (
        <div className={MUTED}>
          <p>There’s no name{v.reading ? '' : ', and no way to find one'}.</p>
          <p>It shows if they write, book or send a form while they’re here. Without a name, this visit is deleted on {plainDay(dayIn(Date.parse(v.until), zone))}.</p>
        </div>
      ) : (
        v.contactId && <p className={MUTED}>{first}’s visits stay with the contact. You can download {v.canDelete ? 'or delete ' : ''}them there.</p>
      )}
    </>
  )
}

// ── One source ───────────────────────────────────────────────────────────────

export function SourcePage({ inFront, source, range }: { inFront: boolean; source: string; range: Range }) {
  const span = range === 'week' ? 'week' : 'month'
  const { data: s, failed, reload } = useRead<SourceView>(`${VISITS_URL}?from=${encodeURIComponent(source)}&range=${span}`, inFront)
  if (!s) return <Unread failed={failed} onRetry={() => void reload()} />
  const c = s.counted
  const d = c.typical !== null && s.everyone !== null ? c.typical - s.everyone : null
  return (
    <>
      <div>
        <h1 className="text-lg font-semibold leading-6">{sourceName(source)}</h1>
        <p className="text-sm leading-5 text-muted-foreground">{plainDay(s.from)} to {plainDay(s.to)}</p>
      </div>
      <Stats>
        <Stat value={whole(c.people)} label={c.people === 1 ? 'person came from it' : 'people came from it'} line={`${many(c.visits, 'visit')} in all`} />
        <Stat value={whole(c.touched)} label="got in touch" line={howWords(c.how) || 'Nobody yet'} />
        <Stat value={c.typical === null ? 'None yet' : lasted(c.typical)} label="on a typical visit" line={d === null ? halfWords(c.typical) : Math.abs(d) < 5 ? 'The same as everyone' : `${lasted(Math.abs(d))} ${d > 0 ? 'longer' : 'shorter'} than everyone’s`} />
      </Stats>
      {source === 'google' &&
        (s.words ? (
          <Part title="What people typed into Google" line="From Google Search Console, for everyone together. Google never says who typed what." action={<Pill size="sm" variant="ghost" onClick={openSearch}>See it all in SEO</Pill>}>
            {s.words.length ? (
              <>
                <div aria-hidden className="grid grid-cols-[minmax(0,1fr)_100px_90px] gap-3 pb-1 text-[12.5px] leading-[18px] text-muted-foreground"><span /><span className="text-right">You came up</span><span className="text-right">They clicked</span></div>
                <ul>{s.words.map((w) => <li key={w.words} className="grid min-h-[42px] grid-cols-[minmax(0,1fr)_100px_90px] items-center gap-3 border-t border-foreground/[0.08] text-sm"><span className="truncate font-medium">{w.words}</span><span className="text-right tabular-nums text-muted-foreground">{many(w.shown, 'time')}</span><span className="text-right font-medium tabular-nums">{whole(w.clicks)}</span></li>)}</ul>
              </>
            ) : (
              <p className={MUTED}>Google has nothing for these days yet. It runs two or three days behind.</p>
            )}
          </Part>
        ) : (
          <Rows><Row icon={Globe} title="What people typed into Google" line="Google tells you that in Search Console, for everyone together."><Pill size="sm" variant="secondary" onClick={openSearch}>Connect</Pill></Row></Rows>
        ))}
      {c.first.length > 0 && <Part title="The first page they saw"><Pages rows={c.first} time={false} /></Part>}
      {!c.people && <Nothing>Nobody came from here in these days.</Nothing>}
      {source === 'direct' && <p className={MUTED}>Some apps don’t say that they sent somebody. Those show here too.</p>}
    </>
  )
}

// ── What's counted ───────────────────────────────────────────────────────────

const keepName = (d: number) => (d === 365 ? 'A year' : `${d} days`)
export function CountedRules({ v, act, busy, nav, changing }: { v: VisitorsView; act: VisitsAct; busy: string | null; nav: VisitsNav; changing: boolean }) {
  const [shorter, setShorter] = React.useState<(typeof KEEP_DAYS)[number] | null>(null)
  const [sentence, setSentence] = React.useState(false)
  const [sure, setSure] = React.useState<'stop' | 'erase' | null>(null)
  const counting = !!v.since && v.state !== 'stopped'
  return (
    <>
      <h1 className="text-balance font-heading text-[28px] font-light leading-9 sm:text-[32px] sm:leading-10">What’s counted</h1>
      <Part title="What you can see">
        <Rows>
          <Row icon={FileText} title="The pages they open, and for how long" line="Only while the page is on their screen" />
          <Row icon={Globe} title="The website or app that sent them" line="Some apps keep this to themselves. Those show as a typed address." />
          <Row icon={MapPin} title="Their town, and phone or computer" line="From their internet connection. We look it up and keep only the town." />
          <Row icon={MessagesSquare} title="A form, a chat, a booking, or a tap on your number" line="That’s how a visit gets a name" />
        </Rows>
      </Part>
      <Part title="What nobody can tell you">
        <ul className="list-disc space-y-1.5 pl-5 text-sm leading-[22px] marker:text-muted-foreground">
          <li>Who somebody is, before they write, book or leave their details.</li>
          <li>What one person typed into Google. You get the words for everyone together.</li>
          <li>Whether a tap on your number became a call.</li>
          <li>Everybody. Some browsers block counting, and one person on a phone and a computer counts as two.</li>
        </ul>
      </Part>
      <Part title="How it works for you">
        <Rows>
          {v.website && <Row icon={MousePointerClick} title="Leave out your own visits" line="Open your website from here once on each device, and it stops counting you"><Pill size="sm" variant="secondary" onClick={() => void openExternalUrl(ownUrl(v.website!))}>Open it</Pill></Row>}
          <Row icon={ShieldCheck} title="Visitors in Europe" line="Counted in the totals. You don’t see their visits, because the rules there are stricter."><span className="text-[13px] text-muted-foreground">Totals only</span></Row>
          <Row icon={Timer} title="Keep each visit for" line="After that only the totals stay, for two years. A lead’s visits stay with the lead.">
            {v.canChange && v.since ? (
              <DropdownMenu>
                <DropdownMenuTrigger asChild><Pill size="sm" variant="secondary" aria-label={`Keep each visit for: ${keepName(v.keepDays)}`} disabled={!!busy}>{keepName(v.keepDays)}</Pill></DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuRadioGroup value={String(v.keepDays)} onValueChange={(d) => {
                    const days = Number(d) as (typeof KEEP_DAYS)[number]
                    if (days < v.keepDays) setShorter(days)
                    else if (days > v.keepDays) void act({ do: 'keep', days })
                  }}>
                    {KEEP_DAYS.map((d) => <DropdownMenuRadioItem key={d} value={String(d)}>{keepName(d)}</DropdownMenuRadioItem>)}
                  </DropdownMenuRadioGroup>
                </DropdownMenuContent>
              </DropdownMenu>
            ) : <span className="text-[13px] text-muted-foreground">{keepName(v.keepDays)}</span>}
          </Row>
          {v.website && <Row icon={Smartphone} title="Your link on Google Maps" line="With this address in your Google profile, visits from Maps show by themselves. Without it they count as Google search."><Pill size="sm" variant="secondary" onClick={() => { const u = new URL(v.website!); u.searchParams.set('utm_source', 'google-maps'); copyText(u.href, 'Address copied') }}>Copy it</Pill></Row>}
          <Row icon={ChartNoAxesColumn} title="Google Analytics" line="Fills in the months before you started counting here">{v.google === 'on' ? <Dot tone="good">Connected</Dot> : <>{v.google && <Dot tone="warn">Not working</Dot>}{v.canChange && <Pill size="sm" variant="secondary" onClick={() => nav.go('google')}>{v.google ? 'Connect again' : 'Connect'}</Pill>}</>}</Row>
          <Row icon={FileText} title="Your privacy page" line="Should say you count visits, and how to ask you to delete one">
            {v.privacyUrl && <Pill size="sm" variant="ghost" onClick={() => void openExternalUrl(ownUrl(v.privacyUrl!))}>Look at it</Pill>}
            <Pill size="sm" variant="secondary" aria-expanded={sentence} onClick={() => setSentence(!sentence)}>{sentence ? 'Hide the sentence' : 'The sentence'}</Pill>
          </Row>
          {v.canChange && counting && <Row icon={CircleStop} title="Stop counting" line="What’s here stays until you delete it"><Pill size="sm" variant="secondary" disabled={!!busy} onClick={() => setSure('stop')}>Stop</Pill></Row>}
          {v.canChange && v.state === 'stopped' && <Row icon={Trash2} title="Delete what was counted" line="Every visit and every total, for good"><Pill size="sm" variant="secondary" disabled={!!busy} onClick={() => setSure('erase')}>Delete it</Pill></Row>}
          {v.canChange && v.state === 'stopped' && <Row icon={CalendarCheck} title="Counting is stopped"><Pill size="sm" disabled={!!busy} onClick={() => void act({ do: 'start' })}>Start again</Pill></Row>}
        </Rows>
        {sentence && <div className="mt-3"><PrivacySentence v={v} act={act} busy={busy} changing={changing} /></div>}
      </Part>
      <ConfirmDialog open={shorter !== null} onOpenChange={(o) => !o && setShorter(null)} title={`Keep each visit for ${shorter} days?`} description={`Visits older than ${shorter} days are deleted for everyone, and can’t be brought back. The totals stay, and so do your leads’ visits.`} confirmLabel="Delete the older ones" cancelLabel={v.keepDays === 365 ? 'Keep a year' : `Keep ${v.keepDays} days`} onConfirm={() => shorter !== null && void act({ do: 'keep', days: shorter })} />
      <ConfirmDialog open={sure === 'stop'} onOpenChange={(o) => !o && setSure(null)} title="Stop counting visits?" description="What’s here stays until you delete it. Your chat keeps working." confirmLabel="Stop" cancelLabel="Keep counting" onConfirm={() => void act({ do: 'stop' })} />
      <ConfirmDialog open={sure === 'erase'} onOpenChange={(o) => !o && setSure(null)} title="Delete everything that was counted?" description="Every visit and every total is gone for everyone, the ones of your leads too. Your leads stay. This can’t be undone." confirmLabel="Delete it" cancelLabel="Keep it" onConfirm={() => void act({ do: 'erase' })} />
    </>
  )
}
