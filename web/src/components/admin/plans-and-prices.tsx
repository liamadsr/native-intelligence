'use client'

/**
 * The admin page "Plans and prices", the only place a price is set. Design:
 * "Pricing: four plans", frames 9 and 10.
 *
 * Saving a new amount asks first what happens to the people on the old one
 * (./plan-price-dialogs.tsx); the server makes the new Stripe price
 * (lib/billing/admin-plans.server.ts). Everything on the page is read again
 * after a save, so what it shows is what was stored.
 */
import { useState } from 'react'
import { Plus } from 'lucide-react'
import { PillButton } from '@/components/agent-setup/parts'
import { PlanCards } from '@/components/billing/plan-cards'
import { BillingWindow, WINDOW_BUTTONS, WindowError } from '@/components/billing/ui'
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import { activePrice, leftOver, type AdminPlan, type AdminPlansData, type SavePlanInput } from '@/lib/billing/admin-plans'
import { compareAi, compareTable, madeLines, money, yearlyPerMonth, type Plan, type PlanInterval, type PlansData } from '@/lib/billing/plans'
import { cn } from '@/lib/utils'
import { CompareEditor, CreditsBox } from './plan-settings'
import { ConfirmPrices, PriceHistory, type PriceChange } from './plan-price-dialogs'

export const BOX = 'rounded-2xl border border-foreground/10'

/** Send a change, then read the page's data again. Throws the server's sentence. */
export async function adminCall<T>(method: 'POST' | 'PUT' | 'PATCH' | 'GET', body?: unknown): Promise<T> {
  let res: Response
  try {
    res = await fetch('/api/admin/ai-plans', { method, ...(body ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {}) })
  } catch {
    throw new Error('We couldn’t reach the server, so nothing was saved.')
  }
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error((data as { error?: string }).error ?? 'That didn’t work, and nothing was saved.')
  return data as T
}

const amountOf = (plan: AdminPlan, interval: PlanInterval) => activePrice(plan, interval)?.amount ?? null

export function PlansAndPrices({ initial }: { initial: AdminPlansData }) {
  const [data, setData] = useState(initial)
  const [editing, setEditing] = useState<string | null>(null)
  const [adding, setAdding] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const base = data.plans.find((p) => p.kind === 'paid')
  const open = data.plans.find((p) => p.id === editing)

  const reload = async () => setData(await adminCall<AdminPlansData>('GET'))

  async function toggle(plan: AdminPlan) {
    setError(null)
    try {
      await adminCall('PUT', { ...inputOf(plan), shown: !plan.shown })
      await reload()
    } catch (e) {
      setError((e as Error).message)
    }
  }

  return (
    <div>
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-[22px] font-semibold leading-[30px]">Plans and prices</h1>
          <p className="mt-1 text-[15px] leading-[22px] text-muted-foreground">The only place a price is set. The website, the app, checkout and the AI limits all read it from here.</p>
        </div>
        <PillButton type="button" variant="secondary" onClick={() => setAdding(true)}>
          <Plus aria-hidden />
          Add a plan
        </PillButton>
      </div>
      {!data.stripeReady && (
        <p role="status" className={cn(BOX, 'mt-5 px-[18px] py-3 text-sm')}>
          This environment has no Stripe key, so a new price can’t be saved here.
        </p>
      )}
      {error && <WindowError>{error}</WindowError>}

      <div className={cn(BOX, 'mt-6 overflow-x-auto px-[18px] pb-2 pt-1')}>
        <table className="w-full whitespace-nowrap text-left text-sm tabular-nums">
          <thead className="text-muted-foreground">
            <tr>
              {['Plan', 'Monthly', 'Yearly, a month', 'AI, a month', 'Left if they use it all', 'People', 'Shown'].map((h) => (
                <th key={h} scope="col" className="py-2.5 pr-4 font-normal">
                  {h}
                </th>
              ))}
              <th>
                <span className="sr-only">Edit</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {data.plans.map((p) => (
              <PlanRow key={p.id} plan={p} editing={p.id === editing} onToggle={() => void toggle(p)} onEdit={() => setEditing(p.id === editing ? null : p.id)} />
            ))}
          </tbody>
        </table>
      </div>
      <p className="mt-2 text-[13px] text-muted-foreground">“Left” is after card fees and the AI, before hosting.</p>

      {open && (
        <PlanEditor
          key={open.id}
          plan={open}
          base={base ?? null}
          data={data}
          onClose={() => setEditing(null)}
          onSaved={async () => {
            await reload()
            setEditing(null)
          }}
        />
      )}

      <div className="mt-5 grid gap-5 lg:grid-cols-2">
        <CreditsBox settings={data.settings} onSaved={reload} />
        <CompareEditor settings={data.settings} rows={compareTable(asPlansData(data)).flatMap((s) => s.rows).length} onSaved={reload} />
      </div>

      {adding && (
        <AddPlan
          onClose={() => setAdding(false)}
          onAdded={async (id) => {
            await reload()
            setAdding(false)
            setEditing(id)
          }}
        />
      )}
    </div>
  )
}

