/**
 * The job catalog (docs/plans/models-and-jobs.md §1): every kind of AI work the
 * product does, in one list, with the model it runs on when nobody chose one.
 *
 * A JOB is a kind of work ("Main agent, my messages", "Dreamer", "Drafts").
 * An ENGINE is what does the thinking (our models through the Gateway, the
 * person's ChatGPT plan, Claude Code, Codex, GitHub Copilot or a local model on a computer).
 * Where a job runs follows from its engine; it is never picked on its own.
 *
 * EVERY DEFAULT IS TODAY'S MODEL. Each default is read from the constant the
 * job's code runs on today (SURFACE_MODELS, MAIN_MODEL, the tiers, the helper
 * roster, the reviewers), never retyped, so a person with no setting runs
 * exactly what they ran before this catalog existed. The one planned change of
 * phase 1 is that scheduled turns of the main agent no longer follow the
 * person's pick for their own messages: they are their own job, with no row,
 * so they run MAIN_MODEL (Auto). __tests__/catalog.test.ts pins each default
 * against its constant.
 *
 * What the default of a row means when its work is decided by a rule rather
 * than one model is in `autoRule`: 'tier' (a helper's tier picks Flash or the
 * Strong model), 'skill_tier' (the skill's own tier), 'reviewer' (another
 * vendor than the writer), 'environment' (the computer's agent), 'plan_only'
 * (it only ever runs on a free account's ChatGPT plan). Callers keep that
 * rule while the job resolves to Auto.
 *
 * Client-safe and pure: the settings page reads the same list the server does.
 * It imports types only from server modules (the utility kinds, the home turn
 * reasons, the server helper kinds).
 */
import { AGENT_MODEL_IDS } from '../agent-model'
import { SURFACE_MODELS, type ModelSurface } from '../model-defaults'
import { tierLevel, tierModel } from '../model-route'
import {
  CHAT_MODELS,
  HELPER_MODELS,
  MAIN_MODEL,
  PREMIUM_MODELS,
  STRONG_MODEL,
  THINKING_LEVELS,
  helperModelEntry,
  helperModelForTier,
  type ThinkingLevel,
} from '../models'
import { pickCodeReviewerModel, pickReviewerModel } from '../reviewer-model'
import { DEFAULT_JUDGE_MODEL_ID } from '@/lib/evals/types'
import { CHATGPT_PLAN_NO_CODING_REASON, PLAN_HELPER_MODEL, PLAN_MAIN_MODEL, PLAN_MODELS, planModelLabel } from '@/lib/chatgpt/plan-models'
import type { UtilityKind } from '@/lib/eve/utility-run-token'
import type { ServerHelperKind } from '@/lib/chat/start-helper'
import { JOB_KEYS, type JobKey } from './keys'

// ── Engines ─────────────────────────────────────────────────────────────────

/** What does the thinking. Mirrors migration 729's `engine` check. */
export const JOB_ENGINES = ['ours', 'chatgpt_plan', 'claude_code', 'codex', 'copilot', 'local'] as const
export type JobEngine = (typeof JOB_ENGINES)[number]

/** The engines that run on one of the person's computers: a setting on one names the device. */
export const COMPUTER_ENGINES = ['claude_code', 'codex', 'copilot', 'local'] as const satisfies readonly JobEngine[]

/**
 * The engines a person may choose in this phase (phase 2: our models, and the
 * person's own ChatGPT plan on the jobs it is wired for, PLAN_ENGINE_JOBS).
 * A job's `engines` lists what it will take once each engine is built; the
 * selectable set is that list narrowed to this one. A row naming any other
 * engine is ignored (it runs Auto) and refused on save.
 */
export const ENABLED_ENGINES: readonly JobEngine[] = ['ours', 'chatgpt_plan', 'local', 'claude_code', 'codex', 'copilot']

/**
 * The jobs a paid account may run on its own connected ChatGPT plan (phase
 * 2), only as far as it is real end to end: the resolver, then the job's
 * spec onto the existing plan provider (agents/*\/lib/chatgpt-plan-model.ts),
 * then a usage row whose payer is chatgpt_plan. Each of these runs through
 * a path that takes the plan for a person who chose it:
 *   - drafts, memory, recording_notes: the utility agent
 *     (src/lib/eve/utility/spec.ts resolveUtilityModel answers a plan slug);
 *   - briefings, dreamer, helpers: the work agent's background runs
 *     (src/lib/agent-run/run-work-spec-rebuild.ts, helperJobSettingModel's
 *     `onPlan`), and briefings' and helpers' one-shots on the utility agent.
 * NOT here: the main agent's turns (the chat's own rebuild, untouched in
 * this phase), meetings (the live agent), skills (the skill runner) and
 * cloud coding (the plan doesn't run coding). Their rows show the plan as
 * not choosable yet.
 */
export const PLAN_ENGINE_JOBS: ReadonlySet<JobKey> = new Set<JobKey>(['drafts', 'memory', 'recording_notes', 'briefings', 'dreamer', 'helpers'])

