'use client'

/**
 * Settings › Model providers (docs/plans/models-and-jobs.md §5; the route
 * stays /account/settings/models): where the person's AI work can run, every
 * AI job and the model each runs on, and what it cost. Two tabs:
 *
 *  - Models: "Configured providers" (./providers-section.tsx, from GET
 *    /api/account/ai-jobs/engines), then the job list (./jobs-tab.tsx, from
 *    GET /api/account/ai-jobs) with "Everything" above it. Both are read at
 *    once when the page opens; the job list never waits for the providers.
 *    A change on either side (a computer's yes from a provider's row, a setup
 *    from a job's picker) reads both again.
 *  - Activity (./activity-tab.tsx), read when its tab opens.
 *
 * `?tab=engines` opens the Models tab: the Engines tab it named is the
 * providers block now, and the ChatGPT connect still comes back there.
 *
 * Registered in both places a settings page lives: the nav
 * (../settings-shell.tsx, "Model providers") and the overlay
 * ((dashboard)/settings-overlay.tsx).
 */
import { useCallback, useEffect, useState } from 'react'
import { Skeleton } from '@/components/ui/skeleton'
import { DetailTabs } from '@/components/views/page-tabs'
import type { AiJobView, AiJobsResponse } from '@/lib/ai/jobs/api-types'
import { AgentSetupSection } from '@/components/agent-setup/settings-section'
import { ActivityTab } from './activity-tab'
import { JobsTab } from './jobs-tab'
import { AI_JOBS_URL, isModelsTab, shownTab, type ModelsTab } from './format'
import { ENGINES_URL, isEngines } from './provider-details'
import { ProvidersSection, type EnginesLoad } from './providers-section'

export type { ModelsTab }

const TABS = [
  { id: 'jobs', label: 'Models' },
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
  const [tab, setTab] = useState<'jobs' | 'activity'>(shownTab(initialTab ?? 'jobs'))

  // Opened without a tab (the settings overlay): the address may name one.
  useEffect(() => {
    if (initialTab) return
    const asked = new URLSearchParams(window.location.search).get('tab')
    if (isModelsTab(asked)) setTab(shownTab(asked))
  }, [initialTab])
  const [load, setLoad] = useState<Load>({ kind: 'loading' })
  const [engines, setEngines] = useState<EnginesLoad>({ kind: 'loading' })

  /** The providers: a failed read after a good one keeps what is shown. */
  const readEngines = useCallback(async (first: boolean) => {
    try {
      const res = await fetch(ENGINES_URL, { cache: 'no-store' })
      const body: unknown = res.ok ? await res.json() : null
      if (isEngines(body)) setEngines({ kind: 'ready', data: body })
      else if (first) setEngines({ kind: 'failed' })
    } catch {
      if (first) setEngines({ kind: 'failed' })
    }
  }, [])

  useEffect(() => {
    let live = true
    // The jobs first, the providers beside them: neither waits for the other.
    fetch(AI_JOBS_URL, { cache: 'no-store' })
      .then(async (res) => {
        const body: unknown = res.ok ? await res.json() : null
        if (!live) return
        setLoad(isJobsResponse(body) ? { kind: 'ready', data: body } : { kind: 'failed' })
      })
      .catch(() => {
        if (live) setLoad({ kind: 'failed' })
      })
    void readEngines(true)
    return () => {
      live = false
    }
  }, [readEngines])

  // After a setup from a picker: read every row again, keeping the ones shown if the read fails.
  const reloadJobs = useCallback(() => {
    fetch(AI_JOBS_URL, { cache: 'no-store' })
      .then(async (res) => {
        const body: unknown = res.ok ? await res.json() : null
        if (isJobsResponse(body)) setLoad({ kind: 'ready', data: body })
      })
      .catch(() => {})
  }, [])

  // A computer changed (from a provider's row or a job's picker): both sides read again.
  const reloadAll = useCallback(() => {
    reloadJobs()
    void readEngines(false)
  }, [reloadJobs, readEngines])

  const replaceJob = useCallback((job: AiJobView) => {
    setLoad((current) => (current.kind === 'ready' ? { kind: 'ready', data: withJob(current.data, job) } : current))
  }, [])

  return (
    <div className="h-full overflow-y-auto">
      {/* Wider than most settings pages (as Billing): a row holds a place picker and a model picker beside the job's name. */}
      <div className="mx-auto max-w-3xl px-8 py-8">
        <h1 className="text-lg font-semibold">Model providers</h1>
        <p className="mt-1 text-sm text-muted-foreground">Where your AI work can run, and which model each job uses.</p>

        <div className="mt-6 flex">
          <DetailTabs tabs={TABS} value={tab} onChange={setTab} label="Model providers" inline />
        </div>

        <div className="mt-6">
          {tab === 'activity' ? (
            <ActivityTab />
          ) : (
            <div className="space-y-10">
              <AgentSetupSection onDone={reloadAll} />
              <ProvidersSection load={engines} onChanged={reloadAll} />
              <section data-jobs="" aria-labelledby="jobs-heading">
                <h2 id="jobs-heading" className="text-sm font-medium">
                  Jobs
                </h2>
                <p className="mt-0.5 text-[13px] text-muted-foreground">Where each job runs and the model it uses.</p>
                <div className="mt-4">
                  {load.kind === 'loading' ? (
                    <div className="space-y-2" aria-label="Loading">
                      {[0, 1, 2, 3].map((i) => (
                        <Skeleton key={i} className="h-14 w-full rounded-xl" />
                      ))}
                    </div>
                  ) : load.kind === 'failed' ? (
                    <p data-models-note="failed" className="text-sm text-destructive">
                      Couldn’t load your models. Try again in a moment.
                    </p>
                  ) : (
                    <JobsTab data={load.data} onReplace={replaceJob} onReload={reloadAll} />
                  )}
                </div>
              </section>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
