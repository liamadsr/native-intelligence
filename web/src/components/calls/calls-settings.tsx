'use client'

/**
 * Settings › Calls: the business's AI agent answers its customers' calls. The
 * setup until the business's number forwards here, the page after that.
 */
import * as React from 'react'
import { AlertTriangle, Clock } from 'lucide-react'
import { AgentOrb } from '@/components/agent-orb/agent-orb'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import { minutesWarnAt, prettyPhone, type CallsPage } from '@/lib/customer-calls/types'
import { EditDialog, FactsRows } from './calls-facts'
import { ForwardStep, GetNumber, TwoNumbers } from './calls-forward'
import { RulesRows, rulesLine } from './calls-rules'
import { Failed, Num, Pick, Row, StepMark, TOUCH, plural } from './parts'
import { TryCall } from './try-call'
import { useCallsPage, type CallsStore } from './use-calls-page'

const DAY_MS = 86_400_000
/** Days without a customer's call before the page says so, and how long "It's just quiet" holds. */
const QUIET_DAYS = 4
const QUIET_OK_DAYS = 14
/** The server marks a try once it has hung up on its side too. */
const AFTER_TRY_MS = 2_000

type Part = { page: CallsPage; store: CallsStore; onOpenSettings: (sub: string) => void }

export function CallsSettings({ onOpenSettings }: { onOpenSettings: (sub: string) => void }) {
  const store = useCallsPage()
  const { page, failed, reload } = store
  const kind = page?.hours.kind ?? 'job'
  const setUp = page && page.settings.forwarding && page.answering_number
  return (
    <div className="mx-auto max-w-2xl space-y-6 p-6 max-sm:px-4" data-calls-settings="">
      <div>
        <h1 className="text-xl font-semibold">Calls</h1>
        <p className="text-sm text-muted-foreground">Your agent answers when customers call, writes down the job and books the {kind}.</p>
      </div>
      {failed && (
        <div className="flex flex-wrap items-center gap-3">
          <p className="text-sm text-muted-foreground">These settings didn’t load.</p>
          <Button size="sm" variant="secondary" className={TOUCH} onClick={() => void reload()}>
            Try again
          </Button>
        </div>
      )}
      {page && (
        <>
          {!page.can_edit && <p className="text-sm text-muted-foreground">Only workspace admins can change these.</p>}
          {!page.ready && <p className="text-sm text-muted-foreground">Calls can’t be answered on this server yet. You can get everything ready.</p>}
          {setUp ? <SetUpPage page={page} store={store} onOpenSettings={onOpenSettings} /> : <Setup page={page} store={store} onOpenSettings={onOpenSettings} />}
        </>
      )}
    </div>
  )
}

/** Read again a moment after a try: the server marks it once the call is closed. */
function useAfterTry(store: CallsStore) {
  const timer = React.useRef<ReturnType<typeof setTimeout>>(undefined)
  React.useEffect(() => () => clearTimeout(timer.current), [])
  const { reload } = store
  return React.useCallback(() => {
    clearTimeout(timer.current)
    timer.current = setTimeout(() => void reload(), AFTER_TRY_MS)
  }, [reload])
}

// ── The setup ───────────────────────────────────────────────────────────────

