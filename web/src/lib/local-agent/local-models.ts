/**
 * A computer's local models (docs/plans/models-and-jobs.md, phase 2, migration
 * 731): what its app says it can use, copied by the heartbeat, and Settings
 * asking it to change.
 *
 * The page can only ASK. A request is queued here; the computer's relay
 * picks it up with its pending work (GET /api/local-agent/device/pending,
 * `localModelRequests`), calls `local_models_request_change`, and the
 * desktop shows a native confirm naming the server's address and the model.
 * Only the person's yes there changes model.json; the relay then reports
 * the answer (POST /api/local-agent/device/local-models). A browser on
 * another device asks the same way: the request reaches the computer through
 * its own relay, and the confirm appears on that computer.
 *
 * What the server learns of a local model is its NAME, as a label. Nothing
 * here sends anything to a model server: the addresses are the computer's
 * and are checked there (private only, every address its name resolves to).
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { BACKGROUND_WORKERS, backgroundWorkerVersionRefusal, isMissingColumnError, isWorkerId } from '@/lib/environments/types'
import { ringDoorbell } from './doorbell'
import { LocalAgentError } from './store'

type Svc = SupabaseClient

export const LOCAL_MODEL_REQUEST_STATUSES = ['pending', 'delivered', 'confirmed', 'declined', 'failed', 'expired'] as const
export type LocalModelRequestStatus = (typeof LOCAL_MODEL_REQUEST_STATUSES)[number]

/** A request the computer didn't pick up, or answer, in this long expires. */
export const LOCAL_MODEL_REQUEST_TTL_MS = 10 * 60_000

const MAX_SERVERS = 12
const MAX_MODELS = 50
const MODEL_ID = /^[\x21-\x7e]{1,256}$/
const FIXED_SERVERS = ['ollama', 'lmstudio'] as const

export {
  chosenServerOnThisComputer,
  jobModelsOf,
  MIN_LOCAL_CONTEXT,
  NETWORK_SERVER_NOT_FOR_JOBS,
  type LocalJobModel,
  type LocalModelServerView,
  type LocalModelsReport,
} from './local-models-view'
import type { LocalModelServerView, LocalModelsReport } from './local-models-view'

const str = (v: unknown, max: number): string | null => (typeof v === 'string' && v.length > 0 && v.length <= max && !/[\u0000-\u001f]/.test(v) ? v : null)

/**
 * The shape a server address takes in a request or a report:
 * `http://<host>[:port]`, nothing after it. The computer checks it again
 * (and resolves it); this only keeps junk out.
 */
export function isServerAddress(v: unknown): v is string {
  if (typeof v !== 'string' || v.length > 200) return false
  let url: URL
  try {
    url = new URL(v)
  } catch {
    return false
  }
  return (
    url.protocol === 'http:' &&
    !url.username &&
    !url.password &&
    !url.search &&
    !url.hash &&
    (url.pathname === '/' || url.pathname === '' || url.pathname === '/v1' || url.pathname === '/v1/') &&
    url.hostname.length > 0
  )
}

const cleanNames = (v: unknown): string[] =>
  [...new Set((Array.isArray(v) ? (v as unknown[]) : []).filter((m): m is string => typeof m === 'string' && MODEL_ID.test(m)))].slice(0, MAX_MODELS)

/** A model's window as the computer read it: a whole number of tokens, kept within what a model could have. */
function cleanWindows(v: unknown): Record<string, number> {
  const out: Record<string, number> = {}
  if (!v || typeof v !== 'object' || Array.isArray(v)) return out
  for (const [model, n] of Object.entries(v as Record<string, unknown>).slice(0, MAX_MODELS)) {
    if (MODEL_ID.test(model) && typeof n === 'number' && Number.isInteger(n) && n > 0 && n <= 2_000_000) out[model] = n
  }
  return out
}

