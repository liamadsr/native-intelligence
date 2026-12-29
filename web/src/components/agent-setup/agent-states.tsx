'use client'

/**
 * What a free account's agent says about itself, one state at a time (design:
 * page "own-claude", "Six states"): not set up, looking, working, needs a yes,
 * can't run and why, on. It never moves to our models by itself.
 */
import Link from 'next/link'
import type { ReactNode } from 'react'
import { cn } from '@/lib/utils'
import { Skeleton } from '@/components/ui/skeleton'
import { AgentBot } from '@/components/bots/agent-bot'
import { AGENT_SETUP_PATH } from '@/lib/billing/free-account'
import type { AgentTrouble } from '@/lib/agent-setup/state'
import { DoneIcon, PillButton, Serif, SubscribeButton, TroubleIcon } from './parts'

function Box({ state, centred, className, children }: { state: string; centred?: boolean; className?: string; children: ReactNode }) {
  return (
    <section data-agent-state={state} className={cn('flex w-full flex-col justify-center gap-3 rounded-3xl border border-border bg-card p-6 text-sm text-card-foreground', centred && 'items-center text-center', className)}>
      {children}
    </section>
  )
}

const LEAD = 'text-base font-medium'
const ACTIONS = 'flex flex-wrap gap-2'

export function AgentEmpty() {
  return (
    <Box state="empty" centred>
      <Serif as="h3" className="text-2xl leading-[30px]">Your agent isn’t set up yet</Serif>
      <p className="text-muted-foreground">It runs in Claude Code, on your Mac.</p>
      <PillButton asChild>
        <Link href={AGENT_SETUP_PATH}>Set up Claude Code</Link>
      </PillButton>
    </Box>
  )
}

export function AgentLooking({ computer }: { computer: string | null }) {
  return (
    <Box state="loading">
      <p role="status" className="text-base">Looking for Claude Code{computer ? ` on ${computer}` : ''}</p>
      <Skeleton className="h-[72px] w-full rounded-2xl" />
      <Skeleton className="h-9 w-[36%] rounded-full" />
    </Box>
  )
}

export function AgentWorking({ task, computer, onStop }: { task: string; computer: string; onStop?: () => void }) {
  return (
    <Box state="working" centred className="border-0 bg-transparent">
      <AgentBot size={80} state="working" active />
      <p role="status" className="text-base">{task}</p>
      <p className="text-muted-foreground">On your Claude, on {computer}</p>
      {onStop && (
        <PillButton type="button" variant="ghost" onClick={onStop}>
          Stop
        </PillButton>
      )}
    </Box>
  )
}

export function AgentNeedsYes({ computer, busy, declined, onAllow, onNotNow }: { computer: string; busy: boolean; declined?: boolean; onAllow: () => void; onNotNow: () => void }) {
  return (
    <Box state="needs_yes">
      <p className={LEAD}>Let your agent use Claude Code on this Mac?</p>
      <p className="rounded-2xl bg-muted p-3.5">It can use your Native Intelligence workspace. It can’t open your files or run commands.</p>
      {(busy || declined) && (
        <p role="status" className="text-muted-foreground">
          {busy ? `Confirm on ${computer}…` : `${computer} said no. Nothing changed.`}
        </p>
      )}
      <div className={ACTIONS}>
        <PillButton type="button" disabled={busy} onClick={onAllow}>
          Allow on this Mac
        </PillButton>
        <PillButton type="button" variant="secondary" onClick={onNotNow}>
          Not now
        </PillButton>
      </div>
    </Box>
  )
}

export function AgentFailed({ trouble, busy, onRetry }: { trouble: AgentTrouble; busy?: boolean; onRetry: () => void }) {
  return (
    <Box state="failed">
      <p role="status" className={cn(LEAD, 'flex items-center gap-2.5')}>
        <TroubleIcon />
        {trouble.title}
      </p>
      <p>{trouble.text}</p>
      <div className={ACTIONS}>
        <PillButton type="button" disabled={busy} onClick={onRetry}>
          {busy ? 'Trying…' : 'Try again'}
        </PillButton>
        <SubscribeButton variant="secondary">Use ours for $99 a month</SubscribeButton>
      </div>
    </Box>
  )
}

export function AgentOn({ computer, onAsk, settings = true }: { computer: string; onAsk?: () => void; settings?: boolean }) {
  return (
    <Box state="done">
      <p role="status" className={cn(LEAD, 'flex items-center gap-2.5')}>
        <DoneIcon />
        Your agent is on
      </p>
      <p>Running on your Claude, on {computer}.</p>
      <div className={ACTIONS}>
        {onAsk ? (
          <PillButton type="button" onClick={onAsk}>
            Ask it something
          </PillButton>
        ) : (
          <PillButton asChild>
            <Link href="/account">Ask it something</Link>
          </PillButton>
        )}
        {settings && (
          <PillButton asChild variant="secondary">
            <Link href="/account/settings/models">Change in Settings</Link>
          </PillButton>
        )}
      </div>
    </Box>
  )
}
