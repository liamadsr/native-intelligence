/**
 * Words and numbers for Settings › Model providers (the route stays
 * /account/settings/models): the API's codes and kinds as the page says
 * them. Pure.
 */
import type { AiJobErrorCode } from '@/lib/ai/jobs/api-types'
import type { JobEngine, JobPayer, JobPlace } from '@/lib/ai/jobs/catalog'

export const AI_JOBS_URL = '/api/account/ai-jobs'
export const AI_JOBS_ACTIVITY_URL = '/api/account/ai-jobs/activity'
export const MODELS_SETTINGS_HREF = '/account/settings/models'
/** Connecting a paid account's ChatGPT plan (the same consent as "Continue with ChatGPT", in connect mode). */
export const CHATGPT_CONNECT_HREF = '/auth/chatgpt?connect=1'
/** The job whose model Preferences shows: the main agent, the person's own messages. */
export const MAIN_AGENT_JOB = 'main_messages'

/**
 * The page's tabs (`?tab=` names one): the main one (`jobs`: the providers
 * and the job list) and Activity. `engines` is the main tab too: the Engines
 * tab it named is now the providers block at its top, and the ChatGPT
 * connect still comes back to `?tab=engines`.
 */
export type ModelsTab = 'jobs' | 'engines' | 'activity'

export function isModelsTab(v: unknown): v is ModelsTab {
  return v === 'jobs' || v === 'engines' || v === 'activity'
}

/** The tab a `?tab=` value opens: Activity, else the main one. */
export function shownTab(tab: ModelsTab): 'jobs' | 'activity' {
  return tab === 'activity' ? 'activity' : 'jobs'
}

/** A refused save, in a few plain words. */
const SAVE_ERRORS: Record<AiJobErrorCode, string> = {
  PLAN_REQUIRED: 'That model needs a paid plan.',
  MODEL_NOT_ALLOWED: 'This job can’t run on that model.',
  EFFORT_NOT_ALLOWED: 'This job can’t run at that effort.',
  SETTINGS_UNAVAILABLE: 'This job can’t be changed yet, so it stays on Auto.',
  JOB_LOCKED: 'This job can’t be changed.',
  ENGINE_NOT_AVAILABLE: 'That isn’t available for this job yet.',
  ENGINE_UNAVAILABLE: 'That agent can be chosen for jobs once the database is updated.',
  DEVICE_REQUIRED: 'Choose a computer for this job first.',
  DEVICE_NOT_READY: 'That computer can’t run this job. Add a local model on it under Configured providers first.',
  NOT_FOUND: 'This job is gone. Reload the page.',
  BAD_REQUEST: 'Couldn’t save that setting.',
  AGENT_NOT_ALLOWED: 'That computer hasn’t said yes to background jobs for this agent. Add it under Configured providers first.',
}

export const SAVE_FAILED = 'Couldn’t save. The job keeps the setting it had.'

export function saveErrorMessage(code: unknown): string {
  return typeof code === 'string' && Object.hasOwn(SAVE_ERRORS, code) ? SAVE_ERRORS[code as AiJobErrorCode] : SAVE_FAILED
}

/**
 * A refused save's words from its body: the server's own sentence for an
 * agent the computer hasn't said yes to (it names the agent and the
 * computer), else the code's words.
 */
export function saveErrorFrom(body: { code?: unknown; error?: unknown } | null): string {
  if (body?.code === 'AGENT_NOT_ALLOWED' && typeof body.error === 'string' && body.error.trim()) return body.error
  return saveErrorMessage(body?.code)
}

/** A DELETE of one part of a job's setting: `engine` (back to Auto, the rule kept) or `rule` (back to the job's own rule). */
export function resetUrl(key: string, part: 'engine' | 'rule'): string {
  return `${AI_JOBS_URL}/${encodeURIComponent(key)}?part=${part}`
}

/** Our models' effort levels (THINKING_LEVELS): the Fast and Think tiers. */
const EFFORT_LABELS: Record<string, string> = { light: 'Fast', standard: 'Think', xhigh: 'Extra high' }

export function effortLabel(effort: string): string {
  return EFFORT_LABELS[effort] ?? effort.charAt(0).toUpperCase() + effort.slice(1)
}

const PLACE_LABELS: Record<JobPlace, string> = {
  server: 'Our server',
  sandbox: 'A cloud sandbox',
  device: 'Your computer',
}

export function placeLabel(place: JobPlace): string {
  return PLACE_LABELS[place]
}

