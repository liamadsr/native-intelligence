'use client'

/**
 * Connecting the business's own website, in three steps: which website, its
 * key, and a practice booking before it is turned on. Finish later is always
 * there: the dialog opens again at the step that is left.
 */
import * as React from 'react'
import { Check, Clock, Loader2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { Failed, TOUCH, plural } from '@/components/calls/parts'
import { useReturnFocus } from '@/components/calls/return-focus'
import { clockWords, whenWords, type ComingBookings, type Practice, type WebsiteConnectionView, type WebsitePageView } from '@/lib/website-booking/types'
import { ask } from './api'
import { SecretRows, type Secrets } from './secrets'
import type { WebsiteStore } from './use-website-page'
import { heardWithKey, localZone, thingOf } from './words'

/** While the dialog waits for the website, it looks this often. */
const LOOK_MS = 5_000

type Step = 1 | 2 | 3
const firstStep = (c: WebsiteConnectionView | null): Step => (!c ? 1 : c.practice?.state === 'worked' && heardWithKey(c) ? 3 : 2)

export function ConnectDialog({ view, store, onClose, onTurnedOn }: { view: WebsitePageView; store: WebsiteStore; onClose: () => void; onTurnedOn: () => void }) {
  const connection = view.connection
  const [step, setStep] = React.useState<Step>(() => firstStep(connection))
  const [secrets, setSecrets] = React.useState<Secrets | null>(null)
  const [practice, setPractice] = React.useState<Practice | null>(() => (connection?.practice?.state === 'worked' ? connection.practice : null))
  const [practising, setPractising] = React.useState(false)
  const [failed, setFailed] = React.useState<string | null>(null)

  const back = useReturnFocus()
  const runPractice = async () => {
    setStep(3)
    setPractice(null)
    setFailed(null)
    setPractising(true)
    const out = await ask<{ practice: Practice }>('website-booking/practice', 'POST')
    setPractising(false)
    if (out.ok) setPractice(out.data.practice)
    else setFailed(out.error)
    void store.reload()
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        className="max-h-[90dvh] max-w-[480px] overflow-y-auto px-7 py-[26px] max-sm:px-5"
        // The key is shown once: a stray press beside the dialog must not take it away.
        onCloseAutoFocus={back}
        onInteractOutside={(e) => e.preventDefault()}
      >
        {step === 1 && (
          <WhichWebsite
            view={view}
            onClose={onClose}
            onMade={(made, page) => {
              setSecrets(made)
              store.setView(page)
              setStep(2)
            }}
          />
        )}
        {step === 2 && connection && <GiveKey connection={connection} secrets={secrets} onSecrets={setSecrets} store={store} onClose={onClose} onNext={() => void runPractice()} />}
        {step === 3 && connection && <ThenOn view={view} connection={connection} practice={practice} running={practising} failed={failed} store={store} onAgain={() => void runPractice()} onClose={onClose} onTurnedOn={onTurnedOn} />}
      </DialogContent>
    </Dialog>
  )
}

function Head({ step, title, line }: { step: Step; title: string; line: string }) {
  const at = React.useRef<HTMLHeadingElement>(null)
  // A new step in the same dialog: the keyboard and a screen reader start at its title.
  React.useEffect(() => {
    if (step > 1) at.current?.focus()
  }, [step])
  return (
    <DialogHeader className="space-y-1">
      <p className="text-xs text-muted-foreground">Step {step} of 3</p>
      <DialogTitle ref={at} tabIndex={-1} className="leading-6 outline-none">
        {title}
      </DialogTitle>
      <DialogDescription>{line}</DialogDescription>
    </DialogHeader>
  )
}

function WhichWebsite({ view, onClose, onMade }: { view: WebsitePageView; onClose: () => void; onMade: (secrets: Secrets, page: WebsitePageView) => void }) {
  const [host, setHost] = React.useState('')
  const [atOnce, setAtOnce] = React.useState(true)
  const [busy, setBusy] = React.useState(false)
  const [failed, setFailed] = React.useState<string | null>(null)
  const id = React.useId()
  const next = async (e: React.FormEvent) => {
    e.preventDefault()
    e.stopPropagation()
    if (busy) return
    if (!host.trim()) return setFailed('Write the website’s address')
    setBusy(true)
    setFailed(null)
    const out = await ask<Secrets & { page: WebsitePageView }>('website-booking', 'POST', { host: host.trim(), book_without_asking: atOnce })
    setBusy(false)
    if (!out.ok) return setFailed(out.error)
    const { key, secret, steps, page } = out.data
    onMade({ key, secret, steps }, page)
  }
  return (
    <form onSubmit={(e) => void next(e)} className="grid gap-5">
      <Head step={1} title="Connect your website" line="Its booking page will show your open times and book into this calendar." />
      <div className="space-y-1.5">
        <Label htmlFor={`${id}-host`}>Website address</Label>
        <Input id={`${id}-host`} autoFocus value={host} onChange={(e) => setHost(e.target.value)} placeholder="yourbusiness.com" inputMode="url" autoCapitalize="none" autoCorrect="off" spellCheck={false} maxLength={253} aria-invalid={!!failed} className={TOUCH} />
      </div>
      {view.link && (
        <div className="space-y-1.5">
          <p className="text-sm font-medium">Books into</p>
          <div className="rounded-md border border-border px-3 py-2">
            <p className="text-sm font-medium">{view.link.title}</p>
            <p className="text-[13px] leading-[18px] text-muted-foreground">{view.link.hours}</p>
          </div>
        </div>
      )}
      <div className="flex items-center gap-4">
        <div className="min-w-0 flex-1">
          <Label htmlFor={`${id}-once`}>Book without asking you</Label>
          <p id={`${id}-once-line`} className="mt-0.5 text-[13px] leading-[18px] text-muted-foreground">
            Customers know right away. When this is off, each one waits for your yes.
          </p>
        </div>
        <Switch id={`${id}-once`} aria-describedby={`${id}-once-line`} checked={atOnce} onCheckedChange={setAtOnce} />
      </div>
      <Failed>{failed}</Failed>
      <DialogFooter className="gap-2 sm:space-x-0">
        <Button type="button" variant="ghost" className={TOUCH} onClick={onClose}>
          Cancel
        </Button>
        <Button type="submit" className={TOUCH} disabled={busy}>
          {busy && <Loader2 className="animate-spin motion-reduce:animate-none" />}
          Next
        </Button>
      </DialogFooter>
    </form>
  )
}

function GiveKey({ connection, secrets, onSecrets, store, onClose, onNext }: { connection: WebsiteConnectionView; secrets: Secrets | null; onSecrets: (s: Secrets) => void; store: WebsiteStore; onClose: () => void; onNext: () => void }) {
  const [busy, setBusy] = React.useState(false)
  const [failed, setFailed] = React.useState<string | null>(null)
  const heard = heardWithKey(connection)
  const { reload } = store
  React.useEffect(() => {
    if (heard) return
    const t = setInterval(() => {
      if (document.visibilityState === 'visible') void reload()
    }, LOOK_MS)
    return () => clearInterval(t)
  }, [heard, reload])
  const renew = async () => {
    setBusy(true)
    setFailed(null)
    const out = await ask<Secrets>('website-booking/key', 'POST')
    setBusy(false)
    if (!out.ok) return setFailed(out.error)
    onSecrets({ key: out.data.key, secret: out.data.secret, steps: out.data.steps })
    void reload()
  }
  return (
    <div className="grid gap-5">
      <Head step={2} title="Give your website its key" line={`Whoever looks after ${connection.host} adds it to the site. The key only lets it see open times and book them.`} />
      {secrets ? (
        <SecretRows secrets={secrets} />
      ) : (
        <div className="flex flex-wrap items-center gap-3 rounded-[14px] bg-muted/60 px-3.5 py-3">
          <p className="min-w-0 flex-1 basis-52 text-sm">
            Its key ends in {connection.key_last4}. It was shown when you made it. If it’s lost, make a new one: the old one stops.
          </p>
          <Button type="button" size="sm" variant="secondary" className={TOUCH} disabled={busy} onClick={() => void renew()}>
            Make a new key
          </Button>
        </div>
      )}
      <Failed>{failed}</Failed>
      <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
        {heard ? <Check aria-hidden className="size-4 shrink-0 text-green-600 dark:text-green-400" /> : <Clock aria-hidden className="size-4 shrink-0" />}
        {heard ? `${connection.host} has used its key. A practice booking comes next.` : `Waiting to hear from ${connection.host}`}
      </p>
      <DialogFooter className="gap-2 sm:space-x-0">
        <Button type="button" variant="ghost" className={TOUCH} onClick={onClose}>
          Finish later
        </Button>
        <Button type="button" className={TOUCH} disabled={!heard} onClick={onNext}>
          Next
        </Button>
      </DialogFooter>
    </div>
  )
}

function ThenOn({ view, connection, practice, running, failed, store, onAgain, onClose, onTurnedOn }: { view: WebsitePageView; connection: WebsiteConnectionView; practice: Practice | null; running: boolean; failed: string | null; store: WebsiteStore; onAgain: () => void; onClose: () => void; onTurnedOn: () => void }) {
  const worked = practice?.state === 'worked'
  const [coming, setComing] = React.useState<ComingBookings | null>(null)
  const [unread, setUnread] = React.useState<string | null>(null)
  const [all, setAll] = React.useState(false)
  const [busy, setBusy] = React.useState(false)
  const [problem, setProblem] = React.useState<string | null>(null)
  const read = React.useRef(0)
  const listId = React.useId()
  const look = React.useCallback(async () => {
    const mine = ++read.current
    const out = await ask<ComingBookings>('website-booking/on')
    if (mine !== read.current) return
    setUnread(out.ok ? null : (out.error ?? 'Its bookings couldn’t be read. Try again'))
    setComing(out.ok ? out.data : null)
  }, [])
  React.useEffect(() => {
    if (!worked) return
    void look()
    const reads = read
    return () => void reads.current++
  }, [worked, look])

  const things = (n: number) => `${n} ${n === 1 ? thingOf(view.link?.title ?? '') : plural(thingOf(view.link?.title ?? ''))}`
  const turnOn = async () => {
    setBusy(true)
    setProblem(null)
    const out = await ask<{ copied: number; page: WebsitePageView }>('website-booking/on', 'POST')
    setBusy(false)
    if (!out.ok) {
      setProblem(out.error)
      void look()
      return
    }
    store.setView(out.data.page)
    onTurnedOn()
  }

  const title = running ? 'Making a practice booking' : worked ? 'The practice booking worked' : 'The practice booking didn’t work'
  const line = running ? 'It books a time, moves it and cancels it. Nobody is emailed. This can take a minute.' : worked ? 'It’s off your calendar again, and nobody was emailed.' : 'Nobody was emailed.'
  const zone = localZone()
  const did = worked
    ? [
        'The website read your open times',
        practice.start ? `It booked ${whenWords(practice.start, zone, true)}${practice.moved_to ? `, moved it to ${sameDay(practice.start, practice.moved_to, zone) ? clockWords(practice.moved_to, zone) : whenWords(practice.moved_to, zone, true)}` : ''} and cancelled it` : 'It booked a time, moved it and cancelled it',
        'It saw each change you’d make here',
      ]
    : []
  const open = all || !!coming?.clashes
  return (
    <div className="grid gap-5">
      <Head step={3} title={title} line={line} />
      {running && (
        <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 aria-hidden className="size-4 animate-spin motion-reduce:animate-none" />
          Trying it on {connection.host}
        </p>
      )}
      {!running && !worked && <Failed>{failed ?? practice?.error ?? 'It didn’t finish. Try again'}</Failed>}
      {did.length > 0 && (
        <ul>
          {did.map((words) => (
            <li key={words} className="flex min-h-8 items-start gap-2.5 py-1.5 text-sm">
              <Check aria-hidden className="mt-0.5 size-4 shrink-0 text-green-600 dark:text-green-400" />
              {words}
            </li>
          ))}
        </ul>
      )}
      {worked && !coming && !unread && (
        <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 aria-hidden className="size-4 animate-spin motion-reduce:animate-none" />
          Looking at what’s booked on your website
        </p>
      )}
      {coming && coming.count > 0 && (
        <div className="rounded-[14px] bg-muted/60 px-3.5 py-3">
          <p className="text-sm font-medium">
            {things(coming.count)} {coming.count === 1 ? 'is' : 'are'} already booked on your website
          </p>
          <p className="mt-0.5 text-[13px] leading-[18px] text-muted-foreground">
            {coming.count === 1 ? 'It goes' : 'They go'} onto your calendar first, at the {coming.count === 1 ? 'time the customer has' : 'times customers have'}.{' '}
            {coming.clashes ? `${coming.clashes === 1 ? 'One of them has a time' : `${coming.clashes} of them have times`} already taken here. Move one of the two, then look again.` : coming.count === 1 ? 'It doesn’t clash.' : 'None of them clash.'}{' '}
            {!coming.clashes && (
              <button type="button" aria-expanded={open} aria-controls={listId} onClick={() => setAll(!all)} className="rounded-sm font-medium text-foreground underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                {all ? 'Hide them' : coming.count === 1 ? 'See it' : `See all ${coming.count}`}
              </button>
            )}
          </p>
          <ul id={listId} hidden={!open} className="ph-no-capture mt-2 max-h-56 divide-y divide-border overflow-y-auto border-t border-border">
            {[...coming.items]
              .sort((a, b) => Number(b.clash) - Number(a.clash))
              .map((b) => (
                <li key={b.reference} className="flex flex-wrap items-baseline justify-between gap-x-3 py-2 text-[13px]">
                  <span className="font-medium">{b.name}</span>
                  <span className="text-muted-foreground">
                    {b.when}
                    {b.clash && <span className="text-amber-700 dark:text-amber-400">, already taken here</span>}
                  </span>
                </li>
              ))}
          </ul>
        </div>
      )}
      <Failed>{unread}</Failed>
      <Failed>{problem}</Failed>
      <DialogFooter className="gap-2 sm:space-x-0">
        <Button type="button" variant="ghost" className={TOUCH} onClick={onClose} disabled={busy}>
          Not yet
        </Button>
        {!running && !worked && (
          <Button type="button" className={TOUCH} onClick={onAgain}>
            Try again
          </Button>
        )}
        {worked && (unread || !!coming?.clashes) && (
          <Button type="button" className={TOUCH} onClick={() => void look()}>
            Look again
          </Button>
        )}
        {worked && !unread && !coming?.clashes && (
          <Button type="button" className={TOUCH} disabled={!coming || busy} onClick={() => void turnOn()}>
            {busy && <Loader2 className="animate-spin motion-reduce:animate-none" />}
            Turn it on
          </Button>
        )}
      </DialogFooter>
    </div>
  )
}

const sameDay = (a: string, b: string, timeZone: string) => {
  const day = (at: string) => new Intl.DateTimeFormat('en-CA', { timeZone, dateStyle: 'short' }).format(new Date(at))
  return day(a) === day(b)
}
