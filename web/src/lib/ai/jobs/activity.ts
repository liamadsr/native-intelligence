/**
 * What is running now and what ran lately, by job: GET
 * /api/account/ai-jobs/activity (AiJobActivityResponse, activity-types.ts).
 *
 * Running: the person's live agent runs (agent_run, triggered by them) and
 * their computers' live jobs (local_agent_session queued/starting/running).
 *
 * Recent: the last 7 days of the person's usage rows, grouped into rows a
 * person can read: ONE ROW PER RUN when the usage names one (an agent run, a
 * computer's job), else one per job, model, engine, place and payer per
 * hour. Newest first, at most 100. Read through migration 730's grouped
 * function; before 730, from the raw rows (at most 500, grouped here the same
 * way). Rows of no job (embeddings, transcription, quick decisions) are left
 * out: they are the Fixed services, not jobs. A chat or work-run row with no
 * job (usage.ts AMBIGUOUS_FEATURES) is kept with no job, labelled by what it
 * was ('Chat', 'Background work'), never put under a job it may not be.
 *
 * Every read is tolerant: a missing column, table or function, or any error,
 * leaves its part empty rather than failing the page.
 */
import { CHATGPT_PLAN_PROVIDER } from '@/lib/chatgpt/plan-models'
import { AGENT_RUN_LIVE_STATUSES } from '@/lib/agent-run/types'
import type { AiJobActivityItem, AiJobActivityResponse, AiJobActivityStatus } from './activity-types'
import type { AiJobWaitItem } from './wait-types'
import { JOB_ENGINE_LABELS, isJobEngine, isOwnAgentEngine, jobDefinition, jobModelLabel, type JobEngine, type JobKey, type JobPayer, type JobPlace } from './catalog'
import { AMBIGUOUS_FEATURES, JOB_PAYERS, JOB_PLACES, agentRunJobKey, agentRunPlace, jobKeyOfUsageRow, localAgentEngine, payerForEngine } from './usage'

/**
 * A row of the main chat or a work run with no job of its own (written before
 * the ledger, or a turn whose job is not the person's: a teammate's chat):
 * shown under what it was, never under a job it may not be.
 */
const UNSPLIT_FEATURE_LABEL: Readonly<Record<string, string>> = { ai_chat: 'Chat', work_run: 'Background work' }

export const ACTIVITY_WINDOW_DAYS = 7
export const ACTIVITY_RECENT_CAP = 100
export const ACTIVITY_RUNNING_CAP = 50
/** Rows the grouped function returns (before the cap, after grouping). */
export const ACTIVITY_RPC_LIMIT = 300
/** Raw rows read before migration 730 (no grouped function). */
export const ACTIVITY_RAW_LIMIT = 500
export const ACTIVITY_RPC = 'ai_usage_activity'

const LOCAL_LIVE_STATUSES = ['queued', 'starting', 'running'] as const

type DbError = { message: string; code?: string } | null
// The Supabase client, loosely: only the calls made here.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = { rpc: (fn: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: DbError }>; from: (table: string) => any }

/** One grouped usage row (ai_usage_activity), or one raw row read before 730. */
export interface ActivityUsageRow {
  job_key?: string | null
  feature?: string | null
  provider?: string | null
  model?: string | null
  engine?: string | null
  place?: string | null
  payer?: string | null
  fell_back_from?: string | null
  /** 'agent_run:<id>' or 'local_agent_session:<id>' (the function's run_id). */
  run_id?: string | null
  hour?: string | null
  calls?: number | string | null
  cost_usd?: number | string | null
  started_at?: string | null
  ended_at?: string | null
}

function num(v: unknown): number {
  const n = typeof v === 'number' ? v : typeof v === 'string' ? Number(v) : NaN
  return Number.isFinite(n) && n > 0 ? n : 0
}

function jobLabel(job: JobKey | null): string {
  if (!job) return 'Other'
  try {
    return jobDefinition(job).label
  } catch {
    return job
  }
}

function placeOfJob(job: JobKey | null): JobPlace {
  if (!job) return 'server'
  try {
    return jobDefinition(job).place
  } catch {
    return 'server'
  }
}

/** The in-app page of a run, when there is one: an agent run's page. A computer's job has none. */
export function activityLink(runId: string | null): string | null {
  if (!runId) return null
  const [kind, id] = [runId.slice(0, runId.indexOf(':')), runId.slice(runId.indexOf(':') + 1)]
  return kind === 'agent_run' && id ? `/account/agent-runs/${encodeURIComponent(id)}` : null
}

