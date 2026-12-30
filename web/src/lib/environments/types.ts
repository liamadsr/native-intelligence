/**
 * Environments (docs/plans/environments.md §3, migration 420): where an
 * agent's work runs. Two kinds:
 *
 *   mac    one of the person's Macs: exactly one environment per Mac, named
 *          after it. Its folders are the Mac's live grants (device_folder),
 *          each with the grant's mode ceiling and two settings the web may
 *          change, a base branch (E3) and a linked repo.
 *   cloud  a workspace's settings for a fresh Vercel Sandbox per run: a
 *          network level, env vars and a setup script. No repos: the repo
 *          comes from the work. Shared with the workspace, or only its
 *          creator's.
 *
 * Client-safe: the types, limits and validators the routes, the server
 * library and the SQL CHECKs share (the patterns are pinned against
 * migration 420 by its test). Nothing here carries a folder's path: a
 * model may see these shapes, and a path never reaches one.
 */

export type EnvironmentKind = 'mac' | 'cloud'
export type NetworkAccess = 'trusted' | 'restricted' | 'isolated'
export type FolderMode = 'read' | 'edit'

export const NETWORK_ACCESS: readonly NetworkAccess[] = ['trusted', 'restricted', 'isolated']
/** A new cloud environment starts restricted (GitHub + the npm registry): open egress is a choice. */
export const NEW_CLOUD_NETWORK_ACCESS: NetworkAccess = 'restricted'
/** What a run with no environment gets, and what the backfill's "Default cloud" keeps. */
export const NO_ENVIRONMENT_NETWORK_ACCESS: NetworkAccess = 'trusted'

/** migration 420's check: char_length(name) between 1 and 80. */
export const ENVIRONMENT_NAME_MAX = 80
/** A Mac environment's name when the Mac sent none (migration 420's backfill says the same). */
export const MAC_ENVIRONMENT_FALLBACK_NAME = 'My Mac'
/** The backfill's per-workspace default (trusted). */
export const DEFAULT_CLOUD_NAME = 'Default cloud'
/** A cloud environment's env vars and setup script, at most this many bytes each (migration 420's checks). */
export const ENV_TEXT_MAX_BYTES = 65_536