/** `local_models_list`'s answer, as the relay sends it: cleaned, or null when it isn't one. */
export function cleanLocalModels(raw: unknown): LocalModelsReport | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const r = raw as Record<string, unknown>
  const servers: LocalModelServerView[] = []
  for (const s of Array.isArray(r.servers) ? (r.servers as unknown[]).slice(0, MAX_SERVERS) : []) {
    if (!s || typeof s !== 'object') continue
    const o = s as Record<string, unknown>
    const kind = o.kind === 'ollama' || o.kind === 'lmstudio' ? o.kind : null
    const id = str(o.id, 200)
    const url = str(o.url, 200)
    if (!kind || !id || !url || !isServerAddress(url)) continue
    if (!(FIXED_SERVERS as readonly string[]).includes(id) && id !== url) continue
    const models = (Array.isArray(o.models) ? (o.models as unknown[]) : [])
      .filter((m): m is string => typeof m === 'string' && MODEL_ID.test(m))
      .slice(0, MAX_MODELS)
    servers.push({
      id,
      name: kind === 'ollama' ? 'Ollama' : 'LM Studio',
      url,
      kind,
      running: o.running === true,
      models: [...new Set(models)],
      addedByYou: o.addedByYou === true,
      onThisComputer: (FIXED_SERVERS as readonly string[]).includes(id) || o.onThisComputer === true,
      refused: str(o.refused, 200),
      installed: o.installed === true,
      diskModels: o.installed === true ? cleanNames(o.diskModels) : [],
      allowed: o.allowed === true,
      contextWindows: cleanWindows(o.contextWindows),
    })
  }
  let chosen: LocalModelsReport['chosen'] = null
  if (r.chosen && typeof r.chosen === 'object') {
    const c = r.chosen as Record<string, unknown>
    const server = str(c.server, 200)
    const model = typeof c.model === 'string' && MODEL_ID.test(c.model) ? c.model : null
    chosen = server && model ? { server, model } : { server: null, model: null }
  }
  return { canRunLocal: r.canRunLocal === true, servers, chosen }
}

/** Copy a heartbeat's report onto the computer. Best effort: before 731 (no column) it does nothing. */
export async function mirrorLocalModels(svc: Svc, userId: string, deviceId: string, report: LocalModelsReport): Promise<void> {
  const { error } = await svc.from('user_device').update({ local_models: report }).eq('user_id', userId).eq('id', deviceId)
  if (error && !isMissingColumnError(error)) console.warn('[local-agent] local models mirror failed:', error.message)
}

/**
 * Copy a heartbeat's background agents (phase 5) onto the computer: the
 * coding agents the person allowed there for background jobs. Best effort:
 * before 734 (no column) it does nothing.
 */
export async function mirrorBackgroundAgents(svc: Svc, userId: string, deviceId: string, agents: string[]): Promise<void> {
  const { error } = await svc.from('user_device').update({ background_agents: agents }).eq('user_id', userId).eq('id', deviceId)
  if (error && !isMissingColumnError(error)) console.warn('[local-agent] background agents mirror failed:', error.message)
}

/** A request's target, checked for shape. */
export interface LocalModelChange {
  /** `relay`, `ollama`, `lmstudio`, or a server address; `off:<id>` to take a server's yes for jobs back. */
  server: string
  model: string | null
  /** A server's yes for jobs (`allow`) or its take-back (`off`): only an app with `localModelPerJob` knows these. */
  serverForJobs?: 'allow' | 'off'
}

/** Parse a change from a page's body; throws a bad_request LocalAgentError. */
export function parseLocalModelChange(body: unknown): LocalModelChange {
  const b = (body ?? {}) as Record<string, unknown>
  const server = typeof b.server === 'string' ? b.server.trim() : ''
  const fixed = server === 'relay' || (FIXED_SERVERS as readonly string[]).includes(server)
  if (!fixed && !isServerAddress(server)) {
    throw new LocalAgentError('bad_request', 'server must be relay, ollama, lmstudio or an address like http://192.168.1.20:11434')
  }
  const model = b.model === undefined || b.model === null || b.model === '' ? null : b.model
  if (model !== null && (typeof model !== 'string' || !MODEL_ID.test(model))) throw new LocalAgentError('bad_request', 'model is not a model name')
  if (server === 'relay' && model) throw new LocalAgentError('bad_request', 'relay takes no model')
  // An address is kept as typed, less a trailing slash or /v1: the computer checks it again.
  const normalized = fixed ? server : server.replace(/\/+$/, '').replace(/\/v1$/, '')
  // Ollama or LM Studio with no model: its yes for jobs (an app with `localModelPerJob`).
  const allow = (server === 'ollama' || server === 'lmstudio') && !model
  return { server: normalized, model: (model as string | null) ?? null, ...(allow ? { serverForJobs: 'allow' as const } : {}) }
}

