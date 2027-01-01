'use client'

/**
 * Signing up with a phone number, beside the website's own sign-up, in the
 * home page's hero (the master design file, "Signing up by text"). The number,
 * then the code, in the same place; then "You're in".
 */
import { useState } from 'react'
import { usePostHog } from 'posthog-js/react'
import { useSignupHref } from '@/components/signup-href'
import { GoogleMark } from '@/components/google-mark'
import { Button } from '@/components/ui/button'
import { DEFAULT_ASSISTANT_NAME } from '@/lib/voice/assistant-name'
import { PhoneEntry, type PhoneStage } from './phone-entry'

/** What "Text us first" types for them. Any words would do: a text from a number we don't know is asked for a name. */
export const TEXT_FIRST_WORDS = "Hi, I'd like to sign up."
const WEBSITE = 'h-11 flex-1 rounded-full text-sm'
const LINK = 'font-medium text-foreground underline underline-offset-4'

/** `google`: our own Google sign-in is set up (lib/auth/google-sign-in), so its button can start it from here. */
export function HomePhoneSignup({ number, google, price }: { number: string; google: boolean; price: string | null }) {
  const posthog = usePostHog()
  const signupHref = useSignupHref()
  const [stage, setStage] = useState<PhoneStage>('number')
  const website = () => posthog?.capture('cta_clicked', { location: 'home_hero', type: 'sign_up' })

  if (stage === 'in') return <YouAreIn number={number} />
  return (
    <div className="mx-auto mt-9 w-full max-w-md text-left" data-home-phone="">
      {stage === 'number' && <p className="mb-3 text-center text-base font-medium">Sign up by text</p>}
      <PhoneEntry
        intent="signup"
        number={number}
        onStage={(next) => {
          if (next === 'code') posthog?.capture('phone_signup_code_sent')
          setStage(next)
        }}
        onGoogle={() => window.location.assign(google ? '/auth/google' : '/login')}
      >
        <Button asChild variant="secondary" className="h-12 w-full rounded-full text-base sm:hidden">
          <a href={`sms:${number}?&body=${encodeURIComponent(TEXT_FIRST_WORDS)}`}>Text us first</a>
        </Button>
      </PhoneEntry>
      {(stage === 'number' || stage === 'code') && (
        <div className="mt-6 space-y-3 text-center text-sm text-muted-foreground">
          <div className="hidden space-y-3 sm:block">
            <p>Or on the website</p>
            <div className="flex gap-2">
              {google && (
                <Button asChild variant="secondary" className={WEBSITE}>
                  <a href="/auth/google" onClick={website}>
                    <GoogleMark /> Continue with Google
                  </a>
                </Button>
              )}
              <Button asChild variant="secondary" className={WEBSITE}>
                <a href={signupHref} onClick={website}>
                  Continue with email
                </a>
              </Button>
            </div>
          </div>
          <p className="sm:hidden">
            <a href={signupHref} onClick={website} className={LINK}>
              Sign up on the website
            </a>{' '}
            or{' '}
            <a href="/login" className={LINK}>
              sign in
            </a>
          </p>
          <p className="hidden sm:block">Same account either way. You can add the other one later.</p>
          <p className="text-[15px] text-foreground text-pretty">
            Free to start, with no card.{price && ` ${price} a month to keep the agent on your phone.`}
          </p>
        </div>
      )}
    </div>
  )
}

function YouAreIn({ number }: { number: string }) {
  const [again, setAgain] = useState<'idle' | 'busy' | 'sent' | 'not'>('idle')
  async function textAgain() {
    setAgain('busy')
    const ok = await fetch('/api/phone', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ do: 'again' }) })
      .then(async (res) => res.ok && ((await res.json()) as { ok?: boolean }).ok === true)
      .catch(() => false)
    setAgain(ok ? 'sent' : 'not')
  }
  return (
    <div className="mx-auto mt-9 w-full max-w-md space-y-4 text-center" data-home-phone="in" role="status">
      <p className="font-heading text-3xl font-light tracking-tight text-balance">You’re in. {DEFAULT_ASSISTANT_NAME} just texted you.</p>
      <p className="text-muted-foreground sm:hidden">The rest happens in your messages.</p>
      <p className="hidden text-muted-foreground sm:block">Pick up your phone and say hello.</p>
      <Button asChild className="h-12 w-full rounded-full text-base sm:hidden">
        <a href={`sms:${number}`}>Open my messages</a>
      </Button>
      <p>
        <a href="/account" className={LINK}>
          Carry on here instead
        </a>
      </p>
      <p className="text-sm text-muted-foreground">
        {again === 'sent' ? (
          'Sent again.'
        ) : again === 'not' ? (
          'Give it a minute, then try again.'
        ) : (
          <>Nothing on your phone?</>
        )}{' '}
        {again !== 'sent' && (
          <button type="button" disabled={again === 'busy'} className={LINK} onClick={() => void textAgain()}>
            Text me again
          </button>
        )}
      </p>
    </div>
  )
}
