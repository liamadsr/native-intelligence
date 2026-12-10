/**
 * The shape of /api/account/ai-jobs (GET, PUT [key], DELETE [key]): the
 * contract the Models settings page builds against. Client-safe: types only.
 */
import type { LocalJobModel } from '@/lib/local-agent/local-models-view'
import type {
  JobAutoRule,
  JobEffort,
  JobEngine,
  JobGroup,
  JobIfUnavailable,
  JobKey,
  JobOwner,
  JobPlace,
  JobRule,
  JobUrgency,
  JobWaitThen,
  OwnAgentJobEngine,
} from './catalog'
import type { ResolvedJob } from './resolve'
import type { JobUsagePlan } from './store'

/** GET /api/account/ai-jobs */
export interface AiJobsResponse {
  /** What the person's plan lets a setting do; null when the plan check failed (every model offered, each run still applies the plan). */
  plan: JobUsagePlan | null
  /** Whether a premium pick runs now (a paid plan, and the Strong kill switch off). */
  premiumAllowed: boolean
  /** On a free account: the ChatGPT plan's main model, which its conversations run on; null otherwise. */
  chatgptPlanModel: { id: string; label: string } | null
  /** The engines a person may choose in this phase. */
  enabledEngines: JobEngine[]
  /** False before migration 729 is applied: nothing but the main agent's model can be saved. */
  settingsAvailable: boolean
  /**
   * Spend in the window that no job can be named for: the main chat's and
   * work runs' usage from before costs were split by job (no job_key, an
   * ambiguous feature). Null when there is none, or the cost was not read.
   */
  earlierCost30d: { costUsd: number; calls: number; since: string } | null
  /**
   * The person's computers a job can be set to think on (models-and-jobs
   * phase 4): an app that answers model calls, a model picked there. Empty
   * when there is none (the Jobs tab then offers no computer), or before
   * migration 733.
   */
  localComputers: LocalComputerView[]
  /**
   * The person's computers whose own coding agent may run background jobs
   * (models-and-jobs phase 5): an app that says `backgroundJobs`, the agent
   * offered there and the computer's own yes for background jobs given.
   * Empty when there is none (the Jobs tab then offers no own agent), or
   * before migration 734.
   */
  ownAgentComputers: OwnAgentComputerView[]
  /**
   * Every place a job could run besides our models, ready or not, so the
   * Jobs tab can offer each one and start its setup from the picker: the
   * person's ChatGPT plan, and per computer its local model and its Claude
   * Code. Built from the reads this answer already makes (places.ts).
   */
  places: JobPlacesView
  groups: AiJobGroupView[]
}

/** Every place besides our models, ready or not (the Jobs tab's picker). */
export interface JobPlacesView {
  /**
   * The person's ChatGPT plan: `connected` (a job it is wired for can be set
   * to it), `can_connect` (a paid account, not connected: the connect link),
   * `needs_paid_plan` (choosing it per job needs a paid plan),
   * `already_on_plan` (a free ChatGPT account: everything runs on it).
   */
  chatgpt: 'connected' | 'can_connect' | 'needs_paid_plan' | 'already_on_plan'
  /** The person's computers with the desktop app, set up or not. Empty: none. */
  computers: ComputerPlaceView[]
}

/** One computer, as a place a job could run. */
export interface ComputerPlaceView {
  deviceId: string
  name: string
  online: boolean
  platform: 'mac' | 'windows' | 'other'
  localModel: LocalModelPlace
  claudeCode: OwnAgentPlace
  codex: OwnAgentPlace
  copilot: OwnAgentPlace
}

/** One model a computer's model server has, which the page can ask it to use. */
export interface LocalModelFound {
  /** The server's id as the ask takes it (`ollama`, `lmstudio`, or an added server's address). */
  server: string
  /** "Ollama", "LM Studio". */
  serverName: string
  models: string[]
}

/**
 * A computer's local model for a job:
 *   - `ready`: a model is picked there, on a server on the computer itself,
 *     and its app answers model calls. `contextWindow` is the model's window
 *     in tokens when the computer reports one (no app reports one yet: null).
 *   - `needs_model`: the app can be asked, and models were found on a server
 *     on the computer itself; the page offers them (`found`). The ask is the
 *     Engines tab's (POST /api/account/local-models { deviceId, server, model }).
 *   - `models` ("Local models found for you, one per job": an app with
 *     `localModelPerJob`): every model the computer offers jobs, each its
 *     own option, on a server on the computer itself (running, or installed
 *     and started for a call). One whose server has the person's yes is
 *     picked at once; one whose server doesn't starts the computer's confirm
 *     (POST /api/account/local-models { deviceId, serverForJobs: { server,
 *     jobs: true } }) and is saved on its yes. `chosen`: the model picked on
 *     the computer itself for its own agent (null: none), which a job saved
 *     before keeps running.
 *   - `unavailable`: one sentence why (Windows, an app too old, no model
 *     server found, offline).
 */
