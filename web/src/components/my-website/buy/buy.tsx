'use client'

/**
 * The page with the button. What stands on it, the name and both prices, is
 * what the press buys: when either changed at the seller, nothing is bought and
 * the page asks again (src/lib/sites/buy/order.ts). One press has one key, kept
 * until there is an answer, so pressing again after a dropped line buys nothing twice.
 */
import * as React from 'react'
import { Check, Circle, CircleDot } from 'lucide-react'
import { AgentOrb } from '@/components/agent-orb/agent-orb'
import { Checkbox } from '@/components/ui/checkbox'
import { Switch } from '@/components/ui/switch'
import { openExternalUrl } from '@/lib/open-external'
import { dayOf, money, SELLER, type BuyView, type Found, type OrderView, type OrderWhy, type Owner, type Quote } from '@/lib/sites/buy/types'
import { toast } from '@/lib/toast'
import { cn } from '@/lib/utils'
import { AskCard, NoteCard, Pill } from '../parts'
import { missing, OwnerDialog, shown } from './owner'
import { Row, Rows } from './rows'
import { callAddress, openCardPage } from './use-address'

export interface BuyPageProps {
  name: string
  inFront: boolean
  onLeave: () => void
  /** Pick another name. */
  onNames: () => void
  onPlans: () => void
  /** The order is under way, or ended; the page around it shows it. */
  onView: (v: BuyView) => void
  /** Why the last try at this name ended, when it did. */
  ended?: OrderWhy | null
}

const Change = ({ what, onClick }: { what: string; onClick: () => void }) => <Pill size="sm" variant="ghost" aria-label={`Change ${what}`} onClick={onClick}>Change</Pill>