function Setup({ page, store, onOpenSettings }: Part) {
  const { settings: s, hours, answering_number, can_edit } = page
  const [open, setOpen] = React.useState<'facts' | 'rules' | null>(null)
  const [trying, setTrying] = React.useState(false)
  const tried = useAfterTry(store)
  const done = [s.steps.facts, s.steps.rules, s.steps.tried, !!answering_number, false]
  const now = done.indexOf(false)
  const left = done.filter((d) => !d).length
  const state = (i: number) => (done[i] ? 'done' : i === now ? 'now' : 'later')
  const phone = prettyPhone(s.business_phone)

  /** A step whose rows open under it: shown while it is the one to do, or being changed. */
  const rows = (which: 'facts' | 'rules', i: number, body: React.ReactNode) => {
    if (!(can_edit && (open === which || (now === i && open === null)))) return null
    return (
      <div className="mt-4 space-y-4">
        {body}
        <Button
          size="sm"
          className={TOUCH}
          onClick={async () => {
            if (done[i] || (await store.change({ steps: { [which]: true } })).ok) setOpen(null)
          }}
        >
          {done[i] ? 'Done' : 'This is right'}
        </Button>
      </div>
    )
  }
  const change = (which: 'facts' | 'rules', i: number, label: string) =>
    can_edit &&
    done[i] &&
    open !== which && (
      <Button size="sm" variant="secondary" className={TOUCH} aria-label={label} onClick={() => setOpen(which)}>
        Change
      </Button>
    )

  return (
    <>
      <Card data-calls-setup="">
        <CardHeader>
          <CardTitle className="text-lg">Let your agent answer the phone</CardTitle>
          <CardDescription>
            {left === 1 ? 'One step left. Customers keep calling the number they know.' : 'Five steps. Your customers keep calling the number they know, and nothing changes for them until the last one.'}
          </CardDescription>
        </CardHeader>
        <CardContent>
          <ol className="divide-y divide-border border-t border-border">
            <Step
              n={1}
              state={state(0)}
              title="Check what your agent tells people"
              line={`Your prices, your ${hours.kind} fee and what you don’t take`}
              end={change('facts', 0, 'Change what your agent tells people')}
            >
              {rows('facts', 0, <FactsRows page={page} store={store} />)}
            </Step>
            <Step n={2} state={state(1)} title="Choose what your agent can book" line={rulesLine(page)} end={change('rules', 1, 'Change what your agent can book')}>
              {rows('rules', 1, <RulesRows page={page} store={store} onOpenSettings={onOpenSettings} />)}
            </Step>
            <Step
              n={3}
              state={state(2)}
              title="Try a call"
              line={done[2] ? 'Try again any time. Test calls never reach your calendar.' : 'Say what a customer would say.'}
              end={
                can_edit &&
                done[2] &&
                !trying && (
                  <Button size="sm" variant="secondary" className={TOUCH} onClick={() => setTrying(true)}>
                    Try again
                  </Button>
                )
              }
            >
              {can_edit && ((now === 2 && open === null) || trying) && (
                <div className="mt-3.5">
                  <TryCall
                    canTry={page.can_try}
                    line={`Ask for a price, or try to book a ${hours.kind}. Test calls never reach your calendar.`}
                    onDone={() => {
                      // It stays up with how it ended, though the step is done now.
                      setTrying(true)
                      tried()
                    }}
                    extra={
                      <Button size="sm" variant="ghost" className={TOUCH} onClick={() => (done[2] ? setTrying(false) : void store.change({ steps: { tried: true } }))}>
                        {done[2] ? 'Close' : 'Skip this'}
                      </Button>
                    }
                  />
                </div>
              )}
            </Step>
            <Step
              n={4}
              state={state(3)}
              title="Get an answering number"
              line={answering_number ? `${prettyPhone(answering_number)}, only for calls forwarded from your business` : 'A new number, only for calls forwarded from your business. Customers don’t have to know it.'}
            >
              {can_edit && now === 3 && open === null && <GetNumber page={page} onGot={store.reload} />}
            </Step>
            <Step
              n={5}
              state={state(4)}
              title={now === 4 ? 'Forward your business number to it' : phone ? `Forward ${phone} to it` : 'Forward your business number to it'}
              line={now === 4 ? 'You can switch back any time.' : 'We’ll show you how for Google Voice or your phone company. You can switch back any time.'}
            >
              {can_edit && now === 4 && open === null && (
                <div className="mt-4">
                  <ForwardStep page={page} store={store} />
                </div>
              )}
            </Step>
          </ol>
        </CardContent>
      </Card>
      {now === 4 ? (
        <Card>
          <CardContent className="py-2">
            <TwoNumbers page={page} onOpenSettings={onOpenSettings} onlyMine />
          </CardContent>
        </Card>
      ) : (
        <NumbersCard page={page} store={store} onOpenSettings={onOpenSettings} />
      )}
    </>
  )
}

