'use client'

/**
 * Setting up a free account's agent (design: page "own-claude", "Connect" and
 * "Phone, after sign-up"): the end of onboarding, and /account/setup-agent. A
 * phone can't run it, so there it sends the link to a Mac.
 */
import { useState } from 'react'
import { AgentLooking, AgentOn } from './agent-states'
import { AgentMark, PillButton, Serif, SubscribeButton } from './parts'
import { SetupSteps } from './setup-steps'
import { postSetup, readSetup, useAgentSetup } from './use-agent-setup'

export function AgentConnect({ onLeave }: { onLeave: () => void }) {
  const { setup, failed } = useAgentSetup({ watch: true })
  return (
    <div data-agent-connect="" className="flex min-h-full flex-1 bg-background text-foreground">
      <main className="mx-auto hidden w-full max-w-[608px] flex-col justify-center p-6 md:flex">
        <AgentMark className="size-11" />
        <Serif className="mt-5 text-[44px] leading-[48px]">Run your agent in Claude Code</Serif>
        <p className="mt-3.5 text-base leading-[26px]">Use the Claude plan you already have. You sign in to Claude in Claude Code itself, so we never see it.</p>
        <div className="mt-7">
          {setup?.step === 'done' ? (
            <AgentOn computer={setup.computer?.name ?? 'your Mac'} onAsk={onLeave} />
          ) : setup ? (
            <SetupSteps setup={setup} />
          ) : failed ? (
            <p role="status" className="text-sm text-muted-foreground">
              We couldn’t read your setup.{' '}
              <button type="button" className="underline underline-offset-4" onClick={() => void readSetup()}>
                Try again
              </button>
            </p>
          ) : (
            <AgentLooking computer={null} />
          )}
        </div>
        {setup?.step !== 'done' && (
          <>
            <div className="mt-5 flex flex-wrap items-center gap-2">
              <PillButton type="button" variant="ghost" onClick={onLeave}>
                Look around first
              </PillButton>
              <SubscribeButton variant="ghost">Use our agent for $99 a month</SubscribeButton>
            </div>
            <p className="mt-3 text-sm text-muted-foreground">
              It counts toward your Claude plan’s limits, and works while this Mac is awake. Native Intelligence isn’t made or endorsed by Anthropic.
            </p>
          </>
        )}
      </main>
      <PhoneConnect email={setup?.email ?? ''} done={setup?.step === 'done' ? (setup.computer?.name ?? 'your Mac') : null} onLeave={onLeave} />
    </div>
  )
}

function PhoneConnect({ email, done, onLeave }: { email: string; done: string | null; onLeave: () => void }) {
  const [sent, setSent] = useState<'no' | 'sending' | 'sent' | 'failed'>('no')
  const send = async () => {
    setSent('sending')
    setSent((await postSetup({ action: 'email_link' })).ok ? 'sent' : 'failed')
  }
  return (
    <main className="flex w-full flex-col px-6 pb-8 pt-14 md:hidden">
      <AgentMark className="size-11" />
      {done ? (
        <>
          <Serif className="mb-6 mt-6 text-4xl leading-10">Your agent is ready</Serif>
          <AgentOn computer={done} onAsk={onLeave} settings={false} />
        </>
      ) : (
        <>
          <Serif className="mt-6 text-4xl leading-10">Finish on your Mac</Serif>
          <p className="mt-3.5 text-base leading-[26px]">Your agent runs in your own Claude Code, on a Mac. Send yourself the link and set it up there.</p>
          <div className="mt-6 rounded-3xl bg-muted p-5">
            <p role="status" className="text-sm text-muted-foreground">
              {sent === 'sent' ? 'The link is on its way to' : 'We’ll email the Mac app to'}
            </p>
            <p className="mt-1 min-h-6 break-all text-base font-medium">{email}</p>
          </div>
          <p className="mt-4 text-sm text-muted-foreground">On Windows? The workspace works there. Running the agent yourself needs a Mac for now.</p>
          <div className="mt-auto flex flex-col gap-2 pt-8">
            {sent === 'failed' && (
              <p role="alert" className="text-center text-sm text-destructive">
                We couldn’t send the email. Try again.
              </p>
            )}
            <PillButton type="button" size="lg" className="w-full" disabled={sent === 'sending' || sent === 'sent' || !email} onClick={() => void send()}>
              {sent === 'sending' ? 'Sending…' : sent === 'sent' ? 'Sent' : 'Email me the link'}
            </PillButton>
            <PillButton type="button" size="lg" variant="secondary" className="w-full" onClick={onLeave}>
              Open my workspace
            </PillButton>
            <SubscribeButton size="lg" variant="ghost" className="w-full">
              Use our agent for $99 a month
            </SubscribeButton>
          </div>
        </>
      )}
    </main>
  )
}
