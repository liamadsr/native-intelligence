'use client'

/**
 * The Website page: the website we make and host for the business. It is one
 * of: nothing yet (start.tsx), being made, ready and waiting for a yes, or
 * online, with its pages and its versions. The words are changed in the chat;
 * this page shows the site and takes the yes.
 */
import * as React from 'react'
import { Check, CircleDot, Copy, Ellipsis, ExternalLink } from 'lucide-react'
import { AgentOrb } from '@/components/agent-orb/agent-orb'
import { CARD_HEADER_ICON_BUTTON } from '@/components/chat-cards/card-header-button'
import { CardHeaderSlot, CardHeaderTrail } from '@/components/chat-cards/card-header-slot'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'
import { DetailTabs } from '@/components/views/page-tabs'
import { askInChat } from '@/lib/chat/ask-in-chat'
import { openExternalUrl } from '@/lib/open-external'
import { BOOK_SLUG, BOOKING_ON_TITLE, MAKING_LABELS, MAKING_STEPS } from '@/lib/sites/types'
import type { OldAction } from '@/lib/sites/old/types'
import type { SiteAction, SiteVersionView, SiteView } from '@/lib/sites/view-types'
import { toast } from '@/lib/toast'
import { cn } from '@/lib/utils'
import { placeTitle, SiteAddress, type AddressPlace } from './address'
import { BesideOld, useWent, WhereItWent } from './beside'
import { BookingFailed, SiteBooking, useBooking } from './booking'
import { BringIn, ProveIt } from './bring'
import { AskCard, NoteCard, OnlineDot, PagePicker, Pill, ScreenSwitch, clock } from './parts'
import { PhotosDialog } from './photos'
import { SiteFrame, SiteSkeleton, useSitePage, type Screen } from './site-frame'
import { SiteStart } from './start'
import { useMyWebsite } from './use-my-website'
import { SiteVersions } from './versions'

type Site = NonNullable<SiteView['site']>
type Tab = 'pages' | 'booking' | 'address' | 'versions'

export interface MyWebsitePageProps {
  /** The page is on screen: its orb moves and it keeps itself up to date. */
  inFront: boolean
  tab: string | undefined
  onTab: (tab: Tab) => void
  onLeads: () => void
  onPlans: () => void
  onCalendar: () => void
  /** Settings, Connectors: a calendar is connected, or signed in to again. */
  onConnect: () => void
}

function Making({ site, onStop, watched }: { site: Site; onStop?: () => void; watched: boolean }) {
  const at = MAKING_STEPS.indexOf(site.making!.step)
  return (
    <section aria-label="Your agent is making it" className="flex flex-wrap items-center gap-4 rounded-2xl border border-foreground/[0.1] px-[18px] py-3.5">
      <AgentOrb state="working" size={40} watched={watched} />
      <div className="min-w-0 flex-1">
        <h2 className="text-base font-medium leading-6">{site.pages.length ? 'Changing your website' : 'Making your website'}</h2>
        <ul className="mt-1 flex flex-wrap gap-x-[18px] gap-y-1 text-[13px] leading-5">
          {MAKING_STEPS.map((s, i) => (
            <li key={s} className={cn('flex items-center gap-2', i > at && 'text-muted-foreground')} aria-current={i === at ? 'step' : undefined}>
              {i < at ? <Check aria-label="Done" className="size-3.5 text-emerald-700 dark:text-emerald-400" /> : <CircleDot aria-hidden className="size-3.5" />}
              {MAKING_LABELS[s]}
            </li>
          ))}
        </ul>
      </div>
      {onStop && (
        <Pill size="sm" variant="secondary" onClick={onStop}>
          Stop
        </Pill>
      )}
    </section>
  )
}