/**
 * The jobs that may run on the model the person picked on one of their
 * computers (phase 4, engine `local`), only as far as it is real end to end:
 * the job stays on our server (its agent loop, tools and data) and only its
 * model calls go to the computer (src/lib/local-agent/local-model-calls.ts).
 *   - drafts, memory, recording_notes, and the look-ahead of briefings: the
 *     utility agent's one-shots (src/lib/eve/utility/spec.ts resolveUtilityRoute
 *     answers a `local-model/<computer>` slug);
 *   - dreamer, helpers, and meeting prep of briefings: the work agent's
 *     background runs (work-run-functions.ts decides at dispatch,
 *     run-work-spec-rebuild.ts hands the agent `localModel`), whose risky tool
 *     calls are then held for the person's yes (the work-run tool route);
 *   - main_messages, main_scheduled, meetings: the conversation jobs. The
 *     person chose to wait on their own computer: answers arrive whole, the
 *     web stays off, and a risky call waits as an approval card. Their
 *     runtime is the chat's; for meetings the replies, the person's chat
 *     during a call, and the live agent's own turns (the copilot, the notes
 *     and the pass after a meeting), gated one line at a time by
 *     CONVERSATION_ENGINE_JOBS_WIRED.
 * NOT here: quick asks (a device or a guest waits on a fixed fast model),
 * skills (a loop's runs can belong to the workspace, not the person), coding
 * (it runs on the computer already, with its own agent), and the reviewers
 * (they check our models' work and must not be the model they check).
 */
export const LOCAL_ENGINE_JOBS: ReadonlySet<JobKey> = new Set<JobKey>([
  'drafts',
  'memory',
  'recording_notes',
  'briefings',
  'dreamer',
  'helpers',
  'main_messages',
  'main_scheduled',
  'meetings',
])

/**
 * The jobs that may be handed to the person's own coding agent on one of
 * their computers (phase 5, engines `claude_code`, `codex`, `copilot`):
 *   - dreamer, helpers: a work run on the work agent whose whole task goes to
 *     the agent, unattended and restricted to our tools over our MCP server
 *     (its risky calls held for the person's yes), its finish settling the
 *     run as the work agent's would (work-run-own-agent.ts);
 *   - main_messages, main_scheduled: the main agent's turns, on the person's
 *     own Claude Code, Codex or GitHub Copilot with our tools only (answers whole, no web, a
 *     risky call held as an approval card). Their runtime is gated one line
 *     at a time by CONVERSATION_ENGINE_JOBS_WIRED.
 * Every agent runs the same restricted background session (734), started by
 * the computer's app; Codex only on an app at least 0.2.123, GitHub Copilot
 * at least 0.2.127 (CODING_AGENTS' minBackgroundVersion, checked per
 * computer in own-agent.ts).
 *   - drafts, memory, recording_notes, briefings' look-ahead: one short task
 *     for a caller that waits (own-agent-task.ts, migration 742). Meeting
 *     prep is a work run, handed over as dreamer's and helpers' are;
 *   - meetings: each turn of the live agent and the pass after the meeting
 *     (own-agent-live-turn.ts), with the turn's own tools and ceiling.
 * Parts of these jobs that stay on our models by design, never as a
 * fallback (job-row.tsx says so): text for a web form's field and a reply to
 * someone in a call (both waited on for seconds), the person's chat during a
 * call, and a message that carries a file.
 * NOT here: skills (a flow's runs can belong to the workspace), coding (it has
 * its own agent choice; a cloud sandbox holds no sign-in of the person's),
 * quick asks, the reviewers (another maker's model by rule), and the
 * workspace's jobs.
 */
export const OWN_AGENT_ENGINE_JOBS: ReadonlySet<JobKey> = new Set<JobKey>([
  'dreamer',
  'helpers',
  'main_messages',
  'main_scheduled',
  'meetings',
  'briefings',
  'memory',
  'recording_notes',
  'drafts',
])

/** The conversation jobs a computer's engine may take: the main agent's two jobs and meetings. */
export const CONVERSATION_ENGINE_JOB_KEYS = ['main_messages', 'main_scheduled', 'meetings'] as const satisfies readonly JobKey[]
export type ConversationEngineJobKey = (typeof CONVERSATION_ENGINE_JOB_KEYS)[number]

/**
 * Which conversation jobs each computer engine is wired for at run time. The
 * runtime belongs elsewhere: a local model for the three conversation jobs
 * (the chat's spec rebuild, meetings' replies, the person's chat during a call and the live agent's turns), and the person's own coding agents for the main
 * agent's two jobs (the chat's hand-over to the person's own agent) and the
 * live agent's turns. This
 * list exists so ONE line can take a place off the page and off the save
 * route (engineSelectableFor reads it): drop a key here and that job no
 * longer offers the engine, and a saved row for it runs Auto (the resolver's
 * own check).
 */
export const CONVERSATION_ENGINE_JOBS_WIRED: Record<'local' | OwnAgentJobEngine, readonly JobKey[]> = {
  local: ['main_messages', 'main_scheduled', 'meetings'],
  claude_code: ['main_messages', 'main_scheduled', 'meetings'],
  codex: ['main_messages', 'main_scheduled', 'meetings'],
  copilot: ['main_messages', 'main_scheduled', 'meetings'],
}

/** Whether a conversation job's computer engine is wired; true for every other job (its own set decides). Pure. */
function conversationEngineWired(key: JobKey, engine: 'local' | OwnAgentJobEngine): boolean {
  if (!(CONVERSATION_ENGINE_JOB_KEYS as readonly string[]).includes(key)) return true
  return CONVERSATION_ENGINE_JOBS_WIRED[engine].includes(key)
}

/**
 * The own-agent engines: the person's own coding agent on one of their
 * computers. Each runs one worker (registry id, CODING_AGENTS in
 * src/lib/environments/types.ts, where its name and app versions live).
 */
export const OWN_AGENT_JOB_ENGINES = ['claude_code', 'codex', 'copilot'] as const satisfies readonly JobEngine[]
export type OwnAgentJobEngine = (typeof OWN_AGENT_JOB_ENGINES)[number]

