'use client'

/**
 * The job list of Settings › Model providers (under "Configured providers"):
 * every AI job in the catalog's groups, each a section with a card of rows
 * (./job-row.tsx: one tight row per job, its explanation behind an info
 * button). Built from GET /api/account/ai-jobs (AiJobsResponse), which the
 * page reads once.
 *
 *  - Before the database can hold a job's setting (`settingsAvailable`
 *    false) only the main agent's row can be saved: one sentence says so, the
 *    other rows show what they run on.
 *  - On a free account the ChatGPT plan's model runs: one sentence says so,
 *    and the rows show what they run on, with nothing to pick.
 *  - A group with nothing in it is left out.
 *  - Every row a person can set offers every place it could run
 *    (`places`); a setup started from one row reads the page again, so the
 *    other rows see the computer's new state.
 *  - Above the groups, "Everything" (./everything-row.tsx): one place and
 *    model for every job that can take it, written to each job's own
 *    setting. Not there when fewer than two jobs can be set.
 *  - Spend from before costs were split by job (the main chat's and work
 *    runs' older usage, `earlierCost30d`) is one line under the groups, only
 *    when there is some.
 */
import { Fragment } from 'react'
import type { AiJobView, AiJobsResponse } from '@/lib/ai/jobs/api-types'
import { FixedServiceRow, JobRow } from './job-row'
import { formatUsd } from './format'
import { jobRowMode } from './apply-to-all'
import { EverythingRow } from './everything-row'

const DIVIDER = <div className="mx-5 border-t border-dashed border-border" />

export function JobsTab({
  data,
  onReplace,
  onReload,
}: {
  data: AiJobsResponse
  onReplace: (job: AiJobView) => void
  /** Read every row again (a setup from a picker changed a computer). */
  onReload?: () => void
}) {
  const onPlan = data.plan === 'chatgpt'
  const modeFor = (job: AiJobView) => jobRowMode(data, job)

  return (
    <div className="space-y-8">
      {onPlan && data.chatgptPlanModel ? (
        <p data-models-note="plan" className="text-sm text-muted-foreground">
          On your ChatGPT plan, your assistant runs on the plan’s model, {data.chatgptPlanModel.label}. You can pick a model for each
          job on a Native Intelligence plan.
        </p>
      ) : !data.settingsAvailable ? (
        <p data-models-note="unavailable" className="text-sm text-muted-foreground">
          For now only the main agent’s model can be changed here; the other jobs show what they run on.
        </p>
      ) : null}

      <EverythingRow data={data} onReplace={onReplace} />

      {data.groups
        .filter((g) => g.jobs.length > 0 || g.services.length > 0)
        .map((group) => (
          <section key={group.key} data-job-group={group.key}>
            <h3 className="mb-3 text-sm font-medium text-muted-foreground">{group.label}</h3>
            <div className="rounded-xl border border-border bg-card">
              {group.jobs.map((job, i) => (
                <Fragment key={job.key}>
                  {i > 0 && DIVIDER}
                  <JobRow job={job} mode={modeFor(job)} onReplace={onReplace} places={data.places} onPlacesChanged={onReload} placesSavable={data.settingsAvailable} />
                </Fragment>
              ))}
              {group.services.map((service, i) => (
                <Fragment key={service.key}>
                  {(group.jobs.length > 0 || i > 0) && DIVIDER}
                  <FixedServiceRow service={service} />
                </Fragment>
              ))}
            </div>
          </section>
        ))}

      {data.earlierCost30d && data.earlierCost30d.costUsd > 0 && (
        <p data-models-note="earlier-cost" className="text-xs text-muted-foreground">
          Earlier work, before costs were split by job: {formatUsd(data.earlierCost30d.costUsd)}
        </p>
      )}
    </div>
  )
}
