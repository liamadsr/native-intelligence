'use client'

/** Credits, and the list that compares the plans: the two boxes under the plans. */
import { useState } from 'react'
import { ArrowDown, ArrowUp, X } from 'lucide-react'
import { PillButton } from '@/components/agent-setup/parts'
import { BillingWindow, WINDOW_BUTTONS, WindowError } from '@/components/billing/ui'
import { Input } from '@/components/ui/input'
import type { AdminSettings } from '@/lib/billing/admin-plans'
import type { CompareCell, CompareSection } from '@/lib/billing/plans'
import { adminCall, BOX } from './plans-and-prices'

export function CreditsBox({ settings, onSaved }: { settings: AdminSettings; onSaved: () => Promise<void> }) {
  const initial = settings.creditAmounts.map((n) => `$${n}`).join(', ')
  const [amounts, setAmounts] = useState(initial)
  const [percent, setPercent] = useState(String(settings.percentAdded))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const changed = amounts !== initial || percent !== String(settings.percentAdded)
  const p = Number(percent.replace('%', ''))

  async function save() {
    setBusy(true)
    setError(null)
    try {
      await adminCall('PATCH', { creditAmounts: amounts.split(',').map((a) => Number(a.replace(/[$\s]/g, ''))), percentAdded: p })
      await onSaved()
    } catch (e) {
      setError((e as Error).message)
    }
    setBusy(false)
  }

  return (
    <form
      className={`${BOX} p-6`}
      onSubmit={(e) => {
        e.preventDefault()
        void save()
      }}
    >
      <h2 className="text-[17px] font-semibold leading-6">Credits</h2>
      <div className="mt-4 grid gap-x-5 gap-y-[18px] sm:grid-cols-2">
        <label className="block text-sm">
          <span className="mb-1.5 block font-medium">Amounts for sale</span>
          <Input value={amounts} onChange={(e) => setAmounts(e.target.value)} />
        </label>
        <label className="block text-sm">
          <span className="mb-1.5 block font-medium">Added to what the AI costs us, %</span>
          <Input value={percent} inputMode="decimal" onChange={(e) => setPercent(e.target.value)} />
          {Number.isFinite(p) && p >= 0 && (
            <span className="mt-1.5 block text-[13px] text-muted-foreground">$10 of credits covers ${(10 / (1 + p / 100)).toFixed(2).replace(/\.00$/, '')} of cost.</span>
          )}
        </label>
      </div>
      {error && <WindowError>{error}</WindowError>}
      {changed && (
        <PillButton type="submit" className="mt-4" disabled={busy}>
          {busy ? 'Saving…' : 'Save'}
        </PillButton>
      )}
    </form>
  )
}

export function CompareEditor({ settings, rows, onSaved }: { settings: AdminSettings; rows: number; onSaved: () => Promise<void> }) {
  const [open, setOpen] = useState(false)
  return (
    <section className={`${BOX} p-6`}>
      <h2 className="text-[17px] font-semibold leading-6">Compare the plans</h2>
      <p className="mt-1.5 text-sm leading-[21px] text-muted-foreground">
        {/* The AI group is made from the plans, so it is counted but not in the editor. */}
        {rows} rows in {settings.compare.length + 1} groups, with what each plan has. The pricing page and Billing show the same list.
      </p>
      <PillButton type="button" variant="secondary" className="mt-4" onClick={() => setOpen(true)}>
        Edit the list
      </PillButton>
      {open && <CompareWindow initial={settings.compare} onClose={() => setOpen(false)} onSaved={onSaved} />}
    </section>
  )
}

/** A cell as typed: "yes", "no", or words of its own. */
const toText = (c: CompareCell) => (c === true ? 'Yes' : c === false ? 'No' : c)
const fromText = (t: string): CompareCell => (/^yes$/i.test(t.trim()) ? true : /^no$/i.test(t.trim()) ? false : t)

