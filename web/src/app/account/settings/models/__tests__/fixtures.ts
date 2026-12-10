/**
 * The Models page's test and screenshot data, built by the real
 * buildAiJobsResponse (src/lib/ai/jobs/view.ts) from the real catalog: every
 * job, group, model name, description and lock reason is the one the API
 * answers with. Only the plan, the few settings and the costs are made up.
 * Phase 5: a made-up computer whose Claude Code said yes to background jobs
 * (an OwnAgentDevice, as own-agent-devices.ts reads it), whose models are
 * the app registry's.
 */
import type { AiJobView, AiJobsResponse, LocalComputerView, OwnAgentComputerView } from '@/lib/ai/jobs/api-types'
import { ownAgentComputerViews, type OwnAgentDevice } from '@/lib/ai/jobs/own-agent'
import { codexUpdateWords } from '@/lib/environments/types'
import type { AiJobActivityResponse } from '@/lib/ai/jobs/activity-types'
import type { AiJobWaitItem } from '@/lib/ai/jobs/wait-types'
import { jobDefinition, jobModelLabel, type JobKey } from '@/lib/ai/jobs/catalog'
import type { JobPlanContext, JobSetting, JobUsagePlan } from '@/lib/ai/jobs/store'
import { buildAiJobsResponse, buildJobView, type StoredJobSetting } from '@/lib/ai/jobs/view'
import { buildJobPlaces } from '@/lib/ai/jobs/places'

export interface FixturePick {
  engine?: 'ours' | 'chatgpt_plan' | 'local' | 'claude_code' | 'codex'
  /** The computer, for `local` (phase 4). */
  deviceId?: string | null
  model?: string | null
  effort?: string | null
  /** A rule for when the job's computer isn't available (phase 3). */
  rule?: { ifUnavailable: 'wait' | 'fallback' | 'skip'; waitMinutes?: number | null; waitThen?: 'fallback' | 'skip' | null }
}

export interface FixtureOptions {
  plan?: JobUsagePlan | null
  /** A paid account's ChatGPT plan is connected (phase 2: the plan engine is selectable). */
  planConnected?: boolean
  settingsAvailable?: boolean
  /** Saved settings, by job. */
  settings?: Partial<Record<JobKey, FixturePick>>
  /** Made-up 30-day costs (USD), by job; the other rows have none. */
  costs?: Partial<Record<JobKey, number>>
  /** Made-up spend from before costs were split by job (USD); none when absent. */
  earlierCost?: number
  /** Computers whose app answers model calls, with a model picked there (phase 4). */
  localComputers?: LocalComputerView[]
  /** The person's computers as phase 5 reads them (own Claude Code for background jobs). */
  ownAgentDevices?: OwnAgentDevice[]
}

/** A made-up computer with a model picked (phase 4). */
export const ANA_STUDIO: LocalComputerView = { deviceId: 'aa000000-0000-4000-8000-0000000000a1', name: 'Ana’s Studio', modelLabel: 'qwen3:32b', online: true }

const CLAUDE_EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max']

/** A made-up Mac whose Claude Code said yes to background jobs (phase 5). */
export const ANA_LAPTOP: OwnAgentDevice = {
  deviceId: 'aa000000-0000-4000-8000-0000000000a2',
  name: 'Ana’s MacBook',
  online: true,
  platform: 'macos',
  capabilities: ['localAgent', 'backgroundJobs'],
  backgroundAgents: ['claude-code'],
  offers: [
    {
      id: 'claude-code',
      label: 'Claude Code',
      takesModel: true,
      models: [
        { id: 'opus', label: 'Opus', efforts: CLAUDE_EFFORTS },
        { id: 'sonnet', label: 'Sonnet', efforts: CLAUDE_EFFORTS },
        { id: 'haiku', label: 'Haiku', efforts: CLAUDE_EFFORTS },
      ] as never,
      efforts: CLAUDE_EFFORTS,
    },
    { id: 'codex', label: 'Codex' },
  ],
}

/**
 * A made-up Mac that needs setting up from the picker: models found on it
 * but none picked, and Claude Code installed but not yet allowed.
 */
