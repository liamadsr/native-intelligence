'use client'

/**
 * The Website page: the website a business has and keeps. Its forms send a
 * copy here, its booking button opens the booking page, and every change to
 * its code waits for a yes. The steps of connecting are places in the page.
 */
import * as React from 'react'
import { Copy, Ellipsis, ExternalLink, FileText, Globe, Link2, Mail, Pencil, Plus } from 'lucide-react'
import { AgentOrb } from '@/components/agent-orb/agent-orb'
import { CARD_HEADER_ICON_BUTTON } from '@/components/chat-cards/card-header-button'
import { CardHeaderSlot, CardHeaderTrail } from '@/components/chat-cards/card-header-slot'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { PutOnStep } from '@/components/site-chat/put-on-step'
import { SetupStart, SetupStep } from '@/components/site-chat/setup-step'
import { TryStep } from '@/components/site-chat/try-step'
import { useSetup } from '@/components/site-chat/use-setup'
import { ChatGone, ChatSection } from '@/components/site-chat/website-section'
import { GooglePage } from '@/components/site-visits/google'
import { ownUrl, VisitorsMain, type VisitsNav } from '@/components/site-visits/main'
import { CountedRules, ListPage, NowPage, SourcePage, VisitPage } from '@/components/site-visits/more'
import { Crumbs, Unread } from '@/components/site-visits/parts'
import { useRead, useVisitors, VISITS_URL, type VisitsAct } from '@/components/site-visits/use-visits'
import { DetailTabs } from '@/components/views/page-tabs'
import { askInChat } from '@/lib/chat/ask-in-chat'
import { openExternalUrl } from '@/lib/open-external'
import { sourceName } from '@/lib/site-visits/sources'
import type { Range, VisitView } from '@/lib/site-visits/types'
import { cn } from '@/lib/utils'
import { LINK_MAKERS, type FormView, type KeepView } from '@/lib/website-forms/types'
import { BookingSection, ChangeAsk, CodeStep } from './code'
import { AskCard, Dot, NoteCard, Pill, Row, Rows, Section, Switcher, dayOf, shortDay, when } from './parts'
import { AddressForm, ConnectStep, copyText, EmailStep, LinkStep, TestStep, type Step } from './steps'
import { useKeep, type Act } from './use-keep'

export interface KeepWebsitePageProps {
  inFront: boolean
  at: string | undefined
  onAt: (step: Step) => void
  /** One visit, open over the page. */
  visit?: string | null
  onVisit: (id: string | null) => void
  onLeads: () => void
  onCalendar: () => void
  onSettings: (path: string) => void
}

const STEP_NAMES: Record<Exclude<Step, 'home'>, string> = { connect: 'Connect your forms', link: 'Paste a link', test: 'Try it once', code: 'Your website’s code', email: 'Use its emails', chat: 'Chat', try: 'Chat', line: 'Chat', visitors: 'Visitors', now: 'Right now', visits: 'Every visit', touched: 'Every visit', from: 'Visitors', counted: 'What’s counted', google: 'Google Analytics' }
const VISIT_STEPS: readonly Step[] = ['visitors', 'now', 'visits', 'touched', 'from', 'counted', 'google']
const RANGE_NAMES: ReadonlyArray<{ id: Range; label: string }> = [{ id: 'week', label: '7 days' }, { id: 'month', label: '30 days' }, { id: 'year', label: '12 months' }]
const CHAT_STEPS: readonly Step[] = ['chat', 'try', 'line']
const ICON = cn('grid size-6 shrink-0 place-items-center', CARD_HEADER_ICON_BUTTON)
const pasted = (f: FormView) => (LINK_MAKERS as readonly string[]).includes(f.maker)

