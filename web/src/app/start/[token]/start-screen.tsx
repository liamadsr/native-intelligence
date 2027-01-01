'use client'

/** What a sign-up's link shows: the button that makes the account, then "You're in". */
import { useEffect, useState } from 'react'
import { ORB_BUTTON, OrbScreen } from '@/components/orb-screen'
import { Button } from '@/components/ui/button'
import { SIGNUP_CONSENT_TEXT } from '@/lib/sms/consent'
import type { SignupLinkView } from '@/lib/sms/signup'

/** While another tap is making the account, look again this often. */
const LOOK_AGAIN_MS = 2_000

export function StartScreen({ view, action, failed = false }: { view: SignupLinkView | { state: 'error' }; action: string; failed?: boolean }) {
  const [tapped, setTapped] = useState(false)
  const working = view.state === 'working'
  useEffect(() => {
    if (!working) return
    const timer = setTimeout(() => window.location.reload(), LOOK_AGAIN_MS)
    return () => clearTimeout(timer)
  }, [working])
  // Back from the next page: the browser may show this one as it was left.
  useEffect(() => {
    const shown = (e: PageTransitionEvent) => e.persisted && window.location.reload()
    window.addEventListener('pageshow', shown)
    return () => window.removeEventListener('pageshow', shown)
  }, [])

  if (view.state === 'error') return <OrbScreen orb="failed" title="That didn’t open"><p className="mt-3 text-muted-foreground">Try the link again in a moment.</p></OrbScreen>
  if (view.state === 'gone') return <OrbScreen orb="resting" title="This link has expired"><p className="mt-3 text-muted-foreground">Text me again and I’ll send a new one.</p></OrbScreen>
  if (view.state === 'done') {
    return (
      <OrbScreen orb="done" title="You’re in">
        <p className="mt-3 max-w-full text-lg break-words text-muted-foreground">{view.businessName}</p>
        <p className="mt-8 text-sm text-muted-foreground">Go back to your texts. I’ve sent you what’s next.</p>
      </OrbScreen>
    )
  }
  const busy = tapped || working
  return (
    <OrbScreen orb={busy ? 'working' : 'needs'} title={view.businessName}>
      <form method="post" action={action} onSubmit={() => setTapped(true)} className="mt-8 w-full max-w-sm">
        <Button type="submit" disabled={busy} className={ORB_BUTTON}>
          {busy ? 'Setting up' : `Set up ${view.businessName}`}
        </Button>
        {failed && !busy && (
          <p role="alert" className="mt-3 text-sm text-destructive">
            That didn’t work. Try again in a moment.
          </p>
        )}
      </form>
      <p className="mt-6 max-w-sm text-xs text-muted-foreground">
        {SIGNUP_CONSENT_TEXT} See our{' '}
        <a href="/terms" className="underline underline-offset-2">
          Terms
        </a>{' '}
        and{' '}
        <a href="/privacy" className="underline underline-offset-2">
          Privacy Policy
        </a>
        .
      </p>
    </OrbScreen>
  )
}
