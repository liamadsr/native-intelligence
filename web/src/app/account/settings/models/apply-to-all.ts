/**
 * "Everything" on Settings › Model providers › Models: one place and one model there,
 * applied to every job that can take it. Pure: which jobs take a choice, the
 * setting each gets, what to put back for an undo, and the one line that
 * says what happened. Nothing here is stored: the choice writes each job's
 * own setting (PUT /api/account/ai-jobs/bulk), and each row stays its own.
 *
 * Whether a job can take a place is the row's own test: the place is one of
 * the row's "Runs on" options (./place-options.ts placeOptions), and not one
 * shown greyed out. A job that can't is left as it was.
 *
 * What each job gets:
 *   - our models, Auto: its engine part reset (the row's Reset, DELETE
 *     ?part=engine), so it runs its own model today;
 *   - our models, a model: that model where the job's own list has it and
 *     the plan allows it, else Auto (a reset); effort back to Auto;
 *   - your ChatGPT plan: the plan, the plan's own model;
 *   - a local model on a computer (one per job): that model on that computer;
 *     a computer whose model is picked on it: that computer, its model;
 *   - your Claude Code, Codex or GitHub Copilot on a computer: that computer, the chosen
 *     model when the computer offers it to that job, else the agent's
 *     default; effort Auto (the agent's usual).
 */
import type { AiJobView, AiJobsBulkItem, AiJobsResponse, JobPlacesView, OwnAgentEngine } from '@/lib/ai/jobs/api-types'
import type { JobRowMode } from './job-row'
import { MAIN_AGENT_JOB, whereItRuns } from './format'
import { isOwnAgentValue, OWN_AGENTS, ownValue, PLACE, placeOptions } from './place-options'

/** The row's mode for a job: `plan` on a free ChatGPT account, `readonly` before the database holds settings (all but the main agent), else `edit`. */
export function jobRowMode(data: Pick<AiJobsResponse, 'plan' | 'settingsAvailable'>, job: Pick<AiJobView, 'key'>): JobRowMode {
  return data.plan === 'chatgpt' ? 'plan' : !data.settingsAvailable && job.key !== MAIN_AGENT_JOB ? 'readonly' : 'edit'
}

/** The jobs "Everything" may change: the ones whose row has pickers (edit mode, not locked). */
export function configurableJobs(data: AiJobsResponse): AiJobView[] {
  return data.groups.flatMap((g) => g.jobs).filter((j) => !j.locked && jobRowMode(data, j) === 'edit')
}

/** One choice for every job. `model` null: Auto on our models, the computer's own model, the own agent's default. */
export type EverythingChoice =
  | { place: 'ours'; model: string | null }
  | { place: 'chatgpt_plan' }
  | { place: 'local'; deviceId: string; model: string | null }
  | { place: 'own'; engine: OwnAgentEngine; deviceId: string; model: string | null }

/** The row option a job must offer (enabled) to take the choice. */
export function placeValueOf(choice: EverythingChoice): string {
  switch (choice.place) {
    case 'ours':
      return 'ours'
    case 'chatgpt_plan':
      return 'chatgpt_plan'
    case 'local':
      // A model per job: the computer is one place; a computer whose model is picked there: that computer.
      return choice.model ? `${PLACE.localPlace}${choice.deviceId}` : `${PLACE.local}${choice.deviceId}`
    case 'own':
      return ownValue(choice.engine, choice.deviceId)
  }
}

/** Whether the job's row offers the choice's place, enabled. */
export function jobTakes(job: AiJobView, places: JobPlacesView | null | undefined, choice: EverythingChoice): boolean {
  const value = placeValueOf(choice)
  return placeOptions(job, places).some((o) => o.value === value && !o.disabled)
}

export interface EverythingPlanItem {
  key: string
  label: string
  item: AiJobsBulkItem
  /** The chosen model isn't one this job can run: it gets Auto (or the agent's default) instead. */
  defaultInstead: boolean
}

export interface EverythingPlan {
  items: EverythingPlanItem[]
  /** The jobs that can't run there: left as they were, each with where it still runs. */
  skipped: Array<{ key: string; label: string; stays: string }>
}

/** Where a job runs now, for "stays on …": "our models (Claude Sonnet 5.5)", "qwen3:32b on Maple Mac", "your Claude Code on Maple Mac". Pure. */
export function staysOn(job: AiJobView): string {
  const s = job.setting
  if (s?.engine === 'local') {
    const c = job.localComputer
    return `${s.model ?? c?.modelLabel ?? 'a local model'} on ${c?.name || 'your computer'}`
  }
  if (s && isOwnAgentValue(s.engine)) {
    const label = job.ownAgent?.agentLabel ?? OWN_AGENTS.find((a) => a.engine === s.engine)!.label
    return `your ${label} on ${job.ownAgent?.name || 'your computer'}`
  }
  return job.resolved.engine === 'ours' ? `our models (${job.resolved.modelLabel})` : whereItRuns(job.resolved)
}

/** The jobs nobody sets here ("All jobs" never moves them), by name. Pure. */
export function fixedJobNames(data: AiJobsResponse): string[] {
  return data.groups.flatMap((g) => g.jobs).filter((j) => j.locked).map((j) => j.label)
}