function formLine(f: FormView): string {
  if (f.gone) return `Nothing since ${f.lastEntryAt ? dayOf(f.lastEntryAt) : 'it was connected'}.${f.usual ? ` It’s usually ${f.usual}.` : ''}`
  if (f.state === 'stopped') return 'You stopped it. New entries don’t come here.'
  if (!f.lastEntryAt) return f.test ? `Your test came through ${when(f.test.at)}. Nobody else has sent it yet.` : f.maker === 'email' ? 'Your agent looks for the next email like it.' : 'Send it once yourself, so you know it works.'
  return `Last one ${when(f.lastEntryAt)}. ${f.thisMonth} this month.${f.lost ? ` ${f.lost} made no lead: no email or phone your agent could read, or form leads are off in Settings.` : ''}`
}

function SitePicture({ site }: { site: NonNullable<KeepView['site']> }) {
  if (!site.look.frame) return <span className="grid h-[76px] w-28 shrink-0 place-items-center rounded-xl border border-foreground/[0.1] bg-foreground/[0.03]"><Globe aria-hidden className="size-6 text-muted-foreground" strokeWidth={1.5} /></span>
  return (
    <span aria-hidden className="relative h-[76px] w-28 shrink-0 overflow-hidden rounded-xl border border-foreground/[0.1] bg-white">
      <iframe title="" src={site.url} sandbox="" loading="lazy" referrerPolicy="no-referrer" tabIndex={-1} className="pointer-events-none absolute left-0 top-0 h-[870px] w-[1280px] origin-top-left border-0" style={{ transform: 'scale(0.0875)' }} />
    </span>
  )
}

function FormRow({ f, view, act, busy, go, onRemove }: { f: FormView; view: KeepView; act: Act; busy: string | null; go: (s: Step, form?: string) => void; onRemove: () => void }) {
  const tone = f.gone || f.state === 'stopped' ? 'warn' : f.state === 'working' ? 'good' : 'idle'
  return (
    <Row icon={pasted(f) ? Link2 : f.maker === 'email' ? Mail : FileText} title={f.name} line={formLine(f)}>
      <Dot tone={tone}>{f.gone || f.state === 'stopped' ? 'Stopped' : f.state === 'working' ? 'Working' : 'Waiting'}</Dot>
      {view.canChange && f.state !== 'stopped' && f.maker !== 'email' && <Pill size="sm" variant="ghost" aria-label={`Test it: ${f.name}`} onClick={() => (pasted(f) && f.state === 'waiting' ? go('link', f.id) : go('test', f.id))}>{pasted(f) && f.state === 'waiting' ? 'See the steps' : 'Test it'}</Pill>}
      {view.canChange && (
        <DropdownMenu>
          <DropdownMenuTrigger aria-label={`More for ${f.name}`} className={ICON}><Ellipsis className="size-3.5" strokeWidth={1.75} /></DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            {pasted(f) && <DropdownMenuItem onSelect={() => go('link', f.id)}>Its link and steps</DropdownMenuItem>}
            {f.test && <DropdownMenuItem onSelect={() => go('test', f.id)}>What your agent reads</DropdownMenuItem>}
            <DropdownMenuItem disabled={!!busy} onSelect={() => void act({ do: f.state === 'stopped' ? 'start' : 'stop', form: f.id })}>{f.state === 'stopped' ? 'Start it again' : 'Stop it'}</DropdownMenuItem>
            {f.maker !== 'code' && <><DropdownMenuSeparator /><DropdownMenuItem className="text-destructive focus:text-destructive" onSelect={onRemove}>Remove it</DropdownMenuItem></>}
          </DropdownMenuContent>
        </DropdownMenu>
      )}
    </Row>
  )
}

