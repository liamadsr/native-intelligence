'use client'

/** An address bought here: what waits for its owner, what it costs, whose it is, and moving it away. */
import * as React from 'react'
import { Check, Copy } from 'lucide-react'
import { CARD_HEADER_ICON_BUTTON } from '@/components/chat-cards/card-header-button'
import { openExternalUrl } from '@/lib/open-external'
import { dayOf, money, SELLER, type BuyView, type HeldView } from '@/lib/sites/buy/types'
import type { DnsLine, DomainView } from '@/lib/sites/own/types'
import { toast } from '@/lib/toast'
import { cn } from '@/lib/utils'
import { AskCard, NoteCard, OnlineDot, Pill } from '../parts'
import { Renewing } from './buy'
import { OwnerDialog, ownerName, shown } from './owner'
import { Row, Rows } from './rows'
import { callAddress, openCardPage } from './use-address'

type Do = Parameters<typeof callAddress>[0]
function useHeld(onView: (v: BuyView) => void) {
  const [busy, setBusy] = React.useState(false)
  const act = async (body: Do, done?: string): Promise<boolean> => {
    setBusy(true)
    const out = await callAddress<BuyView>(body)
    setBusy(false)
    if (!out.ok) toast.error(out.error)
    else {
      onView(out.value)
      if (done) toast.success(done)
    }
    return out.ok
  }
  return { busy, act }
}
export interface HeldProps {
  held: HeldView
  domain: DomainView | null
  /** The free address. */
  free: string
  canChange: boolean
  inFront: boolean
  onView: (v: BuyView) => void
  onPlans: () => void
}

/** At most one thing that waits for them, the most urgent first. */
export function HeldAsk({ held: h, canChange, inFront, onView, onPlans }: HeldProps) {
  const { busy, act } = useHeld(onView)
  const [email, setEmail] = React.useState(false)
  if (!canChange) return null
  const card = () => void openCardPage().then((ok) => ok || onPlans())
  if (h.ranOut)
    return (
      <NoteCard warn title={`${h.name} ran out on ${dayOf(h.expiresAt)}`} actions={h.canGetBack && <><Pill disabled={busy} onClick={() => void act({ do: 'get-back', cents: h.askedCents ?? h.renewCents }, 'It’s being renewed.')}>Get it back for {money(h.askedCents ?? h.renewCents)}</Pill><Pill variant="secondary" onClick={card}>Use another card</Pill></>}>
        {h.canGetBack ? `You can get it back until ${dayOf(h.backUntil)}. Your website is at the free address.` : 'It can’t be had back here any more. Your website is at the free address. Write to support if you need it.'}
      </NoteCard>
    )
  if (h.confirmBy) {
    const buttons = (
      <>
        <Pill disabled={busy} onClick={() => void act({ do: 'confirmed' }, 'Confirmed. Nothing else is left.')}>I pressed it</Pill>
        <Pill variant="secondary" disabled={busy} onClick={() => void act({ do: 'send-again' }, `Sent to ${h.owner.email}`)}>Send it again</Pill>
        <Pill variant="ghost" disabled={busy} onClick={() => setEmail(true)}>Use another email</Pill>
      </>
    )
    return (
      <>
        {h.confirmOver ? (
          <NoteCard warn title="Your address has stopped" actions={buttons}>Press the link {SELLER} sent to {h.owner.email}. It can take a few hours to come back.</NoteCard>
        ) : (
          <AskCard watched={inFront} title={`Confirm your email by ${dayOf(h.confirmBy)}`} note="Every new address has this" actions={buttons}>
            {SELLER} wrote to <span className="break-all font-medium">{h.owner.email}</span>. Press the link in that email. If nobody does, your address stops working until somebody does.
          </AskCard>
        )}
        <OwnerDialog part={email ? 'email' : null} owner={h.owner} note={`${SELLER} writes to the new one, and you confirm it there.`} onClose={() => setEmail(false)} onSave={(owner) => act({ do: 'owner', owner }, 'Changed')} />
      </>
    )
  }
  if (h.askedCents && h.renew)
    return (
      <AskCard watched={inFront} title="It costs more this year" actions={<><Pill disabled={busy} onClick={() => void act({ do: 'renew-price', cents: h.askedCents! }, 'It renews at the new price.')}>Renew for {money(h.askedCents)}</Pill><Pill variant="secondary" disabled={busy} onClick={() => void act({ do: 'renewal', on: false })}>Let it go</Pill></>}>
        {h.name} is {money(h.askedCents)}, up from {money(h.renewCents)}. It won’t renew until you say yes. It runs out on {dayOf(h.expiresAt)}.
      </AskCard>
    )
  if (h.renewWhy && h.renew)
    return (
      <NoteCard warn title={h.renewWhy === 'no-card' ? 'There’s no card to renew it with' : h.renewWhy === 'card' || h.renewWhy === 'bank' ? 'Your card didn’t go through' : 'It isn’t renewed yet'} actions={<><Pill onClick={card}>{h.renewWhy === 'no-card' ? 'Add a card' : 'Use another card'}</Pill><Pill variant="secondary" disabled={busy} onClick={() => void act({ do: 'card' }, 'We try it again within a few minutes.')}>Try again</Pill></>}>
        Your address works until {dayOf(h.expiresAt)}. We try again every day until then.
      </NoteCard>
    )
  if (h.renew && h.soon && !h.leavingUntil)
    return (
      <NoteCard title={`Your address renews on ${dayOf(h.renewsAt)}`}>
        It’s <span className="font-medium text-foreground">{money(h.renewCents)}</span>, the price you agreed to{h.card ? `, on your ${h.card}` : ''}. You don’t have to do anything.
      </NoteCard>
    )
  return null
}

