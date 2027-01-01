'use client'

/**
 * A phone number, then the code texted to it: signing up (the home page),
 * signing in (the sign-in page) and adding a new number (/new-number). One
 * component, so the code step and what can go wrong read the same everywhere.
 * The rules are the server's (src/lib/sms/phone-web-code.ts).
 */
import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { GoogleMark } from '@/components/google-mark'
import { SMS_CONSENT_TEXT, SMS_CONSENT_VERSION } from '@/lib/sms/consent'
import { cn } from '@/lib/utils'
import { DEFAULT_ASSISTANT_NAME } from '@/lib/voice/assistant-name'

export type PhoneIntent = 'signup' | 'signin' | 'move'
/** What is on show. 'in': done, and this browser is signed in. */
export type PhoneStage = 'number' | 'code' | 'known' | 'second' | 'sent' | 'none' | 'lost' | 'lost_sent' | 'in'

const AGAIN_S = 30
const BUTTON = 'h-12 w-full rounded-full text-base'
const QUIET = 'bg-foreground/[0.06] text-foreground shadow-none hover:bg-foreground/[0.09] dark:bg-foreground/[0.07] dark:hover:bg-foreground/[0.13]'
const LINK = 'font-medium text-foreground underline underline-offset-4'

/** "(845) 555-0142" as it is typed. Pure. */
export function typedPhone(raw: string): string {
  let d = raw.replace(/\D/g, '')
  if (d.length > 10 && d.startsWith('1')) d = d.slice(1)
  d = d.slice(0, 10)
  return d.length < 4 ? d : d.length < 7 ? `(${d.slice(0, 3)}) ${d.slice(3)}` : `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}`
}

const START_ERRORS: Record<string, string> = {
  invalid: 'That doesn’t look like a phone number. Check it and try again.',
  country: 'We can only text US and Canadian numbers for now. You can still sign up on the website.',
  consent: 'Tick the box so we’re allowed to text you.',
  limited: 'That’s a lot of codes. Wait 10 minutes and try again.',
  cannot_text: 'That number can’t get our texts. Try a cell phone, or sign up on the website.',
  full: 'We’ve reached today’s limit for signing up by text. You can sign up on the website now, or try again tomorrow.',
  off: 'Signing up by text isn’t open right now. You can sign up on the website.',
  failed: 'That didn’t work. Try again in a moment.',
}
const CHECK_ERRORS: Record<string, string> = {
  stopped: 'That number asked us to stop texting. From that phone, text START to us, then try again.',
  expired: 'That code ran out. They last 10 minutes.',
  tries: 'That’s five tries. Wait 10 minutes for a new code, or sign up on the website.',
  full: START_ERRORS.full,
  recent: 'This number already made an account this month. Sign in to it, or sign up on the website.',
  failed: START_ERRORS.failed,
}

