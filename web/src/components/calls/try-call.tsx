'use client'

/** "Talk to your agent": the button, and the call while it goes on (voice-call.ts). */
import * as React from 'react'
import { Mic, PhoneOff } from 'lucide-react'
import { AgentOrb } from '@/components/agent-orb/agent-orb'
import { Button } from '@/components/ui/button'
import { unlessShown } from '@/lib/no-ai'
import { lengthWords } from '@/lib/customer-calls/types'
import { startVoiceCall, type VoiceCall, type VoiceCallState } from './voice-call'

const WORDS: Readonly<Record<VoiceCallState, string>> = { connecting: 'Calling your agent', listening: 'Listening to you', talking: 'Your agent is talking', ended: 'The call ended' }

export function TryCall({
  canTry,
  line,
  label = 'Talk to your agent',
  secondary = false,
  autoStart = false,
  extra,
  onDone,
}: {
  canTry: boolean
  /** Said beside the orb before a call. */
  line: string
  label?: string
  secondary?: boolean
  /** Shown by a press that asked for the call: it starts right away. */
  autoStart?: boolean
  /** Beside the button, while no call is on ("Skip this"). */
  extra?: React.ReactNode
  /** A call that connected is over. */
  onDone?: () => void
}) {
  const [state, setState] = React.useState<VoiceCallState | null>(null)
  const [problem, setProblem] = React.useState<string | null>(null)
  const [seconds, setSeconds] = React.useState(0)
  const call = React.useRef<VoiceCall | null>(null)
  const alive = React.useRef(true)
  const done = React.useRef(onDone)
  done.current = onDone

  React.useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
      call.current?.hangUp()
    }
  }, [])

  const on = state !== null && state !== 'ended'
  const talking = state === 'listening' || state === 'talking'
  React.useEffect(() => {
    if (!talking) return
    const from = Date.now()
    const t = setInterval(() => setSeconds(Math.floor((Date.now() - from) / 1000)), 1000)
    return () => clearInterval(t)
  }, [talking])

  const start = () => {
    if (call.current) return
    let connected = false
    setProblem(null)
    setSeconds(0)
    call.current = startVoiceCall({
      onState: (next) => {
        if (next === 'listening' || next === 'talking') connected = true
        if (alive.current) setState(next)
      },
      onEnd: (why) => {
        call.current = null
        if (!alive.current) return
        setProblem(why && unlessShown(why))
        if (connected) done.current?.()
      },
    })
  }

  const first = React.useRef(start)
  React.useEffect(() => {
    if (autoStart && canTry) first.current()
  }, [autoStart, canTry])

  return (
    <div data-try-call={state ?? 'idle'} className="flex items-center gap-4 rounded-2xl bg-muted/50 px-5 py-4 max-sm:items-start max-sm:px-4">
      <AgentOrb state={state === 'talking' ? 'speaking' : state === 'connecting' ? 'working' : state === 'listening' ? 'listening' : 'resting'} size={56} />
      <div className="min-w-0 flex-1">
        <p className="text-sm leading-relaxed" role="status">
          {on ? WORDS[state] : canTry ? line : 'You can’t try a call here yet. Calls aren’t set up on this server.'}
          {talking && (
            // The clock is not read out every second.
            <span aria-hidden className="ml-2 tabular-nums text-muted-foreground">
              {lengthWords(seconds)}
            </span>
          )}
        </p>
        {problem && (
          <p role="alert" className="mt-1 text-sm text-red-600 dark:text-red-400">
            {problem}
          </p>
        )}
        <div className="mt-3 flex flex-wrap gap-2">
          {on ? (
            <Button size="sm" variant="secondary" className="max-md:h-11" onClick={() => call.current?.hangUp()}>
              <PhoneOff />
              Hang up
            </Button>
          ) : (
            <>
              {canTry && (
                <Button size="sm" variant={secondary ? 'secondary' : 'default'} className="max-md:h-11" onClick={start}>
                  <Mic />
                  {state === 'ended' ? 'Try again' : label}
                </Button>
              )}
              {extra}
            </>
          )}
        </div>
      </div>
    </div>
  )
}
