'use client'

/** A free account's agent at the top of Settings › Model providers: the setup page's steps until it is on, then where it runs. */
import { useEffect, useRef } from 'react'
import { AgentOn } from './agent-states'
import { SetupSteps } from './setup-steps'
import { useAgentSetup } from './use-agent-setup'

export function AgentSetupSection({ onDone }: { onDone: () => void }) {
  const { setup } = useAgentSetup({ watch: true })
  const step = setup?.free ? setup.step : null
  // Turned on here: the rows below read their jobs again.
  const last = useRef({ step, onDone })
  useEffect(() => {
    if (step === 'done' && last.current.step && last.current.step !== 'done') last.current.onDone()
    last.current = { step, onDone }
  }, [step, onDone])
  if (!setup?.free) return null
  return (
    <section data-agent-setup-section="" aria-labelledby="agent-setup-heading">
      <h2 id="agent-setup-heading" className="text-sm font-medium">
        Your agent
      </h2>
      <p className="mb-4 mt-0.5 text-[13px] text-muted-foreground">It runs in Claude Code, on your Mac.</p>
      {setup.step === 'done' ? <AgentOn computer={setup.computer?.name ?? 'your Mac'} settings={false} /> : <SetupSteps setup={setup} />}
    </section>
  )
}
