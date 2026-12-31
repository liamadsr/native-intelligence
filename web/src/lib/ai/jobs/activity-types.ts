/**
 * The shape of `GET /api/account/ai-jobs/activity`: what is running now and what ran
 * lately, by job. Types only, safe for the client. See docs/plans/models-and-jobs.md §5–6.
 */
import type { JobEngine, JobKey, JobPayer, JobPlace } from './catalog'
import type { AiJobWaitItem } from './wait-types'

export type AiJobActivityStatus = 'running' | 'waiting' | 'done' | 'failed'

export interface AiJobActivityItem {
  /** Stable within one response; a run id when the row is one run, else a group key. */
  id: string
  /** Null when the work predates job keys or maps to no job. */
  jobKey: JobKey | null
  jobLabel: string
  engine: JobEngine | null
  model: string | null
  modelLabel: string | null
  place: JobPlace | null
  payer: JobPayer | null
  /** Null when the cost is not known (for example a run still going). */
  costUsd: number | null
  /** Model calls behind this row. */
  calls: number
  startedAt: string
  endedAt: string | null
  status: AiJobActivityStatus
  /** The engine the job was meant for when it ran on our models instead (a fall back); null otherwise. */
  fellBackFrom: JobEngine | null
  /** An in-app path to the run, when there is a page for it. */
  link: string | null
  /**
   * Phase 5: a run handed to the person's own coding agent (engine
   * claude_code, codex or copilot): "Your Claude Code on <computer name>",
   * "Your GitHub Copilot on <computer name>". Absent otherwise.
   */
  ranOn?: string
}

export interface AiJobActivityResponse {
  running: AiJobActivityItem[]
  /** Jobs waiting for one of the person's computers (migration 732); empty when none, or before 732. */
  waiting: AiJobWaitItem[]
  recent: AiJobActivityItem[]
  /** Start of the `recent` window, ISO. */
  since: string
}
