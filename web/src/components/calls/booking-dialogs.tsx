'use client'

/** Move it (or book it), fix a detail, call it off. None of these reaches the customer: the words to tell them come after. */
import * as React from 'react'
import { Plus, Trash2 } from 'lucide-react'
import { AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { unlessShown } from '@/lib/no-ai'
import type { CallItem, ContactCall } from '@/lib/customer-calls/types'
import { Failed, TOUCH } from './parts'
import { TimesPicker, type OpenDay, type OpenTimes } from './times-picker'

export type BookingAction = { action: 'move' | 'book'; start: string } | { action: 'cancel' | 'told' } | { action: 'text'; body: string } | { action: 'fix'; address?: string; items?: CallItem[] }
export type Done = { ok: true } | { ok: false; error: string | null; code?: string }

const pathOf = (callId: string) => `/api/account/calls/${callId}/booking`

export async function postBooking(callId: string, action: BookingAction): Promise<Done> {
  try {
    const res = await fetch(pathOf(callId), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(action) })
    const json = (await res.json().catch(() => ({}))) as { error?: string; code?: string }
    return res.ok ? { ok: true } : { ok: false, error: unlessShown(json.error ?? 'That didn’t work. Try again'), code: json.code }
  } catch {
    return { ok: false, error: 'Could not reach the server. Look at the booking again before you try once more' }
  }
}

/** Pick an open time: to move a booking to, or to book a job at. */
export function TimesDialog({ call, mode, who, kind, onClose, onDone }: { call: ContactCall; mode: 'move' | 'book'; who: string; kind: string; onClose: () => void; onDone: () => void }) {
  const load = React.useCallback(async (): Promise<OpenTimes> => {
    const error = 'Your calendar couldn’t be read just now. Try again in a minute.'
    try {
      const res = await fetch(pathOf(call.id))
      const json = (await res.json().catch(() => ({}))) as { time_zone?: string; days?: OpenDay[]; error?: string }
      return res.ok && json.days ? { ok: true, timeZone: json.time_zone ?? 'UTC', days: json.days } : { ok: false, error: json.error ?? error }
    } catch {
      return { ok: false, error }
    }
  }, [call.id])
  const move = mode === 'move'
  return (
    <TimesPicker
      title={`${move ? 'Move' : 'Book'} ${who}’s ${kind}`}
      line={move ? 'Only times you’re free, from your booking rules.' : 'Only times you’re free.'}
      next={`Next, you’ll tell ${who}.`}
      none="Nothing is open in the days you take bookings. Change them in Settings, Calls."
      booked={move ? call.booking?.starts_at : null}
      button={(to) => (move ? (to ? `Move to ${to}` : 'Move it') : to ? `Book ${to}` : 'Book it')}
      load={load}
      save={async (start) => {
        const out = await postBooking(call.id, { action: mode, start })
        return out.ok ? out : { ok: false, error: out.error, stale: !!out.code }
      }}
      onClose={onClose}
      onDone={onDone}
    />
  )
}

const size = (typed: string): number | null | undefined => {
  if (!typed.trim()) return undefined
  const n = Number(typed)
  return Number.isFinite(n) && n > 0 && n <= 200 ? n : null
}

