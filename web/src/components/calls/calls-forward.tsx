'use client'

/** The two numbers, the answering number, and forwarding to it. */
import * as React from 'react'
import { ChevronRight, Phone, User, Users } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { DEFAULT_APP_URL } from '@/lib/app-url'
import { unlessShown } from '@/lib/no-ai'
import { digitsAfterEdit, formatNanp, isCompleteNanp, nanpE164 } from '@/lib/sms/phone-format'
import { prettyPhone, type CallsPage, type Carrier } from '@/lib/customer-calls/types'
import { CopyButton, Failed, Num, Pick, TOUCH } from './parts'
import type { CallsStore } from './use-calls-page'

const CARRIER_OPTIONS: ReadonlyArray<readonly [Carrier, string]> = [
  ['google_voice', 'Google Voice'],
  ['verizon', 'Verizon'],
  ['att', 'AT&T'],
  ['tmobile', 'T-Mobile'],
  ['other', 'Another phone company'],
]
const POLL_MS = 3_000

/** The number customers know, typed by the owner. */
export function BusinessPhoneField({ page, store, onSaved, onCancel }: { page: CallsPage; store: CallsStore; onSaved?: () => void; onCancel?: () => void }) {
  const [digits, setDigits] = React.useState(() => page.settings.business_phone?.replace(/^\+1/, '') ?? '')
  const [problem, setProblem] = React.useState<string | null>(null)
  const [busy, setBusy] = React.useState(false)
  const save = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!isCompleteNanp(digits)) return setProblem('That isn’t a full US or Canadian number. It has ten digits.')
    setBusy(true)
    setProblem(null)
    const out = await store.save({ business_phone: nanpE164(digits) })
    setBusy(false)
    if (out.ok) onSaved?.()
    else setProblem(out.error)
  }
  return (
    <form onSubmit={(e) => void save(e)} className="space-y-2">
      <label className="block text-sm">
        The number your customers call
        <Input
          type="tel"
          autoComplete="off"
          value={formatNanp(digits)}
          placeholder="(555) 555-0100"
          onChange={(e) => setDigits((d) => digitsAfterEdit(d, e.target.value, e.target.selectionStart).digits)}
          className="mt-1.5 w-52 max-md:h-11"
        />
      </label>
      <Failed>{problem}</Failed>
      <div className="flex gap-2">
        <Button type="submit" size="sm" className={TOUCH} disabled={busy || !digits}>
          Save
        </Button>
        {onCancel && (
          <Button type="button" size="sm" variant="ghost" className={TOUCH} onClick={onCancel}>
            Cancel
          </Button>
        )}
      </div>
    </form>
  )
}

/** Step 4: a number is got only by this button. */
export function GetNumber({ page, onGot }: { page: CallsPage; onGot: () => Promise<void> }) {
  const [area, setArea] = React.useState(() => /^\+1(\d{3})/.exec(page.settings.business_phone ?? '')?.[1] ?? '')
  const [busy, setBusy] = React.useState(false)
  const [problem, setProblem] = React.useState<string | null>(null)
  if (!page.can_get_number) return <p className="mt-2 text-sm">You can’t get a number here. Do this step in the live app, at {new URL(DEFAULT_APP_URL).host}.</p>
  const get = async (e: React.FormEvent) => {
    e.preventDefault()
    if (busy) return
    if (!/^[2-9]\d\d$/.test(area)) return setProblem('An area code is three digits, like 929.')
    setBusy(true)
    setProblem(null)
    try {
      const res = await fetch('/api/account/calls/number', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ area_code: area }) })
      const json = (await res.json().catch(() => ({}))) as { error?: string; code?: string }
      if (!res.ok) setProblem(unlessShown(json.error ?? 'We couldn’t get a number just now. Try again in a minute.'))
      // It has one already: the page only didn't know.
      if (res.ok || json.code === 'HAS_NUMBER') await onGot()
    } catch {
      // It may have been got all the same: look before a second try.
      setProblem('Could not reach the server. Check your connection, then look here again before you try once more.')
      await onGot()
    } finally {
      setBusy(false)
    }
  }
  return (
    <form onSubmit={(e) => void get(e)} className="mt-3 space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <label className="flex items-center gap-2 text-sm">
          Area code
          <Input inputMode="numeric" value={area} maxLength={3} placeholder="929" onChange={(e) => setArea(e.target.value.replace(/\D/g, ''))} className="h-8 w-20 max-md:h-11" />
        </label>
        <Button type="submit" size="sm" className={TOUCH} disabled={busy}>
          {busy ? 'Getting a number…' : 'Get this number'}
        </Button>
      </div>
      <Failed>{problem}</Failed>
    </form>
  )
}

function NumberBox({ top, number, bottom, action }: { top: string; number: string; bottom: string; action?: React.ReactNode }) {
  return (
    <div className="min-w-0 flex-1 rounded-2xl border border-border px-4 py-3.5">
      <p className="text-xs text-muted-foreground">{top}</p>
      <div className="flex min-h-8 items-center gap-1">
        <span className="whitespace-nowrap text-base font-semibold tabular-nums">{number}</span>
        {action}
      </div>
      <p className="text-xs text-muted-foreground">{bottom}</p>
    </div>
  )
}

