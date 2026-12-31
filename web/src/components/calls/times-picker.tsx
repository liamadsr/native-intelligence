'use client'

/** Pick an open time, by day: to move a booking to, or to book a job at. What it reads and what a pick does are the caller's. */
import * as React from 'react'
import { Loader2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Failed, TOUCH } from './parts'
import { useReturnFocus } from './return-focus'

export interface OpenDay {
  day: string
  label: string
  times: Array<{ start: string; end: string; label: string }>
}
export type OpenTimes = { ok: true; timeZone: string; days: OpenDay[] } | { ok: false; error: string }
/** `stale`: what is open has changed, so the times are read again. */
export type Picked = { ok: true } | { ok: false; error: string | null; stale?: boolean }

const FIRST_DAYS = 3

const clockOf = (at: string, timeZone: string) => new Intl.DateTimeFormat('en-US', { timeZone, hour: 'numeric', minute: '2-digit' }).format(new Date(at)).replace(':00', '')
const shortDay = (at: string, timeZone: string) => new Intl.DateTimeFormat('en-US', { timeZone, weekday: 'short', month: 'short', day: 'numeric' }).format(new Date(at))

export interface TimesPickerProps {
  title: string
  line: string
  /** Beside the buttons: what happens next. */
  next: string
  /** Nothing is open. */
  none: string
  /** The time it has now: shown on its day, and not offered. */
  booked?: string | null
  /** The button, before a pick and with one ("Sunday, 1 PM"). */
  button: (to: string | null) => string
  /** Keep it the same function while the dialog is open: a new one reads again. */
  load: () => Promise<OpenTimes>
  save: (start: string) => Promise<Picked>
  onClose: () => void
  onDone: () => void
}

export function TimesPicker({ title, line, next, none, booked = null, button, load, save, onClose, onDone }: TimesPickerProps) {
  const back = useReturnFocus()
  const [days, setDays] = React.useState<OpenDay[] | null>(null)
  const [zone, setZone] = React.useState('UTC')
  const [problem, setProblem] = React.useState<string | null>(null)
  const [unread, setUnread] = React.useState(false)
  const [start, setStart] = React.useState<string | null>(null)
  const [all, setAll] = React.useState(false)
  const [busy, setBusy] = React.useState(false)
  const group = React.useId()
  const read = React.useRef(0)

  const reload = React.useCallback(async () => {
    const mine = ++read.current
    setUnread(false)
    const out = await load()
    if (mine !== read.current) return
    if (out.ok) {
      setZone(out.timeZone)
      setDays(out.days)
      return
    }
    setUnread(true)
    setProblem(out.error)
  }, [load])
  React.useEffect(() => {
    void reload()
    // Whatever is still being read is of no use any more.
    const reads = read
    return () => void reads.current++
  }, [reload])

  const shown = days && !all ? days.slice(0, FIRST_DAYS) : days
  const pickedDay = days?.find((d) => d.times.some((t) => t.start === start))
  const picked = pickedDay?.times.find((t) => t.start === start)
  const to = picked && pickedDay ? `${pickedDay.label.split(',')[0]}, ${picked.label}` : null
  const isTheirs = (d: OpenDay) => !!booked && shortDay(booked, zone) === shortDay(d.times[0]?.start ?? booked, zone)

  const pick = async () => {
    if (!start || busy) return
    setBusy(true)
    setProblem(null)
    const out = await save(start)
    setBusy(false)
    if (out.ok) return onDone()
    setProblem(out.error)
    // Taken meanwhile: show what is open now.
    if (out.stale) {
      setStart(null)
      void reload()
    }
  }

  return (
    <Dialog open onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent className="max-h-[90dvh] max-w-[520px] grid-rows-[auto_minmax(0,1fr)_auto]" onCloseAutoFocus={back}>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{line}</DialogDescription>
        </DialogHeader>
        <div className="min-h-0 space-y-3 overflow-y-auto">
          {!days && !unread && (
            <p role="status" className="flex items-center gap-2 py-4 text-sm text-muted-foreground">
              <Loader2 aria-hidden className="size-4 animate-spin motion-reduce:animate-none" />
              Looking at your calendar
            </p>
          )}
          {days && !days.length && <p className="py-2 text-sm">{none}</p>}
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
                void reload()
              }}
            >
              Try again
            </Button>
          )}
        </div>
        <DialogFooter className="items-center gap-2 sm:space-x-0">
          <p className="mr-auto text-sm text-muted-foreground max-sm:order-last max-sm:mr-0">{next}</p>
          <Button variant="ghost" className={`max-sm:w-full ${TOUCH}`} onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button className={`max-sm:w-full ${TOUCH}`} onClick={() => void pick()} disabled={!start || busy}>
            {button(to)}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