function CompareWindow({ initial, onClose, onSaved }: { initial: CompareSection[]; onClose: () => void; onSaved: () => Promise<void> }) {
  const [list, setList] = useState(() => initial.map((s) => ({ title: s.title, rows: s.rows.map((r) => ({ label: r.label, free: toText(r.free), paid: toText(r.paid) })) })))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const edit = (work: (draft: typeof list) => void) =>
    setList((current) => {
      const next = structuredClone(current)
      work(next)
      return next
    })
  const swap = (s: number, r: number, by: 1 | -1) =>
    edit((d) => {
      const rows = d[s].rows
      if (rows[r + by]) [rows[r], rows[r + by]] = [rows[r + by], rows[r]]
    })
  const icon = 'flex size-7 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-foreground/[0.06] hover:text-foreground'

  async function save() {
    setBusy(true)
    setError(null)
    try {
      await adminCall('PATCH', { compare: list.map((s) => ({ title: s.title, rows: s.rows.map((r) => ({ label: r.label, free: fromText(r.free), paid: fromText(r.paid) })) })) })
      await onSaved()
      onClose()
    } catch (e) {
      setError((e as Error).message)
      setBusy(false)
    }
  }

  return (
    <BillingWindow open onClose={onClose} className="max-w-[720px]" title="Compare the plans" text="Write Yes, No, or a few words. The AI rows are made from the plans.">
      <div className="mt-4 max-h-[60vh] space-y-6 overflow-y-auto pr-1">
        {list.map((section, s) => (
          <fieldset key={s}>
            <div className="mb-2 flex items-center gap-2">
              <Input aria-label="Group" value={section.title} maxLength={40} className="font-semibold" onChange={(e) => edit((d) => void (d[s].title = e.target.value))} />
              <button type="button" aria-label={`Remove ${section.title}`} className={icon} onClick={() => edit((d) => void d.splice(s, 1))}>
                <X className="size-4" />
              </button>
            </div>
            {section.rows.length > 0 && (
              <div aria-hidden className="mt-2 flex gap-1.5 text-[13px] text-muted-foreground">
                <span className="flex-1" />
                <span className="w-32 px-3">Free</span>
                <span className="w-32 px-3">Paid plans</span>
                <span className="w-24" />
              </div>
            )}
            {section.rows.map((row, r) => (
              <div key={r} className="mt-1.5 flex items-center gap-1.5">
                <Input aria-label="Row" value={row.label} maxLength={80} onChange={(e) => edit((d) => void (d[s].rows[r].label = e.target.value))} />
                <Input aria-label={`${row.label}, Free`} value={row.free} maxLength={40} className="w-32" onChange={(e) => edit((d) => void (d[s].rows[r].free = e.target.value))} />
                <Input aria-label={`${row.label}, paid plans`} value={row.paid} maxLength={40} className="w-32" onChange={(e) => edit((d) => void (d[s].rows[r].paid = e.target.value))} />
                <button type="button" aria-label={`Move ${row.label} up`} className={icon} onClick={() => swap(s, r, -1)}>
                  <ArrowUp className="size-4" />
                </button>
                <button type="button" aria-label={`Move ${row.label} down`} className={icon} onClick={() => swap(s, r, 1)}>
                  <ArrowDown className="size-4" />
                </button>
                <button type="button" aria-label={`Remove ${row.label}`} className={icon} onClick={() => edit((d) => void d[s].rows.splice(r, 1))}>
                  <X className="size-4" />
                </button>
              </div>
            ))}
            <button type="button" className="mt-2 text-sm text-muted-foreground hover:text-foreground" onClick={() => edit((d) => void d[s].rows.push({ label: '', free: 'Yes', paid: 'Yes' }))}>
              Add a row
            </button>
          </fieldset>
        ))}
        <button type="button" className="text-sm text-muted-foreground hover:text-foreground" onClick={() => edit((d) => void d.push({ title: '', rows: [] }))}>
          Add a group
        </button>
      </div>
      {error && <WindowError>{error}</WindowError>}
      <div className={WINDOW_BUTTONS}>
        <PillButton type="button" variant="ghost" onClick={onClose}>
          Cancel
        </PillButton>
        <PillButton type="button" disabled={busy} onClick={() => void save()}>
          {busy ? 'Saving…' : 'Save'}
        </PillButton>
      </div>
    </BillingWindow>
  )
}