const waits = (page: CallsPage) => !!page.settings.code_until && Date.parse(page.settings.code_until) > Date.now()

/** The code Google reads out on a call to the answering number. */
export function CodeBox({ page, store }: { page: CallsPage; store: CallsStore }) {
  const until = page.settings.code_until
  const [waiting, setWaiting] = React.useState(() => waits(page))
  const [asked, setAsked] = React.useState(false)
  const [busy, setBusy] = React.useState(false)
  const { reload } = store
  React.useEffect(() => {
    const ends = until ? Date.parse(until) - Date.now() : 0
    setWaiting(ends > 0)
    if (ends <= 0) return
    const poll = setInterval(() => void reload(), POLL_MS)
    const stop = setTimeout(() => {
      clearInterval(poll)
      setWaiting(false)
    }, ends)
    return () => {
      clearInterval(poll)
      clearTimeout(stop)
    }
  }, [until, reload])

  const listen = async () => {
    setBusy(true)
    const out = await store.change({ listen_for_code: true })
    setBusy(false)
    if (out.ok) setAsked(true)
  }
  const again = (label: string, secondary = false) =>
    page.can_edit && (
      <Button type="button" size="sm" variant={secondary ? 'ghost' : 'secondary'} className={TOUCH} disabled={busy} onClick={() => void listen()}>
        {label}
      </Button>
    )
  const code = waiting ? null : page.code
  return (
    <div data-code-box={waiting ? 'waiting' : code ? 'code' : 'idle'} className="mt-2.5 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-2xl bg-muted/50 px-4 py-3">
      <Phone aria-hidden className="size-4 shrink-0" />
      <div className="min-w-0 flex-1" role="status">
        {code ? (
          <>
            <p className="text-xs text-muted-foreground">Google’s code</p>
            <p className="text-2xl font-semibold tabular-nums tracking-widest">{code.code}</p>
          </>
        ) : (
          <>
            <p className="text-sm font-medium">Google’s code will show up here</p>
            <p className="text-sm text-muted-foreground">{waiting ? 'Waiting for the call' : asked ? 'No code came. Press the button, then have Google call again.' : 'Press the button first, so your agent knows the next call is Google’s.'}</p>
          </>
        )}
      </div>
      {code ? (
        <>
          <CopyButton label="Copy the code" words={code.code} />
          {again('Get a new code', true)}
        </>
      ) : (
        !waiting && again('Listen for the code')
      )}
    </div>
  )
}

function ForwardSteps({ page, store }: { page: CallsPage; store: CallsStore }) {
  const { carrier } = page.settings
  const to = <span className="whitespace-nowrap font-medium">{prettyPhone(page.answering_number)}</span>
  const list = 'list-decimal space-y-3 pl-5 text-sm leading-relaxed marker:text-muted-foreground'
  if (carrier === 'google_voice')
    return (
      <ol className={list}>
        <li>
          In Google Voice, open <strong className="font-medium">Settings</strong>, then <strong className="font-medium">Linked numbers</strong>, and add {to}.
        </li>
        <li>
          Choose <strong className="font-medium">Verify by phone</strong>. Google calls your answering number and reads out a code.
          <CodeBox page={page} store={store} />
        </li>
        <li>
          Turn off <strong className="font-medium">Screen calls</strong> under <strong className="font-medium">Calls</strong>, so customers don’t have to say their name first.
        </li>
      </ol>
    )
  const company = carrier === 'other' ? 'your phone company' : CARRIER_OPTIONS.find(([c]) => c === carrier)![1]
  return (
    <ol className={list}>
      <li>Look for call forwarding in {carrier === 'other' ? 'your phone company’s' : `your ${company}`} app or account. If you can’t find it, call {company} and ask for it.</li>
      <li>Forward all calls to {to}. Every call has to go there, not only the ones you miss.</li>
      <li>Ask what it costs, and how to turn it off again.</li>
    </ol>
  )
}