export type LocalModelPlace =
  | { state: 'ready'; modelLabel: string; contextWindow: number | null }
  | { state: 'needs_model'; found: LocalModelFound[] }
  | { state: 'models'; models: LocalJobModel[]; chosen: string | null }
  | { state: 'unavailable'; reason: string }

/**
 * A computer's own coding agent (Claude Code, Codex or GitHub Copilot) for a job:
 *   - `on`: the computer's yes for it is given; jobs can be set to it.
 *   - `off`: not yet; `canAsk` when the page may ask the computer now
 *     (online; POST /api/account/local-models { deviceId, backgroundAgent:
 *     { worker: 'claude-code' | 'codex' | 'copilot', allow: true } }), else `reason`
 *     says why not.
 *   - `unavailable`: one sentence why (not installed, an app too old, for
 *     Codex an app older than 0.2.123, for GitHub Copilot older than
 *     0.2.126, Windows).
 * `models` and `efforts` are what it offers (its default is offered apart).
 */
export type OwnAgentPlace =
  | { state: 'on'; models: Array<{ id: string; label: string }>; efforts: string[] }
  | { state: 'off'; canAsk: boolean; reason: string | null; models: Array<{ id: string; label: string }>; efforts: string[] }
  | { state: 'unavailable'; reason: string }

/** The agents a background job may be handed to (phase 5), each started restricted by the computer's app. */
export type OwnAgentEngine = OwnAgentJobEngine

/** One computer's own coding agent, for background jobs: "Your Claude Code on <name>", "Your Codex on <name>", "Your GitHub Copilot on <name>". */
export interface OwnAgentComputerView {
  deviceId: string
  name: string
  engine: OwnAgentEngine
  /** "Claude Code", "Codex", "GitHub Copilot". */
  agentLabel: string
  online: boolean
  /** The agent's own models, from the computer's offer (its registry), the CLI's default first as null is offered separately. */
  models: Array<{ id: string; label: string }>
  /** The agent's own effort levels; empty when it has none. */
  efforts: string[]
}

/** The agent a job is set to (engine claude_code / codex / copilot): what the row shows. */
export interface OwnAgentChoiceView {
  deviceId: string
  /** Empty when that computer is gone (the row says so). */
  name: string
  engine: OwnAgentEngine
  agentLabel: string
  /** The agent's model id, or null: the agent's own default. */
  model: string | null
  modelLabel: string | null
  effort: string | null
  online: boolean
  /**
   * Null when it can run; otherwise why the next run won't use it (the
   * computer's yes for background jobs was taken back, the agent is no
   * longer offered there, the app is too old). The rule then applies.
   */
  problem: string | null
}

/** A computer a job can think on: "A local model on <name>", running <modelLabel>. */
export interface LocalComputerView {
  deviceId: string
  name: string
  /**
   * The model a job runs there: on `localComputers`, the model picked on the
   * computer itself (empty when none is); on a job's `localComputer`, the
   * job's own model when it names one. A label: the computer runs it.
   */
  modelLabel: string
  online: boolean
  /** Its app runs a model named per job ("Local models found for you, one per job"). */
  perJob?: boolean
  /** Every model it offers jobs (perJob only), allowed or not, one per name. */
  models?: LocalJobModel[]
  /** On a job's `localComputer`: why the job's own model can't run there now, in one sentence; null when it can. */
  problem?: string | null
}

/** One group of rows, in catalog order. */
export interface AiJobGroupView {
  key: JobGroup
  label: string
  jobs: AiJobView[]
  /** Work on a service of its own, shown in the Fixed group, never set. Empty in the other groups. */
  services: FixedServiceView[]
}