/**
 * A page's ask about one model server's yes for jobs ("Local models found
 * for you, one per job"): `{ server, jobs: true | false }`. A yes is the
 * computer's confirm; a no (`off:<id>` to the app) needs none. Throws a
 * bad_request LocalAgentError.
 */
export function parseServerForJobs(body: unknown): LocalModelChange {
  const b = (body ?? {}) as Record<string, unknown>
  const server = typeof b.server === 'string' ? b.server.trim() : ''
  const fixed = (FIXED_SERVERS as readonly string[]).includes(server)
  if (!fixed && !isServerAddress(server)) throw new LocalAgentError('bad_request', 'server must be ollama, lmstudio or an added server’s address')
  if (typeof b.jobs !== 'boolean') throw new LocalAgentError('bad_request', 'jobs must be true or false')
  const normalized = fixed ? server : server.replace(/\/+$/, '').replace(/\/v1$/, '')
  return b.jobs ? { server: normalized, model: null, serverForJobs: 'allow' } : { server: `${JOBS_OFF}${normalized}`, model: null, serverForJobs: 'off' }
}

/** What the app takes as `server` for taking a server's yes for jobs back. */
export const JOBS_OFF = 'off:'

/** What an ask is (734): a local model change, or allowing a coding agent for background jobs. */
export type LocalModelRequestKind = 'local_model' | 'background_agent'

export interface LocalModelRequestView {
  id: string
  deviceId: string
  /** `background_agent`: `server` is the worker id and `allow` the ask. */
  kind: LocalModelRequestKind
  allow: boolean | null
  server: string
  model: string | null
  status: LocalModelRequestStatus
  message: string | null
  createdAt: string
  answeredAt: string | null
}

interface RequestRow {
  id: string
  device_id: string
  kind?: string | null
  allow?: boolean | null
  server: string
  model: string | null
  status: LocalModelRequestStatus
  message: string | null
  created_at: string
  answered_at: string | null
}

const REQUEST_SELECT_731 = 'id, device_id, server, model, status, message, created_at, answered_at'
const REQUEST_SELECT = `${REQUEST_SELECT_731}, kind, allow`

function toView(r: RequestRow, now = Date.now()): LocalModelRequestView {
  const open = r.status === 'pending' || r.status === 'delivered'
  const stale = open && Date.parse(r.created_at) < now - LOCAL_MODEL_REQUEST_TTL_MS
  return {
    id: r.id,
    deviceId: r.device_id,
    kind: r.kind === 'background_agent' ? 'background_agent' : 'local_model',
    allow: typeof r.allow === 'boolean' ? r.allow : null,
    server: r.server,
    model: r.model,
    status: stale ? 'expired' : r.status,
    message: stale ? 'Your computer didn’t answer in time. Is the Native Intelligence app open on it?' : r.message,
    createdAt: r.created_at,
    answeredAt: r.answered_at,
  }
}

/**
 * Queue a change for one of the person's own computers, whose app says it
 * can take one (`localModels`), and ring it. One open request per computer:
 * an older open one expires.
 */
export async function requestLocalModelChange(svc: Svc, userId: string, deviceId: string, change: LocalModelChange): Promise<LocalModelRequestView> {
  const { data: device, error } = await svc
    .from('user_device')
    .select('id, capabilities, removed_at')
    .eq('user_id', userId)
    .eq('id', deviceId)
    .maybeSingle()
  if (error) throw new Error(`device read failed: ${error.message}`)
  const d = device as { id: string; capabilities?: string[] | null; removed_at?: string | null } | null
  if (!d || d.removed_at) throw new LocalAgentError('not_found', 'That computer isn’t one of yours.')
  if (!(d.capabilities ?? []).includes('localModels')) {
    throw new LocalAgentError('conflict', 'The Native Intelligence app on that computer can’t change its model from here yet. Update the app.', {
      code: 'APP_TOO_OLD',
    })
  }
  // An older app reads a server with no model as "pick one of its models", and `off:` as no server at all.
  if (change.serverForJobs && !(d.capabilities ?? []).includes('localModelPerJob')) {
    throw new LocalAgentError('conflict', 'The Native Intelligence app on that computer can’t give a model server to jobs yet. Update the app.', {
      code: 'APP_TOO_OLD',
    })
  }
  return queueRequest(svc, userId, deviceId, { server: change.server, model: change.model }, 'local_model')
}