/** What the person has to know or decide right now; at most one of each. */
function Asks({ view, site, act, busy, inFront, compact, onPlans }: { view: SiteView; site: Site; act: (a: SiteAction) => Promise<boolean>; busy: string | null; inFront: boolean; compact: boolean; onPlans: () => void }) {
  const { canChange } = view
  // Turning booking on is asked about as itself: there is no “now” and “new” to put side by side.
  const booking = site.change?.title === BOOKING_ON_TITLE
  const online = () => site.draftHash && void act({ action: 'online', hash: site.draftHash })
  const change = (
    <Pill variant="secondary" onClick={() => askInChat(booking ? 'On the Book page, …' : site.change ? 'Say it like this…' : 'Make the headline shorter')}>
      {site.change && !booking ? 'Change the words' : 'Change something'}
    </Pill>
  )
  const out: React.ReactNode[] = []
  if (site.status === 'taken_down')
    return (
      <NoteCard warn title="We took your website offline">
        People see that it’s closed. If you think that’s a mistake, write to Support in Team chat.
      </NoteCard>
    )
  if (site.said && !site.making) out.push(<NoteCard key="said" title="Your agent needs a word">{site.said}</NoteCard>)
  if (site.stop)
    out.push(
      <NoteCard
        key="stop"
        warn
        title="This can’t go online as it is"
        actions={
          canChange && (
            <>
              <Pill onClick={() => askInChat('Take that off the page')}>Change it</Pill>
              <Pill variant="ghost" disabled={busy === 'mistake'} onClick={() => void act({ action: 'mistake' }).then((ok) => ok && toast.success('We’ll look at it. Your website stays as it is until then.'))}>
                This is a mistake
              </Pill>
            </>
          )
        }
      >
        {site.stop.text}
      </NoteCard>,
    )
  else if (site.retrying)
    out.push(
      <NoteCard key="retry" warn title={site.status === 'online' ? 'Your change isn’t online yet' : 'Your website isn’t online yet'} actions={canChange && <Pill disabled={busy === 'online'} onClick={online}>Try now</Pill>}>
        {site.status === 'online' ? 'The website people see hasn’t changed. Your agent tries again in a few minutes.' : 'It didn’t go up. Your agent tries again in a few minutes.'}
      </NoteCard>,
    )
  else if (canChange && site.draftHash && !site.making && view.from && !view.from.proven && (site.change || site.status !== 'online'))
    out.push(<ProveIt key="proof" host={view.from.host} busy={!!busy} act={(old) => act({ action: 'old', old })} />)
  else if (canChange && site.draftHash && !site.making && !view.canGoOnline && (site.change || site.status !== 'online'))
    out.push(<NoteCard key="host" title="Your website is ready to look at">Websites can’t go online here yet.</NoteCard>)
  else if (canChange && site.draftHash && !site.making && view.needsPlan && (site.change || site.status !== 'online'))
    out.push(
      <NoteCard key="plan" title="Your website is ready" actions={<><Pill onClick={onPlans}>See the plans</Pill>{change}</>}>
        Only you can see it now. Putting it online comes with every paid plan.
      </NoteCard>,
    )
  else if (canChange && site.change && !site.making)
    out.push(
      <AskCard
        key="change"
        watched={inFront}
        title={booking ? 'Put booking on your website?' : 'Put this change online?'}
        actions={
          <>
            <Pill disabled={!!busy} onClick={online}>Put it online</Pill>
            {change}
            <Pill variant="ghost" disabled={!!busy} onClick={() => void act({ action: 'drop' })}>{booking ? 'Not now' : 'Don’t'}</Pill>
          </>
        }
      >
        <p>{site.change.explain}</p>
        {!booking && <dl className="mt-3 grid grid-cols-[62px_1fr] gap-x-3 gap-y-1 rounded-2xl bg-foreground/[0.04] px-3.5 py-3">
          <dt className="text-muted-foreground">Now</dt>
          <dd className="min-w-0 break-words">{site.change.now}</dd>
          <dt className="text-muted-foreground">New</dt>
          <dd className="min-w-0 break-words">{site.change.next}</dd>
        </dl>}
      </AskCard>,
    )
  else if (canChange && site.draftHash && !site.making && site.status !== 'online')
    out.push(
      <AskCard
        key="ready"
        watched={inFront}
        title={site.status === 'offline' ? 'Put your website back online?' : 'Put your website online?'}
        note={compact ? undefined : 'You can change it any time'}
        actions={
          <>
            <Pill className={cn(compact && 'h-11 flex-1')} disabled={!!busy} onClick={online}>Put it online</Pill>
            {compact ? (
              <Pill variant="secondary" className="h-11 flex-1" onClick={() => askInChat('Make the headline shorter')}>Change something</Pill>
            ) : (
              <Pill variant="secondary" disabled={!!busy} onClick={() => void act({ action: 'look' })}>Try another look</Pill>
            )}
          </>
        }
      >
        {site.status === 'offline' ? (
          <p>People see “This website is closed for now”. Everything is kept.</p>
        ) : (
          <p>
            {view.from ? <>Your old one stays at <span className="break-all font-medium">{view.from.host}</span> until you move your address.</> : 'Only you can see it now.'}{!compact && <> It goes to <span className="font-medium">{site.host}</span>, and you can use your own address later.</>}
          </p>
        )}
      </AskCard>,
    )
  return <>{out}</>
}