/** The worker (registry id) each own-agent engine runs. */
export const OWN_AGENT_WORKER: Record<OwnAgentJobEngine, string> = { claude_code: 'claude-code', codex: 'codex', copilot: 'copilot' }

export function isOwnAgentEngine(engine: JobEngine | string | null | undefined): engine is OwnAgentJobEngine {
  return (OWN_AGENT_JOB_ENGINES as readonly unknown[]).includes(engine)
}

/** The own-agent engine a worker (registry id) runs, or null for any other worker. Pure. */
export function ownAgentEngineOfWorker(worker: string | null | undefined): OwnAgentJobEngine | null {
  return OWN_AGENT_JOB_ENGINES.find((e) => OWN_AGENT_WORKER[e] === worker) ?? null
}

export const JOB_ENGINE_LABELS: Record<JobEngine, string> = {
  ours: 'Our models',
  chatgpt_plan: 'Your ChatGPT plan',
  claude_code: 'Claude Code',
  codex: 'Codex',
  copilot: 'GitHub Copilot',
  local: 'Local model',
}

export function isJobEngine(v: unknown): v is JobEngine {
  return typeof v === 'string' && (JOB_ENGINES as readonly string[]).includes(v)
}

export function isComputerEngine(engine: JobEngine): boolean {
  return (COMPUTER_ENGINES as readonly string[]).includes(engine)
}

// ── The shape of a job ──────────────────────────────────────────────────────

export const JOB_GROUPS = ['conversations', 'background', 'skills', 'coding', 'fixed'] as const
export type JobGroup = (typeof JOB_GROUPS)[number]

export const JOB_GROUP_LABELS: Record<JobGroup, string> = {
  conversations: 'Conversations',
  background: 'Background',
  skills: 'Skills',
  coding: 'Coding',
  fixed: 'Fixed',
}

/** Whose setting applies: one person's, or nobody's (it runs for a workspace; Auto in this plan). */
export type JobOwner = 'person' | 'workspace'

/** How soon the work is wanted: it decides the default rule when the engine can't be reached. */
export type JobUrgency = 'now' | 'soon' | 'whenever'

/** Where a run happens. Follows from the engine (our models: the server, or a sandbox for cloud coding). */
export type JobPlace = 'server' | 'sandbox' | 'device'

/**
 * Who pays for a run. The resolver says `credits` for our models; whether a
 * call was billed to our own provider key instead (`own_key`) is known only
 * from the Gateway's answer, which the usage ledger records per call.
 */
export type JobPayer = 'credits' | 'own_key' | 'chatgpt_plan' | 'own_agent' | 'local'

/**
 * The effort levels of our models: chat's two reasoning levels
 * (THINKING_LEVELS, 'light' is the Fast tier, 'standard' the Think tier).
 * The coding agents on a computer bring their own levels (phase 2); a setting
 * stores effort as text for that reason.
 */
export type JobEffort = ThinkingLevel

/** When a job's default is a rule rather than one model (see the file's header). */
export type JobAutoRule = 'tier' | 'skill_tier' | 'reviewer' | 'environment' | 'plan_only'

/** Which of the ChatGPT plan's models a job runs on for a free account (its fixed models). */
export type JobPlanModel = 'main' | 'helper'

/** What to do when a job's engine (a computer) can't be reached. Mirrors migration 729's checks. */
export const IF_UNAVAILABLE = ['wait', 'fallback', 'skip'] as const
export type JobIfUnavailable = (typeof IF_UNAVAILABLE)[number]
export const WAIT_THEN = ['fallback', 'skip'] as const
export type JobWaitThen = (typeof WAIT_THEN)[number]

export interface JobRule {
  ifUnavailable: JobIfUnavailable
  /** For 'wait': how long, then `waitThen`. Null otherwise. */
  waitMinutes: number | null
  waitThen: JobWaitThen | null
}

/** A job's model when nobody chose one: today's. */
export interface JobDefault {
  engine: JobEngine
  /** An app model id (CHAT_MODELS), or a plan model for a plan-only job. */
  model: string
  /** The level it runs at, where the job has one. */
  effort?: JobEffort
}

export interface JobDefinition {
  key: JobKey
  /** Its name for people. */
  label: string
  /** One plain line on what it is, for the page. */
  description: string
  group: JobGroup
  owner: JobOwner
  default: JobDefault
  /** The model ids it may run on (each runs the job's tools and holds its context). The default is one of them. */
  models: readonly string[]
  /** The engines it will take once each is built (narrowed by ENABLED_ENGINES). */
  engines: readonly JobEngine[]
  /** The effort levels a person may pick for it; empty when effort changes nothing for it. */
  efforts: readonly JobEffort[]
  urgency: JobUrgency
  /** Where it runs on our models. */
  place: JobPlace
  /** Set on a row nobody can change, with the reason shown. */
  lockedReason?: string
  /** When the default is a rule, not one model. */
  autoRule?: JobAutoRule
  /** What Auto does, for the page, when it is more than one model. */
  autoNote?: string
  /** On a free account (their own ChatGPT plan), which plan model it runs; absent: it never runs on the plan. */
  chatgptPlan?: JobPlanModel
  /** Why it does not run at all on a free account (their own ChatGPT plan), where that is so. */
  chatgptPlanUnavailable?: string
  /**
   * Its effort picks an entry of the helper roster (HELPER_MODELS; the work
   * run's helperKeyForJobModel): a model offers only the levels it has an
   * entry at (Claude Haiku 5.5 light only, the strong models standard only).
   */
  effortsFromRoster?: true
  /**
   * Said by the row when a Strong (or dearer) model is picked: the pick
   * counts against the daily Strong limit, as the agent's own Strong choice
   * does (strong-gate.ts).
   */
  dailyCapNote?: string
  /** Its rule when the engine can't be reached, when not the one its urgency gives. */
  rule?: JobRule
  /**
   * Its rule for work nobody is watching start (an action's Start, a loop's
   * step), when nobody set one, where not `rule` (offline.ts JobOrigin).
   */
  originRules?: Partial<Record<'action' | 'loop', JobRule>>
  /**
   * Falling back moves the work somewhere the person has to agree to first
   * (coding: from their computer to a cloud sandbox, on the repository as
   * pushed): a fallback offers it and waits for their yes, never runs it.
   */
  fallbackNeedsYes?: true
}