export const MAPLE_MAC: OwnAgentDevice = {
  deviceId: 'aa000000-0000-4000-8000-0000000000a3',
  name: 'Maple Mac',
  online: true,
  platform: 'macos',
  capabilities: ['localAgent', 'backgroundJobs', 'localModels', 'localModelCalls'],
  backgroundAgents: [],
  offers: ANA_LAPTOP.offers,
  localModels: {
    canRunLocal: true,
    servers: [{ id: 'ollama', kind: 'ollama', url: 'http://127.0.0.1:11434', running: true, models: ['qwen3:32b', 'gemma4:12b'], onThisComputer: true }],
    chosen: null,
  },
}

/** Maple Mac once its yes and its model are in: ready for a local model (as readLocalComputers would say). */
export const MAPLE_READY: LocalComputerView = { deviceId: MAPLE_MAC.deviceId, name: MAPLE_MAC.name, modelLabel: 'qwen3:32b', online: true }

/** Maple Mac once Claude Code is allowed there. */
export const MAPLE_ALLOWED: OwnAgentDevice = { ...MAPLE_MAC, backgroundAgents: ['claude-code'] }

/** That Mac as the Jobs tab's picker sees it (the real ownAgentComputerViews). */
export const ANA_LAPTOP_AGENT: OwnAgentComputerView = ownAgentComputerViews([ANA_LAPTOP], 'claude_code')[0]

/** What Codex says on Ana's MacBook, whose app is older than 0.2.123 (no version known). */
export const CODEX_UPDATE = codexUpdateWords(ANA_LAPTOP.name)

/** Ana's MacBook on app 0.2.123, with Codex allowed there too. */
export const ANA_LAPTOP_CODEX: OwnAgentDevice = { ...ANA_LAPTOP, appVersion: '0.2.123', backgroundAgents: ['claude-code', 'codex'] }

/** A job's model id by its label (from the job's own list), so a fixture names models as people see them. */
export function modelId(key: JobKey, label: string): string {
  const id = jobDefinition(key).models.find((m) => jobModelLabel(m) === label)
  if (!id) throw new Error(`${key} has no model labelled ${label}`)
  return id
}

export function planContext(plan: JobUsagePlan | null, planConnected = false): JobPlanContext {
  return { premiumAllowed: plan === 'paid', chatgptPlan: plan === 'chatgpt', planConnected }
}

function stored(key: JobKey, pick: FixturePick): StoredJobSetting {
  const setting: JobSetting = {
    jobKey: key,
    engine: pick.engine ?? 'ours',
    model: pick.model ?? null,
    effort: pick.effort ?? null,
    deviceId: pick.deviceId ?? null,
    ifUnavailable: pick.rule?.ifUnavailable ?? null,
    waitMinutes: pick.rule?.waitMinutes ?? null,
    waitThen: pick.rule?.waitThen ?? null,
    updatedAt: '2026-12-01T10:00:00.000Z',
  }
  return { setting, stored: 'table' }
}

export const DEFAULT_COSTS: Partial<Record<JobKey, number>> = { main_messages: 4.12, main_scheduled: 0.004, dreamer: 1.87 }

function withCost(job: AiJobView, usd: number | undefined): AiJobView {
  if (usd === undefined) return job
  return { ...job, cost30d: { costUsd: usd, calls: Math.max(1, Math.round(usd * 50)), byModel: [], since: '2026-11-05T00:00:00.000Z' } }
}

/** The builder's context, with the phase 5 computers and every place (the real buildJobPlaces, as the GET route builds it). */
function viewContext(plan: JobUsagePlan | null, planConnected: boolean | undefined, localComputers?: LocalComputerView[], ownAgentDevices?: OwnAgentDevice[]) {
  const places = buildJobPlaces({ plan, planConnected: planConnected === true, devices: ownAgentDevices ?? [], ready: localComputers ?? [] })
  return { plan, planContext: planContext(plan, planConnected), localComputers, ownAgentDevices, places }
}

export function makeResponse(opts: FixtureOptions = {}): AiJobsResponse {
  const plan = opts.plan === undefined ? 'paid' : opts.plan
  const settings = new Map<string, StoredJobSetting>(
    Object.entries(opts.settings ?? {}).map(([key, pick]) => [key, stored(key as JobKey, pick!)]),
  )
  const data = buildAiJobsResponse(settings, { ...viewContext(plan, opts.planConnected, opts.localComputers, opts.ownAgentDevices), settingsAvailable: opts.settingsAvailable ?? true })
  const costs = opts.costs ?? DEFAULT_COSTS
  return {
    ...data,
    earlierCost30d: opts.earlierCost ? { costUsd: opts.earlierCost, calls: Math.max(1, Math.round(opts.earlierCost * 50)), since: '2026-11-05T00:00:00.000Z' } : null,
    groups: data.groups.map((g) => ({ ...g, jobs: g.jobs.map((j) => withCost(j, costs[j.key])) })),
  }
}

