/**
 * What happens to a job bound to one of the person's computers when that
 * computer isn't available (docs/plans/models-and-jobs.md §4, phase 3): the
 * ONE decision every caller asks, so a job waits, falls back or is skipped by
 * the same rule wherever it starts.
 *
 * Unavailable is one of:
 *   offline      the computer hasn't checked in for ONLINE_WINDOW_MS;
 *   full         it already holds as many jobs as it takes (MAC_FULL);
 *   folder_busy  another job works in that folder (FOLDER_BUSY).
 *
 * The outcomes:
 *   wait      wait up to `waitMinutes` for the computer, then `then` (fall
 *             back or skip). A waiting job is an Inngest step woken by the
 *             computer's `device/online` event (./waits.ts); nothing polls.
 *   fallback  run it on our models now, with the job's default. Where that
 *             moves the work somewhere the person must agree to first
 *             (catalog `fallbackNeedsYes`: coding goes to a cloud sandbox),
 *             `needsYes` is set: the caller offers it, never runs it.
 *   skip      this run doesn't happen; the caller says so.
 *
 * Only `offline` can be waited on: a full computer or a busy folder sends no
 * event when it frees up, so a `wait` rule applies its `then` at once there.
 *
 * Nothing saved: the job's own default for where the work came from
 * (catalog `originRules`, then `rule`, then its urgency). For coding that is
 * today's three rules, unchanged: a person's start waits 6 hours then
 * expires, an action's Start is refused, a loop's step is skipped; a full
 * computer or a busy folder refuses or skips each of them.
 *
 * Pure: the saved rule is read by the caller (readComputerJobRule).
 */
import { defaultJobRule, jobDefinition, type JobDefinition, type JobKey, type JobRule, type JobWaitThen } from './catalog'

/** Who started the work: a person (chat or Code tab), an action's Start, or a loop's step. */
export type JobOrigin = 'person' | 'action' | 'loop'

/** Why the computer can't take the job now. */
export type UnavailableReason = 'offline' | 'full' | 'folder_busy'

export type UnavailableDecision =
  | { kind: 'wait'; waitMinutes: number; then: JobWaitThen; needsYes: boolean; source: RuleSource }
  | { kind: 'fallback'; needsYes: boolean; source: RuleSource }
  | { kind: 'skip'; source: RuleSource }

/** 'setting': the person's saved rule decided; 'default': the job's own. */
export type RuleSource = 'setting' | 'default'

/** The job's rule for work from `origin` when nothing is saved. Pure. */
export function originDefaultRule(job: JobDefinition, origin: JobOrigin): JobRule {
  if (origin !== 'person') {
    const own = job.originRules?.[origin]
    if (own) return { ...own }
  }
  return defaultJobRule(job)
}

/** The rule that applies: the saved one (a complete one only), else the job's default for the origin. Pure. */
export function effectiveJobRule(job: JobDefinition, origin: JobOrigin, saved: JobRule | null): { rule: JobRule; source: RuleSource } {
  if (saved && isCompleteRule(saved)) return { rule: { ...saved }, source: 'setting' }
  return { rule: originDefaultRule(job, origin), source: 'default' }
}

function isCompleteRule(r: JobRule): boolean {
  if (r.ifUnavailable === 'wait') return typeof r.waitMinutes === 'number' && r.waitMinutes > 0 && (r.waitThen === 'fallback' || r.waitThen === 'skip')
  return r.ifUnavailable === 'fallback' || r.ifUnavailable === 'skip'
}

export interface DecideUnavailableInput {
  job: JobKey | JobDefinition
  origin: JobOrigin
  reason: UnavailableReason
  /** The person's saved rule for the job, or null (readComputerJobRule). */
  saved: JobRule | null
}

/** The decision (see the file header). Pure. */
export function decideUnavailable(input: DecideUnavailableInput): UnavailableDecision {
  const job = typeof input.job === 'string' ? jobDefinition(input.job) : input.job
  const { rule, source } = effectiveJobRule(job, input.origin, input.saved)
  const needsYes = job.fallbackNeedsYes === true
  // A full computer or a busy folder is never waited on by default: today's refusal.
  if (input.reason !== 'offline' && source === 'default') return { kind: 'skip', source }
  if (rule.ifUnavailable === 'skip') return { kind: 'skip', source }
  if (rule.ifUnavailable === 'fallback') return { kind: 'fallback', needsYes, source }
  const then: JobWaitThen = rule.waitThen ?? 'skip'
  if (input.reason !== 'offline') return then === 'fallback' ? { kind: 'fallback', needsYes, source } : { kind: 'skip', source }
  return { kind: 'wait', waitMinutes: rule.waitMinutes ?? 0, then, needsYes, source }
}

// ── Words ───────────────────────────────────────────────────────────────────

/** A wait in plain words: "15 minutes", "1 hour", "6 hours", "1 day". Pure. */
export function waitWords(minutes: number): string {
  if (minutes % 1440 === 0) return minutes === 1440 ? '1 day' : `${minutes / 1440} days`
  if (minutes % 60 === 0) return minutes === 60 ? '1 hour' : `${minutes / 60} hours`
  return minutes === 1 ? '1 minute' : `${minutes} minutes`
}

/**
 * A rule in plain words, for the page: what happens when the computer isn't
 * available. `needsYes`: falling back is only offered (coding). Pure.
 */
export function ruleWords(rule: JobRule, needsYes = false): string {
  const fallback = needsYes ? 'offer to run it in the cloud instead' : 'use our models'
  if (rule.ifUnavailable === 'skip') return 'Skip this run.'
  if (rule.ifUnavailable === 'fallback') return needsYes ? 'Offer to run it in the cloud instead, right away.' : 'Use our models right away.'
  const wait = `Wait up to ${waitWords(rule.waitMinutes ?? 0)} for it`
  return rule.waitThen === 'fallback' ? `${wait}, then ${fallback}.` : `${wait}, then skip this run.`
}

/** The job's default in plain words, per origin where they differ (the page's description). Pure. */
export function defaultRuleWords(job: JobDefinition): string {
  const person = ruleWords(defaultJobRule(job), job.fallbackNeedsYes === true)
  const action = job.originRules?.action ? ruleWords(job.originRules.action, job.fallbackNeedsYes === true) : null
  const loop = job.originRules?.loop ? ruleWords(job.originRules.loop, job.fallbackNeedsYes === true) : null
  if (!action && !loop) return person
  const parts = [`When you start it: ${lower(person)}`]
  if (action && action === loop) parts.push(`From an action or a loop: ${lower(action)}`)
  else {
    if (action) parts.push(`From an action: ${lower(action)}`)
    if (loop) parts.push(`From a loop: ${lower(loop)}`)
  }
  return parts.join(' ')
}

const lower = (s: string) => s.charAt(0).toLowerCase() + s.slice(1)