/** The card on the Address tab. */
export function HeldCard({ held: h, domain, canChange, onOpen }: { held: HeldView; domain: DomainView | null; canChange: boolean; onOpen: () => void }) {
  const on = domain?.state === 'on' && h.used
  return (
    <section aria-label="Your own address" className="rounded-3xl border border-foreground/[0.1] px-[22px] pb-2 max-md:px-4">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 py-[18px]">
        <div className="min-w-0 flex-1 basis-[200px]"><h2 className="text-[13px] leading-5 text-muted-foreground">Your own address</h2><p className="break-all text-base font-medium leading-6">{h.name}</p></div>
        <div className="flex items-center gap-3 text-[13px]">
          {on ? <OnlineDot>Online</OnlineDot> : <span className="flex items-center gap-2"><span aria-hidden className="size-2 rounded-full bg-amber-600" />{h.ranOut ? 'Ran out' : h.used ? 'Not working yet' : 'Not used'}</span>}
          {canChange && <Pill size="sm" variant="secondary" onClick={onOpen}>Open</Pill>}
        </div>
      </div>
      {canChange && (
        <dl>
          <Row label={h.renew ? 'Renews' : 'Stops'} value={!h.renew ? dayOf(h.expiresAt, true) : h.askedCents ? 'Once you say yes to the new price' : `${dayOf(h.renewsAt, true)}, for ${money(h.renewCents)}`} />
          <Row label="Registered to" value={ownerName(h.owner)} />
          {h.receipt && <Row label="Your receipt" value={`${money(h.receipt.cents)}, ${dayOf(h.receipt.at, true)}`} action={h.receipt.url ? <Pill size="sm" variant="ghost" onClick={() => void openExternalUrl(h.receipt!.url!)}>Open it</Pill> : undefined} />}
        </dl>
      )}
    </section>
  )
}