function PlanRow({ plan, editing, onToggle, onEdit }: { plan: AdminPlan; editing: boolean; onToggle: () => void; onEdit: () => void }) {
  const month = amountOf(plan, 'month')
  const year = amountOf(plan, 'year')
  const left = [leftOver(month, 'month', plan.aiLimit), leftOver(year, 'year', plan.aiLimit)]
  const free = plan.kind === 'free'
  const hidden = plan.kind === 'hidden'
  const unmade = (['month', 'year'] as const).some((i) => activePrice(plan, i) && !activePrice(plan, i)!.stripePriceId)
  return (
    <tr className={cn('border-t border-foreground/10', editing && 'bg-foreground/[0.04]')}>
      <th scope="row" className="py-2.5 pr-4 font-semibold">
        {plan.name}
        {hidden && <span className="ml-2 font-normal text-muted-foreground">Free access given out, and earlier payers</span>}
        {unmade && <span className="ml-2 font-normal text-entity-amber">Not in Stripe yet</span>}
      </th>
      <td className="pr-4">{free ? '$0' : month === null ? 'None' : money(month)}</td>
      <td className="pr-4">{year === null ? 'None' : money(yearlyPerMonth(year))}</td>
      <td className="pr-4">{free ? 'None, their own Claude' : plan.aiLimit === null ? 'No limit' : `$${plan.aiLimit}`}</td>
      <td className="pr-4">{free ? '$0' : left[0] !== null ? `$${left[0]}${left[1] !== null ? ` or $${left[1]} yearly` : ''}` : left[1] !== null ? `$${left[1]} yearly` : ''}</td>
      <td className="pr-4">{plan.people.toLocaleString('en-US')}</td>
      <td className="pr-4">{hidden ? <span className="text-muted-foreground">Never</span> : <Switch checked={plan.shown} onCheckedChange={onToggle} aria-label={`Show ${plan.name} on the pricing page`} />}</td>
      <td className="py-2 text-right">
        {!hidden && (
          <PillButton type="button" size="sm" variant={editing ? 'default' : 'secondary'} aria-expanded={editing} onClick={onEdit}>
            {editing ? 'Editing' : 'Edit'}
          </PillButton>
        )}
      </td>
    </tr>
  )
}

/** A plan as it is saved, unchanged. */
const inputOf = (p: AdminPlan): SavePlanInput => ({
  id: p.id,
  name: p.name,
  button: p.button,
  description: p.description,
  features: p.features,
  shown: p.shown,
  trialDays: p.trialDays,
  aiLimit: p.aiLimit,
  prices: { month: { amount: amountOf(p, 'month'), move: false }, year: { amount: amountOf(p, 'year'), move: false } },
})

const asPlan = (p: SavePlanInput, free: boolean, baseLimit: number | null): Plan => ({
  id: p.id,
  name: p.name,
  description: p.description,
  button: p.button,
  features: p.features,
  free,
  trialDays: p.trialDays,
  ai: free ? { kind: 'none' } : compareAi(p.aiLimit, baseLimit),
  month: p.prices.month.amount,
  year: p.prices.year.amount,
})

/** The page's plans as people get them, for the count of compare rows. */
const asPlansData = (data: AdminPlansData): PlansData => ({
  plans: data.plans.filter((p) => p.shown && p.kind !== 'hidden').map((p) => asPlan(inputOf(p), p.kind === 'free', null)),
  creditAmounts: data.settings.creditAmounts,
  compare: data.settings.compare,
})

/** Dollars typed by a person, as cents: "" is null, anything that isn't an amount is undefined. */
export function centsOf(typed: string): number | null | undefined {
  const clean = typed.trim().replace(/^\$/, '').replaceAll(',', '')
  if (!clean) return null
  return /^\d{1,5}(\.\d{1,2})?$/.test(clean) ? Math.round(Number(clean) * 100) : undefined
}

function Field({ label, help, wide, children }: { label: string; help?: React.ReactNode; wide?: boolean; children: React.ReactNode }) {
  return (
    <label className={cn('block text-sm', wide && 'sm:col-span-2')}>
      <span className="mb-1.5 block font-medium">{label}</span>
      {children}
      {help && <span className="mt-1.5 block text-[13px] text-muted-foreground">{help}</span>}
    </label>
  )
}