// ── The model lists ─────────────────────────────────────────────────────────

const unique = (ids: readonly string[]): readonly string[] => [...new Set(ids)]

/** The main agent's: Auto's model and every model a person may pick for it today (AGENT_MODEL_IDS). */
const MAIN_AGENT_MODELS = unique([MAIN_MODEL, ...AGENT_MODEL_IDS])

/** Where someone waits on the answer: the helper roster's fast models only. */
const FAST_MODELS = unique(HELPER_MODELS.filter((m) => m.tier !== 'strong').map((m) => m.model))

/** Background work: every model in the helper roster. */
const ROSTER_MODELS = unique(HELPER_MODELS.map((m) => m.model))

/** Coding runs: the coding agent runs Anthropic models. */
const CODING_MODELS = unique([SURFACE_MODELS.coding_runs, 'claude-opus-5-5', 'claude-haiku-5-5'])

/** The Dreamer's helper model (start-helper.ts DREAMER_HELPER_MODEL: the Think tier's). */
const DREAMER_ENTRY = helperModelEntry(helperModelForTier('think'))

const SERVER_PLAN_ENGINES: readonly JobEngine[] = ['ours', 'chatgpt_plan']
/** A person's server job: also a model on their computer, or their own coding agent there. */
const SERVER_PLAN_LOCAL_AGENT_ENGINES: readonly JobEngine[] = ['ours', 'chatgpt_plan', 'local', ...OWN_AGENT_JOB_ENGINES]
/** The main agent's: the person's own computer's model, or its own coding agent too. */
const MAIN_AGENT_ENGINES: readonly JobEngine[] = SERVER_PLAN_LOCAL_AGENT_ENGINES

const WORKSPACE_REASON = 'It runs for the whole workspace, not for one person, so it stays on Auto.'
const DAILY_CAP_NOTE = 'A Strong model counts toward your daily Strong limit; past it, runs use Auto until the next day.'
const FIXED_REASON = 'Fixed: it is set where its rules need it, not per person.'

// ── The jobs ────────────────────────────────────────────────────────────────

// The keys, and the job of a chat turn, live in ./keys.ts (no imports but
// types: the chat-run token checks its claim with them).
export { JOB_KEYS, isJobKey, HOME_TURN_REASON_JOB, mainChatTurnJob, chatTurnJobOf, type JobKey, type ChatTurnJobClaims } from './keys'