const LATE_SEEN_KEY = 'ni-website-late-seen'
const readLateSeen = (): string | null => {
  try {
    return localStorage.getItem(LATE_SEEN_KEY)
  } catch {
    return null
  }
}
const keepLateSeen = (to: string) => {
  try {
    localStorage.setItem(LATE_SEEN_KEY, to)
  } catch {
    // Private windows: it is said again next time.
  }
}

/** Forms sent while the app was away: said once, gone with "Got it". */
function LateNote({ late, onLeads }: { late: NonNullable<Site['late']>; onLeads: () => void }) {
  const [gone, setGone] = React.useState(readLateSeen)
  if (gone === late.to) return null
  return (
    <NoteCard
      title={late.count === 1 ? 'One request came in late' : `${late.count} requests came in late`}
      actions={<><Pill onClick={onLeads}>Open Leads</Pill><Pill variant="ghost" onClick={() => { setGone(late.to); keepLateSeen(late.to) }}>Got it</Pill></>}
    >
      {late.count === 1 ? `It was sent at ${clock(late.from)} while the app was down. It was kept, and it’s in Leads now.` : `The app was down around ${clock(late.from)} to ${clock(late.to)}. All of them were kept, and they’re in Leads now.`}
    </NoteCard>
  )
}

function AddressDialog({ site, open, onOpenChange, act }: { site: Site; open: boolean; onOpenChange: (o: boolean) => void; act: (a: SiteAction) => Promise<boolean> }) {
  const [name, setName] = React.useState(site.address)
  React.useEffect(() => {
    if (open) setName(site.address)
  }, [open, site.address])
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Change the free address</DialogTitle>
          <DialogDescription>{site.status === 'online' ? 'The old address stops working right away, so links people have stop too.' : 'This is where people will find it.'}</DialogDescription>
        </DialogHeader>
        <form
          className="flex flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault()
            void act({ action: 'address', address: name }).then((ok) => ok && onOpenChange(false))
          }}
        >
          <label className="flex items-center gap-1 text-sm">
            <Input aria-label="The name in the address" value={name} maxLength={40} autoCapitalize="none" spellCheck={false} onChange={(e) => setName(e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, ''))} />
            <span className="shrink-0 text-muted-foreground">{site.host.slice(site.address.length)}</span>
          </label>
          <Pill type="submit" className="self-start" disabled={!name || name === site.address}>
            Change it
          </Pill>
        </form>
      </DialogContent>
    </Dialog>
  )
}

const ICON = cn('grid size-6 shrink-0 place-items-center', CARD_HEADER_ICON_BUTTON)

