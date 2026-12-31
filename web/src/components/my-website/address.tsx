'use client'

/** The Address tab: the free address, and one of their own (src/lib/sites/own). */
import * as React from 'react'
import { ArrowRight, Check, CircleCheck, Copy, Ellipsis, TriangleAlert } from 'lucide-react'
import { CARD_HEADER_ICON_BUTTON } from '@/components/chat-cards/card-header-button'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'
import { writeInChat } from '@/lib/chat/ask-in-chat'
import { openExternalUrl } from '@/lib/open-external'
import { dayOf, money, type BuyView } from '@/lib/sites/buy/types'
import type { DomainAction, DomainLink, DomainView } from '@/lib/sites/own/types'
import type { SiteView } from '@/lib/sites/view-types'
import { toast } from '@/lib/toast'
import { cn } from '@/lib/utils'
import { BuyPage, Registering } from './buy/buy'
import { FindName, HaveOne } from './buy/find'
import { HeldAsk, HeldCard, HeldPage } from './buy/held'
import { callAddress } from './buy/use-address'
import { NoteCard, OnlineDot, Pill } from './parts'

type Site = NonNullable<SiteView['site']>
type Act = (a: DomainAction) => Promise<boolean>

const COUNT = ['no', 'one', 'two', 'three', 'four', 'five', 'six']
/** The registry's own day, whatever the clock here says. */
const onDay = (iso: string, year = false) => new Date(iso).toLocaleDateString('en-US', { month: 'long', day: 'numeric', ...(year ? { year: 'numeric' } : {}), timeZone: 'UTC' })

function Card({ label, name, right, children }: { label: string; name: string; right: React.ReactNode; children?: React.ReactNode }) {
  return (
    <section aria-label={label} className="rounded-3xl border border-foreground/[0.1] px-[22px] max-md:px-4">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 py-[18px]">
        <div className="min-w-0 flex-1 basis-[200px]">
          <h2 className="text-[13px] leading-5 text-muted-foreground">{label}</h2>
          <p className="break-all text-base font-medium leading-6">{name}</p>
        </div>
        <div className="flex items-center gap-3 text-[13px]">{right}</div>
      </div>
      {children}
    </section>
  )
}

/** One of the steps, with its number, or a tick once it is done. */
function Step({ n, done = false, title, children }: { n: number; done?: boolean; title: string; children: React.ReactNode }) {
  return (
    <li className="flex gap-3.5 border-t border-foreground/[0.1] py-3.5">
      <span aria-hidden className={cn('grid size-7 shrink-0 place-items-center rounded-full text-[13px] font-medium', done ? 'bg-foreground/[0.06] text-emerald-700 dark:text-emerald-400' : 'bg-foreground text-background')}>
        {done ? <Check className="size-3.5" /> : n}
      </span>
      <div className="min-w-0 flex-1 pt-0.5">
        <h3 className="text-[15px] font-medium leading-6">{title}</h3>
        {children}
      </div>
    </li>
  )
}
const Say = ({ children }: { children: React.ReactNode }) => <p className="text-sm leading-[21px] text-muted-foreground">{children}</p>

function Lines({ lines }: { lines: DomainView['lines'] }) {
  return (
    <ul className="mt-3">
      {lines.map((l) => (
        <li key={`${l.type}${l.name}${l.value}`} className="flex min-h-[46px] flex-wrap items-center gap-x-3 border-t border-foreground/[0.1] py-1.5 text-sm">
          <span className="w-[76px] shrink-0 text-muted-foreground">{l.type}</span>
          <span className="w-[120px] shrink-0 break-all font-medium max-md:w-[72px]">{l.name}</span>
          <span className="min-w-[140px] flex-1 break-all">{l.value}</span>
          {l.remove ? (
            <span className="text-[13px] text-amber-700 dark:text-amber-400">Remove this one</span>
          ) : l.ok ? (
            <span className="flex items-center gap-1 text-[13px] text-emerald-700 dark:text-emerald-400"><Check aria-hidden className="size-3.5" />Right</span>
          ) : null}
          <button type="button" aria-label={`Copy ${l.value}`} title="Copy" className={cn('grid size-6 shrink-0 place-items-center', CARD_HEADER_ICON_BUTTON)} onClick={() => void navigator.clipboard.writeText(l.value).then(() => toast.success('Copied'), () => toast.error('That didn’t copy.'))}>
            <Copy className="size-3.5" strokeWidth={1.75} />
          </button>
        </li>
      ))}
    </ul>
  )
}