const JOBS: Record<JobKey, Omit<JobDefinition, 'key'>> = {
  // ── Conversations ──
  main_messages: {
    label: 'Main agent, my messages',
    description: 'Your own messages to your agent: in the app, from Slack, by text and in team chat.',
    group: 'conversations',
    owner: 'person',
    default: { engine: 'ours', model: MAIN_MODEL },
    models: MAIN_AGENT_MODELS,
    engines: MAIN_AGENT_ENGINES,
    efforts: [],
    urgency: 'now',
    place: 'server',
    chatgptPlan: 'main',
  },
  main_scheduled: {
    label: 'Main agent, scheduled turns',
    description: 'Turns your agent takes on its own in your home thread: check-ins, the daily digest, Dreamer reports, helper reports and relays.',
    group: 'conversations',
    owner: 'person',
    default: { engine: 'ours', model: MAIN_MODEL },
    models: MAIN_AGENT_MODELS,
    engines: MAIN_AGENT_ENGINES,
    efforts: [],
    urgency: 'soon',
    place: 'server',
    chatgptPlan: 'main',
  },
  meetings: {
    label: 'Meeting copilot and replies',
    description: 'Your agent during a live meeting, and the short answers it gives when it attends for you.',
    group: 'conversations',
    owner: 'person',
    default: { engine: 'ours', model: SURFACE_MODELS.live_agent },
    models: FAST_MODELS,
    engines: SERVER_PLAN_LOCAL_AGENT_ENGINES,
    efforts: [],
    urgency: 'now',
    place: 'server',
    chatgptPlan: 'helper',
  },
  quick_asks: {
    label: 'Quick asks and guests',
    description: 'A question from a Native Intelligence device, and the people you let message your agent.',
    group: 'conversations',
    owner: 'person',
    default: { engine: 'ours', model: SURFACE_MODELS.device_ask },
    models: FAST_MODELS,
    engines: ['ours'],
    efforts: [],
    urgency: 'now',
    place: 'server',
    // The device ask and a guest's turn read no setting (chat-run-rebuild.ts
    // chatTurnJob, guests/guest-spec.ts): a picker here would change nothing.
    lockedReason: 'Fixed on a fast model, so the answer comes back quickly.',
    chatgptPlan: 'main',
  },

  // ── Background ──
  dreamer: {
    label: 'Dreamer',
    description: 'Background research for your agent, a few times a day and overnight.',
    group: 'background',
    owner: 'person',
    default: { engine: 'ours', model: DREAMER_ENTRY.model, effort: DREAMER_ENTRY.level },
    models: ROSTER_MODELS,
    engines: SERVER_PLAN_LOCAL_AGENT_ENGINES,
    efforts: THINKING_LEVELS,
    effortsFromRoster: true,
    urgency: 'whenever',
    place: 'server',
    chatgptPlan: 'helper',
    dailyCapNote: DAILY_CAP_NOTE,
  },
  helpers: {
    label: 'Background helpers and work runs',
    description: 'Work your agent hands off to run in the background, and the runs of your teammates.',
    group: 'background',
    owner: 'person',
    default: { engine: 'ours', model: tierModel('think'), effort: tierLevel('think') },
    models: ROSTER_MODELS,
    engines: SERVER_PLAN_LOCAL_AGENT_ENGINES,
    efforts: THINKING_LEVELS,
    effortsFromRoster: true,
    urgency: 'soon',
    place: 'server',
    autoRule: 'tier',
    autoNote: 'Auto picks per task: most run on DeepSeek V4 Flash, code and hard analysis on Claude Sonnet 5.5 (paid plans).',
    chatgptPlan: 'helper',
    dailyCapNote: DAILY_CAP_NOTE,
  },
  briefings: {
    label: 'Look-ahead and meeting prep',
    description: 'The evening and morning look-ahead at your calendar, and the prep before each meeting.',
    group: 'background',
    owner: 'person',
    default: { engine: 'ours', model: SURFACE_MODELS.drafting },
    models: ROSTER_MODELS,
    engines: SERVER_PLAN_LOCAL_AGENT_ENGINES,
    efforts: [],
    urgency: 'soon',
    place: 'server',
    chatgptPlan: 'helper',
    // Meeting prep is a helper run; the look-ahead is a one-shot draft, not capped.
    dailyCapNote: 'For meeting prep, a Strong model counts toward your daily Strong limit; past it, prep uses Auto until the next day.',
  },
  memory: {
    label: 'Memory',
    description: 'What your agent learns from your chats and your sent mail, and what a teammate remembers from its work.',
    group: 'background',
    owner: 'person',
    default: { engine: 'ours', model: SURFACE_MODELS.knowledge },
    models: ROSTER_MODELS,
    engines: SERVER_PLAN_LOCAL_AGENT_ENGINES,
    efforts: [],
    urgency: 'whenever',
    place: 'server',
    chatgptPlan: 'helper',
  },
  recording_notes: {
    label: 'Notes from recordings',
    description: 'Titles for your recordings and notes.',
    group: 'background',
    owner: 'person',
    default: { engine: 'ours', model: SURFACE_MODELS.drafting },
    models: ROSTER_MODELS,
    engines: SERVER_PLAN_LOCAL_AGENT_ENGINES,
    efforts: [],
    urgency: 'soon',
    place: 'server',
    chatgptPlan: 'helper',
  },
  drafts: {
    label: 'Drafts and writing help',
    description: 'Email replies, outreach and follow-ups, continue-writing in notes, and text for web forms.',
    group: 'background',
    owner: 'person',
    default: { engine: 'ours', model: SURFACE_MODELS.drafting },
    models: ROSTER_MODELS,
    engines: SERVER_PLAN_LOCAL_AGENT_ENGINES,
    efforts: [],
    urgency: 'soon',
    place: 'server',
    chatgptPlan: 'helper',
  },
  knowledge: {
    label: 'Knowledge',
    description: 'Facts and decisions drawn from meetings and documents, the links between them, and the briefs built on them.',
    group: 'background',
    owner: 'workspace',
    default: { engine: 'ours', model: SURFACE_MODELS.knowledge },
    models: [SURFACE_MODELS.knowledge],
    engines: ['ours'],
    efforts: [],
    urgency: 'whenever',
    place: 'server',
    lockedReason: WORKSPACE_REASON,
    chatgptPlan: 'helper',
  },
  document_reading: {
    label: 'Document reading',
    description: 'Reading the PDFs added to the workspace. The model reads the file itself, so it needs one that reads PDFs.',
    group: 'background',
    owner: 'workspace',
    default: { engine: 'ours', model: SURFACE_MODELS.document_ingest },
    models: [SURFACE_MODELS.document_ingest],
    engines: ['ours'],
    efforts: [],
    urgency: 'whenever',
    place: 'server',
    lockedReason: WORKSPACE_REASON,
    chatgptPlan: 'main',
  },

  // ── Skills ──
  skills: {
    label: 'Skills and flows',
    description: 'Your skills, loops and flows when they run.',
    group: 'skills',
    owner: 'person',
    default: { engine: 'ours', model: SURFACE_MODELS.skill_runs, effort: tierLevel('think') },
    models: ROSTER_MODELS,
    engines: SERVER_PLAN_ENGINES,
    efforts: THINKING_LEVELS,
    urgency: 'soon',
    place: 'server',
    autoRule: 'skill_tier',
    autoNote: "Auto runs each skill at its own tier: DeepSeek V4 Flash, or Claude Sonnet 5.5 for a Strong skill (paid plans).",
    chatgptPlan: 'helper',
    dailyCapNote: DAILY_CAP_NOTE,
  },

  // ── Coding ──
  cloud_coding: {
    label: 'Cloud coding runs',
    description: 'Changes to a code repository, made in a cloud sandbox.',
    group: 'coding',
    owner: 'person',
    default: { engine: 'ours', model: SURFACE_MODELS.coding_runs },
    models: CODING_MODELS,
    engines: ['ours'],
    efforts: [],
    urgency: 'soon',
    place: 'sandbox',
    chatgptPlanUnavailable: CHATGPT_PLAN_NO_CODING_REASON,
  },
  computer_coding: {
    label: 'Coding on a computer',
    description: "Coding on one of your computers, by the agent chosen for that computer or for that start.",
    group: 'coding',
    owner: 'person',
    default: { engine: 'ours', model: SURFACE_MODELS.coding_runs },
    models: CODING_MODELS,
    engines: ['ours', ...OWN_AGENT_JOB_ENGINES, 'local'],
    efforts: [],
    urgency: 'soon',
    place: 'device',
    lockedReason: "Chosen per computer in Settings › Environments, and per start in the composer.",
    autoRule: 'environment',
    // On a free account, Native Intelligence's own agent on the computer runs the plan's main model (the Mac body's plan route).
    chatgptPlan: 'main',
    // Today's: a person's job waits up to 6 h for the computer; an action's
    // Start is refused and a loop's step skipped while it is offline.
    rule: { ifUnavailable: 'wait', waitMinutes: 360, waitThen: 'skip' },
    originRules: {
      action: { ifUnavailable: 'skip', waitMinutes: null, waitThen: null },
      loop: { ifUnavailable: 'skip', waitMinutes: null, waitThen: null },
    },
    // Falling back is a cloud coding run: only on the person's yes (cloud-fallback.ts).
    fallbackNeedsYes: true,
  },

  // ── Fixed ──
  phone_calls: {
    label: 'Phone calls',
    description: 'What your agent does for you while you are on a call with it.',
    group: 'fixed',
    owner: 'person',
    default: { engine: 'ours', model: MAIN_MODEL },
    models: [MAIN_MODEL],
    engines: ['ours'],
    efforts: [],
    urgency: 'now',
    place: 'server',
    lockedReason: 'Someone is on the line: it keeps a fast model that answers within the call.',
    chatgptPlan: 'main',
  },
  draft_review: {
    label: 'Draft review',
    description: 'A second model checks each automatic draft before it is saved.',
    group: 'fixed',
    owner: 'person',
    default: { engine: 'ours', model: pickReviewerModel(SURFACE_MODELS.drafting) },
    models: unique([pickReviewerModel(SURFACE_MODELS.drafting)]),
    engines: ['ours'],
    efforts: [],
    urgency: 'soon',
    place: 'server',
    lockedReason: 'The reviewer is always a model from another maker than the writer.',
    autoRule: 'reviewer',
    // On a free account the drafts are the plan's helper model, so the reviewer is its other model (reviewer-model.ts planReviewerModel).
    chatgptPlan: 'main',
  },
  code_review: {
    label: 'Code review',
    description: 'A second model reviews each coding run before its pull request opens.',
    group: 'fixed',
    owner: 'person',
    default: { engine: 'ours', model: pickCodeReviewerModel(SURFACE_MODELS.coding_runs) },
    models: unique([pickCodeReviewerModel(SURFACE_MODELS.coding_runs)]),
    engines: ['ours'],
    efforts: [],
    urgency: 'soon',
    place: 'server',
    lockedReason: 'The reviewer is always a model from another maker than the coder.',
    autoRule: 'reviewer',
    chatgptPlanUnavailable: CHATGPT_PLAN_NO_CODING_REASON,
  },
  customer_calls: {
    label: "Customers' calls",
    description: 'Reading what a caller says while your agent answers your business phone.',
    group: 'fixed',
    owner: 'person',
    default: { engine: 'ours', model: SURFACE_MODELS.customer_call },
    models: [SURFACE_MODELS.customer_call],
    engines: ['ours'],
    efforts: [],
    urgency: 'now',
    place: 'server',
    lockedReason: FIXED_REASON,
    chatgptPlan: 'helper',
  },
  coding_precheck: {
    label: 'Coding pre-check',
    description: 'A quick check that a task is clear enough to build, before a coding run starts.',
    group: 'fixed',
    owner: 'person',
    default: { engine: 'ours', model: SURFACE_MODELS.drafting },
    models: [SURFACE_MODELS.drafting],
    engines: ['ours'],
    efforts: [],
    urgency: 'soon',
    place: 'server',
    lockedReason: FIXED_REASON,
    chatgptPlanUnavailable: CHATGPT_PLAN_NO_CODING_REASON,
  },
  evals: {
    label: 'Evals',
    description: 'The judge that scores eval runs. Its model is chosen on each run.',
    group: 'fixed',
    owner: 'person',
    default: { engine: 'ours', model: DEFAULT_JUDGE_MODEL_ID },
    models: [DEFAULT_JUDGE_MODEL_ID],
    engines: ['ours'],
    efforts: [],
    urgency: 'whenever',
    place: 'server',
    lockedReason: 'The judge is chosen on each eval run.',
    chatgptPlan: 'main',
  },
  plan_research: {
    label: 'Research and decisions on your ChatGPT plan',
    description: 'For an account on its own ChatGPT plan: company and prospect research, and the small yes-or-no calls made inside other work.',
    group: 'fixed',
    owner: 'person',
    default: { engine: 'chatgpt_plan', model: PLAN_HELPER_MODEL },
    models: [PLAN_HELPER_MODEL],
    engines: ['chatgpt_plan'],
    efforts: [],
    urgency: 'soon',
    place: 'server',
    lockedReason: 'It runs only on a ChatGPT plan; on our plans this work runs on services of its own.',
    autoRule: 'plan_only',
    chatgptPlan: 'helper',
  },
}

