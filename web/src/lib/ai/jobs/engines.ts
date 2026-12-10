/**
 * The Engines tab of Settings › Models (docs/plans/models-and-jobs.md,
 * phase 2): what the person's jobs can run on, one card each.
 *
 *   - Our models: what they cost this period; for an admin only, a warning
 *     when calls meant for our own key were billed to the Gateway's credits
 *     (migration 731's ai_usage_own_key_fallbacks). Ordinary people never
 *     see "own key vs credits".
 *   - The person's ChatGPT plan: connected or not (never a token).
 *   - Each computer: online or when last seen, the coding agents it reports
 *     and whether each is allowed there, its local model servers and the one
 *     picked (as its app last said, user_device.local_models), and, on
 *     Windows, what doesn't run there.
 *
 * Pure builder (buildEnginesResponse) plus one reader (readEngines). Every
 * read but the computers' is best effort: a card it can't fill shows less,
 * never an error page.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { OWN_KEY_VENDORS } from '@/lib/ai/auth'
import { isAdminEmail } from '@/lib/admin-emails'
import { readConnectionSummary, type ConnectionSummary } from '@/lib/chatgpt/connection'
import { listMacs } from '@/lib/environments/store'
import { BACKGROUND_WORKERS, backgroundWorkerVersionRefusal, KNOWN_CODING_AGENTS, type MacEnvironment, type MacWorkerOffer } from '@/lib/environments/types'
import { cleanLocalModels, type LocalModelsReport } from '@/lib/local-agent/local-models'
import { readJobCosts30d, type JobCosts30d } from './cost'
import { jobDefinition, isJobKey, isOwnAgentEngine, OWN_AGENT_WORKER } from './catalog'
import { readJobSettings, readUsagePlan, type JobSetting, type JobUsagePlan } from './store'

/** One coding agent on a computer: reported there, and whether the person allowed it. */
export interface EngineCodingAgent {
  id: string
  label: string
  /** The computer's app offers it (installed, signed in, allowed in its menu). */
  allowed: boolean
}

export interface EngineComputer {
  deviceId: string
  /** The computer's environment: the dialog that sets its agent. */
  environmentId: string
  name: string
  platform: 'mac' | 'windows' | 'other'
  online: boolean
  lastSeenAt: string | null
  /** Its app's version, as it last said; null: not said. */
  appVersion: string | null
  /** The agent new coding conversations start on there: null is Native Intelligence's own. */
  worker: string | null
  codingAgents: EngineCodingAgent[]
  /** What its app last said of its local models; null: an app that doesn't say (or before 731). */
  localModels: LocalModelsReport | null
  /** Its app can be asked to change its local model from here (the `localModels` capability). */
  canChangeLocalModel: boolean
  /** Its app runs a model per job and takes a model server's yes for jobs (`localModelPerJob`). */
  localModelPerJob: boolean
  /** What isn't available on this computer, in plain words (Windows). Empty: nothing to say. */
  notes: string[]
  /** The jobs set to think on this computer's local model (phase 4), by their labels. Empty: none. */
  localJobs: string[]
  /**
   * Phase 5: per coding agent on this computer, whether it may run
   * background jobs. Empty when the computer offers no coding agent.
   */
  backgroundAgents: EngineBackgroundAgent[]
}

/**
 * One coding agent's background-jobs state on one computer. The page can
 * ask (the computer shows its own confirm; only the person's yes there
 * counts) and take it back: POST /api/account/local-models with
 * `{ deviceId, backgroundAgent: { worker, allow } }`, followed like a model
 * change (GET /api/account/local-models/[id]).
 */
export interface EngineBackgroundAgent {
  /** The worker id (`claude-code`, `codex`, `copilot`). */
  id: string
  label: string
  /**
   * - `on`: the computer's yes is given; jobs set to it run there.
   * - `off`: it can be asked for (`canAsk`).
   * - `unavailable`: it can't run background jobs here; `reason` says why
   *   in one sentence (an app too old, the agent not allowed, Windows).
   */
  state: 'on' | 'off' | 'unavailable'
  reason: string | null
  /** The page may ask the computer (its app takes the request). */
  canAsk: boolean
  /** The jobs set to this agent on this computer, by their labels. Empty: none. */
  jobs: string[]
}

export interface EnginesResponse {
  plan: JobUsagePlan | null
  ours: {
    /** Our models' cost over the window; null when it couldn't be read. */
    costUsd: number | null
    since: string | null
    /** Admins only, and only when there is something to say. */
    ownKeyWarning: { vendor: string; creditCalls: number; creditCostUsd: number; ownKeyCalls: number }[] | null
  }
  chatgpt: {
    /** A paid account may connect and disconnect its plan here; a free one runs on its plan already. */
    canManage: boolean
    connection: ConnectionSummary | null
  }
  computers: EngineComputer[]
}

