'use client'

/** Leads: a customer is on the phone with the agent now. Nothing when nobody is. */
import * as React from 'react'
import { AgentOrb } from '@/components/agent-orb/agent-orb'
import { Button } from '@/components/ui/button'
import { lengthWords, type LiveCall } from '@/lib/customer-calls/types'
import { Num, TOUCH, Turns } from './parts'

const POLL_MS = 10_000
/** Someone reading along sees new words sooner. */
const READING_MS = 3_000

/** The calls going on, read while the page can be seen. `on`: the page is in front. */
function useLiveCalls(on: boolean, every: number): LiveCall[] {
  const [calls, setCalls] = React.useState<LiveCall[]>([])
  React.useEffect(() => {
    if (!on) return
    let gone = false
    let busy = false
    const read = async () => {
      if (busy || document.visibilityState !== 'visible') return
      busy = true
      try {
        const res = await fetch('/api/account/calls/live')
        const json = res.ok ? ((await res.json()) as { calls?: LiveCall[] }) : null
        if (!gone && json) setCalls(json.calls ?? [])
      } catch {
        // The next read tries again.
      } finally {
        busy = false
      }
    }
    void read()
    const t = setInterval(() => void read(), every)
    const seen = () => void read()
    document.addEventListener('visibilitychange', seen)
    return () => {
      gone = true
      clearInterval(t)
      document.removeEventListener('visibilitychange', seen)
    }
  }, [on, every])
  return calls
}

export function LiveCallStrip({ inFront = true }: { inFront?: boolean }) {
  const [reading, setReading] = React.useState<string | null>(null)
  const calls = useLiveCalls(inFront, reading ? READING_MS : POLL_MS)
  const gone = reading !== null && !calls.some((c) => c.id === reading)
  React.useEffect(() => {
    if (gone) setReading(null)
  }, [gone])
  if (!calls.length) return null
  return (
    <div data-live-calls="" className="mx-[22px] mb-2.5 mt-1.5 max-h-[50%] shrink-0 space-y-2 overflow-y-auto max-sm:mx-3">
      {calls.map((c) => (
        <Strip key={c.id} call={c} open={reading === c.id} onOpen={(open) => setReading(open ? c.id : null)} />
      ))}
    </div>
  )
}

function Strip({ call, open, onOpen }: { call: LiveCall; open: boolean; onOpen: (open: boolean) => void }) {
  const [now, setNow] = React.useState(() => Date.now())
  React.useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(t)
  }, [])
  const id = React.useId()
  return (
    <section aria-label={`On the phone with ${call.caller}`} className="rounded-2xl border border-border px-4 py-3.5">
      <div className="flex items-center gap-3.5 max-sm:flex-wrap">
        <AgentOrb state="speaking" size={40} />
        <div className="min-w-0 flex-1">
          <p className="ph-no-capture break-words text-sm font-medium">Your agent is on the phone with {/\d{4}$/.test(call.caller) ? <Num>{call.caller}</Num> : call.caller}</p>
          <p className="text-sm tabular-nums text-muted-foreground">{lengthWords(Math.max(0, Math.floor((now - Date.parse(call.started_at)) / 1000)))} so far.</p>
        </div>
        <Button size="sm" variant="secondary" className={`max-sm:w-full ${TOUCH}`} aria-expanded={open} aria-controls={id} onClick={() => onOpen(!open)}>
          {open ? 'Close' : 'Read along'}
        </Button>
      </div>
      <div id={id} hidden={!open} className="mt-3 border-t border-border pt-3">
        {call.turns.length ? <Turns turns={call.turns} caller="Caller" /> : <p className="text-sm text-muted-foreground">Nobody has said anything yet.</p>}
        <p className="mt-3 text-xs text-muted-foreground">You can read a call while it’s going on. You can’t step into it yet.</p>
      </div>
    </section>
  )
}