/** Every job, in display order. */
export const JOB_CATALOG: readonly JobDefinition[] = JOB_KEYS.map((key) => ({ key, ...JOBS[key] }))

const BY_KEY = new Map<string, JobDefinition>(JOB_CATALOG.map((j) => [j.key, j]))

/** A job's definition. Throws on a key outside the catalog (a programming error). */
export function jobDefinition(key: JobKey): JobDefinition {
  const job = BY_KEY.get(key)
  if (!job) throw new Error(`unknown AI job ${key}`)
  return job
}

/** Whether a person's setting can apply to the job: a person's job, not locked. */
export function isJobConfigurable(job: JobDefinition): boolean {
  return job.owner === 'person' && !job.lockedReason
}

/** The engines a person may choose for the job now: its engines narrowed to ENABLED_ENGINES. */
export function selectableEngines(job: JobDefinition): JobEngine[] {
  if (!isJobConfigurable(job)) return []
  return job.engines.filter((e) => engineSelectableFor(job, e))
}

/**
 * Whether the job can run on `engine` now: an enabled engine, the plan only
 * on the jobs it is wired for (PLAN_ENGINE_JOBS), a computer's model only
 * on the server jobs it is wired for (LOCAL_ENGINE_JOBS; coding on a computer
 * keeps its own agents), the person's own agent only on OWN_AGENT_ENGINE_JOBS,
 * and on a conversation job only while CONVERSATION_ENGINE_JOBS_WIRED says
 * its runtime is there. Pure.
 */