/** One job's row. PUT and DELETE answer with this for the job they changed. */
export interface AiJobView {
  key: JobKey
  label: string
  description: string
  group: JobGroup
  owner: JobOwner
  urgency: JobUrgency
  /** True when no person's setting applies: a workspace's job, or a locked row. */
  locked: boolean
  lockedReason: string | null
  /** When Auto is a rule rather than one model. */
  autoRule: JobAutoRule | null
  /** What Auto does, when it is more than one model. */
  autoNote: string | null
  /** Auto: the job's catalog default (today's model). */
  default: JobDefaultView
  /** The person's saved setting, or null (Auto). */
  setting: JobSettingView | null
  /**
   * True when the account is on the ChatGPT plan and this job runs on a plan
   * model (catalog `chatgptPlan`): the plan's fixed model, whatever is saved.
   * `resolved` then names the plan model (`resolved.modelLabel` its label).
   */
  onChatgptPlan: boolean
  /** On a free account (their own ChatGPT plan), why this job does not run there at all; null otherwise. */
  chatgptPlanUnavailable: string | null
  /** For a job whose Strong pick counts toward the daily Strong limit: one sentence the row shows with one picked. */
  dailyCapNote: string | null
  /** What the next run uses. */
  resolved: ResolvedJobView
  /** A setting applies and differs from Auto: the row shows Reset. */
  changed: boolean
  /** The models it may run on, the default first. */
  models: JobModelOption[]
  /** Every engine the job will take, each saying whether it can be chosen now. */
  engines: JobEngineOption[]
  /**
   * On a job a person can set: the places it can't take at all (not in its
   * list, or never for this job), one line each with the reason ("Claude
   * Code can't run this job."). Empty on a locked row.
   */
  otherEngines: JobEngineOption[]
  /** The effort levels a person may pick on some model; empty when effort changes nothing for this job. Per model: `models[].efforts`. */
  efforts: JobEffort[]
  /** Spend over the last 30 days; null when it spent nothing in the window, or the cost could not be read. */
  cost30d: JobCost30d | null
  /**
   * What happens when the job's computer isn't available (offline.ts), shown
   * only while the job runs on a computer; null otherwise (nothing to show).
   */
  unavailableRule: JobUnavailableRuleView | null
  /**
   * The computers this job can be set to (localComputers), on a job that can
   * run on a local model; empty otherwise. The row offers "A local model on
   * <name>" for each.
   */
  localComputers: LocalComputerView[]
  /**
   * The computer the job is set to think on, when its engine is `local`:
   * its name and the model picked there. Null otherwise, or when that
   * computer can't take it now (removed, no model picked: `name` is then
   * empty and the row says so).
   */
  localComputer: LocalComputerView | null
  /**
   * The computers whose own agent this job can be handed to (phase 5), on a
   * job that can run there (the Dreamer, helpers); empty otherwise. The
   * picker offers "Your Claude Code on <name>" (or Codex) for each.
   */
  ownAgentComputers: OwnAgentComputerView[]
  /** The agent the job is set to, when its engine is claude_code / codex / copilot; null otherwise. */
  ownAgent: OwnAgentChoiceView | null
  /**
   * What a reset can clear, so the row never shows two buttons for one
   * thing: `engine` (the engine / model / effort / computer go back to Auto,
   * the rule kept), `rule` (only the rule for when the computer isn't
   * available goes back to the job's own). Both false: nothing to reset.
   * DELETE /api/account/ai-jobs/[key]?part=engine|rule (no part: everything).
   */
  resets: { engine: boolean; rule: boolean }
}

/** A job's rule for when its computer isn't available. */
export interface JobUnavailableRuleView {
  /** The rule the next run uses. */
  current: JobRule
  /** 'setting': the person saved it; 'default': the job's own. */
  source: 'setting' | 'default'
  /** The job's own rule (a person's start), preselected when nothing is saved. */
  default: JobRule
  /** The job's own rule in plain words (per origin where they differ). */
  defaultWords: string
  /** The waits it offers, in minutes. */
  waitChoices: number[]
  /** Falling back only offers the work elsewhere (coding: a cloud run, on the person's yes). */
  fallbackNeedsYes: boolean
  /** The person may change it (a person's job; saving needs migration 729 like any setting). */
  editable: boolean
}

export interface JobDefaultView {
  engine: JobEngine
  model: string
  modelLabel: string
  effort: JobEffort | null
  place: JobPlace
}

export interface JobSettingView {
  engine: JobEngine
  /** Null: the engine's default. */
  model: string | null
  modelLabel: string | null
  effort: string | null
  deviceId: string | null
  ifUnavailable: JobIfUnavailable | null
  waitMinutes: number | null
  waitThen: JobWaitThen | null
  updatedAt: string | null
  /** Where it was read from: the job's row, or (before migration 729, main agent only) the account. */
  stored: 'table' | 'account'
}

