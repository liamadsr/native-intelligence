'use client'

/**
 * The three steps that put a free account's agent in the person's own Claude
 * Code: the Mac app, Claude Code, their yes. The setup page (connect.tsx) and
 * Settings › Model providers draw the same list.
 */
import type { ReactNode } from 'react'
import { agentTrouble, troubleKind, type AgentSetup } from '@/lib/agent-setup/state'
import { DoneIcon, PillButton } from './parts'
import { useAllowAgent } from './use-agent-setup'

const CLAUDE_CODE_INSTALL = 'https://code.claude.com/docs/en/setup'

function Step({ n, done, title, line, children }: { n: number; done: boolean; title: string; line: string; children?: ReactNode }) {
  return (
    <li data-setup-step={n} data-done={done || undefined} className="flex gap-3.5 border-t border-input py-[18px]">
      {done ? <DoneIcon /> : <span className="grid size-6 shrink-0 place-items-center rounded-full bg-secondary text-xs font-semibold">{n}</span>}
      <div className="min-w-0 flex-1">
        <h2 className="text-base font-semibold">
          {title}
          {done && <span className="sr-only"> (done)</span>}
        </h2>
        <p className="mt-0.5 text-sm text-muted-foreground">{line}</p>
        {children}
      </div>
    </li>
  )
}

export function SetupSteps({ setup }: { setup: AgentSetup }) {
  const { state, allow } = useAllowAgent(setup)
  const { step, computer } = setup
  const name = computer?.name ?? 'your Mac'
  const appDone = step !== 'app'
  const claudeDone = step === 'allow' || step === 'done'
  const busy = state.kind === 'asking' || state.kind === 'saving'
  const failed = state.kind === 'failed' ? (state.message === 'offline' ? { title: `${name} didn’t answer`, text: 'Open the Native Intelligence app on it, then try again.' } : agentTrouble(troubleKind(state.message), name, state.message)) : null

  return (
    <ol className="border-b border-input">
      <Step n={1} done={appDone} title="Native Intelligence for Mac" line={appDone ? `Installed on ${name}` : computer ? `Update the app on ${name}, then open it.` : 'Install it on your Mac, open it and sign in.'}>
        {!appDone && (
          <PillButton asChild className="mt-3.5">
            <a href="/api/download">Get the Mac app</a>
          </PillButton>
        )}
      </Step>
      <Step
        n={2}
        done={claudeDone}
        title="Claude Code"
        line={step === 'done' ? 'Found, and signed in to your Claude plan' : claudeDone ? `Found on ${name}` : appDone ? `Claude Code isn’t on ${name} yet. Install it and sign in.` : 'The app looks for it on your Mac.'}
      >
        {step === 'claude' && (
          <PillButton asChild className="mt-3.5">
            <a href={CLAUDE_CODE_INSTALL} target="_blank" rel="noreferrer">
              Get Claude Code
            </a>
          </PillButton>
        )}
      </Step>
      <Step n={3} done={step === 'done'} title="Let your agent use it" line={step === 'done' ? `On, on ${name}. You can take it back in Settings.` : `${computer?.name ?? 'Your Mac'} asks you to confirm. You can take it back in Settings.`}>
        {step === 'allow' && (
          <>
            <PillButton type="button" className="mt-3.5" disabled={busy} onClick={allow}>
              {state.kind === 'failed' ? 'Try again' : 'Allow on this Mac'}
            </PillButton>
            <p role="status" className="mt-2 text-sm text-muted-foreground empty:hidden">
              {state.kind === 'asking' && `Confirm on ${name}. It then checks that Claude Code is signed in.`}
              {state.kind === 'saving' && 'Turning your agent on…'}
              {state.kind === 'declined' && `${name} said no. Nothing changed.`}
              {failed && `${failed.title}. ${failed.text}`}
            </p>
          </>
        )}
      </Step>
    </ol>
  )
}