export function BuyPage({ name, inFront, onLeave, onNames, onPlans, onView, ended = null }: BuyPageProps) {
  const [quote, setQuote] = React.useState<Quote | null>(null)
  const [error, setError] = React.useState<string | null>(null)
  const [owner, setOwner] = React.useState<Owner | null>(null)
  const [agreed, setAgreed] = React.useState(false)
  const [renew, setRenew] = React.useState(true)
  const [busy, setBusy] = React.useState(false)
  const [why, setWhy] = React.useState<OrderWhy | null>(ended)
  /** The price that stood here before the seller changed it. */
  const [was, setWas] = React.useState<Found | null>(null)
  const [part, setPart] = React.useState<'name' | 'address' | 'email' | 'phone' | null>(null)
  const key = React.useRef<string | null>(null)

  const read = React.useCallback(async () => {
    const out = await callAddress<Quote>({ do: 'quote', name })
    if (!out.ok) return setError(out.error)
    setError(null)
    setQuote(out.value)
    setOwner((now) => now ?? out.value.owner)
  }, [name])
  React.useEffect(() => void read(), [read])
  // Back from the bank's or Stripe's page: which card is it now?
  React.useEffect(() => {
    const again = () => document.visibilityState === 'visible' && !busy && void callAddress<Quote>({ do: 'quote', name }).then((out) => out.ok && setQuote((q) => (q ? { ...q, card: out.value.card } : out.value)))
    document.addEventListener('visibilitychange', again)
    return () => document.removeEventListener('visibilitychange', again)
  }, [name, busy])

  if (error)
    return <NoteCard title="The price didn’t load" actions={<><Pill onClick={() => void read()}>Try again</Pill><Pill variant="secondary" onClick={onLeave}>Not now</Pill></>}>{error}</NoteCard>
  if (!quote || !owner) return <p className="text-sm text-muted-foreground">Looking at {name}…</p>
  const { found, card, agreement } = quote
  const lacks = missing(owner)
  const toCard = () => void openCardPage().then((ok) => ok || onPlans())

  const buy = async () => {
    if (lacks) return setPart(lacks)
    if (!agreed) return void toast.error('Tick that you’re at least 18 and agree first.')
    setBusy(true)
    key.current ??= crypto.randomUUID()
    const out = await callAddress<BuyView>({ do: 'buy', key: key.current, name, first: found.first, renewCents: found.renew, renew, agreed: agreement.version, owner })
    setBusy(false)
    if (!out.ok) {
      // Nobody answered: the next press is the same press.
      if (out.lost) return void toast.error(out.error)
      key.current = null
      if (out.found) {
        setWas(found)
        setQuote({ ...quote, found: out.found })
      }
      if (out.why === 'price' || out.why === 'taken' || out.why === 'special') return setWhy(out.why)
      return void toast.error(out.error)
    }
    key.current = null
    setWhy(out.value.order?.why ?? null)
    onView(out.value)
  }
  const press = (label: string) => <Pill className="max-md:h-11 max-md:flex-1" disabled={busy} onClick={() => void buy()}>{busy ? 'One moment…' : label}</Pill>
  const leave = <Pill variant="secondary" className="max-md:h-11 max-md:flex-1" disabled={busy} onClick={onLeave}>Not now</Pill>
  const others = <Pill variant="secondary" onClick={onNames}>See other names</Pill>
  const link = (url: string, words: string) => <a href={url} target="_blank" rel="noopener noreferrer" className="underline underline-offset-2" onClick={(e) => { e.preventDefault(); void openExternalUrl(url) }}>{words}</a>
  const tick = (
    <label className="flex cursor-pointer items-start gap-2.5">
      <Checkbox checked={agreed} onCheckedChange={(v) => setAgreed(v === true)} className="mt-[3px]" />
      <span>I’m at least 18, and I agree to the {link(agreement.registration, 'Registration Agreement')} of {SELLER}, the company that registers it, and to the {link(agreement.privacy, 'Whois Privacy Service Agreement')}, which covers keeping my details private.</span>
    </label>
  )

  let ask: React.ReactNode
  if (found.state === 'taken' || why === 'taken')
    ask = <NoteCard title={why === 'taken' ? 'Somebody just registered that name' : `${name} is taken`} actions={others}>You haven’t paid anything.</NoteCard>
  else if (found.state === 'special') ask = <NoteCard title="This one has a special price" actions={others}>Some short names cost hundreds a year. You can buy it from {SELLER} and connect it here.</NoteCard>
  else if (why === 'card' || why === 'bank' || why === 'no-card' || !card)
    ask = (
      <NoteCard
        warn
        title={!card || why === 'no-card' ? 'There’s no card on file' : why === 'bank' ? 'Your bank wants to check this payment with you' : 'Your card didn’t go through'}
        actions={<><Pill onClick={toCard}>{card ? 'Use another card' : 'Add a card'}</Pill>{card && <Pill variant="secondary" onClick={() => setWhy(null)}>Try this one again</Pill>}</>}
      >
        {why === 'bank' ? `That can’t be done here yet, so your ${card ?? 'card'} doesn’t work for this. ` : why === 'card' ? `Your bank said no to the ${card}. ` : ''}You haven’t bought anything, and nothing was charged. {name} is still available.
      </NoteCard>
    )
  else if (why === 'refused' || why === 'silent')
    ask = <NoteCard warn title={why === 'silent' ? 'Something stopped on the way' : `${SELLER} couldn’t register it`} actions={<><Pill onClick={() => setWhy(null)}>Try again</Pill><Pill variant="secondary" onClick={onNames}>Pick another name</Pill></>}>The {money(found.first)} hold is off your card. Your website is still at the free address.</NoteCard>
  else
    ask = (
      <AskCard
        watched={inFront}
        title={why === 'price' && was ? (was.first !== found.first ? `It’s ${money(found.first)} now, not ${money(was.first)}` : `It’s ${money(found.renew)} a year after the first, not ${money(was.renew)}`) : `Buy ${name} for ${money(found.first)}?`}
        note="No refunds, unless the law requires one"
        actions={<>{press(`Buy it for ${money(found.first)}`)}{leave}</>}
      >
        <p className="mb-2.5">{why === 'price' ? 'The price changed while you looked. Nothing was bought. ' : ''}{renew ? <>Then it’s <span className="font-medium">{money(found.renew)}</span> a year, starting {dayOf(quote.renewsAt, true)}.</> : <>It isn’t renewed after the first year, unless you turn that on.</>} It’s registered in your name, and you can take it with you.</p>
        {tick}
      </AskCard>
    )

  return (
    <div data-buy-address={name} className="flex flex-col gap-6">
      {ask}
      <Rows title="What you pay">
        <Row label="First year" value={money(found.first)} />
        <Row label="Tax" value="$0.00" />
        <Row label="Today" value={<><span className="font-medium">{money(found.first)}</span>{card ? ` on your ${card}` : ''}</>} action={<Change what="the card" onClick={toCard} />} />
        <Row label="Every year after" value={<><span className="font-medium">{money(found.renew)}</span>{renew ? `, starting ${dayOf(quote.renewsAt, true)}` : ', if you renew it'}</>} sub="A week before it runs out, so nothing stops if a card fails" />
      </Rows>
      <div>
        <Rows title="Who owns it">
          {(['name', 'address', 'email', 'phone'] as const).map((p) => (
            <Row key={p} label={{ name: 'Name', address: 'Address', email: 'Email', phone: 'Phone' }[p]} value={shown(owner, p) || <span className="text-amber-700 dark:text-amber-400">The registry needs this</span>} sub={p === 'email' ? `${SELLER} writes here, and you have 15 days to confirm it` : undefined} action={<Change what={`the ${p}`} onClick={() => setPart(p)} />} />
          ))}
        </Rows>
        <p className="border-t border-foreground/[0.1] pt-3 text-[13px] leading-5 text-muted-foreground">You’re the owner on record. Your address, email and phone aren’t shown to the public.</p>
      </div>
      <Renewing on={renew} disabled={busy} onChange={setRenew} sub="You hear from us 30 days before and 5 days before. Turn it off any time." />
      <OwnerDialog part={part} owner={owner} onClose={() => setPart(null)} onSave={(o) => { setOwner(o); return true }} />
    </div>
  )
}