/** For each job, the setting it gets, or why it is left (it can't run there). Pure. */
export function planEverything(jobs: AiJobView[], places: JobPlacesView | null | undefined, choice: EverythingChoice): EverythingPlan {
  const items: EverythingPlanItem[] = []
  const skipped: EverythingPlan['skipped'] = []
  for (const job of jobs) {
    if (!jobTakes(job, places, choice)) {
      skipped.push({ key: job.key, label: job.label, stays: staysOn(job) })
      continue
    }
    const add = (item: AiJobsBulkItem, defaultInstead = false) => items.push({ key: job.key, label: job.label, item, defaultInstead })
    switch (choice.place) {
      case 'ours': {
        const takesModel = choice.model !== null && job.models.some((m) => m.id === choice.model && !m.lockedByPlan)
        if (takesModel) add({ key: job.key, setting: { engine: 'ours', model: choice.model, effort: null } })
        else add({ key: job.key, reset: 'engine' }, choice.model !== null)
        break
      }
      case 'chatgpt_plan':
        add({ key: job.key, setting: { engine: 'chatgpt_plan', model: null, effort: null } })
        break
      case 'local':
        add({ key: job.key, setting: { engine: 'local', model: choice.model, effort: null, deviceId: choice.deviceId } })
        break
      case 'own': {
        const offered = (job.ownAgentComputers ?? []).find((c) => c.engine === choice.engine && c.deviceId === choice.deviceId)?.models ?? []
        const takesModel = choice.model !== null && offered.some((m) => m.id === choice.model)
        add({ key: job.key, setting: { engine: choice.engine, model: takesModel ? choice.model : null, effort: null, deviceId: choice.deviceId } }, choice.model !== null && !takesModel)
        break
      }
    }
  }
  return { items, skipped }
}

/** What puts a job back as it was before: its engine part, and on a computer its rule too (a move off the computer clears the rule). Pure. */
export function undoItemFor(job: AiJobView): AiJobsBulkItem {
  const s = job.setting
  if (!s || (s.engine === 'ours' && s.model === null && s.effort === null)) return { key: job.key, reset: 'engine' }
  const onComputer = s.engine === 'local' || isOwnAgentValue(s.engine)
  return { key: job.key, setting: { engine: s.engine, model: s.model, effort: s.effort, ...(onComputer ? { deviceId: s.deviceId, ifUnavailable: s.ifUnavailable, waitMinutes: s.waitMinutes, waitThen: s.waitThen } : {}) } }
}

/** The one choice every job shares now, or null when they differ (or there are none). Pure. */
export function sharedChoice(jobs: AiJobView[]): EverythingChoice | null {
  let shared: EverythingChoice | null = null
  let sharedKey: string | null = null
  for (const job of jobs) {
    const s = job.setting
    const choice: EverythingChoice | null =
      !s || s.engine === 'ours'
        ? { place: 'ours', model: s?.model ?? null }
        : s.engine === 'chatgpt_plan'
          ? { place: 'chatgpt_plan' }
          : s.engine === 'local' && s.deviceId
            ? { place: 'local', deviceId: s.deviceId, model: s.model }
            : isOwnAgentValue(s.engine) && s.deviceId
              ? { place: 'own', engine: s.engine, deviceId: s.deviceId, model: s.model }
              : null
    if (!choice) return null
    const key = JSON.stringify(choice)
    if (sharedKey === null) {
      shared = choice
      sharedKey = key
    } else if (key !== sharedKey) return null
  }
  return shared
}

/** "Memory, Search and Drafts", or past three "Memory, Search, Drafts and 2 more". */
export function listNames(names: string[]): string {
  if (names.length <= 1) return names[0] ?? ''
  if (names.length <= 3) return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`
  return `${names.slice(0, 3).join(', ')} and ${names.length - 3} more`
}

export interface EverythingSummary {
  /** What now runs where, and how many stayed (`stayed` lists them). Null when nothing was saved or left. */
  done: string | null
  /** Every job that stayed, with where it still runs. */
  stayed: Array<{ label: string; stays: string }>
  /** The jobs whose save was refused, each with why; null when none was. */
  failed: string | null
}

/**
 * The line after applying. `target`: where they now run ("qwen3:32b on
 * Maple Mac"); `instead`: what a job that can't run the chosen model got
 * ("Auto"), and `modelLabel` that model. Pure.
 */
export function summarize({
  target,
  saved,
  skipped,
  failed,
  instead,
  modelLabel,
}: {
  target: string
  saved: Array<{ label: string; defaultInstead: boolean }>
  skipped: Array<{ label: string; stays: string }>
  failed: Array<{ label: string; message: string }>
  instead?: string
  modelLabel?: string
}): EverythingSummary {
  const parts: string[] = []
  const onTarget = saved.filter((s) => !s.defaultInstead).length
  const otherwise = saved.filter((s) => s.defaultInstead).map((s) => s.label)
  if (onTarget > 0) parts.push(`${onTarget} ${onTarget === 1 ? 'job now runs' : 'jobs now run'} on ${target}.`)
  if (otherwise.length > 0) {
    const one = otherwise.length === 1
    parts.push(`${otherwise.length} ${one ? 'uses' : 'use'} ${instead ?? 'Auto'} instead, as ${one ? 'it' : 'they'} can’t run ${modelLabel ?? 'that model'}: ${listNames(otherwise)}.`)
  }
  if (skipped.length > 0) {
    const one = skipped.length === 1
    parts.push(`${skipped.length} ${one ? 'stays as it was' : 'stay as they were'}, as ${one ? 'it' : 'they'} can’t run there.`)
  }
  const failedLine =
    failed.length === 0
      ? null
      : `${failed.length} couldn’t be saved and ${failed.length === 1 ? 'keeps its' : 'keep their'} setting: ${failed.map((f) => `${f.label} (${f.message.replace(/\.$/, '')})`).join('; ')}.`
  return { done: parts.length > 0 ? parts.join(' ') : null, stayed: skipped.map(({ label, stays }) => ({ label, stays })), failed: failedLine }
}
