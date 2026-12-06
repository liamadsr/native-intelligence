/**
 * agent_run.job_key (migration 730): which AI job a run is, so Activity's
 * "running now" names it (src/lib/ai/jobs/usage.ts agentRunJobKey reads it
 * first). Written in the same insert or update that creates the run, never a
 * write of its own. Before 730 is applied the column is missing: the write
 * comes back with PostgREST's PGRST204 or Postgres's 42703 naming job_key,
 * and is sent once more without it (as start-helper.ts does for
 * helper_model), so a run starts exactly as it did before. After 730 the
 * normal path is one round trip.
 */
import type { JobKey } from '@/lib/ai/jobs/catalog'

/** True when a write failed only because agent_run has no job_key column yet (before migration 730). */
export function isMissingJobKeyColumn(error: { code?: string | null; message?: string | null } | null | undefined): boolean {
  if (!error) return false
  if (error.code !== 'PGRST204' && error.code !== '42703') return false
  return typeof error.message === 'string' && error.message.includes('job_key')
}

/** The column, for spreading into a row: `{ job_key }`, or nothing. */
export function jobKeyColumn(jobKey: JobKey | null): { job_key?: JobKey } {
  return jobKey ? { job_key: jobKey } : {}
}

/**
 * Run a write with the run's job_key, and once more without it when the
 * column is missing. `write` builds the write from `jobKeyColumn(jobKey)`'s
 * spread (the key, or nothing on the retry). Any other result is returned
 * as is.
 */
export async function writeWithJobKey<R extends { error: { code?: string | null; message?: string | null } | null }>(
  jobKey: JobKey,
  write: (column: { job_key?: JobKey }) => PromiseLike<R>,
): Promise<R> {
  const first = await write(jobKeyColumn(jobKey))
  if (!isMissingJobKeyColumn(first.error)) return first
  return write({})
}