function CopyLine({ l }: { l: DnsLine }) {
  return (
    <li className="flex min-h-[46px] flex-wrap items-center gap-x-3 border-t border-foreground/[0.1] py-1.5 text-sm">
      <span className="w-[76px] shrink-0 text-muted-foreground">{l.type}</span>
      <span className="w-[90px] shrink-0 font-medium max-md:w-[60px]">{l.name}</span>
      <span className="min-w-[140px] flex-1 break-all">{l.value}</span>
      <button type="button" aria-label={`Copy ${l.value}`} title="Copy" className={cn('grid size-6 shrink-0 place-items-center', CARD_HEADER_ICON_BUTTON)} onClick={() => void navigator.clipboard.writeText(l.value).then(() => toast.success('Copied'), () => toast.error('That didn’t copy.'))}><Copy className="size-3.5" strokeWidth={1.75} /></button>
    </li>
  )
}
function Num({ n, done, title, children }: { n: number; done?: boolean; title: string; children: React.ReactNode }) {
  return (
    <li className="flex gap-3.5 border-t border-foreground/[0.1] py-3.5">
      <span aria-hidden className={cn('grid size-7 shrink-0 place-items-center rounded-full text-[13px] font-medium', done ? 'bg-foreground/[0.06] text-emerald-700 dark:text-emerald-400' : 'bg-foreground text-background')}>{done ? <Check className="size-3.5" /> : n}</span>
      <div className="min-w-0 flex-1 pt-0.5 text-sm leading-[21px]"><h3 className="text-[15px] font-medium leading-6">{title}</h3>{children}</div>
    </li>
  )
}
const SHOWN_MS = 60_000

function Leaving({ held: h, lines, busy, onStay }: { held: HeldView; lines: DnsLine[]; busy: boolean; onStay: () => void }) {
  const [code, setCode] = React.useState<string | null>(null)
  React.useEffect(() => {
    if (!code) return
    const t = setTimeout(() => setCode(null), SHOWN_MS)
    return () => clearTimeout(t)
  }, [code])
  const get = async () => {
    const out = await callAddress<{ code: string }>({ do: 'code' })
    if (!out.ok) toast.error(out.error)
    return out.ok ? out.value.code : null
  }
  return (
    <>
      <section aria-label="Move to another company" className="rounded-3xl border border-foreground/[0.1] px-[22px] max-md:px-4">
        <div className="flex flex-wrap items-center gap-3 py-[18px]"><div className="min-w-0 flex-1"><h2 className="text-[13px] leading-5 text-muted-foreground">Move to another company</h2><p className="break-all text-base font-medium leading-6">{h.name}</p></div><span className="flex items-center gap-2 text-[13px]"><span aria-hidden className="size-2 rounded-full bg-foreground/60" />Ready to move</span></div>
        <ol>
          <Num n={1} done title="It’s unlocked"><p className="text-muted-foreground">We did this when you pressed Move it. It locks again on {dayOf(h.leavingUntil!)} if nothing happens.</p></Num>
          <Num n={2} title="Give this code to the new company">
            <p className="text-muted-foreground">It proves the address is yours. Don’t send it to anyone else.</p>
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <span className="min-w-[160px] rounded-xl border border-foreground/[0.2] px-3 py-1.5 font-mono text-[13px]" aria-live="polite">{code ?? '••••••••••••'}</span>
              <Pill size="sm" variant="secondary" onClick={() => (code ? setCode(null) : void get().then(setCode))}>{code ? 'Hide it' : 'Show it'}</Pill>
              <Pill size="sm" variant="secondary" onClick={() => void get().then((c) => c && navigator.clipboard.writeText(c).then(() => toast.success('Copied'), () => toast.error('That didn’t copy. Press “Show it”.')))}>Copy</Pill>
            </div>
          </Num>
          {lines.length > 0 && <Num n={3} title={lines.length === 1 ? 'Copy this line there' : 'Copy these two lines there'}><p className="text-muted-foreground">Then your website stays up during the move.</p><ul className="mt-2">{lines.map((l) => <CopyLine key={l.type} l={l} />)}</ul></Num>}
          <Num n={lines.length ? 4 : 3} title="Wait for the email"><p className="text-muted-foreground">{SELLER} writes to {h.owner.email} that the move has started. If it wasn’t you, stop it from there.</p></Num>
        </ol>
        <p className="border-t border-foreground/[0.1] py-3.5 text-[13px] leading-5 text-muted-foreground">We don’t charge for this, and we stop renewing it once it has moved. You can keep your website here.</p>
      </section>
      <Pill variant="ghost" className="self-start" disabled={busy} onClick={onStay}>Don’t move it</Pill>
    </>
  )
}