/** A UTC hour, ISO, of a timestamp (the group of a row with no run). */
function hourOf(at: string | null | undefined): string | null {
  const t = typeof at === 'string' ? Date.parse(at) : NaN
  if (!Number.isFinite(t)) return null
  const d = new Date(t)
  d.setUTCMinutes(0, 0, 0)
  return d.toISOString()
}

/**
 * Group usage rows into Activity rows: one per run, else one per job, model,
 * engine, place and payer per hour; rows of no job left out (a jobless chat
 * or work-run row is kept, with no job); newest first,
 * capped. Grouped and raw rows alike (a raw row counts one call). Pure.
 */
export function groupActivity(rows: readonly ActivityUsageRow[], cap: number = ACTIVITY_RECENT_CAP): AiJobActivityItem[] {
  const groups = new Map<string, AiJobActivityItem & { _end: number; _start: number }>()
  for (const row of rows) {
    const job = jobKeyOfUsageRow(row)
    const feature = (row.feature ?? '').trim()
    const unsplit = !job && AMBIGUOUS_FEATURES.has(feature)
    if (!job && !unsplit) continue
    const onPlan = row.provider === CHATGPT_PLAN_PROVIDER
    const engine: JobEngine = isJobEngine(row.engine) ? row.engine : onPlan ? 'chatgpt_plan' : 'ours'
    const place: JobPlace = row.place && (JOB_PLACES as readonly string[]).includes(row.place) ? (row.place as JobPlace) : placeOfJob(job)
    const payer: JobPayer | null =
      row.payer && (JOB_PAYERS as readonly string[]).includes(row.payer) ? (row.payer as JobPayer) : onPlan ? 'chatgpt_plan' : payerForEngine(engine)
    const model = typeof row.model === 'string' && row.model.trim() ? row.model.trim() : null
    const runId = typeof row.run_id === 'string' && row.run_id ? row.run_id : null
    const startedAt = row.started_at ?? null
    const endedAt = row.ended_at ?? row.started_at ?? null
    const start = startedAt ? Date.parse(startedAt) : NaN
    const end = endedAt ? Date.parse(endedAt) : NaN
    if (!Number.isFinite(start) && !Number.isFinite(end)) continue
    const hour = runId ? null : (row.hour ? hourOf(row.hour) : hourOf(startedAt))
    const id = runId
      ? `run:${runId}:${job ?? `feature:${feature}`}:${model ?? ''}`
      : `job:${job ?? `feature:${feature}`}:${model ?? ''}:${engine}:${place}:${payer ?? ''}:${hour ?? ''}${isJobEngine(row.fell_back_from) ? `:from:${row.fell_back_from}` : ''}`
    const calls = Math.floor(num(row.calls ?? 1))
    const cost = num(row.cost_usd)
    const g = groups.get(id)
    if (g) {
      g.calls += calls
      g.costUsd = (g.costUsd ?? 0) + cost
      if (Number.isFinite(start) && start < g._start) {
        g._start = start
        g.startedAt = new Date(start).toISOString()
      }
      if (Number.isFinite(end) && end > g._end) {
        g._end = end
        g.endedAt = new Date(end).toISOString()
      }
      continue
    }
    const s = Number.isFinite(start) ? start : end
    const e = Number.isFinite(end) ? end : start
    groups.set(id, {
      id,
      jobKey: job,
      jobLabel: job ? jobLabel(job) : UNSPLIT_FEATURE_LABEL[feature] ?? jobLabel(null),
      engine,
      model,
      modelLabel: model ? jobModelLabel(model) : null,
      place,
      payer,
      costUsd: cost,
      calls,
      startedAt: new Date(s).toISOString(),
      endedAt: new Date(e).toISOString(),
      status: 'done',
      fellBackFrom: isJobEngine(row.fell_back_from) ? row.fell_back_from : null,
      link: activityLink(runId),
      _start: s,
      _end: e,
    })
  }
  return [...groups.values()]
    .sort((a, b) => b._end - a._end || a.id.localeCompare(b.id))
    .slice(0, cap)
    .map(({ _start: _s, _end: _e, ...item }) => ({ ...item, costUsd: item.costUsd === null ? null : Math.round(item.costUsd * 10000) / 10000 }))
}