/**
 * One open ask per computer and kind: an older open one of the same kind
 * expires, then the new one is written and the computer rung. Before 734
 * (no `kind`) only model changes exist, and are written as before.
 */
async function queueRequest(
  svc: Svc,
  userId: string,
  deviceId: string,
  fields: { server: string; model: string | null; allow?: boolean },
  kind: LocalModelRequestKind,
): Promise<LocalModelRequestView> {
  const expire = (withKind: boolean) => {
    let q = svc
      .from('local_model_request')
      .update({ status: 'expired', answered_at: new Date().toISOString() })
      .eq('user_id', userId)
      .eq('device_id', deviceId)
      .in('status', ['pending', 'delivered'])
    if (withKind) q = q.eq('kind', kind)
    return q
  }
  const expired = await expire(true)
  const has734 = !isMissingColumnError(expired.error)
  if (!has734) {
    if (kind !== 'local_model') throw new LocalAgentError('conflict', BACKGROUND_UNAVAILABLE, { code: 'NOT_AVAILABLE_YET' })
    await expire(false)
  }
  const { data, error: insertError } = await svc
    .from('local_model_request')
    .insert({
      user_id: userId,
      device_id: deviceId,
      server: fields.server,
      model: fields.model,
      ...(has734 ? { kind, ...(kind === 'background_agent' ? { allow: fields.allow === true } : {}) } : {}),
    })
    .select(has734 ? REQUEST_SELECT : REQUEST_SELECT_731)
    .single()
  if (insertError || !data) throw new Error(`request insert failed: ${insertError?.message ?? 'no row'}`)
  const row = data as unknown as RequestRow
  await ringDoorbell(svc, userId, { reason: 'start', sessionId: row.id })
  return toView(row)
}

/** Background jobs can't be asked for before migration 734. */
export const BACKGROUND_UNAVAILABLE = 'Background jobs on your own coding agent aren’t available yet.'

/** A page's ask about one coding agent and background jobs (phase 5), checked for shape. */
export interface BackgroundAgentChange {
  worker: string
  allow: boolean
}

/** Parse `{ worker, allow }`; throws a bad_request LocalAgentError, or conflict for an agent that can't run background jobs. */
export function parseBackgroundAgentChange(body: unknown): BackgroundAgentChange {
  const b = (body ?? {}) as Record<string, unknown>
  if (!isWorkerId(b.worker)) throw new LocalAgentError('bad_request', 'worker must be a coding agent’s id, like claude-code')
  if (typeof b.allow !== 'boolean') throw new LocalAgentError('bad_request', 'allow must be true or false')
  if (!BACKGROUND_WORKERS.includes(b.worker)) {
    throw new LocalAgentError('conflict', 'That coding agent can’t run background jobs.', { code: 'AGENT_NOT_ALLOWED' })
  }
  return { worker: b.worker, allow: b.allow }
}

/**
 * Ask one of the person's own computers, whose app runs background jobs
 * (`backgroundJobs`), to allow (or stop) a coding agent for them, and ring
 * it. The computer shows its own confirm for a yes; only that yes counts.
 * A yes for Codex or GitHub Copilot needs an app that starts it restricted
 * (Codex 0.2.123 on, GitHub Copilot 0.2.125 on: backgroundWorkerVersionRefusal).
 */
