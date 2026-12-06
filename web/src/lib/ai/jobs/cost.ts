/**
 * What each AI job cost the person over the last 30 days, for the Models
 * page (GET /api/account/ai-jobs: AiJobView.cost30d).
 *
 * One grouped query: migration 730's `ai_usage_cost_by_job(user, since)`
 * sums ai_usage_logs by (job_key, feature, provider, model) on the server,
 * so the answer is a few dozen rows whatever the volume. Rows written before
 * the ledger (no job_key) take their job from their feature here, the same
 * way the writers stamp it (jobKeyOfUsageRow), so the page shows real
 * history from the start. Rows of no job (embeddings, transcription, quick
 * decisions) are left out. Rows of the main chat or a work run written before
 * the ledger (no job_key: feature ai_chat or work_run, usage.ts
 * AMBIGUOUS_FEATURES) can't be split by job: they are summed apart
 * (`unsplit`), and the page shows them as one line of their own.
 *
 * Never fails the page: before 730 (no function), on any error, or past a
 * short timeout the answer is null and every job's cost30d stays null.
 */
import type { JobCost30d } from './api-types'
import { jobModelLabel, type JobKey } from './catalog'
import { AMBIGUOUS_FEATURES, jobKeyOfUsageRow } from './usage'

export const COST_WINDOW_DAYS = 30
/** The page waits this long for the costs, then shows the jobs without them. */
export const COST_READ_TIMEOUT_MS = 1500
export const COST_BY_JOB_RPC = 'ai_usage_cost_by_job'

/** One row of ai_usage_cost_by_job. */
export interface UsageCostRow {
  job_key: string | null
  feature: string | null
  provider: string | null
  model: string | null
  calls: number | string | null
  cost_usd: number | string | null
}

export interface JobCosts30d {
  since: string
  byJob: Map<JobKey, JobCost30d>
  /** Earlier work no job can be named for (unsplitCost); null when there is none. */
  unsplit: { costUsd: number; calls: number } | null
}

type RpcClient = {
  rpc: (fn: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: { message: string; code?: string } | null }>
}

function num(v: unknown): number {
  const n = typeof v === 'number' ? v : typeof v === 'string' ? Number(v) : NaN
  return Number.isFinite(n) && n > 0 ? n : 0
}

/** Round to a hundredth of a cent: sums of many small rows stay readable. */
function money(n: number): number {
  return Math.round(n * 10000) / 10000
}

/**
 * Group cost rows by job, then by model within each job (most expensive
 * first). A row with no known job (its own or from its feature) is left out.
 * Pure.
 */
export function groupJobCosts(rows: readonly UsageCostRow[], since: string): Map<JobKey, JobCost30d> {
  const acc = new Map<JobKey, { costUsd: number; calls: number; models: Map<string, { costUsd: number; calls: number }> }>()
  for (const row of rows) {
    const job = jobKeyOfUsageRow(row)
    if (!job) continue
    const calls = Math.floor(num(row.calls))
    const cost = num(row.cost_usd)
    if (calls === 0 && cost === 0) continue
    const model = typeof row.model === 'string' && row.model.trim() ? row.model.trim() : 'unknown'
    const j = acc.get(job) ?? { costUsd: 0, calls: 0, models: new Map() }
    j.costUsd += cost
    j.calls += calls
    const m = j.models.get(model) ?? { costUsd: 0, calls: 0 }
    m.costUsd += cost
    m.calls += calls
    j.models.set(model, m)
    acc.set(job, j)
  }
  const out = new Map<JobKey, JobCost30d>()
  for (const [job, j] of acc) {
    out.set(job, {
      costUsd: money(j.costUsd),
      calls: j.calls,
      byModel: [...j.models.entries()]
        .map(([model, m]) => ({ model, modelLabel: jobModelLabel(model), costUsd: money(m.costUsd), calls: m.calls }))
        .sort((a, b) => b.costUsd - a.costUsd || b.calls - a.calls || a.model.localeCompare(b.model)),
      since,
    })
  }
  return out
}

/**
 * The spend of rows with no job of their own under an ambiguous feature (the
 * main chat's or a work run's, from before the ledger): summed, null when
 * nothing was spent. Pure.
 */
export function unsplitCost(rows: readonly UsageCostRow[]): { costUsd: number; calls: number } | null {
  let costUsd = 0
  let calls = 0
  for (const row of rows) {
    if (jobKeyOfUsageRow(row)) continue
    if (!AMBIGUOUS_FEATURES.has((row.feature ?? '').trim())) continue
    costUsd += num(row.cost_usd)
    calls += Math.floor(num(row.calls))
  }
  return costUsd > 0 ? { costUsd: money(costUsd), calls } : null
}

/** The start of the window, ISO. */
export function costWindowStart(now: number = Date.now()): string {
  return new Date(now - COST_WINDOW_DAYS * 24 * 60 * 60 * 1000).toISOString()
}

/**
 * The person's 30-day cost per job, or null when it cannot be read in time
 * (migration 730 not applied, an error, the timeout). Never throws.
 */
export async function readJobCosts30d(
  client: RpcClient,
  userId: string,
  opts: { now?: number; timeoutMs?: number } = {},
): Promise<JobCosts30d | null> {
  const since = costWindowStart(opts.now)
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    const read = (async () => {
      const { data, error } = await client.rpc(COST_BY_JOB_RPC, { p_user_id: userId, p_since: since })
      if (error) {
        // PGRST202 / 42883: the function is not there yet (730 unapplied). Expected; quiet.
        if (error.code !== 'PGRST202' && error.code !== '42883') {
          console.warn('[ai-jobs] could not read job costs', { code: error.code ?? null, error: error.message })
        }
        return null
      }
      // A set-returning function answers a list; anything else is not its answer.
      if (!Array.isArray(data)) return null
      const rows = data as UsageCostRow[]
      return { since, byJob: groupJobCosts(rows, since), unsplit: unsplitCost(rows) }
    })().catch((err: unknown) => {
      console.warn('[ai-jobs] could not read job costs', { error: err instanceof Error ? err.message : String(err) })
      return null
    })
    const timeout = new Promise<null>((resolve) => {
      timer = setTimeout(() => resolve(null), opts.timeoutMs ?? COST_READ_TIMEOUT_MS)
    })
    return await Promise.race([read, timeout])
  } catch (err) {
    console.warn('[ai-jobs] could not read job costs', { error: err instanceof Error ? err.message : String(err) })
    return null
  } finally {
    if (timer) clearTimeout(timer)
  }
}