function Step({ n, state, title, line, end, children }: { n: number; state: 'done' | 'now' | 'later'; title: string; line: string; end?: React.ReactNode; children?: React.ReactNode }) {
  return (
    <li data-step={n} data-step-state={state} aria-current={state === 'now' ? 'step' : undefined} className="py-3.5 last:pb-0">
      <div className="flex gap-3.5">
        <StepMark n={n} state={state} />
        <div className="min-w-0 flex-1 pt-0.5">
          <h2 className="text-[15px] font-medium leading-6">{title}</h2>
          <p className="break-words text-sm text-muted-foreground">{line}</p>
        </div>
        {end}
      </div>
      {children && <div className="sm:pl-[42px]">{children}</div>}
    </li>
  )
}

function NumbersCard({ page, onOpenSettings, onForwarding }: Part & { onForwarding?: () => void }) {
  return (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="text-base">Two numbers, two jobs</CardTitle>
        <CardDescription>One is for your customers. The other is only for you and your agent.</CardDescription>
      </CardHeader>
      <CardContent className="pb-3">
        <TwoNumbers page={page} onOpenSettings={onOpenSettings} onForwarding={onForwarding} />
      </CardContent>
    </Card>
  )
}

// ── Once it is set up ───────────────────────────────────────────────────────

const quietChoices: ReadonlyArray<readonly [number, number]> = [
  [20, 8],
  [21, 7],
  [21, 8],
  [22, 7],
  [22, 8],
]
const hourLabel = (h: number) => `${h % 12 === 0 ? 12 : h % 12} ${h < 12 ? 'AM' : 'PM'}`
const ANY_HOUR = 'any'

function weekLine(w: CallsPage['week']): string {
  if (!w.calls) return 'No calls this week'
  const parts = [w.booked && `${w.booked} booked`, w.left && `${w.left} left for you`, w.sales && `${w.sales} sales ${w.sales === 1 ? 'call' : 'calls'}`].filter(Boolean)
  return `${w.calls} ${w.calls === 1 ? 'call' : 'calls'} this week${parts.length ? `: ${parts.join(', ')}` : ''}`
}