function PlanEditor({ plan, base, data, onClose, onSaved }: { plan: AdminPlan; base: AdminPlan | null; data: AdminPlansData; onClose: () => void; onSaved: () => Promise<void> }) {
  const free = plan.kind === 'free'
  const dollars = (cents: number | null) => (cents === null ? '' : String(cents / 100))
  const [name, setName] = useState(plan.name)
  const [button, setButton] = useState(plan.button)
  const [month, setMonth] = useState(dollars(amountOf(plan, 'month')))
  const [year, setYear] = useState(amountOf(plan, 'year') === null ? '' : dollars(yearlyPerMonth(amountOf(plan, 'year')!)))
  const [ai, setAi] = useState(plan.aiLimit === null ? '' : String(plan.aiLimit))
  const [trial, setTrial] = useState(String(plan.trialDays))
  const [description, setDescription] = useState(plan.description)
  const [features, setFeatures] = useState(plan.features.join('\n'))
  const [shown, setShown] = useState(plan.shown)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [asking, setAsking] = useState<PriceChange[] | null>(null)

  const monthCents = centsOf(month)
  const yearMonthly = centsOf(year)
  // One bill a year. Left as it was when it wasn't touched: it may not divide by 12.
  const old = amountOf(plan, 'year')
  const yearCents = yearMonthly == null ? yearMonthly : old !== null && yearlyPerMonth(old) === yearMonthly ? old : yearMonthly * 12
  const aiLimit = ai.trim() === '' ? null : Number(ai.replace(/^\$/, ''))
  const draft: SavePlanInput = {
    id: plan.id,
    name,
    button,
    description,
    features: features.split('\n').map((l) => l.trim()).filter(Boolean),
    shown,
    trialDays: Number(trial || 0),
    aiLimit: free ? plan.aiLimit : aiLimit,
    prices: { month: { amount: monthCents ?? null, move: false }, year: { amount: yearCents ?? null, move: false } },
  }
  const isBase = base?.id === plan.id
  const baseLimit = isBase ? aiLimit : (base?.aiLimit ?? null)
  const preview = asPlan(draft, free, baseLimit)
  const basePreview = isBase ? preview : base ? asPlan(inputOf(base), false, base.aiLimit) : null
  const made = madeLines(preview, basePreview)

  const inStripe = (['month', 'year'] as const).flatMap((i) => {
    const p = activePrice(plan, i)
    return p?.stripePriceId ? [`${money(p.amount)} ${i}ly`] : []
  })
  const missing = (['month', 'year'] as const).filter((i) => activePrice(plan, i) && !activePrice(plan, i)!.stripePriceId)

  async function save(prices: SavePlanInput['prices']) {
    await adminCall('PUT', { ...draft, prices })
    await onSaved()
  }

  async function submit() {
    setError(null)
    if (monthCents === undefined || yearMonthly === undefined) return setError('Write a price as dollars, like 40 or 40.50.')
    if (!free && (aiLimit === null || !Number.isFinite(aiLimit))) return setError('Set the AI every month in dollars.')
    const changes = (['month', 'year'] as const).flatMap((interval): PriceChange[] => {
      const from = activePrice(plan, interval)
      const to = draft.prices[interval].amount
      if (!from || from.amount === to) return []
      // Everybody on this plan by this interval, those on still earlier prices included.
      return [{ interval, from: from.amount, to, people: from.people }]
    })
    // A price nobody had before, and everything that isn't a price, needs no question.
    if (changes.length) return setAsking(changes)
    setBusy(true)
    try {
      await save(draft.prices)
    } catch (e) {
      setError((e as Error).message)
      setBusy(false)
    }
  }

  return (
    <section aria-label={plan.name} className={cn(BOX, 'mt-7 p-6')}>
      <h2 className="text-[17px] font-semibold leading-6">{plan.name}</h2>
      <div className="mt-[18px] grid gap-10 xl:grid-cols-[1fr_280px]">
        <form
          onSubmit={(e) => {
            e.preventDefault()
            void submit()
          }}
        >
          <div className="grid gap-x-5 gap-y-[18px] sm:grid-cols-2">
            <Field label="Name">
              <Input value={name} maxLength={40} required onChange={(e) => setName(e.target.value)} />
            </Field>
            <Field label="Button">
              <Input value={button} maxLength={40} onChange={(e) => setButton(e.target.value)} />
            </Field>
            {!free && (
              <>
                <Field label="Monthly price" help="In dollars. Leave empty for no monthly price.">
                  <Input value={month} inputMode="decimal" onChange={(e) => setMonth(e.target.value)} />
                </Field>
                <Field label="Yearly price, a month" help={yearCents ? `Paid once a year: ${money(yearCents)}. Leave empty for no yearly price.` : 'Leave empty for no yearly price.'}>
                  <Input value={year} inputMode="decimal" onChange={(e) => setYear(e.target.value)} />
                </Field>
                <Field
                  label="AI every month, at our cost"
                  help={
                    isBase
                      ? 'In dollars. The other plans are compared with this one. Never shown to people.'
                      : preview.ai.kind === 'times'
                        ? `${preview.ai.times} times ${base?.name}. Shown to people as that, never as dollars.`
                        : 'In dollars. Shown to people as “more”, never as dollars.'
                  }
                >
                  <Input value={ai} inputMode="decimal" onChange={(e) => setAi(e.target.value)} />
                </Field>
                <Field label="Free trial, days" help="Free takes its place.">
                  <Input value={trial} inputMode="numeric" onChange={(e) => setTrial(e.target.value)} />
                </Field>
              </>
            )}
            <Field label="Line under the price" wide>
              <Input value={description} maxLength={140} onChange={(e) => setDescription(e.target.value)} />
            </Field>
            <Field label="What it includes, one a line" wide help={made.length ? `Added for you, from the numbers above: ${made.map((l) => `“${l}”`).join(' and ')}.` : undefined}>
              <Textarea value={features} rows={Math.max(2, features.split('\n').length)} onChange={(e) => setFeatures(e.target.value)} />
            </Field>
          </div>
          <label className="mt-5 flex items-center gap-2.5 text-sm">
            <Switch checked={shown} onCheckedChange={setShown} />
            Show it on the pricing page
          </label>
          {error && <WindowError>{error}</WindowError>}
          <div className="mt-6 flex flex-wrap items-center gap-2">
            <PillButton type="submit" disabled={busy}>
              {busy ? 'Saving…' : missing.length && !error ? 'Save and make in Stripe' : 'Save'}
            </PillButton>
            <PillButton type="button" variant="ghost" onClick={onClose}>
              Cancel
            </PillButton>
            {!free && (
              <span className="text-[13px] text-muted-foreground sm:ml-2">
                {inStripe.length ? `Stripe: ${inStripe.join(' and ')} ${inStripe.length > 1 ? 'are' : 'is'} ready. ` : ''}
                {missing.length ? 'Not in Stripe yet, so nobody can pay it: save to make it.' : 'Saving a new price makes the new Stripe price for you.'}
              </span>
            )}
          </div>
          {!free && <PriceHistory prices={plan.prices} />}
        </form>
        <div>
          <p className="mb-2 text-[13px] text-muted-foreground">How people see it</p>
          <PlanCards
            plans={{ plans: [preview], creditAmounts: data.settings.creditAmounts, compare: [] }}
            size="settings"
            base={basePreview}
            highlight={null}
            actions={{
              [preview.id]: (
                <span aria-hidden className="flex h-8 w-full items-center justify-center rounded-full bg-foreground/[0.06] text-[13px] font-medium">
                  {button}
                </span>
              ),
            }}
          />
        </div>
      </div>
      {asking && (
        <ConfirmPrices
          plan={name}
          changes={asking}
          onClose={() => setAsking(null)}
          onConfirm={(move) => save({ month: { ...draft.prices.month, move }, year: { ...draft.prices.year, move } })}
        />
      )}
    </section>
  )
}

function AddPlan({ onClose, onAdded }: { onClose: () => void; onAdded: (id: string) => Promise<void> }) {
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  async function add() {
    setBusy(true)
    setError(null)
    try {
      await onAdded((await adminCall<{ id: string }>('POST', { name })).id)
    } catch (e) {
      setError((e as Error).message)
      setBusy(false)
    }
  }
  return (
    <BillingWindow open onClose={onClose} title="Add a plan" text="Nobody sees it until you give it a price and show it on the pricing page.">
      <form
        onSubmit={(e) => {
          e.preventDefault()
          void add()
        }}
      >
        <Input aria-label="Name" placeholder="Name" className="mt-4" value={name} maxLength={40} required autoFocus onChange={(e) => setName(e.target.value)} />
        {error && <WindowError>{error}</WindowError>}
        <div className={WINDOW_BUTTONS}>
          <PillButton type="button" variant="ghost" onClick={onClose}>
            Cancel
          </PillButton>
          <PillButton type="submit" disabled={busy || !name.trim()}>
            Add
          </PillButton>
        </div>
      </form>
    </BillingWindow>
  )
}
