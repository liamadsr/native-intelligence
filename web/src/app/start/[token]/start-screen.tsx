'use client'

/** What a sign-up's link shows: the button that makes the account, then "You're in". */
import { useEffect, useState, type ReactNode } from 'react'
import { AgentOrb, type OrbState } from '@/components/agent-orb/agent-orb'
import { Button } from '@/components/ui/button'
import { SIGNUP_CONSENT_TEXT } from '@/lib/sms/consent'
import type { SignupLinkView } from '@/lib/sms/signup'

/** While another tap is making the account, look again this often. */
const LOOK_AGAIN_MS = 2_000

function Screen({ orb, title, children }: { orb: OrbState; title: string; children?: ReactNode }) {
  return (
    <main className="flex min-h-dvh flex-col items-center bg-background px-6 pt-[18dvh] pb-10 text-center text-foreground">
      <AgentOrb state={orb} size={132} />
      <h1 className="mt-10 max-w-full font-heading text-4xl font-light tracking-tight break-words sm:text-5xl">{title}</h1>
      {children}
    </main>
  )
}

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

  if (view.state === 'error') return <Screen orb="failed" title="That didn’t open"><p className="mt-3 text-muted-foreground">Try the link again in a moment.</p></Screen>
  if (view.state === 'gone') return <Screen orb="resting" title="This link has expired"><p className="mt-3 text-muted-foreground">Text me again and I’ll send a new one.</p></Screen>
  if (view.state === 'done') {
    return (
      <Screen orb="done" title="You’re in">
        <p className="mt-3 max-w-full text-lg break-words text-muted-foreground">{view.businessName}</p>
        <p className="mt-8 text-sm text-muted-foreground">Go back to your texts. I’ve sent you what’s next.</p>
      </Screen>
    )
  }
  const busy = tapped || working
  return (
    <Screen orb={busy ? 'working' : 'needs'} title={view.businessName}>
      <form method="post" action={action} onSubmit={() => setTapped(true)} className="mt-8 w-full max-w-sm">
        <Button type="submit" disabled={busy} className="h-auto min-h-14 w-full rounded-full px-6 py-3 text-lg break-words whitespace-normal">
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
    </Screen>
  )
}
