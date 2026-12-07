'use client'

/**
 * Settings › Models (docs/plans/models-and-jobs.md §5): every AI job the
 * product does, the model each runs on, and what it cost. Three tabs: Jobs
 * (./jobs-tab.tsx, from GET /api/account/ai-jobs), Engines (./engines-tab.tsx,
 * phase 2: our models, the ChatGPT plan, each computer) and Activity
 * (./activity-tab.tsx); Engines and Activity are read when their tab opens.
 * `?tab=engines` opens on Engines (the ChatGPT connect comes back there).
 *
 * Registered in both places a settings page lives: the nav
 * (../settings-shell.tsx) and the overlay ((dashboard)/settings-overlay.tsx).
 */
import { useCallback, useEffect, useState } from 'react'
import { Skeleton } from '@/components/ui/skeleton'
import { DetailTabs } from '@/components/views/page-tabs'
import type { AiJobView, AiJobsResponse } from '@/lib/ai/jobs/api-types'
import { ActivityTab } from './activity-tab'
import { EnginesTab } from './engines-tab'
import { JobsTab } from './jobs-tab'
import { AI_JOBS_URL, isModelsTab, type ModelsTab } from './format'

export type { ModelsTab }


const TABS = [
  { id: 'jobs', label: 'Jobs' },
  { id: 'engines', label: 'Engines' },
  { id: 'activity', label: 'Activity' },
] as const


type Load = { kind: 'loading' } | { kind: 'failed' } | { kind: 'ready'; data: AiJobsResponse }

function isJobsResponse(body: unknown): body is AiJobsResponse {
  return !!body && Array.isArray((body as Partial<AiJobsResponse>).groups)
}

/** The response with one job's row replaced (after a save). Pure. */
export function withJob(data: AiJobsResponse, job: AiJobView): AiJobsResponse {
  return {
    ...data,
    groups: data.groups.map((g) => (g.jobs.some((j) => j.key === job.key) ? { ...g, jobs: g.jobs.map((j) => (j.key === job.key ? job : j)) } : g)),
  }
}

export function ModelsView({ initialTab }: { initialTab?: ModelsTab }) {
  const [tab, setTab] = useState<ModelsTab>(initialTab ?? 'jobs')

  // Opened without a tab (the settings overlay): the address may name one.
  useEffect(() => {
    if (initialTab) return
    const asked = new URLSearchParams(window.location.search).get('tab')
    if (isModelsTab(asked)) setTab(asked)
  }, [initialTab])
  const [load, setLoad] = useState<Load>({ kind: 'loading' })

  useEffect(() => {
    let live = true
    fetch(AI_JOBS_URL, { cache: 'no-store' })
      .then(async (res) => {
        const body: unknown = res.ok ? await res.json() : null
        if (!live) return
        setLoad(isJobsResponse(body) ? { kind: 'ready', data: body } : { kind: 'failed' })
      })
      .catch(() => {
        if (live) setLoad({ kind: 'failed' })
      })
    return () => {
      live = false
    }
  }, [])

  // After a setup from a picker: read every row again, keeping the ones shown if the read fails.
  const reload = useCallback(() => {
    fetch(AI_JOBS_URL, { cache: 'no-store' })
      .then(async (res) => {
        const body: unknown = res.ok ? await res.json() : null
        if (isJobsResponse(body)) setLoad({ kind: 'ready', data: body })
      })
      .catch(() => {})
  }, [])

  const replaceJob = useCallback((job: AiJobView) => {
    setLoad((current) => (current.kind === 'ready' ? { kind: 'ready', data: withJob(current.data, job) } : current))
  }, [])

  return (
    <div className="h-full overflow-y-auto">
      {/* Wider than most settings pages (as Billing): a row holds a model picker and, on some, an effort picker beside the job's words. */}
      <div className="mx-auto max-w-3xl px-8 py-8">
        <h1 className="text-lg font-semibold">Models</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Every kind of AI work done for you, the model it runs on, and what it cost. Auto keeps each job on the model it runs on
          today.
        </p>

        <div className="mt-6 flex">
          <DetailTabs tabs={TABS} value={tab} onChange={setTab} label="Models" inline />
        </div>

        <div className="mt-6">
          {tab === 'activity' ? (
            <ActivityTab />
          ) : tab === 'engines' ? (
            <EnginesTab />
          ) : load.kind === 'loading' ? (
            <div className="space-y-2" aria-label="Loading">
              {[0, 1, 2, 3].map((i) => (
                <Skeleton key={i} className="h-16 w-full rounded-xl" />
              ))}
            </div>
          ) : load.kind === 'failed' ? (
            <p data-models-note="failed" className="text-sm text-destructive">
              Couldn’t load your models. Try again in a moment.
            </p>
          ) : (
            <JobsTab data={load.data} onReplace={replaceJob} onReload={reload} />
          )}
        </div>
      </div>
    </div>
  )
}