function SetUpPage({ page, store, onOpenSettings }: Part) {
  const { settings: s, hours, can_edit, week } = page
  const [forwarding, setForwarding] = React.useState(false)
  const [minutes, setMinutes] = React.useState(false)
  const off = !can_edit
  const change = (patch: Parameters<CallsStore['change']>[0]) => void store.change(patch)
  const phone = prettyPhone(s.business_phone)
  const quiet = s.quiet_start === null || s.quiet_end === null ? ANY_HOUR : `${s.quiet_start}-${s.quiet_end}`
  const quietOptions = [...quietChoices.map(([a, b]): [string, string] => [`${a}-${b}`, `Quiet ${hourLabel(a)} to ${hourLabel(b)}`]), [ANY_HOUR, 'Any hour'] as [string, string]]
  if (!quietOptions.some(([v]) => v === quiet)) quietOptions.unshift([quiet, `Quiet ${hourLabel(s.quiet_start!)} to ${hourLabel(s.quiet_end!)}`])

  return (
    <>
      <Alerts page={page} store={store} onForwarding={() => setForwarding(true)} onMinutes={() => setMinutes(true)} />
      {forwarding && can_edit && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Forward your business number</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            <ForwardStep page={page} store={store} />
            <Button size="sm" variant="ghost" className={`-ml-3 ${TOUCH}`} onClick={() => setForwarding(false)}>
              Close
            </Button>
          </CardContent>
        </Card>
      )}

      <StatusCard page={page} store={store} phone={phone} />
      <NumbersCard page={page} store={store} onOpenSettings={onOpenSettings} onForwarding={page.can_edit ? () => setForwarding(true) : undefined} />
      <FirstWords page={page} store={store} />

      <Card>
        <CardHeader>
          <CardTitle className="text-base">What your agent can tell people</CardTitle>
          <CardDescription>If the answer isn’t here, your agent takes a message.</CardDescription>
        </CardHeader>
        <CardContent>
          <FactsRows page={page} store={store} />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">What your agent can book</CardTitle>
          <CardDescription>Only {plural(hours.kind)} that fit all of this. Everything else waits for you.</CardDescription>
        </CardHeader>
        <CardContent>
          <RulesRows page={page} store={store} onOpenSettings={onOpenSettings} />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">How you hear about it</CardTitle>
          <CardDescription>
            {page.phone_linked
              ? `Only you. The texts come from your agent’s own number${page.agent_number ? `, ${prettyPhone(page.agent_number)}` : ''}.`
              : 'Your phone isn’t linked yet, so you hear about calls here in the app.'}
          </CardDescription>
        </CardHeader>
        <CardContent className="divide-y divide-border">
          {!page.phone_linked && (
            <Row title="Get these as texts" line="Link your phone, and your agent texts you.">
              <Button size="sm" variant="secondary" className={TOUCH} onClick={() => onOpenSettings('phone')}>
                Phone settings
              </Button>
            </Row>
          )}
          <Row title={page.phone_linked ? 'A text for every booking' : 'Every booking'} line={page.phone_linked ? `Text back to move the ${hours.kind} or call it off` : null}>
            <Switch aria-label="Every booking" checked={s.text_booked} onCheckedChange={(v) => change({ text_booked: v })} disabled={off} />
          </Row>
          <Row title={page.phone_linked ? 'A text when a caller needs you' : 'When a caller needs you'}>
            <Switch aria-label="When a caller needs you" checked={s.text_needs} onCheckedChange={(v) => change({ text_needs: v })} disabled={off} />
          </Row>
          <Row title="Overnight" line="Calls are still answered. Your texts wait until morning.">
            <Pick
              label="Overnight"
              value={quiet}
              disabled={off}
              options={quietOptions}
              onPick={(v) => {
                const [a, b] = v === ANY_HOUR ? [null, null] : v.split('-').map(Number)
                change({ quiet_start: a, quiet_end: b })
              }}
            />
          </Row>
          <Row title="Sales calls" line="Your agent hangs up. They’re counted here and never texted.">
            <span className="text-sm text-muted-foreground">{week.sales ? `${week.sales} this week` : 'None this week'}</span>
          </Row>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">If your agent can’t answer</CardTitle>
          <CardDescription>You don’t have to do anything here.</CardDescription>
        </CardHeader>
        <CardContent className="divide-y divide-border">
          <Row title="Callers can leave a message" line={page.phone_linked && s.text_needs ? 'It goes on Leads, and you get a text' : 'It goes on Leads'}>
            <span className="text-sm text-muted-foreground">Always</span>
          </Row>
          <Row title="Minutes this month" line={`${page.minutes_used} of ${s.minutes_per_month} used. At ${s.minutes_per_month}, callers leave a message.`}>
            {can_edit && (
              <Button size="sm" variant="secondary" className={TOUCH} aria-label="Change the minutes" onClick={() => setMinutes(true)}>
                Change
              </Button>
            )}
          </Row>
        </CardContent>
      </Card>
      {minutes && <MinutesDialog page={page} store={store} onClose={() => setMinutes(false)} />}
    </>
  )
}