export function engineSelectableFor(job: JobDefinition, engine: JobEngine): boolean {
  if (!job.engines.includes(engine) || !ENABLED_ENGINES.includes(engine)) return false
  if (engine === 'chatgpt_plan') return PLAN_ENGINE_JOBS.has(job.key) && jobPlanModel(job) !== null
  if (engine === 'local') return LOCAL_ENGINE_JOBS.has(job.key) && job.place === 'server' && conversationEngineWired(job.key, 'local')
  // The person's own coding agent (Claude Code, Codex, GitHub Copilot): every job
  // of the person's that can be handed to it.
  if (isOwnAgentEngine(engine)) return OWN_AGENT_ENGINE_JOBS.has(job.key) && job.place === 'server' && conversationEngineWired(job.key, engine)
  return true
}

/**
 * The job's rule when its engine can't be reached, when nobody set one: its
 * own (`rule`), else by urgency: `now` falls back at once, `soon` waits 15
 * minutes then falls back, `whenever` waits 4 hours then skips. "Fall back"
 * is always the job's default on our models.
 */
export function defaultJobRule(job: JobDefinition): JobRule {
  if (job.rule) return { ...job.rule }
  if (job.urgency === 'now') return { ifUnavailable: 'fallback', waitMinutes: null, waitThen: null }
  if (job.urgency === 'soon') return { ifUnavailable: 'wait', waitMinutes: 15, waitThen: 'fallback' }
  return { ifUnavailable: 'wait', waitMinutes: 240, waitThen: 'skip' }
}

/**
 * Whether the job runs on one of the person's computers: by its place (coding
 * on a computer), or by the engine it resolved to (a computer engine).
 */
export function jobRunsOnComputer(job: JobDefinition, engine: JobEngine = job.default.engine): boolean {
  return job.place === 'device' || isComputerEngine(engine)
}

/**
 * Whether a person may set what happens when the job's computer isn't
 * available: a person's job that can run on a computer, locked or not (the
 * rule belongs to the job; on a locked row the agent and model belong to the
 * computer and the start).
 */
export function isJobRuleConfigurable(job: JobDefinition): boolean {
  return job.owner === 'person' && (job.place === 'device' || job.engines.some((e) => isComputerEngine(e) && engineSelectableFor(job, e)))
}

/** The waits the page offers, in minutes (a job's own default is added when not one of them). */
export const WAIT_CHOICES: readonly number[] = [15, 60, 240, 1440]

/**
 * The waits a job offers: WAIT_CHOICES and its own default wait. None for a
 * conversation job on a computer: a turn there never waits (a person is
 * waiting on their message or their meeting, and a waiting scheduled turn
 * would hold the thread), so offering a wait would promise something that
 * never happens.
 */
export function jobWaitChoices(job: JobDefinition, engine?: JobEngine | null): number[] {
  if (engine && isComputerEngine(engine) && (CONVERSATION_ENGINE_JOB_KEYS as readonly JobKey[]).includes(job.key)) return []
  const own = defaultJobRule(job).waitMinutes
  return [...new Set([...WAIT_CHOICES, ...(own ? [own] : [])])].sort((a, b) => a - b)
}

/** The ChatGPT plan's model a job runs on for a free account, or null when it never runs on the plan. */
export function jobPlanModel(job: JobDefinition): string | null {
  if (!job.chatgptPlan) return null
  return job.chatgptPlan === 'main' ? PLAN_MAIN_MODEL : PLAN_HELPER_MODEL
}

/**
 * The effort levels a person may pick for a job on one model: the job's own
 * (`efforts`), narrowed for a job whose effort picks a roster entry to the
 * levels that model has an entry at. A model outside the roster offers none
 * there. Pure.
 */
export function jobModelEfforts(job: JobDefinition, model: string): JobEffort[] {
  if (!job.effortsFromRoster) return [...job.efforts]
  const levels = new Set<string>(HELPER_MODELS.filter((m) => m.model === model).map((m) => m.level))
  return job.efforts.filter((e) => levels.has(e))
}