export function MyWebsitePage({ inFront, tab, onTab, onLeads, onPlans, onCalendar, onConnect }: MyWebsitePageProps) {
  const { view, putBuy, failed, busy, act, reload, sendFiles } = useMyWebsite(inFront)
  const [slug, setSlug] = React.useState('')
  const [screen, setScreen] = React.useState<Screen>('computer')
  const [looking, setLooking] = React.useState<SiteVersionView | null>(null)
  const [dialog, setDialog] = React.useState<'photos' | 'address' | 'offline' | null>(null)
  /** Bringing in the old website, over the page: null until they open or leave it, and then what is waiting decides. */
  const [bringing, setBringing] = React.useState<boolean | null>(null)
  /** In finding, buying or keeping an address, over its tab. */
  const [atPlace, setPlace] = React.useState<AddressPlace>(null)
  const box = React.useRef<HTMLDivElement>(null)
  const [narrow, setNarrow] = React.useState(false)
  React.useLayoutEffect(() => {
    const el = box.current
    if (!el) return
    const watch = new ResizeObserver(() => setNarrow(el.clientWidth > 0 && el.clientWidth < 560))
    watch.observe(el)
    return () => watch.disconnect()
  }, [])

  const site = view?.site ?? null
  // Bought, under way or connected: the tab itself says how it goes.
  const buying = view?.buy
  const over = !!buying && ((atPlace?.on === 'buy' && (!!buying.held || buying.order?.state === 'holding' || buying.order?.state === 'registering')) || (atPlace?.on === 'connect' && !!view?.domain) || (atPlace?.on === 'held' && !buying.held))
  const place = over ? null : atPlace
  React.useEffect(() => {
    if (over) setPlace(null)
  }, [over])
  const pages = site?.pages ?? []
  const inBooking = tab === 'booking' && site?.status === 'online' && !looking
  const booking = useBooking(inFront && inBooking, `${site?.draftHash}${site?.change?.title}${busy}`)
  // Turned on and waiting for the yes: the tab shows the page itself, with the question.
  const asksBooking = inBooking && !!booking.view?.on && !booking.view.live
  // Without a calendar to read, it shows the page as it would ask for days.
  const askPage = inBooking && !!booking.view && !booking.view.on && !booking.view.live && booking.view.calendar?.state !== 'ready'
  React.useEffect(() => {
    if (asksBooking) setSlug(BOOK_SLUG)
  }, [asksBooking])
  const page = askPage ? BOOK_SLUG : looking || pages.some((p) => p.slug === slug) ? slug : ''
  const at = looking ? `version=${looking.id}` : `v=${site?.draftHash ?? ''}`
  const { page: shown, failed: pageFailed, retry } = useSitePage(looking || site?.draftHash ? `/api/account/my-website/preview?${at}&page=${encodeURIComponent(page)}` : null)
  const old = view?.old ?? null
  // The two side by side, until the new one is online.
  const beside = !looking && !!view?.from && !!site?.draftHash && !site.making && site.status !== 'online'
  const went = useWent(beside, site?.draftHash ?? '')
  const making = !!site?.making
  React.useEffect(() => {
    setBringing(null)
  }, [old?.id, making])
  const inBring = (bringing ?? !!old) && !site?.making && site?.status !== 'taken_down'
  const close = (open: boolean) => !open && setDialog(null)

  let body: React.ReactNode
  if (!view) {
    body = failed ? (
      <div className="flex flex-col items-center gap-3 p-10 text-sm text-muted-foreground">
        Your website didn’t load.
        <Pill size="sm" variant="secondary" onClick={() => void reload()}>Try again</Pill>
      </div>
    ) : null
  } else if (inBring) {
    const doOld = (a: OldAction) => act({ action: 'old', old: a })
    body = (
      <>
      {site?.said && <div className="px-[22px] pt-4 max-md:px-4"><NoteCard title="Your agent needs a word">{site.said}</NoteCard></div>}
      <BringIn
        old={old}
        act={doOld}
        busy={busy === 'old'}
        canChange={view.canChange}
        inFront={inFront}
        narrow={narrow}
        photo={(id) => `/api/account/my-website/old/photos/${id}?of=${old?.id ?? ''}`}
        onClose={() => setBringing(false)}
        onFresh={() => void doOld({ do: 'aside' }).then((ok) => ok && setBringing(false))}
        onFiles={sendFiles}
      />
      </>
    )
  } else if (!site || (!pages.length && !site.making && site.status !== 'taken_down')) {
    body = <SiteStart view={view} inFront={inFront} busy={busy === 'make'} onMake={() => void act({ action: 'make' })} onBring={() => setBringing(true)} onPhotos={() => setDialog('photos')} onConnect={onConnect} />
  } else {
    const live = site.status === 'online'
    const versions = tab === 'versions' && live && !looking
    // An address they bought stays in reach while the website is offline.
    const address = tab === 'address' && (live || !!view.buy.held) && !looking
    const bookingTab = inBooking && live && !asksBooking
    const asks = !looking && !versions && <Asks view={view} site={site} act={act} busy={busy} inFront={inFront} compact={narrow} onPlans={onPlans} />
    const late = site.late && !looking && !versions && <LateNote late={site.late} onLeads={onLeads} />
    const preview = !pages.length ? (
      site.making && <SiteSkeleton name={site.name ?? view.start.name} />
    ) : (
      <div className="flex flex-col gap-2.5">
        {/* One page on a phone needs no picker, and no switch. */}
        <div className={cn('flex items-center gap-2', narrow && !looking && pages.length < 2 && 'hidden')}>
          <PagePicker pages={looking ? (shown?.pages ?? []) : pages} value={page} onChange={setSlug} />
          {!narrow && <span className="ml-auto"><ScreenSwitch value={screen} onChange={setScreen} /></span>}
        </div>
        {pageFailed && (
          <p className="flex items-center gap-3 text-sm text-muted-foreground">
            The page didn’t load. <Pill size="sm" variant="secondary" onClick={retry}>Try again</Pill>
          </p>
        )}
        {shown && beside && !narrow && view.from ? (
          <>
            <BesideOld from={view.from} went={went} slug={page} html={shown.html} screen={screen} title="Your new website" onPage={setSlug} />
            {went && <WhereItWent went={went} />}
          </>
        ) : shown ? <SiteFrame html={shown.html} screen={narrow ? 'phone' : screen} title={`Your website, ${pages.find((p) => p.slug === page)?.title ?? 'Home'}`} onPage={setSlug} /> : !pageFailed && <SiteSkeleton name={site.name ?? view.start.name} />}
      </div>
    )
    body = (
      <>
        {(live || view.buy.held) && !(address && place) && (
          <DetailTabs
            label="Website"
            value={versions ? 'versions' : address ? 'address' : inBooking && live ? 'booking' : 'pages'}
            tabs={[{ id: 'pages' as Tab, label: 'Pages' }, ...(live ? [{ id: 'booking' as Tab, label: 'Booking' }] : []), { id: 'address' as Tab, label: 'Address' }, ...(live ? [{ id: 'versions' as Tab, label: 'Versions' }] : [])]}
            onChange={(t) => {
              setLooking(null)
              onTab(t)
            }}
          />
        )}
        {address ? (
          <SiteAddress view={view} site={site} busy={busy === 'domain'} act={(domain) => act({ action: 'domain', domain })} onFree={() => setDialog('address')} at={place} onPlace={setPlace} onBuyView={putBuy} onPlans={onPlans} inFront={inFront} />
        ) : bookingTab ? (
          <div className="flex flex-col gap-6 px-[22px] pb-7 pt-2.5 max-md:px-4">
            {booking.view ? (
              <>
                {(site.change || site.stop || site.retrying) && asks}
                <SiteBooking
                  view={booking.view}
                  canChange={view.canChange && !site.making}
                  busy={!!busy}
                  narrow={narrow}
                  act={(b) => act({ action: 'booking', booking: b })}
                  reload={booking.reload}
                  onCalendar={onCalendar}
                  onConnect={onConnect}
                  onPages={() => onTab('pages')}
                  preview={askPage && shown && <SiteFrame html={shown.html} screen={narrow ? 'phone' : 'computer'} title="Your Book page, asking which days suit them" />}
                />
              </>
            ) : booking.failed && <BookingFailed onAgain={() => void booking.reload()} />}
          </div>
        ) : versions ? (
          <SiteVersions
            stamp={`${site.draftHash}${busy}`}
            canChange={view.canChange}
            busy={!!busy}
            act={async (a) => {
              const ok = await act(a)
              if (ok && a.action === 'back' && a.only) onTab('pages')
              return ok
            }}
            onLook={(v) => {
              setSlug('')
              setLooking(v)
            }}
          />
        ) : (
          <div className={cn('flex flex-col gap-4 px-[22px] pb-6 pt-2.5 max-md:px-4', narrow && 'min-h-full')}>
            {looking && (
              <div className="flex flex-wrap items-center gap-2 text-sm">
                <span className="min-w-0 flex-1">{`This is “${looking.title}”. People see the one that’s online now.`}</span>
                <Pill size="sm" variant="secondary" onClick={() => { setLooking(null); setSlug('') }}>Back to versions</Pill>
              </div>
            )}
            {site.making && !looking && <Making site={site} watched={inFront} onStop={view.canChange ? () => void act({ action: 'stop' }) : undefined} />}
            {/* On a phone the site comes first and the question stays in reach under it. */}
            {narrow ? <>{late}{preview}{asks && <div className="sticky bottom-0 -mx-4 flex flex-col gap-3 bg-background px-4 pb-3 pt-2 empty:hidden">{asks}</div>}</> : <>{asks}{late}{preview}</>}
          </div>
        )}
      </>
    )
  }

  return (
    <div ref={box} data-my-website={site?.status ?? 'none'} className="flex h-full min-h-0 flex-col overflow-y-auto">
      {inBring && (
        <CardHeaderTrail onBack={() => setBringing(false)} backLabel="Back to your website">
          <span className="truncate text-[13px] text-muted-foreground">Bring in your website</span>
        </CardHeaderTrail>
      )}
      {place && tab === 'address' && !inBring && (
        <CardHeaderTrail onBack={() => setPlace(null)} backLabel="Back to your address">
          <span className="truncate text-[13px] text-muted-foreground">{placeTitle(place)}</span>
        </CardHeaderTrail>
      )}
      {site && pages.length > 0 && !inBring && !(place && tab === 'address') && (
        <CardHeaderSlot side="right">
          <div className="flex items-center gap-1">
            {site.status === 'online' && (
              <>
                <span className="mr-2"><OnlineDot>Online</OnlineDot></span>
                <button type="button" aria-label="Copy the link" title="Copy the link" className={ICON} onClick={() => void navigator.clipboard.writeText(site.url).then(() => toast.success('Link copied'), () => toast.error('The link didn’t copy.'))}>
                  <Copy className="size-3.5" strokeWidth={1.75} />
                </button>
                <button type="button" aria-label="Open the website" title="Open the website" className={ICON} onClick={() => void openExternalUrl(site.url)}>
                  <ExternalLink className="size-3.5" strokeWidth={1.75} />
                </button>
              </>
            )}
            {view?.canChange && site.status !== 'taken_down' && (
              <DropdownMenu>
                <DropdownMenuTrigger aria-label="More" title="More" className={ICON}>
                  <Ellipsis className="size-3.5" strokeWidth={1.75} />
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuItem disabled={!!site.making} onSelect={() => void act({ action: 'look' })}>Try another look</DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => setDialog('photos')}>Photos</DropdownMenuItem>
                  <DropdownMenuItem disabled={!!site.making} onSelect={() => setBringing(true)}>{old ? 'Your old website' : 'Bring in another website'}</DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => setDialog('address')}>Change the free address</DropdownMenuItem>
                  {site.status === 'online' && (
                    <>
                      <DropdownMenuSeparator />
                      <DropdownMenuItem className="text-destructive focus:text-destructive" onSelect={() => setDialog('offline')}>Take it offline</DropdownMenuItem>
                    </>
                  )}
                </DropdownMenuContent>
              </DropdownMenu>
            )}
          </div>
        </CardHeaderSlot>
      )}
      {body}
      <PhotosDialog open={dialog === 'photos'} onOpenChange={close} onChanged={() => void reload()} />
      {site && <AddressDialog site={site} open={dialog === 'address'} onOpenChange={close} act={act} />}
      <ConfirmDialog
        open={dialog === 'offline'}
        onOpenChange={close}
        title="Take your website offline?"
        description="People will see “This website is closed for now”. Everything is kept, so you can put it back."
        confirmLabel="Take it offline"
        cancelLabel="Keep it"
        onConfirm={() => void act({ action: 'offline' })}
      />
    </div>
  )
}