const FEW = 5
function Links({ links, pages, canChange, busy, act }: { links: DomainLink[]; pages: Site['pages']; canChange: boolean; busy: boolean; act: Act }) {
  const [all, setAll] = React.useState(false)
  const name = (to: string | null) => (to === null ? '“This page is gone”' : (pages.find((p) => p.slug === to)?.title ?? 'Home'))
  return (
    <>
      <ul className="mt-2.5">
        {(all ? links : links.slice(0, FEW)).map((l) => (
          <li key={l.from} className="flex min-h-11 items-center gap-3 border-t border-foreground/[0.1] text-sm">
            <span className="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 max-md:py-2">
              <span className="min-w-0 flex-1 truncate max-md:basis-full" title={l.from}>{l.title}</span>
              <ArrowRight aria-label="leads to" className="size-3.5 shrink-0 text-muted-foreground" />
              <span className="min-w-0 flex-[1.6] truncate font-medium">{name(l.to)}</span>
            </span>
            {canChange && (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Pill size="sm" variant="ghost" disabled={busy} aria-label={`Change where ${l.title} leads`}>Change</Pill>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  {[...pages.map((p) => ({ to: p.slug as string | null, title: p.title })), { to: null, title: '“This page is gone”' }].map((o) => (
                    <DropdownMenuItem key={o.to ?? '-'} onSelect={() => void act({ do: 'link', from: l.from, to: o.to })}>{o.title}</DropdownMenuItem>
                  ))}
                </DropdownMenuContent>
              </DropdownMenu>
            )}
          </li>
        ))}
      </ul>
      {links.length > FEW && <Pill size="sm" variant="secondary" className="mt-1.5" onClick={() => setAll(!all)}>{all ? 'Show fewer' : `Show all ${links.length}`}</Pill>}
    </>
  )
}

/** Giving an address they bought somewhere. */
function Give({ busy, act, start = '' }: { busy: boolean; act: Act; start?: string }) {
  const [name, setName] = React.useState(start)
  return (
    <section aria-label="Your own address" className="rounded-3xl border border-foreground/[0.1] px-[22px] py-[18px] max-md:px-4">
      <h2 className="text-base font-medium leading-6">Use an address you own</h2>
      <Say>You bought it somewhere, such as GoDaddy or Squarespace. It stays yours there, and so does your email.</Say>
      <form
        className="mt-3 flex flex-wrap gap-2"
        onSubmit={(e) => {
          e.preventDefault()
          if (name.trim()) void act({ do: 'connect', address: name.trim() })
        }}
      >
        <Input aria-label="Your address" value={name} onChange={(e) => setName(e.target.value)} placeholder="yourshop.com" inputMode="url" autoCapitalize="none" autoCorrect="off" spellCheck={false} maxLength={300} className="h-9 min-w-[200px] flex-1" />
        <Pill type="submit" disabled={busy || !name.trim()}>{busy ? 'Looking…' : 'Connect it'}</Pill>
      </form>
    </section>
  )
}