/** An agent_run row as read for Running (job_key only once 730 is applied). */
export interface LiveAgentRunRow {
  id: string
  kind?: string | null
  origin?: string | null
  server_helper?: string | null
  status?: string | null
  helper_model?: string | null
  job_key?: string | null
  /** Migration 732: the engine it fell back from. */
  fell_back_from?: string | null
  /** Migration 734: the computer whose own coding agent runs it. */
  own_agent_device_id?: string | null
  created_at?: string | null
  started_at?: string | null
}

/** A live agent run as an Activity row. Pure. */
export function agentRunActivityItem(run: LiveAgentRunRow): AiJobActivityItem {
  const job = agentRunJobKey(run)
  const status: AiJobActivityStatus = run.status === 'queued' || run.status === 'needs_input' ? 'waiting' : 'running'
  const model = typeof run.helper_model === 'string' && run.helper_model ? run.helper_model : null
  // Handed to the person's own coding agent (734): on their computer, on their own plan.
  const ownAgent = typeof run.own_agent_device_id === 'string' && !!run.own_agent_device_id
  return {
    id: `agent_run:${run.id}`,
    jobKey: job,
    jobLabel: jobLabel(job),
    engine: ownAgent ? 'claude_code' : 'ours',
    model: ownAgent ? null : model,
    modelLabel: !ownAgent && model ? jobModelLabel(model) : null,
    place: ownAgent ? 'device' : agentRunPlace(run),
    // Who pays is known only once the Gateway answers, per call (the person's own agent: they do).
    payer: ownAgent ? 'own_agent' : null,
    costUsd: null,
    calls: 0,
    startedAt: run.started_at ?? run.created_at ?? new Date(0).toISOString(),
    endedAt: null,
    status,
    fellBackFrom: isJobEngine(run.fell_back_from) ? run.fell_back_from : null,
    link: `/account/agent-runs/${encodeURIComponent(run.id)}`,
  }
}

/** A local_agent_session row as read for Running. */
export interface LiveLocalSessionRow {
  id: string
  status?: string | null
  worker?: string | null
  local_model?: boolean | null
  requested_model?: string | null
  created_at?: string | null
}

/** A computer's live job as an Activity row: computer coding on the device. Pure. */
export function localSessionActivityItem(row: LiveLocalSessionRow): AiJobActivityItem {
  const engine = localAgentEngine(row)
  const model = typeof row.requested_model === 'string' && row.requested_model ? row.requested_model : null
  return {
    id: `local_agent_session:${row.id}`,
    jobKey: 'computer_coding',
    jobLabel: jobLabel('computer_coding'),
    engine,
    model,
    modelLabel: model ? jobModelLabel(model) : null,
    place: 'device',
    payer: payerForEngine(engine),
    costUsd: null,
    calls: 0,
    startedAt: row.created_at ?? new Date(0).toISOString(),
    endedAt: null,
    status: row.status === 'queued' ? 'waiting' : 'running',
    fellBackFrom: null,
    // No in-app page shows one computer job by its session.
    link: null,
  }
}

/** Postgres / PostgREST: an unknown column (42703 / PGRST204). */
function isMissingColumn(error: DbError): boolean {
  return !!error && (error.code === '42703' || error.code === 'PGRST204')
}

/** Select with `full` columns, falling back to each of `fallbacks` in turn while a column is not there yet. */
async function tolerantSelect<T>(run: (columns: string) => PromiseLike<{ data: unknown; error: DbError }>, full: string, ...fallbacks: string[]): Promise<T[]> {
  let { data, error } = await run(full)
  for (const cols of fallbacks) {
    if (!isMissingColumn(error)) break
    ;({ data, error } = await run(cols))
  }
  if (error) {
    console.warn('[ai-jobs] activity read failed', { code: error.code ?? null, error: error.message })
    return []
  }
  return Array.isArray(data) ? (data as T[]) : []
}