export async function requestBackgroundAgent(svc: Svc, userId: string, deviceId: string, change: BackgroundAgentChange): Promise<LocalModelRequestView> {
  const { data: device, error } = await svc
    .from('user_device')
    .select('id, name, app_version, capabilities, removed_at')
    .eq('user_id', userId)
    .eq('id', deviceId)
    .maybeSingle()
  if (error) throw new Error(`device read failed: ${error.message}`)
  const d = device as { id: string; name?: string | null; app_version?: string | null; capabilities?: string[] | null; removed_at?: string | null } | null
  if (!d || d.removed_at) throw new LocalAgentError('not_found', 'That computer isn’t one of yours.')
  if (!(d.capabilities ?? []).includes('backgroundJobs')) {
    throw new LocalAgentError('conflict', 'The Native Intelligence app on that computer can’t run background jobs yet. Update the app.', {
      code: 'APP_TOO_OLD',
    })
  }
  const tooOld = change.allow ? backgroundWorkerVersionRefusal(change.worker, d.name || 'that computer', d.app_version) : null
  if (tooOld) throw new LocalAgentError('conflict', tooOld, { code: 'APP_TOO_OLD' })
  return queueRequest(svc, userId, deviceId, { server: change.worker, model: null, allow: change.allow }, 'background_agent')
}

/** One of the person's requests, for the page to follow. */
export async function readLocalModelRequest(svc: Svc, userId: string, id: string): Promise<LocalModelRequestView | null> {
  const read = (cols: string) => svc.from('local_model_request').select(cols).eq('user_id', userId).eq('id', id).maybeSingle()
  let res = await read(REQUEST_SELECT)
  if (isMissingColumnError(res.error)) res = await read(REQUEST_SELECT_731)
  if (res.error) throw new Error(`request read failed: ${res.error.message}`)
  return res.data ? toView(res.data as unknown as RequestRow) : null
}

/** One ask handed to the computer with its pending work. */
export interface PendingLocalModelRequestOut {
  id: string
  server: string
  model: string | null
  /** 734: what the ask is (`local_model` before it). */
  kind: LocalModelRequestKind
  /** `background_agent`: allow or stop; null otherwise. */
  allow: boolean | null
}

/**
 * The computer's open requests, for its pending work: each handed over once
 * (`pending` → `delivered`, so a 5 s poll never shows the confirm twice),
 * the newest of each kind only, none older than the TTL. Best effort: before
 * 731 none; before 734 model changes only.
 */
export async function takeLocalModelRequests(svc: Svc, userId: string, deviceId: string, now = Date.now()): Promise<PendingLocalModelRequestOut[]> {
  const since = new Date(now - LOCAL_MODEL_REQUEST_TTL_MS).toISOString()
  const take = (cols: string) =>
    svc
      .from('local_model_request')
      .update({ status: 'delivered' })
      .eq('user_id', userId)
      .eq('device_id', deviceId)
      .eq('status', 'pending')
      .gte('created_at', since)
      .select(cols)
  let res = await take('id, server, model, created_at, kind, allow')
  if (isMissingColumnError(res.error)) res = await take('id, server, model, created_at')
  if (res.error) return []
  const rows = (res.data ?? []) as unknown as Array<{ id: string; server: string; model: string | null; created_at: string; kind?: string | null; allow?: boolean | null }>
  rows.sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at))
  const out: PendingLocalModelRequestOut[] = []
  const seen = new Set<string>()
  for (const r of rows) {
    const kind: LocalModelRequestKind = r.kind === 'background_agent' ? 'background_agent' : 'local_model'
    if (seen.has(kind)) continue
    seen.add(kind)
    out.push({ id: r.id, server: r.server, model: kind === 'local_model' ? r.model : null, kind, allow: kind === 'background_agent' ? r.allow === true : null })
  }
  return out
}

/** The computer's answer to a request it was handed. */
export async function answerLocalModelRequest(
  svc: Svc,
  userId: string,
  deviceId: string,
  id: string,
  outcome: 'confirmed' | 'declined' | 'failed',
  message: string | null,
): Promise<void> {
  const { error } = await svc
    .from('local_model_request')
    .update({ status: outcome, message: message ? message.slice(0, 500) : null, answered_at: new Date().toISOString() })
    .eq('user_id', userId)
    .eq('device_id', deviceId)
    .eq('id', id)
    .in('status', ['pending', 'delivered'])
  if (error) throw new Error(`request answer failed: ${error.message}`)
}