export function Renewing({ on, sub, disabled, onChange }: { on: boolean; sub: string; disabled?: boolean; onChange: (on: boolean) => void }) {
  const id = React.useId()
  return (
    <div className="flex items-center gap-4 border-t border-foreground/[0.1] py-3">
      <label htmlFor={id} className="min-w-0 flex-1 cursor-pointer text-sm leading-5"><span className="block font-medium">Renew it every year</span><span className="text-[13px] text-muted-foreground">{sub}</span></label>
      <Switch id={id} checked={on} disabled={disabled} onCheckedChange={onChange} />
    </div>
  )
}

/** From the press to the padlock. `at`: 1 the seller is asked, 2 our lines, 3 the certificate. */
export function Registering({ order, at, free, watched }: { order: Pick<OrderView, 'name' | 'cents'>; at: 1 | 2 | 3; free: string; watched: boolean }) {
  const steps = [
    [at === 1 ? `${money(order.cents)} is held on your card` : `${money(order.cents)} is paid`, 'You pay once the address is yours'],
    ['Registering it in your name', at === 1 ? `${SELLER} is doing this now` : 'Done'],
    ['Connecting it to your website', 'Your agent adds the two lines for you'],
    ['Making it secure', 'So browsers show it as safe'],
  ]
  return (
    <div data-registering={order.name}>
      <section aria-live="polite" className="flex items-center gap-4 rounded-3xl border border-foreground/[0.1] px-5 py-4">
        <AgentOrb state="working" size={40} watched={watched} />
        <div className="min-w-0 text-sm leading-5"><h2 className="break-all text-base font-medium leading-6">{at === 1 ? 'Registering' : 'Setting up'} {order.name}</h2><p className="text-muted-foreground">Usually done within 30 minutes. Now and then it takes a day. You can leave this page.</p></div>
      </section>
      <ol className="mt-4">
        {steps.map(([title, sub], i) => (
          <li key={title} aria-current={i === at ? 'step' : undefined} className={cn('flex gap-3.5 border-t border-foreground/[0.1] py-3 text-sm leading-5 first:border-t-0', i > at && 'text-muted-foreground')}>
            {i < at ? <Check aria-label="Done" className="mt-0.5 size-4 shrink-0 text-emerald-700 dark:text-emerald-400" /> : i === at ? <CircleDot aria-hidden className="mt-0.5 size-4 shrink-0" /> : <Circle aria-hidden className="mt-0.5 size-4 shrink-0" />}
            <span><span className={cn('block', i <= at && 'font-medium')}>{title}</span><span className="text-[13px] text-muted-foreground">{sub}</span></span>
          </li>
        ))}
      </ol>
      <p className="border-t border-foreground/[0.1] pt-4 text-[13px] text-muted-foreground">People can still use {free}.</p>
    </div>
  )
}