// ── Models: premium and names ───────────────────────────────────────────────

/**
 * Whether a model needs a paid plan: PREMIUM_MODELS (the plan clamp's), or a
 * strong model of the helper roster (agent-model.ts isPremiumAgentModel, the
 * main agent's gate). Both gates exist today; a pick passes neither on an
 * unpaid plan, or while the Strong kill switch is on.
 */
export function isPremiumModel(model: string): boolean {
  return PREMIUM_MODELS.has(model) || HELPER_MODELS.some((m) => m.model === model && m.tier === 'strong')
}

const VENDOR_PREFIX: Record<string, string> = { anthropic: 'Claude ' }

/** A model's name for people: "Claude Haiku 5.5", "DeepSeek V4 Flash", "GPT-6 Luna". */
export function jobModelLabel(model: string): string {
  if (PLAN_MODELS.has(model)) return planModelLabel(model)
  const entry = CHAT_MODELS.find((m) => m.id === model)
  if (!entry) return model
  return `${VENDOR_PREFIX[entry.provider] ?? ''}${entry.label}`
}

/** One plain line on what a model is good for. */
export function jobModelDescription(model: string): string {
  return CHAT_MODELS.find((m) => m.id === model)?.description ?? ''
}

// ── Lookups from what call sites already have ───────────────────────────────

/**
 * The job of each fixed model surface (SURFACE_MODELS). A utility kind's own
 * mapping (UTILITY_KIND_JOB) is finer and wins: the 'knowledge' surface also
 * runs the memory passes, and 'drafting' the look-ahead and titles.
 */
export const SURFACE_JOB: Record<ModelSurface, JobKey> = {
  live_agent: 'meetings',
  device_ask: 'quick_asks',
  skill_runs: 'skills',
  work_agent: 'helpers',
  knowledge: 'knowledge',
  drafting: 'drafts',
  customer_call: 'customer_calls',
  document_ingest: 'document_reading',
  coding_runs: 'cloud_coding',
}

/** The job of each utility kind (src/lib/eve/utility/spec.ts UTILITY_KIND_SPECS). */
export const UTILITY_KIND_JOB: Record<UtilityKind, JobKey> = {
  browser_field_text: 'drafts',
  plan_decision: 'plan_research',
  eval_judge: 'evals',
  plan_web_search: 'plan_research',
  generate_title: 'recording_notes',
  skill_draft: 'drafts',
  claim_extraction: 'knowledge',
  draft_followup: 'drafts',
  email_draft_reply: 'drafts',
  outreach_draft: 'drafts',
  knowledge_brief: 'knowledge',
  knowledge_weaver_judge: 'knowledge',
  knowledge_weaver_anchor_link: 'knowledge',
  reference_ingest_outline: 'document_reading',
  reference_ingest_segment: 'document_reading',
  note_continuation: 'drafts',
  agent_memory_summary: 'memory',
  memory_learn_mail_tone: 'memory',
  memory_capture: 'memory',
  look_ahead_extract: 'briefings',
  meeting_reply: 'meetings',
  meeting_condense: 'meetings',
  draft_review: 'draft_review',
  coding_precheck: 'coding_precheck',
  code_review: 'code_review',
  // Leads: reading a new mail or a call's alert, and the reply written for a caller.
  lead_intake: 'drafts',
  lead_reply: 'drafts',
  // A customer's phone call to the business: what they say about the job.
  customer_call: 'customer_calls',
  // Mail's lanes: what each new email wants, and which lane it fits.
  mail_sort: 'drafts',
  // What a reply promises, for the steps under it.
  mail_steps: 'drafts',
  mail_summary: 'drafts',
  // A website form's first entry: which question is which.
  form_questions: 'drafts',
}

/**
 * The job of each server-started helper (start-helper.ts ServerHelperKind).
 * A check-in's helper keeps its fixed light model (checkInHelperModel) under
 * the helpers job; a home turn's helper is a background helper.
 */
export const SERVER_HELPER_JOB: Record<ServerHelperKind, JobKey> = {
  meeting_prep: 'briefings',
  home_turn: 'helpers',
  check_in: 'helpers',
  dreamer: 'dreamer',
}

// ── Fixed services (no model of ours, shown in the Fixed group) ─────────────

export interface FixedService {
  key: string
  label: string
  description: string
  /** What runs it, for people. */
  runsOn: string
  lockedReason: string
}

/** Work that runs on a service of its own, not on a model this catalog can set. Shown, never set. */
export const FIXED_SERVICES: readonly FixedService[] = [
  {
    key: 'quick_decisions',
    label: 'Quick decisions',
    description: 'Small yes-or-no calls made inside other work, such as whether a mail needs a reply.',
    runsOn: 'Jev, a small decision model (your ChatGPT plan on a free account)',
    lockedReason: FIXED_REASON,
  },
  {
    key: 'search_index',
    label: 'Search index',
    description: 'Indexing your notes, documents and mail so search finds them.',
    runsOn: 'An embedding model',
    lockedReason: FIXED_REASON,
  },
  {
    key: 'transcription',
    label: 'Transcription',
    description: 'Turning recordings and calls into text.',
    runsOn: "Your computer's local speech model, or Deepgram when it is not available",
    lockedReason: FIXED_REASON,
  },
  {
    key: 'call_voice',
    label: 'Call voice',
    description: 'The voice that talks on a phone call; what it does for you runs as phone calls above.',
    runsOn: 'OpenAI GPT-Live',
    lockedReason: FIXED_REASON,
  },
]