/** The address and the things. The price is worked out again from the sizes. */
export function FixDialog({ call, onClose, onDone }: { call: ContactCall; onClose: () => void; onDone: () => void }) {
  const d = call.details
  const next = React.useRef(0)
  const line = (i?: CallItem) => ({ id: next.current++, what: i?.what ?? '', quantity: String(i?.quantity ?? 1), width: i?.width ? String(i.width) : '', length: i?.length ? String(i.length) : '' })
  const was = d.address ?? call.booking?.address ?? ''
  const [address, setAddress] = React.useState(was)
  const [lines, setLines] = React.useState(() => (d.items.length ? d.items.map(line) : []))
  const [touched, setTouched] = React.useState(false)
  const [problem, setProblem] = React.useState<string | null>(null)
  const [busy, setBusy] = React.useState(false)
  const id = React.useId()
  const set = (key: number, part: Partial<(typeof lines)[number]>) => {
    setTouched(true)
    setLines((all) => all.map((l) => (l.id === key ? { ...l, ...part } : l)))
  }

  const save = async (e: React.FormEvent) => {
    e.preventDefault()
    e.stopPropagation()
    if (busy) return
    const items: CallItem[] = []
    for (const l of lines) {
      const [width, length] = [size(l.width), size(l.length)]
      const quantity = Number(l.quantity)
      if (!l.what.trim()) return setProblem('Say what each thing is')
      if (!Number.isInteger(quantity) || quantity < 1 || quantity > 50) return setProblem(`Write how many of the ${l.what.trim()}, from 1 to 50`)
      if (width === null || length === null || (width === undefined) !== (length === undefined)) return setProblem(`Write both sides of the ${l.what.trim()} in feet, or neither`)
      items.push({ what: l.what.trim(), quantity, ...(width && length ? { width, length } : {}) })
    }
    if (touched && !items.length) return setProblem('Keep at least one thing, or call the booking off')
    if (!address.trim() && was) return setProblem('Write the address')
    const moved = address.trim() !== was
    if (!moved && !touched) return onClose()
    setBusy(true)
    setProblem(null)
    const out = await postBooking(call.id, { action: 'fix', ...(moved ? { address: address.trim() } : {}), ...(touched ? { items } : {}) })
    setBusy(false)
    if (out.ok) onDone()
    else setProblem(out.error)
  }

  return (
    <Dialog open onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent className="max-h-[90dvh] max-w-[520px] overflow-y-auto">
        <form onSubmit={(e) => void save(e)} className="grid gap-4">
          <DialogHeader>
            <DialogTitle>Fix a detail</DialogTitle>
            <DialogDescription>The price follows the sizes. If it changes, tell the customer.</DialogDescription>
          </DialogHeader>
          <div className="space-y-1.5">
            <Label htmlFor={`${id}-where`}>Where</Label>
            <Input id={`${id}-where`} value={address} maxLength={200} autoComplete="off" onChange={(e) => setAddress(e.target.value)} className={`ph-no-capture ${TOUCH}`} />
          </div>
          <fieldset className="space-y-2">
            <legend className="text-sm font-medium">What</legend>
            {lines.map((l, i) => (
              <div key={l.id} role="group" aria-label={`Thing ${i + 1}`} className="flex flex-wrap items-center gap-2 max-sm:border-b max-sm:border-border max-sm:pb-3">
                <Input aria-label="How many" inputMode="numeric" value={l.quantity} maxLength={2} onChange={(e) => set(l.id, { quantity: e.target.value })} className="h-9 w-12 px-2 text-center max-md:h-11" />
                <Input aria-label="What it is" value={l.what} maxLength={60} onChange={(e) => set(l.id, { what: e.target.value })} className="h-9 min-w-0 flex-1 max-md:h-11 max-sm:basis-[calc(100%-4rem)]" />
                <span className="flex items-center gap-1.5 text-sm text-muted-foreground">
                  <Input aria-label="Width in feet" inputMode="decimal" value={l.width} maxLength={5} onChange={(e) => set(l.id, { width: e.target.value })} className="h-9 w-14 px-2 text-center text-foreground max-md:h-11" />
                  <span aria-hidden>×</span>
                  <Input aria-label="Length in feet" inputMode="decimal" value={l.length} maxLength={5} onChange={(e) => set(l.id, { length: e.target.value })} className="h-9 w-14 px-2 text-center text-foreground max-md:h-11" />
                  ft
                </span>
                <Button
                  type="button"
                  size="icon"
                  variant="ghost"
                  aria-label={`Remove ${l.what || `thing ${i + 1}`}`}
                  className="size-8 max-md:size-11"
                  onClick={() => {
                    setTouched(true)
                    setLines((all) => all.filter((x) => x.id !== l.id))
                  }}
                >
                  <Trash2 />
                </Button>
              </div>
            ))}
            {lines.length < 20 && (
              <Button
                type="button"
                size="sm"
                variant="ghost"
                className={`-ml-3 ${TOUCH}`}
                onClick={() => {
                  setTouched(true)
                  setLines((all) => [...all, line()])
                }}
              >
                <Plus />
                Add another
              </Button>
            )}
          </fieldset>
          <Failed>{problem}</Failed>
          <DialogFooter className="gap-2 sm:space-x-0">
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

export function OffDialog({ call, who, kind, when, onClose, onDone }: { call: ContactCall; who: string; kind: string; when: string; onClose: () => void; onDone: () => void }) {
  const [busy, setBusy] = React.useState(false)
  const [problem, setProblem] = React.useState<string | null>(null)
  const off = async () => {
    setBusy(true)
    setProblem(null)
    const out = await postBooking(call.id, { action: 'cancel' })
    setBusy(false)
    if (out.ok) onDone()
    else setProblem(out.error)
  }
  return (
    <AlertDialog open onOpenChange={(open) => !open && !busy && onClose()}>
      <AlertDialogContent className="max-w-[440px]">
        <AlertDialogHeader>
          <AlertDialogTitle>
            Call off {who}’s {kind}?
          </AlertDialogTitle>
          <AlertDialogDescription>
            {when} comes off your calendar, and your agent can offer that time again. {who.charAt(0).toUpperCase() + who.slice(1)} isn’t told yet. You’ll see the words next.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <Failed>{problem}</Failed>
        <AlertDialogFooter className="gap-2 sm:space-x-0">
          <AlertDialogCancel disabled={busy} className={TOUCH}>
            Keep it
          </AlertDialogCancel>
          {/* Not the dialog's own action button: it stays open until the calendar has answered. */}
          <Button variant="destructive" className={TOUCH} disabled={busy} onClick={() => void off()}>
            Call it off
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
