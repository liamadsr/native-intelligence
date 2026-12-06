/**
 * Jobs waiting for one of the person's computers (migration 732,
 * public.ai_job_wait): the statuses and the Activity tab's row. Client-safe:
 * types and constants only.
 */
import type { JobKey, JobWaitThen } from './catalog'

/** How a wait ended, or 'waiting'. Mirrors migration 732's check. */
export const AI_JOB_WAIT_STATUSES = ['waiting', 'ran', 'fell_back', 'skipped', 'cancelled'] as const
export type AiJobWaitStatus = (typeof AI_JOB_WAIT_STATUSES)[number]

/** What waits. Mirrors migration 732's check. */
export const AI_JOB_WAIT_SUBJECTS = ['local_agent_session', 'agent_run'] as const
export type AiJobWaitSubject = (typeof AI_JOB_WAIT_SUBJECTS)[number]

/** One row of "Waiting for a computer". */
export interface AiJobWaitItem {
  id: string
  jobKey: JobKey
  jobLabel: string
  /** What waits, in a few words (the request's start). */
  label: string
  /** The computer's name ('' when unknown). */
  deviceName: string
  since: string
  until: string
  /** What happens when the wait runs out. */
  then: JobWaitThen
  /** "Run now on our models" can run it here (false: it would only be offered, e.g. a coding run with no repository linked). */
  canRunNow: boolean
}