/** The catalog's engine names (JOB_ENGINE_LABELS), kept here so the page doesn't load the catalog. */
const ENGINE_LABELS: Record<JobEngine, string> = {
  ours: 'Our models',
  chatgpt_plan: 'Your ChatGPT plan',
  claude_code: 'Claude Code',
  codex: 'Codex',
  copilot: 'GitHub Copilot',
  local: 'Local model',
}

export function engineLabel(engine: JobEngine): string {
  return ENGINE_LABELS[engine]
}

/**
 * Where a job's next run happens, in a few words (what a job's info button
 * says, agreeing with the providers above the list): the engine, and the
 * place when it isn't our server.
 */
/** Where a job runs, for "Runs on …": "our models", "your ChatGPT plan", "Claude Code · your computer". */
export function whereItRuns(resolved: { engine: JobEngine; place: JobPlace }): string {
  // Mid-sentence: "Our models" / "Your ChatGPT plan" lose their capital; a product name keeps it.
  const engine = engineLabel(resolved.engine).replace(/^(Our|Your) /, (w) => w.toLowerCase())
  return resolved.place === 'server' ? engine : `${engine} · ${placeLabel(resolved.place)}`
}

/**
 * Who paid, said only where it is news: a run billed as usual (credits, or a
 * key of ours) says nothing; one on the person's ChatGPT plan, their own
 * subscription (their own agent) or their computer says so.
 */
const PAYER_LABELS: Record<JobPayer, string | null> = {
  credits: null,
  own_key: null,
  chatgpt_plan: 'Your ChatGPT plan',
  own_agent: 'Your own subscription',
  local: 'Your computer',
}

export function payerLabel(payer: JobPayer): string | null {
  return PAYER_LABELS[payer]
}

/** Dollars: two places, and "under $0.01" for a cost too small to show. */
export function formatUsd(usd: number): string {
  if (usd > 0 && usd < 0.01) return 'under $0.01'
  return `$${usd.toFixed(2)}`
}

/** "just now", "5 min ago", "3 h ago", "2 days ago", then a date. */
export function timeAgo(iso: string, now: number = Date.now()): string {
  const at = Date.parse(iso)
  if (Number.isNaN(at)) return ''
  const minutes = Math.round((now - at) / 60_000)
  if (minutes < 1) return 'just now'
  if (minutes < 60) return `${minutes} min ago`
  const hours = Math.round(minutes / 60)
  if (hours < 24) return `${hours} h ago`
  const days = Math.round(hours / 24)
  if (days < 7) return days === 1 ? 'yesterday' : `${days} days ago`
  return new Date(at).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
}

/** A wait, in words: "15 minutes", "1 hour", "6 hours", "1 day" (offline.ts waitWords, kept here so the page doesn't load the catalog). */
export function waitLabel(minutes: number): string {
  if (minutes % 1440 === 0) return minutes === 1440 ? '1 day' : `${minutes / 1440} days`
  if (minutes % 60 === 0) return minutes === 60 ? '1 hour' : `${minutes / 60} hours`
  return minutes === 1 ? '1 minute' : `${minutes} minutes`
}

/** A rule for when a computer isn't available, as a sentence's end. `offer`: falling back only offers the cloud (coding). */
export function ruleSummary(rule: { ifUnavailable: 'wait' | 'fallback' | 'skip'; waitMinutes: number | null; waitThen: 'fallback' | 'skip' | null }, offer: boolean): string {
  const ours = offer ? 'offer our models' : 'use our models'
  if (rule.ifUnavailable === 'wait' && rule.waitMinutes) {
    return `wait up to ${waitLabel(rule.waitMinutes)}, then ${rule.waitThen === 'fallback' ? ours : 'skip this run'}.`
  }
  return rule.ifUnavailable === 'fallback' ? `${ours} now.` : 'skip this run.'
}

/**
 * What a run fell back from, for its mark ("Fell back from …"). Our own
 * models never fall back to themselves: a fall back from them is a job meant
 * for the person's computer (run there through our models) that ran in the
 * cloud instead.
 */
export function fellBackLabel(engine: JobEngine): string {
  return engine === 'ours' ? 'your computer' : engineLabel(engine)
}

/** "until 3:40 PM" or "until tomorrow 9:00 AM" style: the time a wait ends. */
export function untilLabel(iso: string, now: number = Date.now()): string {
  const at = Date.parse(iso)
  if (Number.isNaN(at)) return ''
  const d = new Date(at)
  const time = d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })
  const today = new Date(now)
  if (d.toDateString() === today.toDateString()) return time
  const tomorrow = new Date(now + 86_400_000)
  if (d.toDateString() === tomorrow.toDateString()) return `tomorrow ${time}`
  return `${d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })} ${time}`
}