/** A base branch for edit jobs: a local branch name (migration 420's check; Rust checks it again in E3). */
export const BASE_BRANCH_RE = /^[A-Za-z0-9][A-Za-z0-9._/-]{0,99}$/
/** …and none of these: HEAD itself, a `refs/` name, `..`, `//`, `@{`, a `.lock` or `/` or `.` ending (Rust refuses the same). */
export const BASE_BRANCH_FORBIDDEN_RE = /(^HEAD$|^refs\/|[.][.]|\/\/|@[{]|[.]lock$|\/$|[.]$)/
/** owner/repo, as GitHub allows them (migration 420's check). */
export const REPO_FULL_NAME_RE = /^[A-Za-z0-9-]{1,39}\/[A-Za-z0-9._-]{1,100}$/

/**
 * Who does a Mac's work (migration 658, environment.worker): a coding agent's
 * id from the Mac app's registry (a lowercase letter, then up to 31 lowercase
 * letters, digits or `-`, the Mac's own rule), or null for Native
 * Intelligence's own agent. The server checks only this shape; the Mac
 * refuses an id it doesn't offer, with its own sentence.
 */
export const WORKER_ID_RE = /^[a-z][a-z0-9-]{0,31}$/

/** What the selector calls our own agent. */
export const NATIVE_WORKER_LABEL = 'Native Intelligence'

/** How a coding agent comes to be offered on a Mac. */
export const WORKER_SWITCH_HINT = 'Install it and sign in on the Mac; an up-to-date Native Intelligence app there finds it by itself.'

/**
 * A model or an effort a coding agent may be started on, as the Mac names it
 * (migration 721's CHECK holds the same shape): letters, digits and `.`, `-`,
 * `_`, `:`, `/`, 1 to 100 characters.
 */
export const MODEL_CHOICE_RE = /^[A-Za-z0-9._:/-]{1,100}$/

export function isModelChoice(v: unknown): v is string {
  return typeof v === 'string' && MODEL_CHOICE_RE.test(v)
}

/** A model a coding agent may be started on: its id as the CLI takes it, its name, and the efforts it takes. */
export interface WorkerModelOffer {
  id: string
  label: string
  efforts: string[]
}

/** A coding agent a Mac offers right now (`local_agent_status`'s `workers`): its id and its name. */
export interface MacWorkerOffer {
  id: string
  label: string
  /**
   * The Mac's app starts this agent on a chosen model and effort (desktop
   * builds after 0.2.111). Absent: an app that can't, so the composer offers
   * no choice and the start route refuses one (never a choice silently
   * ignored).
   */
  takesModel?: true
  /** With takesModel: the models it may be started on (none: its default model only). */
  models?: WorkerModelOffer[]
  /** With takesModel: the efforts it takes on its default model (none: its default effort only). */
  efforts?: string[]
}

/**
 * The person's own coding agents we know of, one row each (the one source of
 * truth for the web): the id the Mac's app reports and the job settings
 * store (`worker`), the name people read, the first desktop version that
 * knows the agent at all (null: every app that offers agents), and the first
 * that starts it restricted (our tools only, no shell, no files) for a
 * background job (null: every app that says `backgroundJobs`). Older apps
 * refuse such a job themselves too.
 */
export interface CodingAgentSpec {
  id: string
  label: string
  minAppVersion: readonly number[] | null
  minBackgroundVersion: readonly number[] | null
}

export const CODING_AGENTS: readonly CodingAgentSpec[] = [
  { id: 'claude-code', label: 'Claude Code', minAppVersion: null, minBackgroundVersion: null },
  { id: 'codex', label: 'Codex', minAppVersion: null, minBackgroundVersion: [0, 2, 123] },
  { id: 'copilot', label: 'GitHub Copilot', minAppVersion: [0, 2, 126], minBackgroundVersion: [0, 2, 127] },
]

/** A known coding agent's row, or null for any other id. Pure. */
export function codingAgentSpec(id: string | null | undefined): CodingAgentSpec | null {
  return CODING_AGENTS.find((a) => a.id === id) ?? null
}

/**
 * The coding agents the Mac app's registry knows (desktop's local_agent
 * workers registry): what a Mac may offer once the person has it there. The
 * Code tab lists one a Mac doesn't offer under "Needs connection".
 */
export const KNOWN_CODING_AGENTS: readonly MacWorkerOffer[] = CODING_AGENTS.map((a) => ({ id: a.id, label: a.label }))

/**
 * The first desktop version that offers every coding agent it finds installed,
 * with no tick in its menu (the owner's decision, 2026-12-09). Before it, an
 * agent had to be switched on in the menu bar, and (before 0.2.121) none was
 * offered while the computer's own agent was on a local model.
 */
const OFFERS_INSTALLED_CODING_AGENTS = [0, 2, 122]

/** Whether `appVersion` ("0.2.122") is at least `min`. Unknown version: no. */
export function appVersionAtLeast(appVersion: string | null | undefined, min: readonly number[]): boolean {
  const m = /^(\d+)\.(\d+)\.(\d+)/.exec(appVersion ?? '')
  if (!m) return false
  for (let i = 0; i < 3; i++) {
    const d = Number(m[i + 1]) - min[i]
    if (d !== 0) return d > 0
  }
  return true
}

/** This computer's app offers whatever coding agent is installed there (so one it doesn't offer isn't installed). Unknown version: no. */
export function offersInstalledCodingAgents(appVersion: string | null | undefined): boolean {
  return appVersionAtLeast(appVersion, OFFERS_INSTALLED_CODING_AGENTS)
}

/** This computer's app knows `worker` at all (GitHub Copilot: 0.2.126 on). Any other id: yes. Unknown version: no for an agent with a floor. */
export function knowsCodingAgent(worker: string, appVersion: string | null | undefined): boolean {
  const min = codingAgentSpec(worker)?.minAppVersion
  return !min || appVersionAtLeast(appVersion, min)
}

/** This computer's app starts `worker` restricted, so it can run background jobs on it (Codex 0.2.123 on, GitHub Copilot 0.2.127 on). Unknown version: no for an agent with a floor. */
export function runsBackgroundJobsOn(worker: string, appVersion: string | null | undefined): boolean {
  const min = codingAgentSpec(worker)?.minBackgroundVersion
  return !min || appVersionAtLeast(appVersion, min)
}

/** This computer's app starts Codex restricted, so it can run background jobs on it. Unknown version: no. */
export function runsCodexBackgroundJobs(appVersion: string | null | undefined): boolean {
  return runsBackgroundJobsOn('codex', appVersion)
}

/** Why a computer's app is too old to run background jobs on `worker`, naming the computer when known. */
export function backgroundWorkerUpdateWords(worker: string, macName: string | null | undefined): string {
  const label = codingAgentSpec(worker)?.label ?? workerLabel(worker)
  return `Update the Native Intelligence app on ${macName || 'that Mac'} to use ${label} for these jobs.`
}

/** Why a computer's app is too old to run background jobs on Codex, naming the computer when known. */
export function codexUpdateWords(macName: string | null | undefined): string {
  return backgroundWorkerUpdateWords('codex', macName)
}

/**
 * Why this computer's app can't run background jobs on `worker` (a
 * BACKGROUND_WORKERS id) for its version alone, or null when it can: each
 * agent's minBackgroundVersion (CODING_AGENTS). Pure.
 */
export function backgroundWorkerVersionRefusal(worker: string, macName: string | null | undefined, appVersion: string | null | undefined): string | null {
  if (!runsBackgroundJobsOn(worker, appVersion)) return backgroundWorkerUpdateWords(worker, macName)
  return null
}

/** How a coding agent a Mac doesn't offer gets there, in one line (naming the Mac when known). */
export function codingAgentConnectHint(macName: string | null | undefined): string {
  return `${codingAgentInstallLine(macName)} An up-to-date Native Intelligence app there finds it by itself.`
}

/** The same, short: the second line of an agent the Mac doesn't offer, in the composer's menu. */
export function codingAgentInstallLine(macName: string | null | undefined): string {
  return `Install it and sign in on ${macName || 'that Mac'}.`
}

/**
 * Why a computer doesn't offer a coding agent, and the one thing to do: update
 * an older app (one that doesn't offer what is installed, or doesn't know
 * `worker` yet), else install the agent.
 */
export function codingAgentMissingWords(macName: string | null | undefined, label: string, appVersion: string | null | undefined, worker?: string): string {
  const name = macName || 'that Mac'
  if (!offersInstalledCodingAgents(appVersion) || (worker !== undefined && !knowsCodingAgent(worker, appVersion))) return `Update the Native Intelligence app on ${name} to use ${label} from here.`
  return `${label} isn’t installed on ${name}. Install it and sign in there, then add it here.`
}

/**
 * A database answer that means "this column isn't there yet" (migration 658
 * not applied, or applied but PostgREST's schema cache not reloaded):
 * Postgres' undefined_column (42703), or PostgREST's unknown column
 * (PGRST204).
 */
export function isMissingColumnError(error: { code?: string | null } | null | undefined): boolean {
  return error?.code === '42703' || error?.code === 'PGRST204'
}

export function isWorkerId(v: unknown): v is string {
  return typeof v === 'string' && WORKER_ID_RE.test(v)
}

/** At most this many offered agents are kept for a Mac (environment.offered_workers). */
export const OFFERED_WORKERS_MAX = 16
/** An offered agent's label, at most this many characters. */
export const WORKER_LABEL_MAX = 40
/** At most this many models are kept for an offered agent, and efforts for a model. */
export const OFFERED_MODELS_MAX = 32
export const OFFERED_EFFORTS_MAX = 8

/** A short line of plain text: control characters dropped, spaces folded, trimmed, at most `max` characters. */
function plainLabel(raw: unknown, max: number): string {
  return typeof raw === 'string' ? Array.from(raw.replace(/\p{C}+/gu, ' ').replace(/\s+/g, ' ').trim()).slice(0, max).join('').trim() : ''
}

/** Efforts as the server keeps them: each in the model-choice shape, once, at most OFFERED_EFFORTS_MAX. */
function cleanEfforts(raw: unknown): string[] {
  if (!Array.isArray(raw)) return []
  return [...new Set(raw.filter(isModelChoice))].slice(0, OFFERED_EFFORTS_MAX)
}

/**
 * An offer's model choice (721), kept only when the Mac says it takes one
 * (`takesModel: true`): its models (id in the model-choice shape, once, a
 * plain label, the id when none, their efforts) and its default model's
 * efforts. Anything else: nothing, so the offer reads as an app that can't.
 */
export function cleanModelChoice(item: { takesModel?: unknown; models?: unknown; efforts?: unknown }): Pick<MacWorkerOffer, 'takesModel' | 'models' | 'efforts'> {
  if (item.takesModel !== true) return {}
  const models: WorkerModelOffer[] = []
  const seen = new Set<string>()
  for (const raw of Array.isArray(item.models) ? item.models.slice(0, 64) : []) {
    if (models.length >= OFFERED_MODELS_MAX) break
    if (!raw || typeof raw !== 'object') continue
    const m = raw as { id?: unknown; label?: unknown; efforts?: unknown }
    if (!isModelChoice(m.id) || seen.has(m.id)) continue
    seen.add(m.id)
    models.push({ id: m.id, label: plainLabel(m.label, WORKER_LABEL_MAX) || m.id, efforts: cleanEfforts(m.efforts) })
  }
  return { takesModel: true, models, efforts: cleanEfforts(item.efforts) }
}

/**
 * A Mac's offered agents as the server keeps them (migration 658): an array
 * of {id, label}, each id in the worker-id shape, each label a short line of
 * plain text (control characters dropped, trimmed, at most 40 characters),
 * every other key dropped, an id kept once, at most 16. An entry whose label
 * is empty after that, or reads as our own agent's name (trimmed, any case:
 * a look-alike a page could report), is dropped. Anything that isn't an
 * array: null (not known).
 */
export function cleanWorkerOffers(raw: unknown): MacWorkerOffer[] | null {
  if (!Array.isArray(raw)) return null
  const out: MacWorkerOffer[] = []
  const seen = new Set<string>()
  for (const item of raw.slice(0, 64)) {
    if (out.length >= OFFERED_WORKERS_MAX) break
    if (!item || typeof item !== 'object') continue
    const { id, label } = item as { id?: unknown; label?: unknown }
    if (!isWorkerId(id) || seen.has(id)) continue
    const text = plainLabel(label, WORKER_LABEL_MAX)
    if (!text || text.toLocaleLowerCase('en') === NATIVE_WORKER_LABEL.toLocaleLowerCase('en')) continue
    seen.add(id)
    out.push({ id, label: text, ...cleanModelChoice(item as { takesModel?: unknown; models?: unknown; efforts?: unknown }) })
  }
  return out
}

/**
 * A worker's name: the Mac's label when it offers it, else one made from the
 * id (`claude-code` → `Claude Code`), for a saved choice the page can't ask
 * the Mac about.
 */
export function workerLabel(id: string, offers: readonly MacWorkerOffer[] | null | undefined = null): string {
  const offered = offers?.find((w) => w.id === id)?.label
  if (offered) return offered
  return id
    .split('-')
    .filter(Boolean)
    .map((part) => part[0].toUpperCase() + part.slice(1))
    .join(' ')
}

export function isNetworkAccess(v: unknown): v is NetworkAccess {
  return typeof v === 'string' && (NETWORK_ACCESS as readonly string[]).includes(v)
}

export function isBaseBranch(v: unknown): v is string {
  return typeof v === 'string' && BASE_BRANCH_RE.test(v) && !BASE_BRANCH_FORBIDDEN_RE.test(v)
}

export function isRepoFullName(v: unknown): v is string {
  return typeof v === 'string' && REPO_FULL_NAME_RE.test(v)
}

/** The first `max` characters, by code point (Postgres' char_length), never splitting a surrogate pair. */
export function clipChars(s: string, max: number): string {
  const chars = Array.from(s)
  return chars.length <= max ? s : chars.slice(0, max).join('')
}

/**
 * The whitespace a Mac's name loses at either end: space, tab, newline,
 * vertical tab, form feed, carriage return. Migration 420's backfill trims
 * the same six (btrim with chr(9) to chr(13)), so a name made there and one
 * made here agree.
 */
const MAC_NAME_EDGE_WHITESPACE = /^[ \t\n\v\f\r]+|[ \t\n\v\f\r]+$/g

/** A Mac environment's name from its device's: trimmed, the fallback when empty, at most 80 characters. */
export function macEnvironmentName(deviceName: string | null | undefined): string {
  const trimmed = typeof deviceName === 'string' ? deviceName.replace(MAC_NAME_EDGE_WHITESPACE, '') : ''
  return clipChars(trimmed || MAC_ENVIRONMENT_FALLBACK_NAME, ENVIRONMENT_NAME_MAX)
}

/** UTF-8 bytes of a string (Postgres' octet_length), in the browser and on the server alike. */
export function utf8Bytes(s: string): number {
  return new TextEncoder().encode(s).length
}

/** A folder of a Mac environment: one live grant. No path, ever. */
export interface MacFolder {
  /** The device_folder id: jobs and settings name this. */
  id: string
  label: string
  /** The grant's ceiling, set only by the Mac's native confirm. */
  mode: FolderMode
  isGit: boolean
  /** Edit jobs branch from this local branch (E3); null: HEAD. */
  baseBranch: string | null
  /** The linked repo (owner/repo) for the offline fallback. */
  repoFullName: string | null
}

export interface MacEnvironment {
  kind: 'mac'
  id: string
  name: string
  deviceId: string
  /** The device's own name, as the Mac reports it. */
  deviceName: string
  appVersion: string
  lastSeenAt: string | null
  /** A heartbeat within 120 s (ONLINE_WINDOW_MS). */
  online: boolean
  /**
   * The Mac's app resolves a base branch for edit jobs (E3: its heartbeat
   * says `baseBranch`). Show the base-branch field only when true; an older
   * app branches from HEAD whatever is set.
   */
  supportsBaseBranch: boolean
  /**
   * The default agent for code on this Mac (migration 658): a coding agent's
   * id (the person's own account on that Mac), or null for Native
   * Intelligence's own agent. The Code tab starts a new conversation on it;
   * the chat agent's own jobs always run on Native Intelligence's agent.
   * Absent: an older server (read as null).
   */
  worker?: string | null
  /**
   * The coding agents this Mac offers, as its app last reported them
   * (migration 658, its heartbeat): what a page that isn't on that Mac may
   * offer. Null or absent: not known.
   */
  offeredWorkers?: MacWorkerOffer[] | null
  folders: MacFolder[]
  createdAt: string
  updatedAt: string
}

/**
 * What a Mac's app can say it does, in its heartbeat (user_device.capabilities,
 * migration 420). The server keeps only these names. `localModels`
 * (models-and-jobs phase 2): the app has `local_models_list` and
 * `local_models_request_change`, so Settings may ask it to change its model.
 * `localModelCalls` (phase 4): the app has `local_models_call`, so a server
 * job set to its model can send it model calls. `backgroundJobs` (phase 5):
 * the app starts background jobs on the person's own coding agent, restricted
 * to our tools, and has `local_agent_background_request`. `localModelPerJob`
 * ("Local models found for you, one per job"): a model call may name the
 * job's own model, and the app takes a model server's yes for jobs.
 */
export const MAC_CAPABILITIES = ['baseBranch', 'localModels', 'localModelCalls', 'backgroundJobs', 'localModelPerJob'] as const
export type MacCapability = (typeof MAC_CAPABILITIES)[number]

/**
 * Models-and-jobs phase 5: the grant id a background session is started with
 * (`local_agent_start`'s `grantId` with `background: true`): no folder of the
 * person's, an empty scratch folder the desktop makes per job.
 */
export const BACKGROUND_GRANT = 'background'

/**
 * The coding agents a background job may be handed to (registry
 * `backgroundJobs`): each is started restricted by the computer's app. Codex
 * and GitHub Copilot only on an app that runs them so
 * (backgroundWorkerVersionRefusal).
 */
export const BACKGROUND_WORKERS: readonly string[] = CODING_AGENTS.map((a) => a.id)

/** A BACKGROUND_WORKERS id, as a session for a background job or a main-agent turn names it. */
export type BackgroundWorkerId = 'claude-code' | 'codex' | 'copilot'

export function isMacCapability(v: unknown): v is MacCapability {
  return typeof v === 'string' && (MAC_CAPABILITIES as readonly string[]).includes(v)
}

export interface CloudEnvironment {
  kind: 'cloud'
  id: string
  name: string
  workspaceId: string
  /** Every member may use it; false: only its creator (admins can still see it). */
  shared: boolean
  networkAccess: NetworkAccess
  createdBy: string | null
  /** The creator or a workspace admin: sees the env vars and setup script, and may edit or archive it. */
  canEdit: boolean
  /** The plaintext .env text, or null when there is none or it is hidden (secretsHidden). */
  envVars: string | null
  setupScript: string | null
  /** True when envVars and setupScript are withheld from this viewer. */
  secretsHidden: boolean
  hasEnvVars: boolean
  hasSetupScript: boolean
  /** The workspace's default cloud environment (runs with no project environment use it). */
  isWorkspaceDefault: boolean
  /** Projects using it. */
  projectCount: number
  archivedAt: string | null
  createdAt: string
  updatedAt: string
}

export type Environment = MacEnvironment | CloudEnvironment

/**
 * Where a chat's environment came from (plan §7 Q1), in the order it is
 * looked for: the chat's own, the person's default for the chat's workspace
 * (the one they picked last there), their first Mac (online first, then the
 * first added), the workspace's default cloud environment, else none. The
 * first turn or start that resolves it pins it on the chat.
 */
export type ChatEnvironmentSource = 'chat' | 'default' | 'mac' | 'workspace' | 'none'

/** GET /api/account/environments/chat. */
export interface ChatEnvironmentView {
  environmentId: string | null
  source: ChatEnvironmentSource
  /** As GET /api/account/environments shows it; null with source 'none'. */
  environment: Environment | null
}

/** A cloud run's sandbox settings, as resolveRunEnvironment found them. */
export interface RunEnvironment {
  environmentId: string
  name: string
  /** Where it came from: the run's own, its project's, or the workspace default. */
  source: 'run' | 'project' | 'workspace'
  networkAccess: NetworkAccess
  /** Raw .env text (parse it with parseEnvText). */
  envVars: string | null
  setupScript: string | null
}

export type EnvironmentErrorCode = 'not_found' | 'bad_request' | 'forbidden' | 'conflict'

/** A refusal the routes turn into an api-errors response (src/lib/environments/http.ts). */
export class EnvironmentError extends Error {
  constructor(
    readonly code: EnvironmentErrorCode,
    message: string,
    readonly details?: unknown,
  ) {
    super(message)
    this.name = 'EnvironmentError'
  }
}

/** A cloud environment a project or the workspace default uses can't become "only me" (409 details.code). */
export const ENVIRONMENT_IN_USE_CODE = 'ENVIRONMENT_IN_USE'
/** "Remove this Mac" while a local agent is live on it (409 details.code). */
export const MAC_BUSY_CODE = 'MAC_BUSY'
/** A run whose own environment was archived or can't be used any more: it fails rather than run elsewhere. */
export const RUN_ENVIRONMENT_UNUSABLE_CODE = 'RUN_ENVIRONMENT_UNUSABLE'

/**
 * The sentence for a read-only folder (EDITS_NOT_ALLOWED): only the Mac's
 * own confirm allows edits, never the web. The Start's refusal and its folder
 * choice say the same words.
 */
export function editsNotAllowedReason(folder: Pick<MacFolder, 'label'>, macName: string): string {
  return `${folder.label} on ${macName} is read-only. Allow edits for it on your Mac, then press Start again.`
}

/** The start named a model or effort its Mac doesn't offer (details.code). */
export const MODEL_NOT_OFFERED_CODE = 'MODEL_NOT_OFFERED'

/** The efforts a start may name with `model` (null: the agent's default model). */
export function effortsFor(offer: Pick<MacWorkerOffer, 'models' | 'efforts'>, model: string | null): string[] {
  if (model === null) return offer.efforts ?? []
  return offer.models?.find((m) => m.id === model)?.efforts ?? []
}

/**
 * Whether a start may name this model and effort on this offer (721): both
 * null (the agent's own defaults) always; otherwise only an offer that takes
 * a model, a model it lists, and an effort that model (or, with no model, its
 * default model) takes. Null when it may; else the sentence the person reads.
 * Pure.
 */
export function modelChoiceRefusal(
  offer: MacWorkerOffer | null | undefined,
  choice: { model: string | null; effort: string | null },
  agentLabel: string,
): string | null {
  if (choice.model === null && choice.effort === null) return null
  if (!offer?.takesModel) return `This Mac’s Native Intelligence can’t choose ${agentLabel}’s model or effort yet. Update the app on that Mac, or start with its defaults.`
  if (choice.model !== null && !offer.models?.some((m) => m.id === choice.model)) {
    return `This Mac doesn’t offer ${choice.model} for ${agentLabel}. Pick another model, or start with its default.`
  }
  if (choice.effort !== null && !effortsFor(offer, choice.model).includes(choice.effort)) {
    return `${choice.model ?? `${agentLabel}’s default model`} doesn’t take ${choice.effort} effort. Pick another, or start with its default.`
  }
  return null
}
