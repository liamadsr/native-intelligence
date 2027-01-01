'use client'

import { useState, type ReactNode } from 'react'
import { ORB_BUTTON, OrbScreen } from '@/components/orb-screen'
import type { OrbState } from '@/components/agent-orb/agent-orb'
import { GoogleMark } from '@/components/google-mark'
import { Button } from '@/components/ui/button'
import type { LinkPurposeView } from '@/lib/links/purposes'

/** The page a single-use link's pages share (src/app/l/[token], src/app/l/done). `messages`: our number, for the way back. */
export function LinkCard({ orb = 'resting', title, description, messages, children }: { orb?: OrbState; title: string; description: ReactNode; messages?: string | null; children?: ReactNode }) {
  return (
    <OrbScreen orb={orb} title={title}>
      <p className="mt-3 max-w-sm text-lg text-muted-foreground">{description}</p>
      {children}
      {messages && (
        <Button asChild className={`${ORB_BUTTON} mt-8 max-w-sm sm:hidden`}>
          <a href={`sms:${messages}`}>Back to my messages</a>
        </Button>
      )}
    </OrbScreen>
  )
}

/** A link that ran out: a fresh one to the same phone, in one press. */
export function LinkExpired({ action }: { action: string | null }) {
  return (
    <LinkCard title="This link ran out" description="They work once, for 15 minutes, so an old one is no use to anybody else.">
      {action ? (
        <form method="post" action={action} className="mt-8 w-full max-w-sm">
          <input type="hidden" name="again" value="1" />
          <Button type="submit" className={ORB_BUTTON}>
            Text me a new one
          </Button>
        </form>
      ) : (
        <p className="mt-3 text-muted-foreground">Text me and I’ll send a new one.</p>
      )}
    </LinkCard>
  )
}

/**
 * An unused link's page: what it does, the end of the number it was sent to,
 * and the button, a plain form POST to /api/links/<token> (no script needed).
 * `file`: the form takes a customer list.
 */
export function LinkConfirm({ view, lastFour, action, file = false, problem = null }: { view: LinkPurposeView; lastFour: string | null; action: string; file?: boolean; problem?: string | null }) {
  const [busy, setBusy] = useState(false)
  return (
    <OrbScreen orb={busy ? 'working' : 'needs'} title={view.title}>
      <div className="mt-4 max-w-sm space-y-1 text-lg text-muted-foreground">
        <p>{view.body}</p>
        {view.facts?.map((fact) => (
          <p key={fact}>{fact}</p>
        ))}
      </div>
      <form method="post" action={action} encType={file ? 'multipart/form-data' : undefined} onSubmit={() => setBusy(true)} className="mt-8 w-full max-w-sm">
        {file && (
          <label className="mb-4 block text-left text-sm text-muted-foreground">
            CSV, Excel or contacts file
            <input type="file" name="file" required accept=".csv,.tsv,.txt,.xlsx,.vcf,.vcard" className="mt-2 block w-full rounded-2xl border bg-background p-3 text-sm text-foreground file:mr-3 file:rounded-full file:border-0 file:bg-muted file:px-4 file:py-2 file:text-foreground" />
          </label>
        )}
        {problem && (
          <p role="alert" className="mb-4 text-sm text-destructive">
            {problem}
          </p>
        )}
        <Button type="submit" disabled={busy} className={ORB_BUTTON} data-link-continue>
          {view.google && <GoogleMark className="h-5 w-5" />}
          {view.button}
        </Button>
      </form>
      {lastFour && (
        <p className="mt-6 max-w-sm text-sm text-muted-foreground" data-link-phone>
          For the account texting <span className="whitespace-nowrap">(•••) •••-{lastFour}</span>. If we didn’t text this link to you, close it.
        </p>
      )}
      <p className="mt-2 text-sm text-muted-foreground">Works once, for 15 minutes.</p>
    </OrbScreen>
  )
}