function Own({ d, site, canChange, busy, act }: { d: DomainView; site: Site; canChange: boolean; busy: boolean; act: Act }) {
  const [leaving, setLeaving] = React.useState(false)
  const at = d.linesAt?.name ?? 'the place you bought it'
  const proof = d.lines.some((l) => l.type === 'TXT')
  const lines = COUNT[d.lines.length] ?? String(d.lines.length)
  const what = d.lines.length === 1 ? 'this line' : `these ${lines} lines`
  const left = d.lines.filter((l) => !l.ok)
  const open = (p: DomainView['registrar']) => p?.url && <Pill onClick={() => void openExternalUrl(p.url!)}>Open {p.name}</Pill>
  const email = () =>
    writeInChat(`Write an email to the person who looks after ${d.domain}. Ask them to change ${what} at ${at}, and to leave everything else there as it is:\n${d.lines.map((l) => (l.remove ? `Remove ${l.type} ${l.name} ${l.value}` : `${l.type} ${l.name} ${l.value}`)).join('\n')}\nTheir email address is `)
  const more = canChange && (
    <DropdownMenu>
      <DropdownMenuTrigger aria-label="More about your address" title="More" className={cn('grid size-6 place-items-center', CARD_HEADER_ICON_BUTTON)}>
        <Ellipsis className="size-3.5" strokeWidth={1.75} />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem disabled={busy} onSelect={() => void act({ do: 'check' })}>Check now</DropdownMenuItem>
        <DropdownMenuItem onSelect={() => setLeaving(true)}>Stop using this address</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
  const leave = (
    <ConfirmDialog
      open={leaving}
      onOpenChange={setLeaving}
      title={`Stop using ${d.host}?`}
      description="Your website stays online at the free address. The address stays yours, and you can connect it again."
      confirmLabel="Stop using it"
      cancelLabel="Keep it"
      onConfirm={() => void act({ do: 'remove' })}
    />
  )
  const links = d.move && <Links links={d.move.links} pages={site.pages} canChange={canChange} busy={busy} act={act} />

  if (d.state === 'on')
    return (
      <section aria-label="Your own address" className="flex flex-col gap-2 rounded-3xl border border-foreground/[0.1] px-[22px] py-[18px] max-md:px-4">
        <div className="flex items-center gap-2.5">
          <CircleCheck aria-hidden className="size-[18px] shrink-0 text-emerald-700 dark:text-emerald-400" />
          <h2 className="min-w-0 flex-1 break-all text-base font-medium leading-6">{d.host} works</h2>
          {more}
        </div>
        <Say>The free address still works. It sends people to this one.{d.registrar && d.expiresAt ? ` It’s paid at ${d.registrar.name} until ${onDay(d.expiresAt, true)}.` : ''}</Say>
        {left.length > 0 && (
          <div>
            <p className="flex gap-2 text-sm leading-[21px]"><TriangleAlert aria-hidden className="mt-0.5 size-4 shrink-0 text-amber-600 dark:text-amber-400" />{d.domain} without www doesn’t lead here yet. At {at}, change what’s left{d.move ? ', and keep paying for the old website until then' : ''}.</p>
            <Lines lines={left} />
          </div>
        )}
        <Pill className="mt-1 self-start" onClick={() => void openExternalUrl(site.url)}>Open it</Pill>
        {links && (
          <div className="mt-2">
            <h3 className="text-[15px] font-medium leading-6">Old links lead to the right new page</h3>
            {links}
          </div>
        )}
        {leave}
      </section>
    )
  if (d.state === 'broken')
    return (
      <section aria-label="Your own address" className="flex flex-col gap-2 rounded-3xl border border-foreground/[0.1] px-[22px] py-[18px] max-md:px-4">
        <div className="flex items-center gap-2.5">
          <TriangleAlert aria-hidden className="size-[18px] shrink-0 text-red-700 dark:text-red-400" />
          <h2 className="min-w-0 flex-1 text-base font-medium leading-6">Your address stopped working</h2>
          {more}
        </div>
        {d.why === 'certificate' ? (
          <Say>The secure connection of {d.host} doesn’t work. We keep trying to set it up again. People can still use the free address.</Say>
        ) : d.why === 'expired' && !proof ? (
          <Say>{d.host} ran out{d.registrar ? ` at ${d.registrar.name}` : ''}{d.expiresAt ? ` on ${onDay(d.expiresAt)}` : ''}. {d.bought ? 'The owner can get it back here.' : 'Renew it there.'} People can still use the free address.</Say>
        ) : d.bought ? (
          <Say>{d.host} leads somewhere else now. It was bought here, so we put it right ourselves. People can still use the free address.</Say>
        ) : (
          <>
            <Say>{d.host} leads somewhere else now. At {at}, change {what}{proof ? '. The TXT line shows that it’s still yours' : ' back'}. People can still use the free address.</Say>
            <Lines lines={d.lines} />
          </>
        )}
        {canChange && !d.bought && (
          <div className="mt-1 flex flex-wrap gap-2">
            {open(d.why === 'expired' ? d.registrar : d.linesAt)}
            <Pill variant="secondary" disabled={busy} onClick={() => void act({ do: 'check' })}>{d.why === 'expired' ? 'I renewed it' : 'Check now'}</Pill>
          </div>
        )}
        {leave}
      </section>
    )

  const right = d.lines.every((l) => l.ok)
  return (
    <Card
      label={d.move ? 'Move your address to the new website' : 'Your own address'}
      name={d.host}
      right={
        <>
          <span className="flex items-center gap-2"><span aria-hidden className={cn('size-2 rounded-full', d.move && !d.certificate ? 'bg-foreground/60' : 'bg-amber-600')} />{d.certificate ? 'Almost there' : d.move ? 'On the old website' : `Waiting for ${d.linesAt?.name ?? 'your change'}`}</span>
          {more}
        </>
      }
    >
      <ol>
        {d.move ? (
          <Step n={1} done title="Old links lead to the right new page">
            <Say>Someone who taps an old link, or finds one on Google, lands on the page that took its place.</Say>
            {links}
            {d.move.changed.length > 0 && (
              <div className="mt-3 rounded-2xl bg-foreground/[0.04] px-4 py-3 text-sm leading-[21px]">
                <p className="font-medium">Your old website says something new</p>
                <ul className="text-muted-foreground">
                  {d.move.changed.map((c) => <li key={c.title} className="break-words">{c.title}: {c.lines.join(' · ')}</li>)}
                </ul>
                {canChange && <Pill size="sm" variant="secondary" className="mt-2" onClick={() => writeInChat('My old website says something new. Show me what it is, and put it on my new one.')}>Put it on the new one</Pill>}
              </div>
            )}
          </Step>
        ) : (
          <Step n={1} done={!proof} title={proof ? `Show that ${d.domain} is yours` : `You gave us ${d.domain}`}>
            <Say>{proof ? 'It leads here already, or somebody else asked for it too. The TXT line below shows it’s yours.' : `${d.registrar ? `It’s with ${d.registrar.name}. ` : ''}Your email there stays as it is.`}</Say>
          </Step>
        )}
        <Step n={2} done={right} title={right ? (d.lines.length === 1 ? 'The line is right' : `The ${lines} lines are right`) : `${d.move ? 'Change' : 'Add'} ${what} at ${at}`}>
          <Say>
            {right
              ? 'The secure connection is being set up now. That takes a few minutes.'
              : d.move
                ? `Sign in there and open DNS for ${d.domain}. Your email stays as it is.`
                : `Sign in there, open DNS for ${d.domain}, and press Add. If there’s already a line with the same name, change it to match.`}
          </Say>
          <Lines lines={d.lines} />
          {!right && d.linesAt?.name === 'Cloudflare' && <p className="mt-2 text-sm leading-[21px]">At Cloudflare, also set “Proxy status” to “DNS only” for these lines.</p>}
          {d.mailChanged && <p className="mt-2 flex gap-2 text-sm leading-[21px]"><TriangleAlert aria-hidden className="mt-0.5 size-4 shrink-0 text-amber-600 dark:text-amber-400" />The lines for your email (MX) aren’t what they were. If you didn’t mean to change them, put them back, or email stops coming.</p>}
          {canChange && (
            <div className="mt-2.5 flex flex-wrap gap-2">
              <Pill disabled={busy} onClick={() => void act({ do: 'check' }).then((ok) => ok && toast.success('Checked just now'))}>{busy ? 'Checking…' : 'Check now'}</Pill>
              {!right && <Pill variant="secondary" onClick={email}>Email this to someone</Pill>}
            </div>
          )}
        </Step>
        {d.move && (
          <Step n={3} title="Keep paying for the old website until your agent says you can stop">
            <Say>It takes up to a day to move. If something’s wrong, change the lines back and the old website is there again.</Say>
          </Step>
        )}
      </ol>
      {!d.move && (
        <p className="border-t border-foreground/[0.1] py-4 text-sm leading-[21px] text-muted-foreground">
          It can take up to a day. Your agent keeps checking and texts you when it works. Until then people find you at the free address, and it sends them on afterwards.
        </p>
      )}
      {leave}
    </Card>
  )
}

/** Where they are in finding, buying and keeping an address. Null: the tab itself. */
export type AddressPlace = { on: 'names'; text: string } | { on: 'connect'; name: string } | { on: 'buy'; name: string } | { on: 'held' } | null
export const placeTitle = (at: NonNullable<AddressPlace>): string => ({ names: 'Find a name', connect: 'Connect an address', buy: 'Buy your address', held: 'Address' })[at.on]

export interface SiteAddressProps {
  view: SiteView
  site: Site
  busy: boolean
  act: Act
  onFree: () => void
  at: AddressPlace
  onPlace: (at: AddressPlace) => void
  onBuyView: (v: BuyView) => void
  onPlans: () => void
  inFront: boolean
}

const ENDED: Record<string, (name: string, price: string) => string> = {
  taken: () => 'Somebody just registered that name. You haven’t paid anything.',
  refused: (_, price) => `name.com couldn’t register it. The ${price} hold is off your card.`,
  price: (_, price) => `Its price changed at that moment, so nothing was bought. The ${price} hold is off your card.`,
  silent: (_, price) => `Something stopped on the way, so nothing was bought. Any hold of ${price} is off your card.`,
}

export function SiteAddress({ view, site, busy, act, onFree, at, onPlace, onBuyView, onPlans, inFront }: SiteAddressProps) {
  const { domain, canChange, buy } = view
  const { held, order } = buy
  const live = site.status === 'online'
  const seen = (id: string) => void callAddress<BuyView>({ do: 'seen', id }).then((out) => out.ok && onBuyView(out.value))
  const mine = !!held && domain?.host === `www.${held.name}`
  const running = order && order.state !== 'failed' && order.state !== 'done' ? order : null
  const heldProps = held && { held, domain: mine ? domain : null, free: site.host, canChange, inFront, onView: onBuyView, onPlans }
  const box = (state: string, children: React.ReactNode) => <div data-site-address={state} className="flex flex-col gap-3.5 px-[22px] pb-6 pt-2.5 max-md:px-4">{children}</div>

  if (canChange && at?.on === 'held' && heldProps) return box('held', <HeldPage {...heldProps} />)
  if (canChange && live && at?.on === 'connect' && !domain) return box('connect', <Give busy={busy} act={act} start={at.name} />)
  if (canChange && live && buy.open && !running && !held) {
    if (at?.on === 'names') return box('names', <FindName key={at.text} start={at.text} onChoose={(name) => onPlace({ on: 'buy', name })} onMine={(name) => onPlace({ on: 'connect', name })} />)
    if (at?.on === 'buy')
      return box(
        'buy',
        <BuyPage
          key={at.name}
          name={at.name}
          inFront={inFront}
          onLeave={() => { if (order?.state === 'failed') seen(order.id); onPlace(null) }}
          onNames={() => onPlace({ on: 'names', text: at.name.slice(0, at.name.indexOf('.')) })}
          onPlans={onPlans}
          onView={onBuyView}
          ended={order?.state === 'failed' && order.name === at.name ? order.why : null}
        />,
      )
  }

  const settingUp = held && mine && domain!.state === 'waiting' && held.fresh
  return box(
    running ? 'registering' : held ? 'held' : (domain?.state ?? 'free'),
    <>
      {running && <Registering order={running} at={1} free={site.host} watched={inFront} />}
      {heldProps && <HeldAsk {...heldProps} />}
      {held && canChange && view.needsPlan && !held.leavingUntil && (
        <NoteCard title="Your address is still yours" actions={<Pill onClick={() => onPlace({ on: 'held' })}>Open it</Pill>}>
          {held.name} is paid until {dayOf(held.expiresAt, true)}. {held.renew ? 'It keeps renewing on your card. ' : ''}You can move it to another company.
        </NoteCard>
      )}
      {settingUp && <Registering order={{ name: held.name, cents: held.receipt?.cents ?? held.renewCents }} at={domain!.lines.every((l) => l.ok) ? 3 : 2} free={site.host} watched={inFront} />}
      {!running && order?.state === 'failed' && order.why && (
        <NoteCard warn title={`${order.name} isn’t yours yet`} actions={<><Pill onClick={() => onPlace({ on: 'buy', name: order.name })}>Look at it again</Pill><Pill variant="secondary" onClick={() => seen(order.id)}>Got it</Pill></>}>
          {ENDED[order.why]?.(order.name, money(order.cents)) ?? 'Your card didn’t go through. You haven’t bought anything, and nothing was charged.'}
        </NoteCard>
      )}
      {held && !settingUp && <HeldCard held={held} domain={mine ? domain : null} canChange={canChange} onOpen={() => onPlace({ on: 'held' })} />}
      <Card label="Your free address" name={site.host} right={<>{!live ? <span className="text-muted-foreground">Closed for now</span> : domain?.state === 'on' ? <span className="flex items-center gap-2"><span aria-hidden className="size-2 rounded-full bg-foreground/60" />Sends people on</span> : <OnlineDot>Online</OnlineDot>}{canChange && <Pill size="sm" variant="secondary" onClick={onFree}>Change</Pill>}</>} />
      {domain && !mine ? (
        <Own key={domain.host} d={domain} site={site} canChange={canChange} busy={busy} act={act} />
      ) : !held && !running && !domain && canChange && live && (buy.open ? (
        <section aria-label="Your own address" className="rounded-3xl border border-foreground/[0.1] px-[22px] py-[18px] max-md:px-4">
          <h2 className="text-base font-medium leading-6">Your own address</h2>
          <p className="mb-3 text-sm leading-[21px]">Buy one here, or use one you already have.</p>
          <FindName few onMore={(text) => onPlace({ on: 'names', text })} onChoose={(name) => onPlace({ on: 'buy', name })} onMine={(name) => onPlace({ on: 'connect', name })}>
            <HaveOne onConnect={() => onPlace({ on: 'connect', name: '' })} />
          </FindName>
        </section>
      ) : <Give busy={busy} act={act} />)}
    </>,
  )
}
