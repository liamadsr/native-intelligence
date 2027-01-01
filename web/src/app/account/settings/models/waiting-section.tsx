'use client'

/**
 * Settings › Models › Activity: "Waiting for a computer" (phase 3). Each job
 * held for one of the person's computers: what it is, which computer, since
 * when and until when, and what happens then; "Run now on our models" (only
 * when something else can run it: coding, a cloud environment linked to its
 * folder) and "Cancel". Each is one POST (/api/account/ai-jobs/waits/[id]/
 * run-now or cancel); a button is off while its call is out, and a lost race
 * (a double click elsewhere, the computer taking the job) says what happened.
 * Nothing waiting: the section isn't there.
 */
import { useRef, useState } from 'react'
import type { AiJobWaitItem } from '@/lib/ai/jobs/wait-types'
import { unlessShown } from '@/lib/no-ai'
import { timeAgo, untilLabel } from './format'

const WAITS_URL = '/api/account/ai-jobs/waits'

type RowState = { busy: 'run_now' | 'cancel' | null; note: string | null; done: boolean }

const DONE_WORDS: Record<'run_now' | 'cancel', string> = {
  run_now: 'Started on our models. It reports in its chat.',
  cancel: 'Cancelled.',
}

export function WaitingSection({ items }: { items: AiJobWaitItem[] }) {
  const [rows, setRows] = useState<Record<string, RowState>>({})
  // Calls out now, by wait: a second click before the first re-render sends nothing.
  const inFlight = useRef(new Set<string>())
  if (items.length === 0) return null

  const set = (id: string, next: Partial<RowState>) =>
    setRows((r) => ({ ...r, [id]: { ...(r[id] ?? { busy: null, note: null, done: false }), ...next } }))

  async function act(item: AiJobWaitItem, action: 'run_now' | 'cancel') {
    if (inFlight.current.has(item.id) || rows[item.id]?.done) return
    inFlight.current.add(item.id)
    set(item.id, { busy: action, note: null })
    try {
      const res = await fetch(`${WAITS_URL}/${encodeURIComponent(item.id)}/${action === 'run_now' ? 'run-now' : 'cancel'}`, { method: 'POST' })
      const body = (await res.json().catch(() => null)) as { error?: unknown; code?: unknown } | null
      if (res.ok) {
        set(item.id, { busy: null, done: true, note: DONE_WORDS[action] })
        return
      }
      // It isn't waiting any more (a double click, the computer took it): settled either way.
      const settled = body?.code === 'NOT_WAITING' || body?.code === 'COMPUTER_TOOK_IT' || body?.code === 'NOT_FOUND'
      set(item.id, { busy: null, done: settled, note: unlessShown(typeof body?.error === 'string' ? body.error : 'That didn’t work. Try again.') })
    } catch {
      set(item.id, { busy: null, note: 'That didn’t work. Try again.' })
    } finally {
      inFlight.current.delete(item.id)
    }
  }

  return (
    <section className="st-sec" data-activity-section="waiting">
      <div className="st-sh">
        <h2>Waiting for a computer</h2>
      </div>
      <div className="st-rows">
        {items.map((item, i) => {
          const st = rows[item.id]
          const then = item.then === 'fallback' ? (item.jobKey === 'computer_coding' ? 'then offers our models' : 'then runs on our models') : 'then skips this run'
          return (
            <div key={item.id} className={i > 0 ? 'st-line' : undefined}>
              <div data-waiting-row={item.id} className="flex items-center justify-between gap-6 py-3.5">
                <div className="min-w-0">
                  <p className="truncate text-base font-medium">{item.label || item.jobLabel}</p>
                  <p className="truncate text-sm text-muted-foreground">
                    {[item.jobLabel, item.deviceName ? `on ${item.deviceName}` : null].filter(Boolean).join(' · ')}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    Waiting since {timeAgo(item.since)} · until {untilLabel(item.until)}, {then}
                  </p>
                  {st?.note && (
                    <p role="status" data-waiting-note="" className="mt-1 text-xs text-muted-foreground">
                      {st.note}
                    </p>
                  )}
                </div>
                {!st?.done && (
                  <div className="flex shrink-0 items-center gap-2">
                    {item.canRunNow && (
                      <button
                        type="button"
                        onClick={() => void act(item, 'run_now')}
                        disabled={!!st?.busy}
                        className="rounded-full border border-border bg-background px-3 py-1.5 text-xs font-medium transition-colors hover:bg-muted/50 disabled:cursor-not-allowed disabled:opacity-60"
                      >
                        {st?.busy === 'run_now' ? 'Starting…' : 'Run now on our models'}
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => void act(item, 'cancel')}
                      disabled={!!st?.busy}
                      className="rounded-full px-3 py-1.5 text-xs text-muted-foreground transition-colors hover:bg-muted/50 hover:text-foreground disabled:cursor-not-allowed disabled:opacity-60"
                    >
                      {st?.busy === 'cancel' ? 'Cancelling…' : 'Cancel'}
                    </button>
                  </div>
                )}
              </div>
            </div>
          )
        })}
      </div>
    </section>
  )
}