async function readRunning(db: Db, userId: string): Promise<AiJobActivityItem[]> {
  const runsBase = 'id, kind, origin, server_helper, status, helper_model, created_at, started_at'
  const sessionsBase = 'id, status, created_at'
  const [runs, sessions] = await Promise.all([
    tolerantSelect<LiveAgentRunRow>(
      (cols) =>
        db.from('agent_run').select(cols).eq('triggered_by', userId).in('status', [...AGENT_RUN_LIVE_STATUSES])
          .order('created_at', { ascending: false }).limit(ACTIVITY_RUNNING_CAP),
      `${runsBase}, job_key, fell_back_from, own_agent_device_id`,
      `${runsBase}, job_key, fell_back_from`,
      `${runsBase}, job_key`,
      runsBase,
    ).catch(() => []),
    tolerantSelect<LiveLocalSessionRow>(
      (cols) =>
        // A background job (734) is its run's row above, never a computer coding job.
        db.from('local_agent_session').select(cols).eq('user_id', userId).in('status', [...LOCAL_LIVE_STATUSES]).neq('mode', 'background')
          .order('created_at', { ascending: false }).limit(ACTIVITY_RUNNING_CAP),
      `${sessionsBase}, worker, local_model, requested_model`,
      sessionsBase,
    ).catch(() => []),
  ])
  return [...runs.map(agentRunActivityItem), ...sessions.map(localSessionActivityItem)]
    .sort((a, b) => Date.parse(b.startedAt) - Date.parse(a.startedAt))
    .slice(0, ACTIVITY_RUNNING_CAP)
}

/** A raw usage row (before 730) as an ActivityUsageRow: its ledger values from metadata. */
export function rawUsageRowToActivity(row: {
  created_at?: string | null
  feature?: string | null
  provider?: string | null
  model?: string | null
  estimated_cost_usd?: number | string | null
  metadata?: Record<string, unknown> | null
}): ActivityUsageRow {
  const m = row.metadata && typeof row.metadata === 'object' ? row.metadata : {}
  const str = (v: unknown) => (typeof v === 'string' && v ? v : null)
  const agentRun = str(m.agent_run_id)
  const local = str(m.local_agent_session_id)
  return {
    job_key: str(m.job_key),
    feature: row.feature ?? null,
    provider: row.provider ?? null,
    model: row.model ?? null,
    engine: str(m.engine),
    place: str(m.place),
    payer: str(m.payer),
    fell_back_from: str(m.fell_back_from),
    run_id: agentRun ? `agent_run:${agentRun}` : local ? `local_agent_session:${local}` : null,
    calls: 1,
    cost_usd: row.estimated_cost_usd ?? 0,
    started_at: row.created_at ?? null,
    ended_at: row.created_at ?? null,
  }
}

async function readRecent(db: Db, userId: string, since: string): Promise<AiJobActivityItem[]> {
  const { data, error } = await db.rpc(ACTIVITY_RPC, { p_user_id: userId, p_since: since, p_limit: ACTIVITY_RPC_LIMIT })
  if (!error) return groupActivity(Array.isArray(data) ? (data as ActivityUsageRow[]) : [])
  if (error.code !== 'PGRST202' && error.code !== '42883') {
    console.warn('[ai-jobs] activity function failed', { code: error.code ?? null, error: error.message })
    return []
  }
  // Before migration 730: the raw rows, grouped here. Only the metadata keys used.
  const raw = await db
    .from('ai_usage_logs')
    .select('created_at, feature, provider, model, estimated_cost_usd, metadata')
    .eq('user_id', userId)
    .gte('created_at', since)
    .order('created_at', { ascending: false })
    .limit(ACTIVITY_RAW_LIMIT)
  if (raw.error) {
    console.warn('[ai-jobs] activity rows failed', { code: raw.error.code ?? null, error: raw.error.message })
    return []
  }
  return groupActivity((Array.isArray(raw.data) ? raw.data : []).map(rawUsageRowToActivity))
}

/** What a row handed to the person's own coding agent says it ran on. Pure. */
export function ownAgentRanOn(computer: string | null | undefined, engine: JobEngine = 'claude_code'): string {
  return `Your ${JOB_ENGINE_LABELS[isOwnAgentEngine(engine) ? engine : 'claude_code']} on ${computer?.trim() || 'your computer'}`
}

/** The agent run an Activity row is about (`agent_run:<id>`, `run:agent_run:<id>:…`), or null. Pure. */
export function activityRunIdOf(itemId: string): string | null {
  const m = /^(?:run:)?agent_run:([0-9a-f-]{36})/i.exec(itemId)
  return m ? m[1] : null
}

