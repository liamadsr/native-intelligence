'use client'

/**
 * A free account's agent on Home (design: page "own-claude", "Home before
 * setup" and the six states). `HomeBeforeSetup` stands in the empty chat until
 * the agent is on; `ChatAgentState` stands under a conversation: the setup
 * card, or why a message waits. Both draw nothing for anyone else.
 */
import Link from 'next/link'
import { useState, type ReactNode } from 'react'
import { CalendarDays, Contact, ListChecks } from 'lucide-react'
import { AGENT_SETUP_PATH } from '@/lib/billing/free-account'
import { heldTrouble, type AgentSetup } from '@/lib/agent-setup/state'
import { openCreateDialog } from '@/lib/create/open-create'
import { AgentFailed, AgentNeedsYes, AgentWorking } from './agent-states'
import { AgentMark, PillButton, Serif, SubscribeButton } from './parts'
import { postSetup, readSetup, useAllowAgent } from './use-agent-setup'

function SetupCard({ setup }: { setup: AgentSetup }) {
  const { state, allow, reset } = useAllowAgent(setup)
  const [notNow, setNotNow] = useState(false)
  const computer = setup.computer?.name ?? 'your Mac'
  // Everything is there but the person's yes: one press, here. A Mac that can't say yes yet goes to the steps, which say why.
  if (setup.step === 'allow' && setup.computer?.online && !notNow && state.kind !== 'failed') {
    return (
      <AgentNeedsYes
        computer={computer}
        busy={state.kind === 'asking' || state.kind === 'saving'}
        declined={state.kind === 'declined'}
        onAllow={allow}
        onNotNow={() => {
          reset()
          setNotNow(true)
        }}
      />
    )
  }
  return (
    <section aria-label="Set up Claude Code" data-agent-setup-card="" className="flex flex-col gap-3.5 rounded-3xl border border-border bg-card px-5 py-[18px] text-sm text-card-foreground shadow-[0_10px_30px_-14px_rgb(0_0_0/0.25)]">
      <div className="flex items-center gap-2.5 text-base font-medium">
        <AgentMark className="size-5" />
        Set up Claude Code to start your agent
      </div>
      <p className="rounded-2xl bg-muted px-3.5 py-3 leading-[22px]">
        It answers questions about your work, checks in on its own and handles background jobs, on the Claude plan you already have.
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <PillButton asChild>
          <Link href={AGENT_SETUP_PATH}>Set up Claude Code</Link>
        </PillButton>
        <SubscribeButton variant="secondary">Use ours for $99 a month</SubscribeButton>
      </div>
    </section>
  )
}

export function needsSetup(setup: AgentSetup | null): setup is AgentSetup {
  return setup?.free === true && setup.step !== 'done'
}

export function HomeBeforeSetup({ setup, onConnectCalendar }: { setup: AgentSetup; onConnectCalendar: () => void }) {
  return (
    <div data-home-before-setup="" className="min-h-0 w-full flex-1 overflow-y-auto">
      <div className="mx-auto flex min-h-full w-full max-w-[634px] flex-col justify-center gap-5 px-5 pb-6 pt-10 md:pt-[88px]">
        <Serif className="text-4xl leading-10 md:text-[44px] md:leading-[48px]">{setup.firstName ? `Your workspace is ready, ${setup.firstName}` : 'Your workspace is ready'}</Serif>
        <p className="text-base leading-[26px]">Contacts, tasks, documents and your calendar all work now. Your agent starts once Claude Code is set up.</p>
        <SetupCard setup={setup} />
        <div className="flex flex-wrap gap-2">
          <Quick icon={<CalendarDays />} onClick={onConnectCalendar}>
            Connect your calendar
          </Quick>
          <Quick icon={<Contact />} onClick={() => openCreateDialog({ type: 'contact' })}>
            Add a contact
          </Quick>
          <Quick icon={<ListChecks />} onClick={() => openCreateDialog({ type: 'action' })}>
            Add a task
          </Quick>
        </div>
      </div>
    </div>
  )
}

function Quick({ icon, onClick, children }: { icon: ReactNode; onClick: () => void; children: ReactNode }) {
  return (
    <PillButton type="button" variant="ghost" onClick={onClick}>
      {icon}
      {children}
    </PillButton>
  )
}

/** How long "Try again" shows it is trying, reading where the message stands meanwhile. */
const RETRY_READS = 5
const RETRY_READ_MS = 2_000

/** Under the conversation. `waiting`: a reply is on its way (the chat is busy). */
export function ChatAgentState({ setup, waiting, onStop }: { setup: AgentSetup | null; waiting: boolean; onStop: () => void }) {
  const [retrying, setRetrying] = useState(false)
  if (!setup?.free) return null
  if (waiting) return setup.step === 'done' ? <AgentWorking task="Working on your message" computer={setup.computer?.name ?? 'your Mac'} onStop={onStop} /> : null
  if (setup.held) {
    const retry = async () => {
      setRetrying(true)
      await postSetup({ action: 'retry' })
      for (let i = 0; i < RETRY_READS; i++) {
        await new Promise((r) => setTimeout(r, RETRY_READ_MS))
        if (!(await readSetup())?.held) break
      }
      setRetrying(false)
    }
    return <AgentFailed trouble={heldTrouble(setup.held)} busy={retrying} onRetry={() => void retry()} />
  }
  return needsSetup(setup) ? <SetupCard setup={setup} /> : null
}