export interface ResolvedJobView extends ResolvedJob {
  modelLabel: string
}

export interface JobModelOption {
  id: string
  label: string
  description: string
  /** Needs a paid plan (and the Strong kill switch off) when picked. */
  premium: boolean
  /** Premium on an unpaid plan: shown, not selectable. */
  lockedByPlan: boolean
  /** What Auto runs. */
  isDefault: boolean
  /** The efforts this job can run on this model (a subset of the job's `efforts`). */
  efforts: JobEffort[]
}

export interface JobEngineOption {
  id: JobEngine
  label: string
  /** Can be chosen for this job now (a place of it is ready). */
  selectable: boolean
  /** Why not, when not. */
  reason: string | null
  /**
   * The job takes this engine at all now (its catalog list, wired): a place
   * of it that isn't set up yet can be set up from the picker. False when the
   * job can't run on it whatever is set up. Absent: as `selectable`.
   */
  jobTakes?: boolean
}

/** A job's spend over the last 30 days (the usage ledger's, package C). */
export interface JobCost30d {
  /** Total in USD, what the person was billed (zero for runs on their own plan, agent or computer). */
  costUsd: number
  /** Model calls counted. */
  calls: number
  /** The same, per model id. */
  byModel: Array<{ model: string; modelLabel: string; costUsd: number; calls: number }>
  /** Start of the window, ISO. */
  since: string
}

export interface FixedServiceView {
  key: string
  label: string
  description: string
  runsOn: string
  lockedReason: string
}

/** PUT /api/account/ai-jobs/[key] body. Absent fields are null (Auto for that part). */
export interface AiJobSettingBody {
  /** Default 'ours'. Phase 1 takes only 'ours'. */
  engine?: JobEngine
  /** A model id from the job's `models`, or null for the engine's default. */
  model?: string | null
  /** One of the job's `efforts`, or null. */
  effort?: string | null
  /** Required with a computer engine (local, claude_code, codex, copilot): one of the person's computers that can take it. */
  deviceId?: string | null
  /**
   * With a computer engine, or alone (engine 'ours', no model, effort or
   * computer) on a job that runs on a computer: what happens when that
   * computer isn't available. A wait is one of the job's `waitChoices` then.
   */
  ifUnavailable?: JobIfUnavailable | null
  waitMinutes?: number | null
  waitThen?: JobWaitThen | null
}

/** PUT and DELETE answer with the job's row as GET shows it. */
export interface AiJobMutationResponse {
  job: AiJobView
}

/** The `code` of a refused PUT (the body is the shared `{ error, code, details? }`). */
export type AiJobErrorCode =
  | 'BAD_REQUEST'
  | 'NOT_FOUND'
  | 'JOB_LOCKED'
  | 'ENGINE_NOT_AVAILABLE'
  /** The database's lists don't take the engine yet (GitHub Copilot before migration 737). */
  | 'ENGINE_UNAVAILABLE'
  | 'DEVICE_REQUIRED'
  | 'DEVICE_NOT_READY'
  | 'MODEL_NOT_ALLOWED'
  | 'EFFORT_NOT_ALLOWED'
  | 'PLAN_REQUIRED'
  | 'SETTINGS_UNAVAILABLE'
  /** claude_code / codex / copilot on a computer without that agent's yes for background jobs (ask on the computer first). */
  | 'AGENT_NOT_ALLOWED'

/**
 * PUT /api/account/ai-jobs/bulk body: many jobs at once ("Everything" on the
 * Models page). Each item is one job's PUT body (`setting`), or a reset of
 * its engine part (`reset: 'engine'`, as DELETE ?part=engine). One item per
 * job; each is checked and saved exactly as the single save does it.
 */
export interface AiJobsBulkBody {
  items: AiJobsBulkItem[]
}

export type AiJobsBulkItem = { key: string; setting: AiJobSettingBody } | { key: string; reset: 'engine' }

/** One job's outcome: its row as GET shows it, or why it wasn't saved (the job keeps what it had). */
export type AiJobsBulkResult =
  | { key: string; ok: true; job: AiJobView }
  | { key: string; ok: false; error: string; code: string }

/** PUT /api/account/ai-jobs/bulk answer: one result per item, in order. Some may fail while others save. */
export interface AiJobsBulkResponse {
  results: AiJobsBulkResult[]
}