/** Step 5, open. Pressing "I called, and it works" is what turns the agent on. */
export function ForwardStep({ page, store }: { page: CallsPage; store: CallsStore }) {
  const { settings: s, answering_number: answering } = page
  const [editing, setEditing] = React.useState(false)
  const [wrong, setWrong] = React.useState(false)
  const [busy, setBusy] = React.useState(false)
  if (!answering) return null
  if (!s.business_phone || editing) return <BusinessPhoneField page={page} store={store} onSaved={() => setEditing(false)} onCancel={s.business_phone ? () => setEditing(false) : undefined} />
  const phone = prettyPhone(s.business_phone)

  const works = async () => {
    setBusy(true)
    // A failure is said in a pop-up: this step may be gone by then.
    await store.change({ on: true, forwarding: true })
    setBusy(false)
  }
  return (
    <div className="space-y-4">
      <div className="flex items-center gap-2 max-sm:flex-col max-sm:items-stretch">
        <NumberBox
          top="Customers call"
          number={phone}
          bottom="Your business number"
          action={
            <Button type="button" size="sm" variant="ghost" className={`h-7 px-2 text-muted-foreground ${TOUCH}`} aria-label="Change your business number" onClick={() => setEditing(true)}>
              Change
            </Button>
          }
        />
        <ChevronRight aria-hidden className="size-4 shrink-0 text-muted-foreground max-sm:rotate-90 max-sm:self-center" />
        <NumberBox top="It forwards to" number={prettyPhone(answering)} bottom="Your answering number" action={<CopyButton label="Copy the answering number" words={prettyPhone(answering)} />} />
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm font-medium">Who is <Num>{phone}</Num> with?</p>
        <Pick label={`Who is ${phone} with?`} value={s.carrier} options={CARRIER_OPTIONS} onPick={(v) => void store.change({ carrier: v as Carrier })} />
      </div>
      <ForwardSteps page={page} store={store} />
      <p className="text-sm">Then call <Num>{phone}</Num> from your own phone. When your agent answers, you’re done.</p>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" className={TOUCH} disabled={busy} onClick={() => void works()}>
          I called, and it works
        </Button>
        <Button size="sm" variant="ghost" className={TOUCH} aria-expanded={wrong} onClick={() => setWrong(!wrong)}>
          Something’s wrong
        </Button>
      </div>
      {wrong && (
        <dl className="space-y-2.5 rounded-2xl bg-muted/50 px-4 py-3 text-sm">
          <div>
            <dt className="font-medium">Your own phone rang</dt>
            <dd className="text-muted-foreground">Forwarding isn’t on yet. Check that every call goes to {prettyPhone(answering)}.</dd>
          </div>
          <div>
            <dt className="font-medium">A short message asked for your name and what you need</dt>
            <dd className="text-muted-foreground">Forwarding works. Your agent isn’t answering customers yet: that starts when you press “I called, and it works”.</dd>
          </div>
          <div>
            <dt className="font-medium">It rang, and nobody answered</dt>
            <dd className="text-muted-foreground">Check the number you forward to, digit by digit, then call again.</dd>
          </div>
        </dl>
      )}
    </div>
  )
}

function NumberRow({ icon: Icon, title, children, end }: { icon: typeof User; title: React.ReactNode; children: React.ReactNode; end?: React.ReactNode }) {
  return (
    <li className="flex items-start gap-3.5 py-3.5 max-sm:flex-wrap">
      <span className="grid size-8 shrink-0 place-items-center rounded-full bg-muted">
        <Icon aria-hidden className="size-3.5" />
      </span>
      <div className="min-w-0 flex-1 max-sm:basis-[calc(100%-3.5rem)]">
        <p className="text-[15px] font-medium leading-[22px]">{title}</p>
        <p className="mt-0.5 text-sm text-muted-foreground">{children}</p>
      </div>
      {end && <div className="shrink-0 self-center max-sm:ml-[46px]">{end}</div>}
    </li>
  )
}

/** Which number is whose, before and after forwarding. */
export function TwoNumbers({ page, onOpenSettings, onForwarding, onlyMine = false }: { page: CallsPage; onOpenSettings: (sub: string) => void; /** Opens the forwarding steps again. */ onForwarding?: () => void; /** While forwarding is set up, the step itself shows the customers' numbers. */ onlyMine?: boolean }) {
  const { settings: s, answering_number, agent_number } = page
  const mine = s.business_phone ? <span className="whitespace-nowrap">{prettyPhone(s.business_phone)}</span> : 'your business number'
  return (
    <ul className="divide-y divide-border">
      {!onlyMine && (
        <NumberRow icon={Users} title={<>Customers call {mine}</>} end={
            s.forwarding && (
              <div className="flex items-center gap-3">
                <span className="text-sm text-green-700 dark:text-green-400">Forwarding</span>
                {onForwarding && (
                  <Button size="sm" variant="secondary" className={TOUCH} aria-label="Change forwarding" onClick={onForwarding}>
                    Change
                  </Button>
                )}
              </div>
            )
          }
        >
          {s.forwarding && answering_number ? (
            <>
              Your business number. It forwards to your answering number, <Num>{prettyPhone(answering_number)}</Num>, and your agent picks up. Texts to customers come from the answering number too.
            </>
          ) : (
            'Your business number, the one they know. In step 5 you’ll forward it to your answering number, and your agent picks up.'
          )}
        </NumberRow>
      )}
      {agent_number ? (
        <NumberRow
          icon={User}
          title={
            <>
              You call <span className="whitespace-nowrap">{prettyPhone(agent_number)}</span>
            </>
          }
          end={
            <Button size="sm" variant="secondary" className={TOUCH} onClick={() => onOpenSettings('phone')}>
              Phone settings
            </Button>
          }
        >
          This is your agent’s own number. You call and text your agent on it, and your agent calls and texts you from it. Customers never see it.
        </NumberRow>
      ) : (
        <NumberRow
          icon={User}
          title="You call your agent on a number of its own"
          end={
            <Button size="sm" variant="secondary" className={TOUCH} onClick={() => onOpenSettings('phone')}>
              Get a number
            </Button>
          }
        >
          It isn’t the number your customers call, and you can get it now or later.
        </NumberRow>
      )}
    </ul>
  )
}