/**
 * The words a Windows computer's card shows: what doesn't run there yet, as
 * the desktop app's Rust has it (C11). Its local agent is built off on every
 * system but macOS (`local_agent/mod.rs` LOCAL_AGENT_RUNS_HERE): no model can
 * be picked, changed or added there, no model call is answered, no coding or
 * background job starts, and its status says none of those capabilities. So
 * the card offers none of them (buildEnginesResponse) and says why here.
 */
export const WINDOWS_NOTES: readonly string[] = [
  'Local models run on macOS only for now: this computer’s agents think with our models, and no job can be set to a model on it.',
  'Coding agents run on macOS only, so no coding or background job can run on this computer’s own coding agent.',
]

export function platformOf(raw: string | null | undefined): EngineComputer['platform'] {
  const p = (raw ?? '').toLowerCase()
  if (p === '' || p.startsWith('mac') || p === 'darwin') return 'mac'
  if (p.startsWith('win')) return 'windows'
  return 'other'
}

function codingAgents(offered: MacWorkerOffer[] | null | undefined): EngineCodingAgent[] {
  const list = offered ?? []
  const known = KNOWN_CODING_AGENTS.map((k) => ({ id: k.id, label: k.label, allowed: list.some((o) => o.id === k.id) }))
  const extra = list.filter((o) => !KNOWN_CODING_AGENTS.some((k) => k.id === o.id)).map((o) => ({ id: o.id, label: o.label, allowed: true }))
  return [...known, ...extra]
}

export interface DeviceExtras {
  platform: string
  capabilities: string[]
  localModels: unknown
  /** user_device.background_agents (734); null: not said, or before 734. */
  backgroundAgents?: string[] | null
}

/**
 * Per coding agent this computer offers: whether it may run background jobs
 * (phase 5). Claude Code, Codex and GitHub Copilot: on (the computer's yes
 * is given), off (it can be asked: the app says `backgroundJobs`, and for
 * Codex it is at least 0.2.123, for GitHub Copilot 0.2.125), or unavailable
 * with the reason. Pure.
 */
export function backgroundAgentsOf(
  agents: readonly EngineCodingAgent[],
  extra: DeviceExtras | undefined,
  platform: EngineComputer['platform'],
  jobsOn: (worker: string) => string[],
  computer: { name: string; appVersion: string | null } = { name: '', appVersion: null },
): EngineBackgroundAgent[] {
  const capable = (extra?.capabilities ?? []).includes('backgroundJobs') && extra?.backgroundAgents != null
  const allowed = extra?.backgroundAgents ?? []
  return agents
    .filter((a) => a.allowed)
    .map((a) => {
      const base = { id: a.id, label: a.label, jobs: jobsOn(a.id) }
      if (!BACKGROUND_WORKERS.includes(a.id)) return { ...base, state: 'unavailable' as const, reason: `${a.label} can’t run background jobs.`, canAsk: false }
      if (platform === 'windows') return { ...base, state: 'unavailable' as const, reason: 'Coding agents run on macOS only.', canAsk: false }
      if (!capable) return { ...base, state: 'unavailable' as const, reason: 'Update the Native Intelligence app on this computer to run background jobs on it.', canAsk: false }
      const tooOld = backgroundWorkerVersionRefusal(a.id, computer.name || 'this computer', computer.appVersion)
      if (tooOld) return { ...base, state: 'unavailable' as const, reason: tooOld, canAsk: false }
      return { ...base, state: allowed.includes(a.id) ? ('on' as const) : ('off' as const), reason: null, canAsk: true }
    })
}

