'use client'

/**
 * Settings › Model providers › Activity: what is running now and what ran lately, by
 * job (GET /api/account/ai-jobs/activity, AiJobActivityResponse). Each row:
 * the job, its model, where it ran, who paid, its cost and when; a mark when
 * it fell back from the engine it was set to; a link to the run when it has
 * a page.
 *
 * "Running now" shows only when something is, and "Waiting for a computer"
 * (phase 3: jobs held for one of the person's computers, with Run now and
 * Cancel) only when something waits. With nothing at all, one line.
 * When the endpoint is missing or fails, one quiet line and nothing else.
 */
import { Fragment, useEffect, useState } from 'react'
import Link from 'next/link'
import { cn } from '@/lib/utils'
import { Skeleton } from '@/components/ui/skeleton'
import type { AiJobActivityItem, AiJobActivityResponse } from '@/lib/ai/jobs/activity-types'
import { AI_JOBS_ACTIVITY_URL, fellBackLabel, formatUsd, payerLabel, placeLabel, timeAgo } from './format'
import { WaitingSection } from './waiting-section'

type State = { kind: 'loading' } | { kind: 'failed' } | { kind: 'ready'; data: AiJobActivityResponse }

function isActivity(body: unknown): body is AiJobActivityResponse {
  const b = body as Partial<AiJobActivityResponse> | null
  return !!b && Array.isArray(b.running) && Array.isArray(b.recent)
}

export function ActivityTab() {
  const [state, setState] = useState<State>({ kind: 'loading' })

  useEffect(() => {
    let live = true
    fetch(AI_JOBS_ACTIVITY_URL, { cache: 'no-store' })
      .then(async (res) => {
        const body: unknown = res.ok ? await res.json() : null
        if (!live) return
        setState(isActivity(body) ? { kind: 'ready', data: body } : { kind: 'failed' })
      })
      .catch(() => {
        if (live) setState({ kind: 'failed' })
      })
    return () => {
      live = false
    }
  }, [])

  if (state.kind === 'loading') {
    return (
      <div className="space-y-2" aria-label="Loading">
        {[0, 1, 2].map((i) => (
          <Skeleton key={i} className="h-14 w-full rounded-xl" />
        ))}
      </div>
    )
  }
  if (state.kind === 'failed') {
    return (
      <p data-activity-note="failed" className="text-sm text-muted-foreground">
        Activity can’t be shown right now.
      </p>
    )
  }

  const { running, recent } = state.data
  const waiting = state.data.waiting ?? []
  if (running.length === 0 && recent.length === 0 && waiting.length === 0) {
    return (
      <p data-activity-note="empty" className="text-sm text-muted-foreground">
        Nothing has run lately.
      </p>
    )
  }

  return (
    <div className="space-y-8">
      {running.length > 0 && <ActivitySection title="Running now" items={running} kind="running" />}
      {waiting.length > 0 && <WaitingSection items={waiting} />}
      {recent.length > 0 && <ActivitySection title="Recent" items={recent} kind="recent" />}
    </div>
  )
}

function ActivitySection({ title, items, kind }: { title: string; items: AiJobActivityItem[]; kind: 'running' | 'recent' }) {
  return (
    <section data-activity-section={kind}>
      <h3 className="mb-3 text-sm font-medium text-muted-foreground">{title}</h3>
      <div className="rounded-xl border border-border bg-card">
        {items.map((item, i) => (
          <Fragment key={item.id}>
            {i > 0 && <div className="mx-5 border-t border-dashed border-border" />}
            <ActivityRow item={item} running={kind === 'running'} />
          </Fragment>
        ))}
      </div>
    </section>
  )
}

function ActivityRow({ item, running }: { item: AiJobActivityItem; running: boolean }) {
  const facts = [item.modelLabel ?? item.model, item.place ? placeLabel(item.place) : null, item.payer ? payerLabel(item.payer) : null].filter(
    (f): f is string => !!f,
  )
  const when = running ? `Started ${timeAgo(item.startedAt)}` : timeAgo(item.endedAt ?? item.startedAt)
  const body = (
    <>
      <div className="min-w-0">
        <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm font-medium">
          <span>{item.jobLabel}</span>
          {item.fellBackFrom && (
            <span
              data-activity-fallback=""
              title={`Meant for ${fellBackLabel(item.fellBackFrom)}, which wasn’t available`}
              className="rounded-full border border-border px-1.5 py-px text-[10px] font-normal text-muted-foreground"
            >
              Fell back from {fellBackLabel(item.fellBackFrom)}
            </span>
          )}
          {item.status === 'failed' && <span className="text-xs font-normal text-destructive">Failed</span>}
          {item.status === 'waiting' && <span className="text-xs font-normal text-muted-foreground">Waiting</span>}
        </p>
        {facts.length > 0 && <p className="truncate text-[13px] text-muted-foreground">{facts.join(' · ')}</p>}
      </div>
      <div className="shrink-0 text-right">
        {item.costUsd !== null && <p className="text-sm tabular-nums">{formatUsd(item.costUsd)}</p>}
        <p className="text-xs text-muted-foreground">{when}</p>
      </div>
    </>
  )
  const rowClass = 'flex items-center justify-between gap-6 px-5 py-4'
  if (item.link) {
    return (
      <Link href={item.link} data-activity-row={item.id} className={cn(rowClass, 'rounded-xl transition-colors hover:bg-muted/40')}>
        {body}
      </Link>
    )
  }
  return (
    <div data-activity-row={item.id} className={rowClass}>
      {body}
    </div>
  )
}
