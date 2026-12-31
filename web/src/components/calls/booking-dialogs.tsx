'use client'

/** Move it (or book it), fix a detail, call it off. None of these reaches the customer: the words to tell them come after. */
import * as React from 'react'
import { Loader2, Plus, Trash2 } from 'lucide-react'
import { AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { unlessShown } from '@/lib/no-ai'
import type { CallItem, ContactCall } from '@/lib/customer-calls/types'
import { Failed, TOUCH } from './parts'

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

interface Day {
  day: string
  label: string
  times: Array<{ start: string; end: string; label: string }>
}
const FIRST_DAYS = 3

const clockOf = (at: string, timeZone: string) => new Intl.DateTimeFormat('en-US', { timeZone, hour: 'numeric', minute: '2-digit' }).format(new Date(at)).replace(':00', '')
const shortDay = (at: string, timeZone: string) => new Intl.DateTimeFormat('en-US', { timeZone, weekday: 'short', month: 'short', day: 'numeric' }).format(new Date(at))

/** Pick an open time: to move a booking to, or to book a job at. */
export function TimesDialog({ call, mode, who, kind, onClose, onDone }: { call: ContactCall; mode: 'move' | 'book'; who: string; kind: string; onClose: () => void; onDone: () => void }) {
  const [days, setDays] = React.useState<Day[] | null>(null)
  const [zone, setZone] = React.useState('UTC')
  const [problem, setProblem] = React.useState<string | null>(null)
  const [unread, setUnread] = React.useState(false)
  const [start, setStart] = React.useState<string | null>(null)
  const [all, setAll] = React.useState(false)
  const [busy, setBusy] = React.useState(false)
  const group = React.useId()
  const read = React.useRef(0)

  const load = React.useCallback(async () => {
    const mine = ++read.current
    setUnread(false)
    let error = 'Your calendar couldn’t be read just now. Try again in a minute.'
    try {
      const res = await fetch(pathOf(call.id))
      const json = (await res.json().catch(() => ({}))) as { time_zone?: string; days?: Day[]; error?: string }
      if (mine !== read.current) return
      if (res.ok && json.days) {
        setZone(json.time_zone ?? 'UTC')
        setDays(json.days)
        return
      }
      error = json.error ?? error
    } catch {
      if (mine !== read.current) return
    }
    setUnread(true)
    setProblem(error)
  }, [call.id])
  React.useEffect(() => {
    void load()
    // Whatever is still being read is of no use any more.
    const reads = read
    return () => void reads.current++
  }, [load])

  const booked = mode === 'move' ? call.booking?.starts_at : null
  const shown = days && !all ? days.slice(0, FIRST_DAYS) : days
  const pickedDay = days?.find((d) => d.times.some((t) => t.start === start))
  const picked = pickedDay?.times.find((t) => t.start === start)
  const to = picked && pickedDay ? `${pickedDay.label.split(',')[0]}, ${picked.label}` : null
  const isTheirs = (d: Day) => !!booked && shortDay(booked, zone) === shortDay(d.times[0]?.start ?? booked, zone)

  const save = async () => {
    if (!start || busy) return
    setBusy(true)
    setProblem(null)
    const out = await postBooking(call.id, { action: mode, start })
    setBusy(false)
    if (out.ok) return onDone()
    setProblem(out.error)
    // Taken meanwhile: show what is open now.
    if (out.code) {
      setStart(null)
      void load()
    }
  }

  return (
    <Dialog open onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent className="max-h-[90dvh] max-w-[520px] grid-rows-[auto_minmax(0,1fr)_auto]">
        <DialogHeader>
          <DialogTitle>{mode === 'move' ? `Move ${who}’s ${kind}` : `Book ${who}’s ${kind}`}</DialogTitle>
          <DialogDescription>{mode === 'move' ? 'Only times you’re free, from your booking rules.' : 'Only times you’re free.'}</DialogDescription>
        </DialogHeader>
        <div className="min-h-0 space-y-3 overflow-y-auto">
          {!days && !unread && (
            <p role="status" className="flex items-center gap-2 py-4 text-sm text-muted-foreground">
              <Loader2 aria-hidden className="size-4 animate-spin motion-reduce:animate-none" />
              Looking at your calendar
            </p>
          )}
          {days && !days.length && <p className="py-2 text-sm">Nothing is open in the days you take bookings. Change them in Settings, Calls.</p>}
          {shown && shown.length > 0 && (
            <div role="radiogroup" aria-label="Open times" className="divide-y divide-border">
              {shown.map((d) => (
                <div key={d.day} role="group" aria-label={d.label} className="grid gap-x-3 gap-y-2 py-3 sm:grid-cols-[128px_minmax(0,1fr)]">
                  <div className="pt-1.5 max-sm:pt-0">
                    <p className="text-sm font-medium">
                      <span className="max-sm:hidden">{shortDay(d.times[0].start, zone)}</span>
                      <span className="sm:hidden">{d.label}</span>
                    </p>
                    {isTheirs(d) && booked && <p className="text-xs text-muted-foreground">Booked now, {clockOf(booked, zone)}</p>}
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {d.times
                      .filter((t) => !booked || Date.parse(t.start) !== Date.parse(booked))
                      .map((t) => (
                        <label key={t.start} className="cursor-pointer">
                          <input type="radio" name={group} value={t.start} checked={start === t.start} onChange={() => setStart(t.start)} aria-label={`${d.label}, ${t.label}`} className="peer sr-only" />
                          <span className="inline-flex h-9 min-w-[68px] items-center justify-center rounded-full border border-border px-3.5 text-sm tabular-nums transition-colors hover:bg-muted peer-checked:border-primary peer-checked:bg-primary peer-checked:text-primary-foreground peer-focus-visible:ring-2 peer-focus-visible:ring-ring peer-focus-visible:ring-offset-2 peer-focus-visible:ring-offset-background max-md:h-11">
                            {t.label}
                          </span>
                        </label>
                      ))}
                  </div>
                </div>
              ))}
            </div>
          )}
          {days && !all && days.length > FIRST_DAYS && (
            <Button type="button" size="sm" variant="ghost" className={`-ml-3 ${TOUCH}`} onClick={() => setAll(true)}>
              Pick another time
            </Button>
          )}
          <Failed>{problem}</Failed>
          {unread && (
            <Button
              type="button"
              size="sm"
              variant="secondary"
              className={TOUCH}
              onClick={() => {
                setProblem(null)
                void load()
              }}
            >
              Try again
            </Button>
          )}
        </div>
        <DialogFooter className="items-center gap-2 sm:space-x-0">
          <p className="mr-auto text-sm text-muted-foreground max-sm:order-last max-sm:mr-0">Next, you’ll tell {who}.</p>
          <Button variant="ghost" className={`max-sm:w-full ${TOUCH}`} onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button className={`max-sm:w-full ${TOUCH}`} onClick={() => void save()} disabled={!start || busy}>
            {mode === 'move' ? (to ? `Move to ${to}` : 'Move it') : to ? `Book ${to}` : 'Book it'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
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