/** Pure: the answer from what was read. */
export function buildEnginesResponse(input: {
  plan: JobUsagePlan | null
  costs: JobCosts30d | null
  ownKey: { vendor: string; own_key_calls: number; credit_calls: number; credit_cost_usd: number | string }[] | null
  connection: ConnectionSummary | null
  macs: MacEnvironment[]
  extras: ReadonlyMap<string, DeviceExtras>
  /** The person's job settings (phase 4: which jobs use which computer's model). */
  settings?: readonly JobSetting[]
}): EnginesResponse {
  const localJobs = (deviceId: string): string[] =>
    (input.settings ?? []).filter((s) => s.engine === 'local' && s.deviceId === deviceId && isJobKey(s.jobKey)).map((s) => jobDefinition(s.jobKey).label)
  const costUsd = input.costs
    ? [...input.costs.byJob.values()].reduce((sum, c) => sum + c.costUsd, 0) + (input.costs.unsplit?.costUsd ?? 0)
    : null
  const warning = (input.ownKey ?? [])
    .filter((r) => Number(r.credit_calls) > 0)
    .map((r) => ({ vendor: r.vendor, creditCalls: Number(r.credit_calls), creditCostUsd: Number(r.credit_cost_usd), ownKeyCalls: Number(r.own_key_calls) }))
  return {
    plan: input.plan,
    ours: {
      costUsd: costUsd === null ? null : Math.round(costUsd * 100) / 100,
      since: input.costs?.since ?? null,
      ownKeyWarning: warning.length > 0 ? warning : null,
    },
    chatgpt: { canManage: input.plan === 'paid', connection: input.connection },
    computers: input.macs.map((m) => {
      const extra = input.extras.get(m.deviceId)
      const platform = platformOf(extra?.platform)
      // Windows: no coding agent runs there (C11), so none is listed, whatever a row says.
      const agents = platform === 'windows' ? [] : codingAgents(m.offeredWorkers)
      const agentJobs = (worker: string): string[] =>
        (input.settings ?? [])
          .filter((s) => isOwnAgentEngine(s.engine) && OWN_AGENT_WORKER[s.engine] === worker && s.deviceId === m.deviceId && isJobKey(s.jobKey))
          .map((s) => jobDefinition(s.jobKey).label)
      return {
        deviceId: m.deviceId,
        environmentId: m.id,
        name: m.deviceName || m.name,
        platform,
        online: m.online,
        lastSeenAt: m.lastSeenAt,
        appVersion: m.appVersion || null,
        worker: m.worker ?? null,
        codingAgents: agents,
        // Windows: nothing to show or change (WINDOWS_NOTES says why), whatever a row says.
        localModels: platform === 'windows' ? null : cleanLocalModels(extra?.localModels),
        canChangeLocalModel: platform !== 'windows' && (extra?.capabilities ?? []).includes('localModels'),
        localModelPerJob: platform !== 'windows' && (extra?.capabilities ?? []).includes('localModelPerJob'),
        notes: platform === 'windows' ? [...WINDOWS_NOTES] : [],
        localJobs: localJobs(m.deviceId),
        backgroundAgents: backgroundAgentsOf(agents, extra, platform, agentJobs, { name: m.deviceName || m.name, appVersion: m.appVersion || null }),
      }
    }),
  }
}

/** The own-key window the admin warning reads. */
export const OWN_KEY_WINDOW_MS = 7 * 24 * 60 * 60 * 1000

/** Everything the Engines tab shows, for the signed-in person. Throws only when the computers can't be read. */
export async function readEngines(svc: SupabaseClient, user: { id: string; email?: string | null }, now = Date.now()): Promise<EnginesResponse> {
  const admin = isAdminEmail(user.email ?? null)
  const quiet = <T>(p: PromiseLike<T>, fallback: T): Promise<T> => Promise.resolve(p).then((v) => v, () => fallback)
  const [plan, costs, connection, macs, devices, ownKey, settings] = await Promise.all([
    quiet(readUsagePlan(svc, user.id), null),
    quiet(readJobCosts30d(svc, user.id), null),
    quiet(readConnectionSummary(svc, user.id), null),
    listMacs(svc, user.id),
    readDeviceExtras(svc, user.id),
    admin
      ? quiet(
          svc.rpc('ai_usage_own_key_fallbacks', { p_since: new Date(now - OWN_KEY_WINDOW_MS).toISOString(), p_vendors: [...OWN_KEY_VENDORS] }).then(({ data, error }) =>
            error ? null : ((data ?? []) as { vendor: string; own_key_calls: number; credit_calls: number; credit_cost_usd: number | string }[]),
          ),
          null,
        )
      : Promise.resolve(null),
    quiet(readJobSettings(svc, user.id), [] as JobSetting[]),
  ])
  return buildEnginesResponse({ plan, costs, ownKey, connection, macs, extras: devices, settings })
}

/** Platform, capabilities and local models per computer. Best effort: before 731 without local models, on error nothing. */
async function readDeviceExtras(svc: SupabaseClient, userId: string): Promise<Map<string, DeviceExtras>> {
  const out = new Map<string, DeviceExtras>()
  const read = (cols: string) => svc.from('user_device').select(cols).eq('user_id', userId).is('removed_at', null)
  let res = await read('id, platform, capabilities, local_models, background_agents')
  if (res.error) res = await read('id, platform, capabilities, local_models')
  if (res.error) res = await read('id, platform, capabilities')
  if (res.error) return out
  for (const r of (res.data ?? []) as unknown as Array<{ id: string; platform?: string | null; capabilities?: string[] | null; local_models?: unknown; background_agents?: unknown }>) {
    out.set(r.id, {
      platform: r.platform ?? '',
      capabilities: r.capabilities ?? [],
      localModels: r.local_models ?? null,
      backgroundAgents: Array.isArray(r.background_agents) ? (r.background_agents as unknown[]).filter((w): w is string => typeof w === 'string') : null,
    })
  }
  return out
}