export function HeldPage(props: HeldProps) {
  const { held: h, domain, free, inFront, onView } = props
  const { busy, act } = useHeld(onView)
  const [off, setOff] = React.useState(false)
  const [part, setPart] = React.useState<'name' | 'address' | 'email' | 'phone' | null>(null)
  if (h.leavingUntil) return <Leaving held={h} lines={h.used ? (domain?.lines.filter((l) => l.type === 'CNAME' || (l.type === 'A' && !l.remove)) ?? []) : []} busy={busy} onStay={() => void act({ do: 'stay' }, 'It’s locked again, and stays here.')} />
  return (
    <div data-held-address={h.name} className="flex flex-col gap-6">
      {off ? (
        <AskCard
          watched={inFront}
          title="Turn renewal off?"
          note={`You can turn it on again until ${dayOf(h.expiresAt)}`}
          actions={<><Pill variant="secondary" disabled={busy} onClick={() => void act({ do: 'renewal', on: false }).then((ok) => ok && setOff(false))}>Turn it off</Pill><Pill onClick={() => setOff(false)}>Keep renewing it</Pill></>}
        >
          <p className="mb-2">Links, business cards and email that use this address stop working with it.</p>
          <dl>
            <Row label={dayOf(h.expiresAt, true)} value={`The address stops.${h.used ? ` Your website goes back to ${free}.` : ''}`} />
            <Row label={`Until ${dayOf(h.backUntil, true)}`} value={`You can still get it back for ${money(h.askedCents ?? h.renewCents)}, or what a year costs then.`} />
            <Row label="After that" value="Getting it back costs much more, and soon anyone can buy it." />
          </dl>
        </AskCard>
      ) : <HeldAsk {...props} />}
      <div>
        <h1 className="break-all pb-2 text-xl font-medium leading-7">{h.name}</h1>
        {!h.ranOut && <Renewing on={h.renew} disabled={busy} sub={h.renew && h.askedCents ? 'Once you say yes to the new price' : h.renew ? `Next on ${dayOf(h.renewsAt, true)}, for ${money(h.renewCents)}${h.card ? `, on your ${h.card}` : ''}` : `It stops on ${dayOf(h.expiresAt, true)}`} onChange={(on) => (on ? void act({ do: 'renewal', on: true }) : setOff(true))} />}
      </div>
      <Rows title="Who owns it">
        {(['name', 'address', 'email', 'phone'] as const).map((p) => <Row key={p} label={{ name: 'Name', address: 'Address', email: 'Email', phone: 'Phone' }[p]} value={shown(h.owner, p)} action={<Pill size="sm" variant="ghost" aria-label={`Change the ${p}`} disabled={busy} onClick={() => setPart(p)}>Change</Pill>} />)}
        <Row label="Shown to the public" value="No" />
        <Row label="Registered with" value={`${SELLER}, since ${dayOf(h.registeredAt, true)}`} />
      </Rows>
      <Rows title="What it’s used for">
        <Row label="Website" value={h.used ? 'This one' : 'Not used by your website'} action={h.used ? (domain?.state === 'on' ? <OnlineDot>Works</OnlineDot> : undefined) : !h.ranOut ? <Pill size="sm" variant="secondary" disabled={busy} onClick={() => void act({ do: 'use' }, 'It’s being connected.')}>Use it</Pill> : undefined} />
      </Rows>
      {!h.ranOut && (
        <div className="flex items-center gap-4 border-t border-foreground/[0.1] py-3 text-sm leading-5">
          <p className="min-w-0 flex-1"><span className="block font-medium">Move it to another company</span><span className="text-[13px] text-muted-foreground">{h.lockedUntil ? `You can from ${dayOf(h.lockedUntil)}. A new address has to stay put for 60 days.` : 'Nothing to pay here. The new company tells you its price.'}</span></p>
          {!h.lockedUntil && <Pill size="sm" variant="secondary" disabled={busy} onClick={() => void act({ do: 'leave' })}>Move it</Pill>}
        </div>
      )}
      <OwnerDialog part={part} owner={h.owner} note={part === 'email' ? `${SELLER} writes to the new one, and you confirm it there.` : 'It isn’t shown to the public. After a new name or email, the address can’t move to another company for 60 days.'} onClose={() => setPart(null)} onSave={(owner) => act({ do: 'owner', owner }, 'Changed')} />
    </div>
  )
}