/** The row PUT answers with after a save (the real buildJobView). */
export function jobAfterSave(
  key: JobKey,
  pick: FixturePick,
  plan: JobUsagePlan | null = 'paid',
  planConnected = false,
  localComputers?: LocalComputerView[],
  ownAgentDevices?: OwnAgentDevice[],
): AiJobView {
  return buildJobView(jobDefinition(key), stored(key, pick), viewContext(plan, planConnected, localComputers, ownAgentDevices))
}

/** The row DELETE answers with: everything cleared, or (`kept`) what a partial reset leaves. */
export function jobAfterReset(key: JobKey, plan: JobUsagePlan | null = 'paid', kept?: FixturePick, ownAgentDevices?: OwnAgentDevice[]): AiJobView {
  if (kept) return jobAfterSave(key, kept, plan, false, undefined, ownAgentDevices)
  return buildJobView(jobDefinition(key), null, viewContext(plan, false, undefined, ownAgentDevices))
}

export function makeActivity(overrides: Partial<AiJobActivityResponse> = {}): AiJobActivityResponse {
  const now = Date.now()
  const ago = (min: number) => new Date(now - min * 60_000).toISOString()
  const dreamer = jobDefinition('dreamer')
  const main = jobDefinition('main_messages')
  const helpers = jobDefinition('helpers')
  const sonnet = modelId('main_messages', 'Claude Sonnet 5.5')
  return {
    since: ago(7 * 24 * 60),
    running: [
      {
        id: 'run-1',
        jobKey: 'dreamer',
        jobLabel: dreamer.label,
        engine: 'ours',
        model: dreamer.default.model,
        modelLabel: jobModelLabel(dreamer.default.model),
        place: 'server',
        payer: 'credits',
        costUsd: null,
        calls: 4,
        startedAt: ago(3),
        endedAt: null,
        status: 'running',
        fellBackFrom: null,
        link: null,
      },
    ],
    recent: [
      {
        id: 'run-2',
        jobKey: 'main_messages',
        jobLabel: main.label,
        engine: 'ours',
        model: sonnet,
        modelLabel: jobModelLabel(sonnet),
        place: 'server',
        payer: 'credits',
        costUsd: 0.31,
        calls: 12,
        startedAt: ago(95),
        endedAt: ago(90),
        status: 'done',
        fellBackFrom: null,
        link: '/account/chat/example-thread',
      },
      {
        id: 'run-3',
        jobKey: 'helpers',
        jobLabel: helpers.label,
        engine: 'ours',
        model: helpers.default.model,
        modelLabel: jobModelLabel(helpers.default.model),
        place: 'server',
        payer: 'credits',
        costUsd: 0.02,
        calls: 6,
        startedAt: ago(60 * 26),
        endedAt: ago(60 * 26 - 4),
        status: 'failed',
        fellBackFrom: 'local',
        link: null,
      },
    ],
    waiting: [],
    ...overrides,
  }
}

/** Two jobs waiting for a computer (made-up requests and computers). */
export function makeWaiting(): AiJobWaitItem[] {
  const now = Date.now()
  const at = (min: number) => new Date(now + min * 60_000).toISOString()
  const coding = jobDefinition('computer_coding')
  return [
    {
      id: '00000000-0000-4000-8000-00000000a001',
      jobKey: 'computer_coding',
      jobLabel: coding.label,
      label: 'Fix the broken links in the site footer',
      deviceName: 'Studio iMac',
      since: at(-12),
      until: at(48),
      then: 'fallback',
      canRunNow: true,
    },
    {
      id: '00000000-0000-4000-8000-00000000a002',
      jobKey: 'computer_coding',
      jobLabel: coding.label,
      label: 'Update the pricing table to the new plans',
      deviceName: 'Work laptop',
      since: at(-95),
      until: at(265),
      then: 'skip',
      canRunNow: false,
    },
  ]
}
