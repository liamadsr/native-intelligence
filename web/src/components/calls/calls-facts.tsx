'use client'

/**
 * What the agent can tell people: prices, the trip's fee, what the business
 * doesn't take, and answers of its own. The rows, and a dialog for each. The
 * same rows are step 1 of the setup and a part of the page afterwards.
 */
import * as React from 'react'
import { Plus, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import { PRICE_UNITS, PRICE_UNIT_WORDS, money, type CallsPage, type PriceUnit } from '@/lib/customer-calls/types'
import { Failed, Pick, Row, TOUCH, cap, plural } from './parts'
import type { CallsPatch, CallsStore } from './use-calls-page'

/** "$1,200.50" typed as cents; null when it isn't an amount. Pure. */
export function centsOf(typed: string): number | null {
  const t = typed.trim().replace(/^\$/, '').replace(/,/g, '')
  if (!/^\d{1,6}(\.\d{1,2})?$/.test(t)) return null
  const cents = Math.round(Number(t) * 100)
  return cents <= 10_000_000 ? cents : null
}
const dollars = (cents: number) => (cents % 100 ? (cents / 100).toFixed(2) : String(cents / 100))
const wholeOf = (typed: string, max: number): number | null => (/^\d{1,4}$/.test(typed.trim()) && Number(typed) <= max ? Number(typed) : null)

/** The prices in a line. Pure. */
export function pricesLine(s: Pick<CallsPage['settings'], 'prices' | 'plus_tax'>): string {
  if (!s.prices.length) return 'No prices yet. Until there are, your agent takes a message instead of giving a price.'
  const tax = s.plus_tax ? ', plus tax' : ''
  const one = s.prices.length === 1 ? s.prices[0] : null
  if (one?.per === 'sqft') return `${one.what}: ${money(one.cents)} a square foot${tax}. Length × width × ${money(one.cents)}.`
  return `${s.prices.map((p) => `${p.what}: ${money(p.cents)} ${PRICE_UNIT_WORDS[p.per]}`).join(', ')}${tax}.`
}

/** The trip in a line. Pure. */
export function tripLine(s: Pick<CallsPage['settings'], 'base' | 'free_miles' | 'fee_cents'>): string {
  const from = s.base ? ` of ${s.base.address}` : ''
  const fee = s.fee_cents && s.free_miles !== null ? (s.free_miles ? `Free within ${s.free_miles} miles${from}. A flat ${money(s.fee_cents)} past that.` : `A flat ${money(s.fee_cents)}, however far.`) : `Free, however far${s.base ? ` from ${s.base.address}` : ''}.`
  return s.base ? fee : `${fee} Say where you start from: until then, every booking waits for you.`
}

type Editing = 'prices' | 'trip' | 'never' | number | 'new' | null

export function FactsRows({ page, store }: { page: CallsPage; store: CallsStore }) {
  const [editing, setEditing] = React.useState<Editing>(null)
  const { settings: s, can_edit, hours } = page
  const edit = (what: Editing, label: string) =>
    can_edit && (
      <Button size="sm" variant="secondary" className={TOUCH} aria-label={label} onClick={() => setEditing(what)}>
        Edit
      </Button>
    )
  const close = () => setEditing(null)
  const dialog = { page, store, onClose: close }
  return (
    <div className="divide-y divide-border">
      <Row title="Price" line={pricesLine(s)}>
        {edit('prices', 'Edit the price')}
      </Row>
      <Row title={cap(hours.kind)} line={tripLine(s)}>
        {edit('trip', `Edit the ${hours.kind}`)}
      </Row>
      <Row title="What you don’t take" line={s.never.length ? s.never.join(', ') : 'Nothing listed'}>
        {edit('never', 'Edit what you don’t take')}
      </Row>
      {s.answers.map((a, i) => (
        <Row key={`${a.topic}:${i}`} title={a.topic} line={a.text}>
          {edit(i, `Edit ${a.topic}`)}
        </Row>
      ))}
      {can_edit && s.answers.length < 30 && (
        <div className="pt-2">
          <Button size="sm" variant="ghost" className={`-ml-3 ${TOUCH}`} onClick={() => setEditing('new')}>
            <Plus />
            Add something callers ask
          </Button>
        </div>
      )}
      {editing === 'prices' && <PricesDialog {...dialog} />}
      {editing === 'trip' && <TripDialog {...dialog} />}
      {editing === 'never' && <NeverDialog {...dialog} />}
      {(typeof editing === 'number' || editing === 'new') && <AnswerDialog {...dialog} index={editing === 'new' ? null : editing} />}
    </div>
  )
}

interface DialogProps {
  page: CallsPage
  store: CallsStore
  onClose: () => void
}

/** A dialog that saves one change: it stays, with what was typed, until the change is saved. */
export function EditDialog({ title, line, store, onClose, patch, extra, children }: { title: string; line?: string; store: CallsStore; onClose: () => void; patch: () => CallsPatch | string; extra?: React.ReactNode; children: React.ReactNode }) {
  const [problem, setProblem] = React.useState<string | null>(null)
  const [busy, setBusy] = React.useState(false)
  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    // A dialog's form sits in the page's React tree: its submit is its own.
    e.stopPropagation()
    if (busy) return
    const next = patch()
    if (typeof next === 'string') return setProblem(next)
    setBusy(true)
    setProblem(null)
    const out = await store.save(next)
    setBusy(false)
    if (out.ok) onClose()
    else setProblem(out.error)
  }
  return (
    <Dialog open onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto" {...(line ? {} : { 'aria-describedby': undefined })}>
        <form onSubmit={(e) => void submit(e)} className="grid gap-4">
          <DialogHeader>
            <DialogTitle>{title}</DialogTitle>
            {line && <DialogDescription>{line}</DialogDescription>}
          </DialogHeader>
          {children}
          <Failed>{problem}</Failed>
          <DialogFooter className="gap-2 sm:space-x-0">
            {extra}
            <Button type="button" variant="ghost" className={TOUCH} onClick={onClose} disabled={busy}>
              Cancel
            </Button>
            <Button type="submit" className={TOUCH} disabled={busy}>
              {busy ? 'Saving…' : 'Save'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

function PricesDialog({ page, store, onClose }: DialogProps) {
  const s = page.settings
  const next = React.useRef(0)
  const line = (what = '', amount = '', per: PriceUnit = 'item') => ({ id: next.current++, what, amount, per })
  const [lines, setLines] = React.useState(() => (s.prices.length ? s.prices.map((p) => line(p.what, dollars(p.cents), p.per)) : [line()]))
  const [tax, setTax] = React.useState(s.plus_tax)
  const set = (id: number, part: Partial<(typeof lines)[number]>) => setLines((all) => all.map((l) => (l.id === id ? { ...l, ...part } : l)))
  const patch = (): CallsPatch | string => {
    const used = lines.filter((l) => l.what.trim() || l.amount.trim())
    const prices = []
    for (const l of used) {
      const cents = centsOf(l.amount)
      if (!l.what.trim()) return 'Say what each price is for'
      if (cents === null) return `Write the price of ${l.what.trim()} as a number, like 45 or 45.50`
      prices.push({ what: l.what.trim(), cents, per: l.per })
    }
    return { prices, plus_tax: tax }
  }
  return (
    <EditDialog title="Your prices" line="Your agent works out each job from these, and never makes one up." store={store} onClose={onClose} patch={patch}>
      <div className="space-y-3">
        {lines.map((l, i) => (
          <div key={l.id} role="group" aria-label={`Price ${i + 1}`} className="flex flex-wrap items-center gap-2 max-sm:border-b max-sm:border-border max-sm:pb-3">
            <Input aria-label="What it’s for" placeholder="What it’s for" value={l.what} maxLength={80} onChange={(e) => set(l.id, { what: e.target.value })} className="h-9 min-w-0 flex-1 max-md:h-11 max-sm:basis-full" />
            <div className="relative">
              <span aria-hidden className="absolute left-3 top-1/2 -translate-y-1/2 text-sm text-muted-foreground">
                $
              </span>
              <Input aria-label="Price in dollars" inputMode="decimal" value={l.amount} maxLength={12} onChange={(e) => set(l.id, { amount: e.target.value })} className="h-9 w-24 pl-6 max-md:h-11" />
            </div>
            <Pick label="Charged by" value={l.per} options={PRICE_UNITS.map((u) => [u, PRICE_UNIT_WORDS[u]] as const)} onPick={(v) => set(l.id, { per: v as PriceUnit })} />
            <Button type="button" size="icon" variant="ghost" aria-label={`Remove ${l.what || `price ${i + 1}`}`} className="size-8 max-md:size-11" onClick={() => setLines((all) => all.filter((x) => x.id !== l.id))}>
              <Trash2 />
            </Button>
          </div>
        ))}
        {lines.length < 30 && (
          <Button type="button" size="sm" variant="ghost" className={`-ml-3 ${TOUCH}`} onClick={() => setLines((all) => [...all, line()])}>
            <Plus />
            Add a price
          </Button>
        )}
      </div>
      <label className="flex items-center justify-between gap-4 text-sm">
        Tax is added on top
        <Switch aria-label="Tax is added on top" checked={tax} onCheckedChange={setTax} />
      </label>
    </EditDialog>
  )
}

function TripDialog({ page, store, onClose }: DialogProps) {
  const { settings: s, hours } = page
  const [address, setAddress] = React.useState(s.base?.address ?? '')
  const [charge, setCharge] = React.useState(!!s.fee_cents && s.free_miles !== null)
  const [miles, setMiles] = React.useState(s.free_miles === null ? '' : String(s.free_miles))
  const [fee, setFee] = React.useState(s.fee_cents ? dollars(s.fee_cents) : '')
  const id = React.useId()
  const patch = (): CallsPatch | string => {
    const from = address.trim()
    const out: CallsPatch = from && from !== s.base?.address ? { base_address: from } : {}
    if (!charge) return { ...out, free_miles: null, fee_cents: null }
    const free = wholeOf(miles, 500)
    const cents = centsOf(fee)
    if (free === null) return 'Write the free distance in whole miles, up to 500'
    if (!cents || cents > 1_000_000) return 'Write the fee as a number, like 50'
    return { ...out, free_miles: free, fee_cents: cents }
  }
  return (
    <EditDialog title={`The ${hours.kind}`} store={store} onClose={onClose} patch={patch}>
      <div className="space-y-1.5">
        <Label htmlFor={`${id}-from`}>Where you start from</Label>
        <Input id={`${id}-from`} value={address} maxLength={200} placeholder="Street, town and ZIP code" autoComplete="off" onChange={(e) => setAddress(e.target.value)} className={TOUCH} aria-describedby={`${id}-why`} />
        <p id={`${id}-why`} className="text-sm text-muted-foreground">
          Distances are measured from here, in a straight line. Callers don’t hear it.
        </p>
      </div>
      <label className="flex items-center justify-between gap-4 text-sm">
        Charge for {plural(hours.kind)} far away
        <Switch aria-label={`Charge for ${plural(hours.kind)} far away`} checked={charge} onCheckedChange={setCharge} />
      </label>
      {charge && (
        <div className="flex flex-wrap items-center gap-2 text-sm">
          Free within
          <Input aria-label="Free miles" inputMode="numeric" value={miles} maxLength={3} onChange={(e) => setMiles(e.target.value)} className="h-9 w-16 max-md:h-11" />
          miles, then a flat $
          <Input aria-label="Fee in dollars" inputMode="decimal" value={fee} maxLength={9} onChange={(e) => setFee(e.target.value)} className="-ml-1 h-9 w-20 max-md:h-11" />
        </div>
      )}
    </EditDialog>
  )
}

function NeverDialog({ page, store, onClose }: DialogProps) {
  const [typed, setTyped] = React.useState(page.settings.never.join('\n'))
  const patch = (): CallsPatch | string => {
    const never = typed.split('\n').map((l) => l.trim()).filter(Boolean)
    if (never.length > 30) return 'Keep it to 30 lines'
    if (never.some((n) => n.length > 80)) return 'Keep each line under 80 letters'
    return { never }
  }
  return (
    <EditDialog title="What you don’t take" line="Your agent says so kindly, and doesn’t book it. One on each line." store={store} onClose={onClose} patch={patch}>
      <Textarea aria-label="What you don’t take" value={typed} onChange={(e) => setTyped(e.target.value)} className="min-h-28 text-sm" />
    </EditDialog>
  )
}

function AnswerDialog({ page, store, onClose, index }: DialogProps & { index: number | null }) {
  const all = page.settings.answers
  // The answer it opened on, whatever happens to the list meanwhile.
  const [was] = React.useState(() => (index === null ? null : (all[index] ?? null)))
  const [topic, setTopic] = React.useState(was?.topic ?? '')
  const [text, setText] = React.useState(was?.text ?? '')
  const [removing, setRemoving] = React.useState(false)
  const id = React.useId()
  const others = () => all.filter((_, i) => i !== index)
  const patch = (): CallsPatch | string => {
    if (!topic.trim() || !text.trim()) return 'Write what callers ask, and the answer'
    const next = { topic: topic.trim(), text: text.trim() }
    return { answers: index === null ? [...all, next] : all.map((a, i) => (i === index ? next : a)) }
  }
  const remove = async () => {
    setRemoving(true)
    const out = await store.change({ answers: others() })
    setRemoving(false)
    if (out.ok) onClose()
  }
  return (
    <EditDialog
      title={was ? 'Change an answer' : 'Something callers ask'}
      store={store}
      onClose={onClose}
      patch={patch}
      extra={
        was && (
          <Button type="button" variant="ghost" className={`sm:mr-auto ${TOUCH}`} disabled={removing} onClick={() => void remove()}>
            Remove
          </Button>
        )
      }
    >
      <div className="space-y-1.5">
        <Label htmlFor={`${id}-q`}>What they ask about</Label>
        <Input id={`${id}-q`} value={topic} maxLength={80} placeholder="How long it takes" onChange={(e) => setTopic(e.target.value)} className={TOUCH} />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor={`${id}-a`}>What your agent answers</Label>
        <Textarea id={`${id}-a`} value={text} maxLength={600} onChange={(e) => setText(e.target.value)} className="min-h-24 text-sm" />
      </div>
    </EditDialog>
  )
}