function StatusCard({ page, store, phone }: { page: CallsPage; store: CallsStore; phone: string }) {
  const { settings: s, can_edit } = page
  const tried = useAfterTry(store)
  const [trying, setTrying] = React.useState(false)
  // With the minutes gone callers get the message, whatever the switch says.
  const answering = s.on && page.ready && page.minutes_used < s.minutes_per_month
  return (
    <Card data-calls-status={answering ? 'on' : 'off'}>
      <CardContent className="pt-6">
        <div className="flex items-center gap-4">
          <AgentOrb state="resting" size={56} />
          <div className="min-w-0 flex-1">
            <h2 className="text-lg font-semibold leading-snug">{answering ? <>Answering <Num>{phone || 'your calls'}</Num></> : 'Your agent isn’t answering'}</h2>
            <p className="text-sm text-muted-foreground">{answering ? weekLine(page.week) : 'Callers hear a short message and can leave their name and what they need.'}</p>
          </div>
          <Switch aria-label="Answer calls" checked={s.on} onCheckedChange={(v) => void store.change({ on: v })} disabled={!can_edit} />
        </div>
        <div className="mt-5 divide-y divide-border border-t border-border">
          <div className="py-3">
            <Row title="When your agent answers" line="Your own phone doesn’t ring">
              <span className="text-sm text-muted-foreground">Every call</span>
            </Row>
          </div>
          {can_edit && (
            <div className="pt-3">
              {trying ? (
                <TryCall
                  canTry={page.can_try}
                  secondary
                  autoStart
                  line={`Ask for a price, or try to book a ${page.hours.kind}. Test calls never reach your calendar.`}
                  onDone={tried}
                  extra={
                    <Button size="sm" variant="ghost" className={TOUCH} onClick={() => setTrying(false)}>
                      Close
                    </Button>
                  }
                />
              ) : (
                <Row title="Try a call" line={<>Hear what a customer hears. Talk to your agent here{phone && <>, or call <Num>{phone}</Num> from your own phone</>}. Neither one reaches your calendar.</>}>
                  <Button size="sm" variant="secondary" className={TOUCH} onClick={() => setTrying(true)}>
                    Talk to your agent
                  </Button>
                </Row>
              )}
            </div>
          )}
        </div>
      </CardContent>
    </Card>
  )
}