async function post(body: Record<string, unknown>): Promise<Record<string, unknown>> {
  try {
    const res = await fetch('/api/phone', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
    return res.ok ? ((await res.json()) as Record<string, unknown>) : {}
  } catch {
    return {}
  }
}

/** /new-number is signed in, so it uses the phone settings' own API; its answers in this page's words. */
async function movePost(path: string, body: Record<string, unknown>): Promise<{ ok: boolean; code?: string; error?: string; status: number }> {
  try {
    const res = await fetch(`/api/account/phone${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
    const json = (await res.json().catch(() => ({}))) as { code?: string; error?: string }
    return { ok: res.ok, status: res.status, ...(json.code ? { code: json.code } : {}), ...(json.error ? { error: json.error } : {}) }
  } catch {
    return { ok: false, status: 0 }
  }
}

export function PhoneEntry({
  intent,
  number = null,
  next = '/account',
  onStage,
  onGoogle,
  onSignup,
  children,
}: {
  intent: PhoneIntent
  /** Our own number, for the texts that say which one to write to. */
  number?: string | null
  /** Where a sign-in goes. */
  next?: string
  onStage?: (stage: PhoneStage) => void
  /** The page's own Google sign-in; `lost`: it should come back to add a new number. */
  onGoogle?: (why: 'second' | 'lost') => void
  /** Nobody has the number: the page's way to sign up. */
  onSignup?: () => void
  /** Shown under the number's button. */
  children?: ReactNode
}) {
  const id = useId()
  const [stage, setStageState] = useState<PhoneStage>('number')
  const [phone, setPhone] = useState('')
  const [agreed, setAgreed] = useState(false)
  const [code, setCode] = useState('')
  const [email, setEmail] = useState('')
  const [google, setGoogle] = useState(false)
  const [error, setError] = useState<{ text: ReactNode; on?: 'phone' | 'consent' | 'code' | 'email' } | null>(null)
  const [busy, setBusy] = useState(false)
  const [again, setAgain] = useState(0)
  const [dead, setDead] = useState(false)
  const field = useRef<HTMLInputElement>(null)
  const heading = useRef<HTMLHeadingElement>(null)
  const consents = intent !== 'signin'

  const setStage = useCallback(
    (to: PhoneStage) => {
      setStageState(to)
      setError(null)
      onStage?.(to)
    },
    [onStage],
  )

  useEffect(() => {
    if (stage === 'code') field.current?.focus()
    else if (stage !== 'number' && stage !== 'in') heading.current?.focus({ preventScroll: true })
  }, [stage])
  useEffect(() => {
    if (!again) return
    const timer = setTimeout(() => setAgain((s) => s - 1), 1000)
    return () => clearTimeout(timer)
  }, [again])

  async function sendCode() {
    if (busy) return
    setError(null)
    const digits = phone.replace(/\D/g, '')
    if (digits.length < 10) {
      setError({ text: 'That number looks short. It needs 10 digits.', on: 'phone' })
      field.current?.focus()
      return
    }
    if (consents && !agreed) return setError({ text: START_ERRORS.consent, on: 'consent' })
    setBusy(true)
    const consent = consents ? { consent: true, consentVersion: SMS_CONSENT_VERSION } : {}
    let reason: string | null = null
    if (intent === 'move') {
      const sent = await movePost('', { phone: `+1${digits}`, ...consent })
      if (!sent.ok) reason = sent.code === 'PHONE_OPTED_OUT' ? 'stopped' : sent.status === 429 ? 'limited' : sent.code === 'SMS_SEND_FAILED' ? 'cannot_text' : sent.status === 400 ? 'invalid' : 'failed'
    } else {
      const sent = await post({ do: 'code', phone: `+1${digits}`, intent, ...consent })
      if (sent.ok !== true) reason = typeof sent.reason === 'string' ? sent.reason : 'failed'
    }
    setBusy(false)
    if (reason) {
      setError({
        on: reason === 'consent' ? 'consent' : 'phone',
        text:
          reason === 'stopped' ? `That number asked us to stop texting. From that phone, text START to ${number ? typedPhone(number) : 'our number'}, then try again.` : (START_ERRORS[reason] ?? START_ERRORS.failed),
      })
      return
    }
    setCode('')
    setDead(false)
    setAgain(AGAIN_S)
    if (stage === 'code') field.current?.focus()
    else setStage('code')
  }

  function proved(answer: Record<string, unknown>) {
    switch (answer.next) {
      case 'in':
        setStage('in')
        // Signing in is done here; signing up has one more thing to say.
        if (intent === 'signin' || answer.made !== true) window.location.assign(next)
        return
      case 'known':
      case 'none':
        return setStage(answer.next)
      case 'second':
        setGoogle(answer.google === true)
        return setStage('second')
      case 'wrong': {
        const left = Number(answer.left)
        setCode('')
        field.current?.focus()
        return setError({ text: `That code isn’t right. You have ${left} ${left === 1 ? 'try' : 'tries'} left.`, on: 'code' })
      }
      default: {
        const why = typeof answer.next === 'string' ? answer.next : 'failed'
        if (why === 'expired' || why === 'tries') setDead(true)
        setError({ text: CHECK_ERRORS[why] ?? CHECK_ERRORS.failed, on: 'code' })
      }
    }
  }

  async function check(typed: string) {
    if (busy || typed.length !== 6) return
    setBusy(true)
    setError(null)
    if (intent === 'move') {
      const done = await movePost('/verify', { code: typed })
      setBusy(false)
      if (done.ok) return setStage('in')
      if (done.status === 400) {
        setCode('')
        field.current?.focus()
        return setError({ text: 'That code isn’t right. Check the text and try again.', on: 'code' })
      }
      if (done.status === 410 || done.status === 429) setDead(true)
      return setError({ text: done.status === 410 ? CHECK_ERRORS.expired : done.status === 429 ? 'That’s five tries. Ask for a new code.' : CHECK_ERRORS.failed, on: 'code' })
    }
    const answer = await post({ do: 'check', code: typed })
    setBusy(false)
    proved(answer)
  }

  async function act(what: 'mine' | 'new') {
    if (busy) return
    setBusy(true)
    setError(null)
    const answer = await post({ do: what })
    setBusy(false)
    proved(answer)
  }

  async function mailLink() {
    if (busy) return
    setBusy(true)
    setError(null)
    const sent = await post({ do: 'email', next })
    setBusy(false)
    if (sent.ok === true) setStage('sent')
    else setError({ text: 'We couldn’t send that link. Try again in a little while.' })
  }

  async function lostLink(e: React.FormEvent) {
    e.preventDefault()
    if (!/^\S+@\S+\.\S+$/.test(email.trim())) return setError({ text: 'Check your email address.', on: 'email' })
    setBusy(true)
    await post({ do: 'lost', email: email.trim() })
    setBusy(false)
    setStage('lost_sent')
  }

  const alert = error && (
    <p id={`${id}-error`} role="alert" className="text-sm text-destructive">
      {error.text}
    </p>
  )
  const describedBy = error ? `${id}-error` : undefined
  const title = (text: string) => (
    <h2 ref={heading} tabIndex={-1} className="font-heading text-2xl font-light tracking-tight text-balance outline-none">
      {text}
    </h2>
  )
  const otherWays = (why: 'second' | 'lost', withGoogle: boolean) => withGoogle && onGoogle && (
    <Button type="button" variant="secondary" className={cn(BUTTON, QUIET)} onClick={() => onGoogle(why)}>
      <GoogleMark /> Continue with Google
    </Button>
  )

  if (stage === 'in') return null

  if (stage === 'number') {
    return (
      <form
        className="space-y-3"
        noValidate
        data-phone-entry="number"
        onSubmit={(e) => {
          e.preventDefault()
          void sendCode()
        }}
      >
        <div className={cn('flex gap-2', intent === 'signup' ? 'flex-col sm:flex-row' : 'flex-col')}>
          <div className="relative flex-1">
            <span aria-hidden className="pointer-events-none absolute inset-y-0 left-4 flex items-center text-base text-muted-foreground">
              +1
            </span>
            <Input
              ref={field}
              type="tel"
              inputMode="tel"
              autoComplete="tel-national"
              aria-label="Your phone number, US or Canada"
              aria-invalid={error?.on === 'phone' || undefined}
              aria-describedby={describedBy}
              value={phone}
              onChange={(e) => {
                setPhone(typedPhone(e.target.value))
                setError(null)
              }}
              className="h-12 rounded-full bg-background pl-12 text-base"
            />
          </div>
          <Button type="submit" variant={intent === 'signin' ? 'secondary' : 'default'} disabled={busy} className={cn(BUTTON, intent === 'signin' && QUIET, intent === 'signup' && 'sm:w-auto sm:px-7')}>
            {busy ? 'Texting you' : intent === 'signup' ? <><span className="sm:hidden">Text me a code</span><span className="hidden sm:inline">Text me</span></> : 'Text me a code'}
          </Button>
        </div>
        {error?.on !== 'consent' && alert}
        {consents && (
          <div className="flex items-start gap-2.5 text-left">
            <Checkbox
              id={`${id}-agree`}
              checked={agreed}
              onCheckedChange={(v) => {
                setAgreed(v === true)
                setError(null)
              }}
              aria-invalid={error?.on === 'consent' || undefined}
              className="mt-0.5"
            />
            <label htmlFor={`${id}-agree`} className="text-xs/5 text-muted-foreground">
              <ConsentWords />
            </label>
          </div>
        )}
        {error?.on === 'consent' && alert}
        {children}
        {intent === 'signin' && (
          <p className="text-center text-sm text-muted-foreground">
            Lost that number?{' '}
            <button type="button" className={LINK} onClick={() => setStage('lost')}>
              Get in another way
            </button>
          </p>
        )}
      </form>
    )
  }

  if (stage === 'code') {
    return (
      <form
        className="space-y-3"
        noValidate
        data-phone-entry="code"
        onSubmit={(e) => {
          e.preventDefault()
          void check(code)
        }}
      >
        <label htmlFor={`${id}-code`} className="block text-lg font-medium">
          Enter the code we texted you
        </label>
        <p className="text-sm text-muted-foreground">
          Sent to <span className="whitespace-nowrap">{phone}</span>.{' '}
          <button type="button" className={LINK} onClick={() => setStage('number')}>
            Change number
          </button>
        </p>
        <Input
          ref={field}
          id={`${id}-code`}
          inputMode="numeric"
          autoComplete="one-time-code"
          maxLength={7}
          disabled={dead}
          aria-invalid={error?.on === 'code' || undefined}
          aria-describedby={describedBy}
          value={code}
          onChange={(e) => {
            const typed = e.target.value.replace(/\D/g, '').slice(0, 6)
            setCode(typed)
            if (typed.length === 6) void check(typed)
          }}
          className="h-14 rounded-2xl bg-background text-center text-2xl tracking-[0.4em]"
        />
        {alert}
        {dead ? (
          <Button type="button" disabled={busy} className={BUTTON} onClick={() => void sendCode()}>
            Text me a new code
          </Button>
        ) : (
          <p className="text-sm text-muted-foreground" aria-live="off">
            Didn’t get it?{' '}
            {again > 0 ? (
              <span className="tabular-nums">Send it again in 0:{String(again).padStart(2, '0')}</span>
            ) : (
              <button type="button" disabled={busy} className={LINK} onClick={() => void sendCode()}>
                Send it again
              </button>
            )}
          </p>
        )}
      </form>
    )
  }

  if (stage === 'known') {
    return (
      <div className="space-y-3" data-phone-entry="known">
        {title('This number already has an account')}
        <p className="text-muted-foreground">Is it yours?</p>
        <Choice title="Yes, sign me in" onClick={() => void act('mine')} disabled={busy} />
        <Choice title="No, I just got this number" note="We’ll start you a new account. The old one stays locked." onClick={() => void act('new')} disabled={busy} />
        {alert}
      </div>
    )
  }

  if (stage === 'second') {
    return (
      <div className="space-y-3" data-phone-entry="second">
        {title('One more check')}
        <p className="text-muted-foreground">Your email is connected here, so a texted code isn’t enough by itself.</p>
        {otherWays('second', google)}
        <Button type="button" variant="secondary" disabled={busy} className={cn(BUTTON, QUIET)} onClick={() => void mailLink()}>
          Email me a link
        </Button>
        {alert}
      </div>
    )
  }

  if (stage === 'sent' || stage === 'lost_sent') {
    return (
      <div className="space-y-3" data-phone-entry={stage}>
        {title('Check your email')}
        <p className="text-muted-foreground">
          {stage === 'sent' ? 'We sent a link to the email on your account. It works once, for 15 minutes.' : `If ${email.trim()} has an account here, a link is on its way. It works once, for 15 minutes.`}
        </p>
      </div>
    )
  }

  if (stage === 'none') {
    return (
      <div className="space-y-3" data-phone-entry="none">
        {title('No account has this number')}
        {onSignup && (
          <Button type="button" className={BUTTON} onClick={onSignup}>
            Sign up
          </Button>
        )}
        <Button type="button" variant="secondary" className={cn(BUTTON, QUIET)} onClick={() => setStage('number')}>
          Try another number
        </Button>
      </div>
    )
  }

  return (
    <form className="space-y-3" noValidate data-phone-entry="lost" onSubmit={(e) => void lostLink(e)}>
      {title('Don’t have that number any more?')}
      <p className="text-muted-foreground">Sign in with the email you connected. Then add your new number, and {DEFAULT_ASSISTANT_NAME} moves over to it.</p>
      {otherWays('lost', true)}
      <Input
        type="email"
        autoComplete="email"
        aria-label="Your email"
        placeholder="you@example.com"
        value={email}
        aria-invalid={error?.on === 'email' || undefined}
        aria-describedby={describedBy}
        onChange={(e) => {
          setEmail(e.target.value)
          setError(null)
        }}
        className="h-12 rounded-full bg-background px-5 text-base"
      />
      {alert}
      <Button type="submit" disabled={busy} className={BUTTON}>
        Email me a link
      </Button>
      <p className="text-sm text-muted-foreground">Never connected an email? Then there’s no safe way to tell it’s you, and you’d need to start a new account.</p>
      <button type="button" className={cn(LINK, 'text-sm')} onClick={() => setStage('number')}>
        Back
      </button>
    </form>
  )
}

function Choice({ title, note, onClick, disabled }: { title: string; note?: string; onClick: () => void; disabled: boolean }) {
  return (
    <button type="button" disabled={disabled} onClick={onClick} className="block w-full rounded-2xl border bg-background px-5 py-4 text-left transition-colors hover:bg-muted disabled:opacity-60">
      <span className="block text-base font-medium">{title}</span>
      {note && <span className="mt-0.5 block text-sm text-muted-foreground">{note}</span>}
    </button>
  )
}

/** The carrier-reviewed words, as they are, with their two addresses as links. */
function ConsentWords() {
  return SMS_CONSENT_TEXT.split(/(\(https:\/\/[^)]+\))/).map((part, i) => {
    const url = /^\((https:\/\/[^)]+)\)$/.exec(part)?.[1]
    return url ? (
      <span key={i}>
        (
        <a href={url} target="_blank" rel="noreferrer" className="underline underline-offset-2">
          {url}
        </a>
        )
      </span>
    ) : (
      part
    )
  })
}