/**
 * Name the agent and the computer on every row that ran on the person's own
 * coding agent ("Your Codex on <name>"): its run's computer (734), then that
 * computer's name; a live run's agent is its session's. Tolerant: a failed
 * read leaves "your computer".
 */
export async function labelOwnAgentRows(db: Db, userId: string, items: AiJobActivityItem[]): Promise<AiJobActivityItem[]> {
  const own = items.filter((i) => i.engine !== null && isOwnAgentEngine(i.engine))
  if (own.length === 0) return items
  const runIds = [...new Set(own.map((i) => activityRunIdOf(i.id)).filter((id): id is string => !!id))]
  const deviceOfRun = new Map<string, string>()
  const engineOfRun = new Map<string, JobEngine>()
  const names = new Map<string, string>()
  try {
    if (runIds.length > 0) {
      const runs = await db.from('agent_run').select('id, own_agent_device_id, own_agent_session_id').eq('triggered_by', userId).in('id', runIds)
      const sessionOfRun = new Map<string, string>()
      for (const r of ((runs?.data ?? []) as Array<{ id: string; own_agent_device_id?: string | null; own_agent_session_id?: string | null }>)) {
        if (r.own_agent_device_id) deviceOfRun.set(r.id, r.own_agent_device_id)
        if (r.own_agent_session_id) sessionOfRun.set(r.id, r.own_agent_session_id)
      }
      const sessionIds = [...new Set(sessionOfRun.values())]
      if (sessionIds.length > 0) {
        const sessions = await db.from('local_agent_session').select('id, worker').eq('user_id', userId).in('id', sessionIds)
        const engineOfSession = new Map<string, JobEngine>()
        for (const r of ((sessions?.data ?? []) as Array<{ id: string; worker?: string | null }>)) {
          const engine = localAgentEngine(r)
          if (engine && isOwnAgentEngine(engine)) engineOfSession.set(r.id, engine)
        }
        for (const [runId, sessionId] of sessionOfRun) {
          const engine = engineOfSession.get(sessionId)
          if (engine) engineOfRun.set(runId, engine)
        }
      }
    }
    const deviceIds = [...new Set(deviceOfRun.values())]
    if (deviceIds.length > 0) {
      const devices = await db.from('user_device').select('id, name').eq('user_id', userId).in('id', deviceIds)
      for (const d of ((devices?.data ?? []) as Array<{ id: string; name?: string | null }>)) names.set(d.id, d.name ?? '')
    }
  } catch {
    // Unnamed: "your computer".
  }
  return items.map((i) => {
    if (i.engine === null || !isOwnAgentEngine(i.engine)) return i
    const runId = activityRunIdOf(i.id)
    const device = runId ? deviceOfRun.get(runId) : undefined
    const engine = (runId ? engineOfRun.get(runId) : undefined) ?? i.engine
    return { ...i, engine, ranOn: ownAgentRanOn(device ? names.get(device) : null, engine) }
  })
}

/** The start of the Recent window, ISO. */
export function activityWindowStart(now: number = Date.now()): string {
  return new Date(now - ACTIVITY_WINDOW_DAYS * 24 * 60 * 60 * 1000).toISOString()
}

/** The whole Activity answer for one person. Never throws: a part that fails is empty. */
export async function readAiJobActivity(
  db: Db,
  userId: string,
  opts: { now?: number; listWaiting?: (db: Db, userId: string) => Promise<AiJobWaitItem[]> } = {},
): Promise<AiJobActivityResponse> {
  const since = activityWindowStart(opts.now)
  const listWaiting = opts.listWaiting ?? (async (d: Db, u: string) => (await import('./waits')).listWaitingJobs(d as never, u))
  const [running, waiting, recent] = await Promise.all([
    readRunning(db, userId).catch(() => []),
    listWaiting(db, userId).catch((err: unknown) => {
      console.warn('[ai-jobs] waits read failed', { error: err instanceof Error ? err.message : String(err) })
      return [] as AiJobWaitItem[]
    }),
    readRecent(db, userId, since).catch((err: unknown) => {
      console.warn('[ai-jobs] activity read failed', { error: err instanceof Error ? err.message : String(err) })
      return []
    }),
  ])
  const [runningNamed, recentNamed] = await Promise.all([
    labelOwnAgentRows(db, userId, running).catch(() => running),
    labelOwnAgentRows(db, userId, recent).catch(() => recent),
  ])
  return { running: runningNamed, waiting, recent: recentNamed, since }
}