function FirstWords({ page, store }: { page: CallsPage; store: CallsStore }) {
  const { settings: s, can_edit } = page
  const [typed, setTyped] = React.useState<string | null>(null)
  const [problem, setProblem] = React.useState<string | null>(null)
  const [busy, setBusy] = React.useState(false)
  const ours = `Hi, thanks for calling ${page.business_name}.`
  const save = async (words: string | null) => {
    setBusy(true)
    setProblem(null)
    const out = await store.save({ first_words: words })
    setBusy(false)
    if (out.ok) setTyped(null)
    else setProblem(out.error)
  }
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">What your agent says first</CardTitle>
        <CardDescription>Change the words any way you like. The part about the AI and the notes stays in.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        {typed === null ? (
          <p className="rounded-2xl bg-muted/50 px-4 py-3 text-sm leading-relaxed">{page.greeting}</p>
        ) : (
          <Textarea aria-label="First words" autoFocus value={typed} maxLength={240} onChange={(e) => setTyped(e.target.value)} className="min-h-20 text-sm leading-relaxed" />
        )}
        <Failed>{problem}</Failed>
        {can_edit && (
          <div className="flex flex-wrap gap-2">
            {typed === null ? (
              <Button size="sm" variant="secondary" className={TOUCH} onClick={() => setTyped(s.first_words ?? ours)}>
                Change the words
              </Button>
            ) : (
              <>
                <Button size="sm" className={TOUCH} disabled={busy || !typed.trim()} onClick={() => void save(typed.trim() === ours ? null : typed.trim())}>
                  Save
                </Button>
                <Button size="sm" variant="ghost" className={TOUCH} disabled={busy} onClick={() => setTyped(null)}>
                  Cancel
                </Button>
              </>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  )
}

function MinutesDialog({ page, store, onClose }: { page: CallsPage; store: CallsStore; onClose: () => void }) {
  const [typed, setTyped] = React.useState(String(page.settings.minutes_per_month))
  const id = React.useId()
  return (
    <EditDialog
      title="Minutes a month"
      line="Your agent stops answering when they’re used, and callers can leave a message until the next month."
      store={store}
      onClose={onClose}
      patch={() => (/^\d{1,4}$/.test(typed.trim()) && Number(typed) <= 5000 ? { minutes_per_month: Number(typed) } : 'Write a whole number, up to 5000')}
    >
      <div className="space-y-1.5">
        <Label htmlFor={id}>Minutes</Label>
        <Input id={id} inputMode="numeric" value={typed} maxLength={4} onChange={(e) => setTyped(e.target.value)} className="w-28 max-md:h-11" />
        <p className="text-sm text-muted-foreground">
          {page.minutes_used} used so far this month.
        </p>
      </div>
    </EditDialog>
  )
}

/** What needs the owner first, or the first day's quiet. One at a time, the worst first. */
function Alerts({ page, store, onForwarding, onMinutes }: { page: CallsPage; store: CallsStore; onForwarding: () => void; onMinutes: () => void }) {
  const { settings: s, minutes_used: used, can_edit } = page
  const [now] = React.useState(() => Date.now())
  const limit = s.minutes_per_month
  const phone = prettyPhone(s.business_phone) || 'your business number'
  if (!s.on) return null

  const alert = (Icon: typeof Clock, title: string, line: string, buttons: React.ReactNode) => (
    <section data-calls-alert="" aria-label={title} className="flex items-start gap-3 rounded-xl border border-border bg-muted/30 p-4">
      <Icon aria-hidden className="mt-0.5 size-4 shrink-0 text-amber-600 dark:text-amber-400" />
      <div className="min-w-0 flex-1">
        <h2 className="text-sm font-medium">{title}</h2>
        <p className="mt-0.5 text-sm text-muted-foreground">{line}</p>
        {can_edit && <div className="mt-3 flex flex-wrap gap-2">{buttons}</div>}
      </div>
    </section>
  )
  const add = (
    <Button size="sm" className={TOUCH} onClick={onMinutes}>
      Add minutes
    </Button>
  )
  const today = new Date(now)
  const month = (d: Date) => d.toLocaleDateString('en-US', { month: 'long' })
  const next = month(new Date(today.getFullYear(), today.getMonth() + 1, 1))
  if (used >= limit) return alert(Clock, 'Your agent has stopped answering', limit ? `You’ve used all ${limit} minutes for ${month(today)}. Callers can leave a message until ${next} 1.` : 'It has no minutes to use. Callers can leave a message.', add)
  if (used >= minutesWarnAt(limit)) return alert(Clock, `${limit - used} ${limit - used === 1 ? 'minute' : 'minutes'} left for ${month(today)}`, `You’ve used ${used} of ${limit}. At ${limit}, callers leave a message until ${next} 1.`, add)

  if (!page.last_customer_call_at)
    return (
      <section data-calls-first="" className="flex flex-col items-center gap-2 py-6 text-center">
        <AgentOrb state="resting" size={56} />
        <h2 className="mt-2 font-heading text-2xl">Ready when the phone rings</h2>
        <p className="text-sm text-muted-foreground">Calls to {phone} show up here.</p>
      </section>
    )

  const last = Date.parse(page.last_customer_call_at)
  const days = (now - last) / DAY_MS
  if (days < QUIET_DAYS || (s.quiet_ok_until && Date.parse(s.quiet_ok_until) > now)) return null
  const since = new Date(last).toLocaleDateString('en-US', days < 6 ? { weekday: 'long' } : { month: 'long', day: 'numeric' })
  return alert(
    AlertTriangle,
    `No customer has called since ${since}`,
    `If that’s unusual for you, call ${phone} from your own phone. If your agent doesn’t answer, forwarding is off.`,
    <>
      <Button size="sm" className={TOUCH} onClick={onForwarding}>
        Fix forwarding
      </Button>
      <Button size="sm" variant="ghost" className={TOUCH} onClick={() => void store.change({ quiet_ok_until: new Date(Date.now() + QUIET_OK_DAYS * DAY_MS).toISOString() })}>
        It’s just quiet
      </Button>
    </>,
  )
}