export function KeepWebsitePage({ inFront, at, onAt, visit = null, onVisit, onLeads, onCalendar, onSettings }: KeepWebsitePageProps) {
  const { view, failed, busy, act, answer, reload } = useKeep(inFront)
  const [formId, setFormId] = React.useState<string | null>(null)
  const [dialog, setDialog] = React.useState<'disconnect' | 'address' | { remove: FormView } | null>(null)
  const [later, setLater] = React.useState<string | null>(null)
  const go = React.useCallback((step: Step, form?: string | null) => {
    if (form !== undefined) setFormId(form)
    onAt(step)
  }, [onAt])
  const onGithub = () => onSettings('integrations')
  const asked = (at && at in STEP_NAMES ? at : 'home') as Step
  const form = view?.forms.find((f) => f.id === formId) ?? null
  // A link's steps need their form: without one (opened again later), the first that waits.
  const linked = form && pasted(form) ? form : view?.forms.find((f) => pasted(f) && f.state === 'waiting') ?? null
  const chat = useSetup(inFront)
  const [range, setRange] = React.useState<Range>('month')
  const [source, setSource] = React.useState<string | null>(null)
  const [lineLater, setLineLater] = React.useState(false)
  // The tabs stand in the window's own header, so the page's width decides here whether the days fit beside them.
  const [box, setBox] = React.useState<HTMLDivElement | null>(null)
  const [narrow, setNarrow] = React.useState(false)
  React.useLayoutEffect(() => {
    if (!box) return
    const measure = () => setNarrow(box.clientWidth > 0 && box.clientWidth < 512)
    measure()
    const seen = new ResizeObserver(measure)
    seen.observe(box)
    return () => seen.disconnect()
  }, [box])
  const looking = !!visit || VISIT_STEPS.includes(asked)
  const visits = useVisitors(inFront && looking && asked === 'visitors' && !visit, range)
  const visitors = visits.known
  const one = useRead<VisitView>(visit ? `${VISITS_URL}?visit=${encodeURIComponent(visit)}` : null, inFront)
  const step: Step = VISIT_STEPS.includes(asked) ? (visitors?.on === false ? 'home' : asked === 'from' && !source ? 'visitors' : asked) : view && ((CHAT_STEPS.includes(asked) && chat.setup?.on === false) || (asked === 'link' && !linked) || (asked !== 'home' && !view.canChange)) ? 'home' : asked
  const { setup, act: chatAct } = chat
  // Opened to be set up: made at once from what is known, never on a visit to the page itself.
  const [begun, setBegun] = React.useState<'no' | 'asked' | 'failed'>('no')
  const begin = begun === 'no' && CHAT_STEPS.includes(step) && !!setup?.on && !setup.site && !!setup.website
  React.useEffect(() => {
    if (!begin) return
    setBegun('asked')
    void chatAct({ do: 'begin' }).then((ok) => setBegun(ok ? 'no' : 'failed'))
  }, [begin, chatAct])
  const chatProps = setup?.site && { setup, site: setup.site, act: chatAct, busy: chat.busy, go }
  const props = view && { view, act, busy, go }
  const connected = !!view && (view.forms.length > 0 || !!view.older || !!view.code)
  const gone = view?.forms.find((f) => f.gone && f.id !== later) ?? null

  const nav: VisitsNav = {
    go: (to) => go(to),
    openVisit: (id) => onVisit(id),
    openSource: (key) => (setSource(key), go('from')),
    // With a form connected and no address, the page's own first step is past: the address is asked for by itself.
    toWebsite: (to) => (go(to), to === 'home' && connected && !view?.site && setDialog('address')),
  }
  const visitStep = !!visit || VISIT_STEPS.includes(step)
  const again = () => void visits.reload()
  // A change to the website is asked about on this page, so it is read at once.
  const visitsAct: VisitsAct = async (action) => {
    const got = await visits.act(action)
    if (got && (action.do === 'put_back' || action.do === 'privacy')) void reload()
    return got
  }

  let body: React.ReactNode = null
  if (visit) body = <VisitPage v={one.data} missing={one.missing} failed={one.failed} onRetry={() => void one.reload()} />
  else if (step === 'visitors') body = <VisitorsMain v={visits.view} failed={visits.failed} range={range} act={visitsAct} busy={visits.busy} nav={nav} onRetry={again} changing={!!view?.change} later={lineLater} onLater={() => setLineLater(true)} />
  else if (step === 'now') body = <NowPage inFront={inFront} nav={nav} />
  else if (step === 'visits' || step === 'touched') body = <ListPage inFront={inFront} touched={step === 'touched'} range={range} nav={nav} />
  else if (step === 'from' && source) body = <SourcePage inFront={inFront} source={source} range={range} />
  else if (step === 'counted') body = visitors ? <CountedRules v={visitors} act={visitsAct} busy={visits.busy} nav={nav} changing={!!view?.change} /> : <Unread failed={visits.failed} onRetry={again} />
  else if (step === 'google') body = <GooglePage onDone={() => (again(), go('visitors'))} />
  else if (!view || !props) {
    body = failed && <NoteCard title="Your website didn’t load" actions={<Pill onClick={() => void reload()}>Try again</Pill>}>Nothing changed.</NoteCard>
  } else if (step === 'connect') body = <ConnectStep {...props} onGithub={onGithub} />
  else if (step === 'link' && linked) body = <LinkStep key={linked.id} {...props} form={linked} />
  else if (step === 'test') body = <TestStep {...props} form={form} />
  else if (step === 'email') body = <EmailStep {...props} onMailbox={() => onSettings('integrations')} />
  else if (step === 'code') body = <CodeStep {...props} reload={reload} onCalendar={onCalendar} onGithub={onGithub} />
  else if (CHAT_STEPS.includes(step)) {
    if (!chatProps) body = <SetupStart setup={setup} failed={begun === 'failed' || (chat.failed && !setup)} onRetry={() => (setBegun('no'), void chat.reload())} />
    else if (step === 'try') body = <TryStep {...chatProps} />
    else if (step === 'line') body = <PutOnStep {...chatProps} madeWith={view.site?.look.madeWith ?? null} inFront={inFront} onChange={() => void reload()} />
    else body = <SetupStep {...chatProps} />
  } else if (!view.site && !connected) {
    body = (
      <div className="mx-auto flex w-full max-w-[560px] flex-col items-center pt-8 text-center">
        <AgentOrb state="resting" size={56} watched={inFront} />
        <h1 className="mt-5 text-balance font-heading text-[32px] font-light leading-[38px] sm:text-[40px] sm:leading-[46px]">Connect your website</h1>
        <p className="mb-7 mt-3 max-w-[430px] text-base leading-[25px] text-muted-foreground">It stays where it is. Your agent brings what people send through its forms into Leads.</p>
        {view.canChange ? <div className="flex w-full flex-col items-center gap-3"><div className="w-full"><AddressForm act={act} busy={busy} onDone={() => go('connect')} /></div><Pill variant="ghost" onClick={() => go('connect')}>Connect a form without it</Pill></div> : <p className="text-sm text-muted-foreground">The workspace’s owner or an admin can connect it.</p>}
      </div>
    )
  } else {
    body = (
      <>
        {gone && !view.change && (
          <AskCard
            title={`${gone.maker === 'code' ? 'Put the line back on' : 'Look at'} “${gone.name}”?`}
            watched={inFront}
            actions={
              <>
                {gone.maker === 'code' && view.canChange && view.code?.yours && <Pill disabled={!!busy} onClick={() => void act({ do: 'put_back', form: gone.id })}>Put it back</Pill>}
                {gone.pageUrl && <Pill variant="secondary" onClick={() => void openExternalUrl(gone.pageUrl!)}>Show me the page</Pill>}
                <Pill variant="ghost" onClick={() => setLater(gone.id)}>Not now</Pill>
              </>
            }
          >
            The line that sends you a copy is gone from the page. The form still works for visitors, so look in your email for anything sent since {gone.lastEntryAt ? dayOf(gone.lastEntryAt) : 'then'}.
          </AskCard>
        )}
        {setup && !view.change && <ChatGone setup={setup} act={chatAct} busy={chat.busy} go={go} inFront={inFront} onChange={() => void reload()} />}
        {view.failed && <NoteCard warn title="That change isn’t online">{view.failed}</NoteCard>}
        {view.site && (
          <section aria-label="Your website" className="flex flex-wrap items-center gap-[18px] rounded-3xl border border-foreground/[0.1] px-[18px] py-3.5">
            <SitePicture site={view.site} />
            <div className="min-w-[150px] flex-1">
              <h2 className="break-all text-base font-medium leading-6">{view.site.host}</h2>
              <p className="text-sm text-muted-foreground">{view.site.look.madeWith ? `Made with ${view.site.look.madeWith}. ` : ''}It stays where it is.</p>
            </div>
            {view.canChange && <Pill size="sm" variant="secondary" disabled={!!busy} onClick={() => void act({ do: 'look', url: view.site!.url })}>{busy === 'look' ? 'Looking…' : 'Look again'}</Pill>}
          </section>
        )}
        <Section title="Forms" line="Everyone who sends one lands in Leads." action={<Pill size="sm" variant="ghost" onClick={onLeads}>Open Leads</Pill>}>
          <Rows>
            {view.forms.map((f) => <FormRow key={f.id} f={f} view={view} act={act} busy={busy} go={go} onRemove={() => setDialog({ remove: f })} />)}
            {view.older && <Row icon={FileText} title={view.older.name} line={`${view.older.lastAt ? `Last one ${when(view.older.lastAt)}. ` : ''}${view.older.thisMonth} this month.`}><Dot tone="good">Working</Dot></Row>}
            {view.canChange && <Row icon={Plus} title={view.forms.length || view.older ? 'Connect another form' : 'Connect your first form'} line="Each form gets a link of its own."><Pill size="sm" variant="secondary" onClick={() => go('connect')}>Connect a form</Pill></Row>}
            {!view.canChange && !view.forms.length && !view.older && <Row icon={FileText} title="No form is connected yet" line="The workspace’s owner or an admin can connect one." />}
          </Rows>
        </Section>
        {setup && <ChatSection setup={setup} act={chatAct} busy={chat.busy} go={go} />}
        {view.code && <BookingSection view={view} act={act} busy={busy} onCalendar={onCalendar} />}
        {view.code && (
          <Section title="What your agent can change">
            <Rows>
              <Row icon={Pencil} title="Words, prices and pages" line={`Your website’s code is on GitHub, in ${view.code.repo}. Every change waits for a yes.`}>
                <Pill size="sm" variant="ghost" onClick={() => go('code')}>See the code</Pill>
                {view.code.yours && <Pill size="sm" variant="secondary" onClick={() => askInChat('On my website, change…')}>Change something</Pill>}
              </Row>
            </Rows>
          </Section>
        )}
        {view.changed.length > 0 && (
          <Section title="What your agent changed">
            <Rows>
              {view.changed.map((c) => (
                <Row key={c.id} lead={<span className="w-12 shrink-0 text-sm text-muted-foreground">{shortDay(c.at)}</span>} title={c.title}>
                  {c.undo && view.canChange && <Pill size="sm" variant="ghost" disabled={!!busy} aria-label={`Undo: ${c.title}`} onClick={() => void act({ do: 'undo', change: c.id })}>Undo</Pill>}
                </Row>
              ))}
            </Rows>
          </Section>
        )}
      </>
    )
  }
  const back = view?.change?.form ? view.forms.find((f) => f.id === view.change!.form && f.gone) : undefined
  const change = view?.change && !visit && (step === 'home' || step === 'code' || step === 'visitors') && <ChangeAsk change={view.change} busy={busy} answer={(card, yes) => void answer(card, yes)} watched={inFront} name={back?.name} />
  const tabs = visitors?.on && !visit && (step === 'visitors' || step === 'home') && ((step === 'visitors' && visitors.state !== 'no_website') || !!view?.site || connected)
  const ranged = step === 'visitors' && (!!visitors?.counted || !!visitors?.year)
  const ranges = <Switcher label="How far back" value={range} options={RANGE_NAMES} onChange={setRange} />
  const removing = dialog && typeof dialog === 'object' ? dialog.remove : null
  return (
    <div data-keep-website={step} ref={setBox} className="h-full overflow-y-auto">
      {tabs && (
        <DetailTabs
          label="Your website"
          tabs={[{ id: 'home', label: 'Connections' }, { id: 'visitors', label: 'Visitors' }]}
          value={step === 'visitors' ? 'visitors' : 'home'}
          onChange={(t: 'home' | 'visitors') => go(t)}
          after={ranged && !narrow && <span className="ml-auto">{ranges}</span>}
        />
      )}
      {visitStep && (visit || step !== 'visitors') && (
        <CardHeaderTrail onBack={() => (visit ? onVisit(null) : go('visitors'))} backLabel="Back to your visitors">
          <Crumbs onVisitors={() => go('visitors')}>{visit ? (one.data?.who ?? 'A visit') : step === 'from' ? sourceName(source!) : STEP_NAMES[step as Exclude<Step, 'home'>]}</Crumbs>
        </CardHeaderTrail>
      )}
      {visit && one.data?.reading && <CardHeaderSlot side="right"><span className="mr-2"><Dot tone="good">On your website</Dot></span></CardHeaderSlot>}
      {step !== 'home' && !visitStep && (
        <CardHeaderTrail onBack={() => go('home')} backLabel="Back to your website">
          <span className="truncate text-[13px] text-muted-foreground">{STEP_NAMES[step]}</span>
        </CardHeaderTrail>
      )}
      {view && !visit && (step === 'home' || step === 'visitors') && (view.site || connected) && (
        <CardHeaderSlot side="right">
          <div className="flex items-center gap-1">
            {connected && <span className="mr-2 max-sm:hidden"><Dot tone={view.forms.some((f) => f.gone) ? 'warn' : 'good'}>{view.forms.some((f) => f.gone) ? 'Needs a look' : 'Connected'}</Dot></span>}
            {view.site && (
              <>
                <button type="button" aria-label="Copy the address" title="Copy the address" className={ICON} onClick={() => copyText(view.site!.url, 'Address copied')}><Copy className="size-3.5" strokeWidth={1.75} /></button>
                <button type="button" aria-label="Open the website" title="Open the website" className={ICON} onClick={() => void openExternalUrl(visitors?.on ? ownUrl(view.site!.url) : view.site!.url)}><ExternalLink className="size-3.5" strokeWidth={1.75} /></button>
              </>
            )}
            {view.canChange && (
              <DropdownMenu>
                <DropdownMenuTrigger aria-label="More" title="More" className={ICON}><Ellipsis className="size-3.5" strokeWidth={1.75} /></DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuItem onSelect={() => setDialog('address')}>{view.site ? 'Change the address' : 'Add its address'}</DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => go('code')}>Its code on GitHub</DropdownMenuItem>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem className="text-destructive focus:text-destructive" disabled={!!view.change} onSelect={() => setDialog('disconnect')}>Disconnect</DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            )}
          </div>
        </CardHeaderSlot>
      )}
      <div className="mx-auto flex w-full max-w-[812px] flex-col gap-6 @container px-[22px] pb-10 pt-[18px] max-md:px-4">
        {dialog === 'address' && !visit && step === 'home' && <NoteCard title="Your website’s address" actions={<Pill size="sm" variant="ghost" onClick={() => setDialog(null)}>Cancel</Pill>}><AddressForm act={act} busy={busy} start={view?.site?.host ?? ''} label="Save" onDone={() => setDialog(null)} /></NoteCard>}
        {change}
        {ranged && narrow && <div className="-mt-2 flex">{ranges}</div>}
        {body}
      </div>
      <ConfirmDialog open={dialog === 'disconnect'} onOpenChange={(o) => !o && setDialog(null)} title="Disconnect your website?" description={view?.forms.some((f) => f.maker === 'code') || view?.booking?.on === 'site' ? 'Your agent writes a change that takes off what it added, and it waits for your yes. The leads you have stay.' : 'Its forms stop sending copies here. The leads you have stay.'} confirmLabel="Disconnect" cancelLabel="Keep it" onConfirm={() => void act({ do: 'disconnect' })} />
      <ConfirmDialog open={!!removing} onOpenChange={(o) => !o && setDialog(null)} title={`Remove “${removing?.name ?? ''}”?`} description={removing?.maker === 'email' ? 'Your agent stops counting its emails here. One that looks like a form’s can still become a lead, as before. The leads it brought stay.' : 'Its link stops working and can’t be used again. The leads it brought stay.'} confirmLabel="Remove it" cancelLabel="Keep it" onConfirm={() => removing && void act({ do: 'remove', form: removing.id })} />
    </div>
  )
}
