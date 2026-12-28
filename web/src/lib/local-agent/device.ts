/**
 * Local agents, the device side: what the desktop relay (the main window's
 * webview, src/hooks/use-local-agent-relay.ts) calls through
 * /api/local-agent/device*, /sessions/[id]/{claim,events,state} and
 * /messages/[id]/ack.
 *
 * Invariant 2 (docs/plans/local-agents.md §1): the server sends the Mac only a
 * start (request text, a grant id, a mode and, for an edit job on a Mac that
 * resolves one, a local branch name: E3), a message, or a stop. Nothing here
 * carries a path or a command to the Mac; the folder mirror is written only
 * from what the Mac itself reports.
 *
 * Session state follows the device's events:
 *   status        → status (completed → waiting: the session stays open)
 *   ask / finish  → last_signal (+ its text)
 *   branch        → branch / commit_sha
 *   error         → error
 * and every upload renews the lease (2 min) and moves the ledger (ledger.ts).
 */

import { pendingLocalCalls, type PendingLocalCall } from './local-model-calls'
import type { SupabaseClient } from '@supabase/supabase-js'
import { ensureMacEnvironment } from '@/lib/environments/mac'
import { BACKGROUND_GRANT, BACKGROUND_WORKERS, backgroundWorkerVersionRefusal, cleanWorkerOffers, codingAgentSpec, isBaseBranch, isMissingColumnError, isMacCapability, isModelChoice, isWorkerId, type MacCapability, type MacWorkerOffer } from '@/lib/environments/types'
import { LEDGER_SILENT_TOOLS, moveTurn, nextTurn, stepFromTool, turnStatus, type LedgerMove } from './ledger'
import { noteDeviceBeat } from './presence'
import { isGithubPullRequestUrl, isSessionBranch } from './pull-request'
import {
  LEASE_MS,
  LEASE_RENEW_BELOW_MS,
  LOCAL_AGENT_REQUEST_MAX_BYTES,
  LOOP_QUEUED_TTL_MS,
  LocalAgentError,
  UNATTENDED_KEY_PREFIX,
  ACTION_JOB_KEY_PREFIX,
  SESSION_SELECT,
  isBackgroundSession,
  isCodeJob,
  isUnattendedKey,
  isUuid,
  ledgerSessionOf,
  pushWasAllowed,
  reapIfStale,
  recordLocalModel,
  recordPullRequest,
  repoOfPullRequestUrl,
  requestStop,
  moveCardOnBegin,
  settleActionRunStatus,
  staleness,
  type DbSession,
  type LocalAgentMode,
  type LocalAgentStatus,
} from './store'
import { chatTurnOfKey } from './chat-turn-key'
import { ownAgentTaskOfKey } from './own-agent-task-key'
import { codeJobClaimRequest } from './code-thread'
import { cleanLocalModels, mirrorBackgroundAgents, mirrorLocalModels, takeLocalModelRequests, type LocalModelsReport, type PendingLocalModelRequestOut } from './local-models'
import { revivalRefusedReason } from './transcript-view'

type Svc = SupabaseClient

export const MAX_GRANTS = 200
export const MAX_DEVICES = 10
export const MAX_EVENTS_PER_UPLOAD = 200
/** A device event's string fields are capped at this (the launcher already truncates tool I/O to 2-4 KB). */
const EVENT_STRING_MAX = 8000
const RUN_ID_RE = /^[A-Za-z0-9_.:-]{1,200}$/

function nowIso(now = Date.now()): string {
  return new Date(now).toISOString()
}

function str(v: unknown, max: number): string | null {
  if (typeof v !== 'string') return null
  const t = v.trim()
  return t.length > 0 && t.length <= max ? t : null
}

export function isRunId(v: unknown): v is string {
  return typeof v === 'string' && RUN_ID_RE.test(v)
}

// ── Heartbeat: the device and its grants ────────────────────────────────────

export interface DeviceGrantInput {
  grantId: string
  label: string
  path: string
  mode: LocalAgentMode
  isGit: boolean
}

export interface HeartbeatInput {
  deviceId: string
  name: string
  platform: string
  appVersion: string
  grants: DeviceGrantInput[]
  /** Optional: the jobs Rust reports live. When given, only these sessions' leases are renewed. */
  liveJobIds?: string[]
  /**
   * Migration 420: sent by the add-folder path only (a native folder pick on
   * this Mac). Brings a removed Mac back; every other beat from a removed Mac
   * is refused (DEVICE_REMOVED).
   */
  rejoin?: true
  /**
   * What the Mac's app says it can do (E2, user_device.capabilities): only
   * names in MAC_CAPABILITIES, today `baseBranch` (the relay sends it from
   * `local_agent_status`'s `baseBranch: true`). A beat without it clears
   * them, so an older relay or app never keeps a newer one's word.
   * parseHeartbeat always sets it.
   */
  capabilities?: MacCapability[]
  /**
   * The coding agents this Mac offers now (migration 658,
   * `local_agent_status`'s `workers`, cleaned by cleanWorkerOffers), mirrored
   * on its environment so a page elsewhere can offer the choice. Null: the
   * beat didn't say (an older relay or app): not known. parseHeartbeat always
   * sets it.
   */
  workers?: MacWorkerOffer[] | null
  /**
   * The jobs this Mac holds in its line for a free slot (`local_agent_status`'s
   * `queued: true`): claimed, not begun. Their sessions stay `starting` with
   * their lease renewed (they are live), and say so (mac_queued_at). Absent:
   * an older relay or app, which has no line.
   */
  queuedJobIds?: string[]
  /**
   * Its local models (models-and-jobs phase 2, migration 731):
   * `local_models_list`'s answer, cleaned (cleanLocalModels). Absent: the
   * beat didn't say (an older relay or app), and what was said before stays.
   */
  localModels?: LocalModelsReport
  /**
   * Phase 5 (migration 734): the coding agents the person allowed, on this
   * computer's own confirm, to run background jobs here (worker ids, cleaned).
   * Absent: the beat didn't say (an older relay or app), and what was said
   * before stays.
   */
  backgroundAgents?: string[]
}

/** At most this many background agents are kept for a computer (734's check allows 16). */
export const MAX_BACKGROUND_AGENTS = 8

/** A heartbeat's `backgroundAgents`, cleaned: worker ids, each once; null when it isn't a list. Pure. */
export function cleanBackgroundAgents(raw: unknown): string[] | null {
  if (!Array.isArray(raw)) return null
  return [...new Set((raw as unknown[]).slice(0, 64).filter(isWorkerId))].slice(0, MAX_BACKGROUND_AGENTS)
}

/** A removed Mac's heartbeat (environments, "Remove this Mac"): 409 details.code. */
export const DEVICE_REMOVED_CODE = 'DEVICE_REMOVED'
export const DEVICE_REMOVED_REASON = 'This Mac was removed from Native Intelligence. Add a folder on it again to bring it back.'

/** Parse a heartbeat body; throws a bad_request LocalAgentError on anything off-shape. */
export function parseHeartbeat(body: unknown): HeartbeatInput {
  const b = (body ?? {}) as Record<string, unknown>
  if (!isUuid(b.deviceId)) throw new LocalAgentError('bad_request', 'deviceId must be a uuid')
  const name = typeof b.name === 'string' ? b.name.trim().slice(0, 200) : ''
  const platform = typeof b.platform === 'string' ? b.platform.trim().slice(0, 40) : ''
  const appVersion = typeof b.appVersion === 'string' ? b.appVersion.trim().slice(0, 40) : ''
  if (!Array.isArray(b.grants)) throw new LocalAgentError('bad_request', 'grants must be an array')
  if (b.grants.length > MAX_GRANTS) throw new LocalAgentError('bad_request', `at most ${MAX_GRANTS} grants`)
  const seen = new Set<string>()
  const grants: DeviceGrantInput[] = []
  for (const raw of b.grants as unknown[]) {
    const g = (raw ?? {}) as Record<string, unknown>
    const grantId = str(g.grantId, 200)
    const label = str(g.label, 255)
    const path = str(g.path, 4096)
    if (!grantId || !label || !path) throw new LocalAgentError('bad_request', 'each grant needs grantId, label and path')
    if (g.mode !== 'read' && g.mode !== 'edit') throw new LocalAgentError('bad_request', 'grant mode must be read or edit')
    if (seen.has(grantId)) continue
    seen.add(grantId)
    grants.push({ grantId, label, path, mode: g.mode, isGit: g.isGit === true })
  }
  // Known names only, each once; anything else (a newer app's word this
  // server doesn't know, junk, a field of the wrong shape) is dropped, never
  // the beat: a bad capabilities field only means none.
  const rawCaps = Array.isArray(b.capabilities) ? (b.capabilities as unknown[]).slice(0, 50) : []
  const capabilities = [...new Set(rawCaps.filter(isMacCapability))]
  let liveJobIds: string[] | undefined
  if (b.liveJobIds !== undefined) {
    if (!Array.isArray(b.liveJobIds) || b.liveJobIds.length > 500) throw new LocalAgentError('bad_request', 'liveJobIds must be an array')
    liveJobIds = (b.liveJobIds as unknown[]).filter(isUuid)
  }
  let queuedJobIds: string[] | undefined
  if (b.queuedJobIds !== undefined) {
    if (!Array.isArray(b.queuedJobIds) || b.queuedJobIds.length > 500) throw new LocalAgentError('bad_request', 'queuedJobIds must be an array')
    queuedJobIds = (b.queuedJobIds as unknown[]).filter(isUuid)
  }
  const localModels = b.localModels === undefined ? null : cleanLocalModels(b.localModels)
  const backgroundAgents = cleanBackgroundAgents(b.backgroundAgents)
  return {
    ...(backgroundAgents ? { backgroundAgents } : {}),
    ...(queuedJobIds ? { queuedJobIds } : {}),
    ...(localModels ? { localModels } : {}),
    deviceId: b.deviceId,
    name,
    platform,
    appVersion,
    grants,
    capabilities,
    workers: cleanWorkerOffers(b.workers),
    ...(liveJobIds ? { liveJobIds } : {}),
    ...(b.rejoin === true ? { rejoin: true as const } : {}),
  }
}

/**
 * The 60 s heartbeat: upsert the device (last_seen_at), mirror its grants
 * (upsert; revoke any it no longer sends), renew the leases of its working
 * sessions (a long tool call sends no events) and beat their ledger rows.
 * A removed Mac (user_device.removed_at) is refused, unless the beat is a
 * rejoin (a folder just added on it): then it is back, with the same device,
 * folder and environment ids, and its folders' settings.
 */
export async function heartbeat(
  svc: Svc,
  userId: string,
  input: HeartbeatInput,
): Promise<{ folders: Array<{ id: string; grantId: string; label: string; mode: LocalAgentMode; isGit: boolean }> }> {
  const now = Date.now()
  // At most MAX_DEVICES per person (removed Macs don't count): a new or
  // returning device beyond that is refused.
  const { data: known, error: knownError } = await svc.from('user_device').select('id, removed_at, last_seen_at').eq('user_id', userId)
  if (knownError) throw new Error(`devices read failed: ${knownError.message}`)
  const devices = (known ?? []) as Array<{ id: string; removed_at?: string | null; last_seen_at?: string | null }>
  const mine = devices.find((d) => d.id === input.deviceId)
  const isNewDevice = !mine
  const returning = !!mine?.removed_at
  if (returning && !input.rejoin) throw new LocalAgentError('conflict', DEVICE_REMOVED_REASON, { code: DEVICE_REMOVED_CODE })
  const activeOthers = devices.filter((d) => d.id !== input.deviceId && !d.removed_at).length
  if ((isNewDevice || returning) && activeOthers >= MAX_DEVICES) {
    throw new LocalAgentError('conflict', `At most ${MAX_DEVICES} Macs can run local agents; remove one first`, { code: 'TOO_MANY_DEVICES' })
  }
  // Back from an offline spell: wake the jobs waiting for it (presence.ts),
  // once per transition, before this beat moves last_seen_at.
  if (mine && !returning) await noteDeviceBeat(svc, { userId, deviceId: input.deviceId, lastSeenAt: mine.last_seen_at, now })
  const { error: devError } = await svc.from('user_device').upsert(
    {
      user_id: userId,
      id: input.deviceId,
      name: input.name,
      platform: input.platform,
      app_version: input.appVersion,
      last_seen_at: nowIso(now),
      capabilities: input.capabilities ?? [],
      ...(returning ? { removed_at: null } : {}),
    },
    { onConflict: 'user_id,id' },
  )
  if (devError) throw new Error(`device upsert failed: ${devError.message}`)
  // Back from a remove: its environment is live again (same id).
  if (returning) {
    const { error } = await svc
      .from('environment')
      .update({ archived_at: null })
      .eq('kind', 'mac')
      .eq('owner_user_id', userId)
      .eq('device_id', input.deviceId)
    if (error) console.warn('[local-agent] mac environment restore failed:', error.message)
  }
  // Its environment (migration 420) is made with the Mac, on its first beat:
  // one insert, ON CONFLICT DO NOTHING, and nothing on every later beat.
  if (isNewDevice) {
    try {
      await ensureMacEnvironment(svc, userId, input.deviceId, input.name)
    } catch (err) {
      // The environments list makes a missing one on its next read.
      console.warn('[local-agent] mac environment insert failed:', err instanceof Error ? err.message : err)
    }
  }

  if (input.workers !== undefined) await mirrorOfferedWorkers(svc, userId, input.deviceId, input.workers)
  if (input.localModels) await mirrorLocalModels(svc, userId, input.deviceId, input.localModels)
  if (input.backgroundAgents) await mirrorBackgroundAgents(svc, userId, input.deviceId, input.backgroundAgents)

  if (input.grants.length > 0) {
    const { error } = await svc.from('device_folder').upsert(
      input.grants.map((g) => ({
        user_id: userId,
        device_id: input.deviceId,
        grant_id: g.grantId,
        label: g.label,
        path: g.path,
        mode: g.mode,
        is_git: g.isGit,
        revoked_at: null,
      })),
      { onConflict: 'user_id,device_id,grant_id' },
    )
    if (error) throw new Error(`folder mirror failed: ${error.message}`)
  }

  // Revoke what the Mac no longer grants (by row id: grant ids are the Mac's text).
  const { data: current, error: readError } = await svc
    .from('device_folder')
    .select('id, grant_id, label, mode, is_git')
    .eq('user_id', userId)
    .eq('device_id', input.deviceId)
    .is('revoked_at', null)
  if (readError) throw new Error(`folder mirror read failed: ${readError.message}`)
  const sent = new Set(input.grants.map((g) => g.grantId))
  const rows = (current ?? []) as Array<{ id: string; grant_id: string; label: string; mode: LocalAgentMode; is_git: boolean }>
  const gone = rows.filter((r) => !sent.has(r.grant_id)).map((r) => r.id)
  if (gone.length > 0) {
    const { error } = await svc
      .from('device_folder')
      .update({ revoked_at: nowIso(now) })
      .eq('user_id', userId)
      .eq('device_id', input.deviceId)
      .in('id', gone)
    if (error) console.warn('[local-agent] folder revoke failed:', error.message)
    else await endSessionsInFolders(svc, userId, gone, now)
  }

  await renewLeases(svc, userId, input.deviceId, input.liveJobIds, now)
  if (input.queuedJobIds !== undefined) await markMacLine(svc, userId, input.deviceId, input.queuedJobIds, now)

  return {
    folders: rows
      .filter((r) => sent.has(r.grant_id))
      .map((r) => ({ id: r.id, grantId: r.grant_id, label: r.label, mode: r.mode, isGit: r.is_git })),
  }
}

/**
 * A job may wait in the Mac's line this long (since the Mac first reported it
 * there) before the server stops it: each kind its own wait, as on the
 * server's line. A person's start (a card, a chat) six hours, the same a
 * person's job may wait for its Mac (QUEUED_TTL_MS); a loop's fire 15
 * minutes (LOOP_QUEUED_TTL_MS): one begun later would start with nobody
 * expecting it.
 */
export const MAC_LINE_MAX_MS = 6 * 60 * 60_000

/** How long this job may wait in the Mac's line: a loop's fire, LOOP_QUEUED_TTL_MS; anything a person started, MAC_LINE_MAX_MS. */
export function macLineMaxMs(key: string | null | undefined): number {
  return typeof key === 'string' && key.startsWith(UNATTENDED_KEY_PREFIX) ? LOOP_QUEUED_TTL_MS : MAC_LINE_MAX_MS
}

/** Why a job that waited too long in the Mac's line was stopped. */
export function macLineTimeoutReason(mac: string, maxMs = MAC_LINE_MAX_MS): string {
  const wait = maxMs >= 60 * 60_000 ? `${Math.round(maxMs / (60 * 60_000))} hours` : `${Math.round(maxMs / 60_000)} minutes`
  return `It waited ${wait} for a free slot on ${mac || 'your Mac'}, so it was stopped. Press Start again when the Mac has room.`
}

/**
 * What the heartbeat says of the Mac's line (migration 659's mac_queued_at):
 * a job it reports waiting is marked with when it first did; one it no longer
 * reports (begun, or gone) is cleared; one that waited past MAC_LINE_MAX_MS is
 * asked to stop, with the reason. Only this person's `starting` sessions on
 * this device. Best effort: before 659 (no column) it does nothing.
 */
async function markMacLine(svc: Svc, userId: string, deviceId: string, queuedJobIds: string[], now: number): Promise<void> {
  try {
    const { data, error } = await svc
      .from('local_agent_session')
      .select('id, status, mac_queued_at, idempotency_key, device:user_device!local_agent_session_device_fk(name)')
      .eq('user_id', userId)
      .eq('device_id', deviceId)
      .eq('status', 'starting')
    if (isMissingColumnError(error)) return
    if (error) throw new Error(error.message)
    const waiting = new Set(queuedJobIds)
    for (const r of (data ?? []) as Array<{ id: string; mac_queued_at: string | null; idempotency_key?: string | null; device?: { name?: string | null } | null }>) {
      const maxMs = macLineMaxMs(r.idempotency_key)
      const inLine = waiting.has(r.id)
      if (inLine && !r.mac_queued_at) {
        await svc.from('local_agent_session').update({ mac_queued_at: nowIso(now) }).eq('id', r.id).eq('user_id', userId).eq('status', 'starting')
      } else if (!inLine && r.mac_queued_at) {
        await svc.from('local_agent_session').update({ mac_queued_at: null }).eq('id', r.id).eq('user_id', userId)
      } else if (inLine && r.mac_queued_at && Date.parse(r.mac_queued_at) < now - maxMs) {
        await svc
          .from('local_agent_session')
          .update({ error: macLineTimeoutReason(r.device?.name ?? '', maxMs) })
          .eq('id', r.id)
          .eq('user_id', userId)
        await requestStop(svc, userId, r.id)
      }
    }
  } catch (err) {
    console.warn('[local-agent] marking the Mac’s line failed:', err instanceof Error ? err.message : err)
  }
}

/** Whether the "no offered_workers column yet" line was logged (once per process). */
let offeredColumnMissingLogged = false

/**
 * The Mac's offered coding agents onto its environment (migration 658),
 * written only when they changed: one read per beat, a write only on a
 * change. Best effort: a failure is logged and the beat goes on.
 */
async function mirrorOfferedWorkers(svc: Svc, userId: string, deviceId: string, workers: MacWorkerOffer[] | null): Promise<void> {
  try {
    const { data, error } = await svc
      .from('environment')
      .select('id, offered_workers')
      .eq('kind', 'mac')
      .eq('owner_user_id', userId)
      .eq('device_id', deviceId)
      .maybeSingle()
    if (isMissingColumnError(error)) {
      if (!offeredColumnMissingLogged) {
        offeredColumnMissingLogged = true
        console.warn('[local-agent] environment.offered_workers is missing (migration 658 not applied): the Mac’s coding agents aren’t mirrored')
      }
      return
    }
    if (error) throw new Error(error.message)
    const row = data as { id: string; offered_workers?: unknown } | null
    if (!row) return
    if (JSON.stringify(cleanWorkerOffers(row.offered_workers)) === JSON.stringify(workers)) return
    const { error: writeError } = await svc.from('environment').update({ offered_workers: workers }).eq('id', row.id).eq('kind', 'mac')
    if (writeError) throw new Error(writeError.message)
  } catch (err) {
    console.warn('[local-agent] mirroring the Mac’s coding agents failed:', err instanceof Error ? err.message : err)
  }
}

/** Why a removed folder's local agents ended (the panel and read_local_agent show it). */
export const FOLDER_REMOVED = 'Its folder was removed from your environment.'

/**
 * Removing a folder ends its local agents (Liam, 2026-10-21). A turn still in
 * flight is cancelled, ledger row too. An idle one (its turn ended) just ends:
 * its finished turn row (done, or a branch to review) stays as it is, so a
 * removal never wipes a review or posts a "stopped" report for work that
 * finished. The Mac already stopped or parked them before it dropped the grant.
 */
async function endSessionsInFolders(svc: Svc, userId: string, folderIds: string[], now: number): Promise<void> {
  try {
    const { data, error } = await svc
      .from('local_agent_session')
      .select(SESSION_SELECT)
      .eq('user_id', userId)
      .in('folder_id', folderIds)
      .in('status', ['queued', 'starting', 'running', 'waiting', 'interrupted'])
    if (error) throw new Error(error.message)
    for (const r of (data ?? []) as DbSession[]) {
      const { data: ended } = await svc
        .from('local_agent_session')
        .update({ status: 'cancelled', error: FOLDER_REMOVED, stop_requested_at: nowIso(now), ended_at: nowIso(now), lease_expires_at: null })
        .eq('id', r.id)
        .eq('user_id', userId)
        .eq('status', r.status)
        .select(SESSION_SELECT)
        .maybeSingle()
      if (ended && r.status !== 'waiting') await moveTurn(svc, ledgerSessionOf(r), { type: 'cancel' })
      if (ended) await settleActionRunStatus(svc, r, ended as DbSession)
    }
  } catch (err) {
    console.warn('[local-agent] ending a removed folder’s sessions failed:', err instanceof Error ? err.message : err)
  }
}

async function renewLeases(svc: Svc, userId: string, deviceId: string, liveJobIds: string[] | undefined, now: number) {
  try {
    // Only leases that lapse within LEASE_RENEW_BELOW_MS: fewer row updates (and realtime payloads).
    let q = svc
      .from('local_agent_session')
      .update({ lease_expires_at: nowIso(now + LEASE_MS) })
      .eq('user_id', userId)
      .eq('device_id', deviceId)
      .in('status', ['starting', 'running'])
      .lt('lease_expires_at', nowIso(now + LEASE_RENEW_BELOW_MS))
    if (liveJobIds) {
      if (liveJobIds.length === 0) return
      q = q.in('id', liveJobIds)
    }
    const { data } = await q.select(SESSION_SELECT)
    for (const row of (data ?? []) as DbSession[]) {
      if (row.status === 'running') await moveTurn(svc, ledgerSessionOf(row), { type: 'beat' })
    }
  } catch (err) {
    console.warn('[local-agent] lease renewal failed:', err instanceof Error ? err.message : err)
  }
}

// ── Pending work for one device ─────────────────────────────────────────────

export interface PendingWork {
  start: Array<{
    sessionId: string
    grantId: string
    mode: LocalAgentMode
    request: string
    resume: { eveSessionId: string; streamIndex: number } | null
    /** Phase 5 (734): a background job on the person's own coding agent (grantId `background`, mode read, no folder). */
    background?: true
  }>
  messages: Array<{ id: string; sessionId: string; text: string; policy: 'steer' | 'queue'; author: 'agent' | 'person' }>
  stops: Array<{ sessionId: string }>
  /**
   * Settings asking this computer to change its local model (731,
   * local-models.ts): handed over once each. Absent when there is none.
   */
  localModelRequests?: PendingLocalModelRequestOut[]
  /**
   * Server jobs' model calls waiting for this computer's model (733,
   * local-model-calls.ts), oldest first: the relay claims each by id and
   * answers it. Absent when there is none.
   */
  localModelCalls?: Array<{ id: string; waitedOn?: true }>
}

function resumeOf(r: DbSession): { eveSessionId: string; streamIndex: number } | null {
  return r.eve_session_id ? { eveSessionId: r.eve_session_id, streamIndex: r.stream_index ?? 0 } : null
}

/** What this device should do now. Lazy reaping applies; a start in a folder the Mac revoked fails. */
export async function pendingFor(svc: Svc, userId: string, deviceId: string): Promise<PendingWork> {
  if (!isUuid(deviceId)) throw new LocalAgentError('bad_request', 'deviceId must be a uuid')
  const { data, error } = await svc
    .from('local_agent_session')
    .select(SESSION_SELECT)
    .eq('user_id', userId)
    .eq('device_id', deviceId)
    .in('status', ['queued', 'starting', 'running', 'waiting', 'interrupted'])
    .order('created_at', { ascending: true })
    .limit(100)
  if (error) throw new Error(`pending read failed: ${error.message}`)

  const now = Date.now()
  const out: PendingWork = { start: [], messages: [], stops: [] }
  const onDevice: string[] = []
  const sessions = new Map<string, DbSession>()
  for (const raw of (data ?? []) as DbSession[]) {
    const r = staleness(raw, now) ? await reapIfStale(svc, raw, now) : raw
    // Idle for 24 h on the Mac: expired here, so tell the Mac to stop it too.
    if (r.status === 'expired' && (raw.status === 'waiting' || raw.status === 'interrupted')) {
      out.stops.push({ sessionId: r.id })
      continue
    }
    // Interrupted with a live lease: the Mac woke up and holds it again.
    const liveAgain = r.status === 'interrupted' && !!r.lease_expires_at && Date.parse(r.lease_expires_at) >= now
    if (r.status === 'queued') {
      if (r.stop_requested_at) continue
      // A background job (734) has no folder: the computer starts it restricted, in an empty scratch folder.
      if (isBackgroundSession(r)) {
        out.start.push({ sessionId: r.id, grantId: BACKGROUND_GRANT, mode: 'read', request: r.request, resume: resumeOf(r), background: true })
        continue
      }
      if (r.folder?.revoked_at || !r.folder?.grant_id) {
        await failSession(svc, r, 'This folder is no longer granted on your Mac.')
        continue
      }
      out.start.push({ sessionId: r.id, grantId: r.folder.grant_id, mode: r.mode, request: r.request, resume: resumeOf(r) })
    } else if (r.status === 'starting' || r.status === 'running' || r.status === 'waiting' || liveAgain) {
      onDevice.push(r.id)
      sessions.set(r.id, r)
      if (r.stop_requested_at) out.stops.push({ sessionId: r.id })
    }
  }

  if (onDevice.length > 0) {
    const { data: msgs, error: msgError } = await svc
      .from('local_agent_message')
      .select('id, session_id, text, policy, author, idempotency_key, created_at')
      .eq('user_id', userId)
      .eq('status', 'pending')
      .in('session_id', onDevice)
      .order('created_at', { ascending: true })
      .limit(200)
    if (msgError) throw new Error(`pending messages read failed: ${msgError.message}`)
    const stopping = new Set(out.stops.map((s) => s.sessionId))
    for (const m of (msgs ?? []) as PendingMessageRow[]) {
      if (stopping.has(m.session_id)) continue
      // A loop's request the Mac didn't take in its 15 minutes (it slept, say)
      // never runs later, with nobody expecting it.
      if (isLoopStart(m) && Date.parse(m.created_at) < now - LOOP_QUEUED_TTL_MS) {
        const session = sessions.get(m.session_id)
        if (session) await expireLoopMessage(svc, userId, m, session)
        continue
      }
      out.messages.push({ id: m.id, sessionId: m.session_id, text: m.text, policy: m.policy, author: m.author })
    }
  }
  const asks = await takeLocalModelRequests(svc, userId, deviceId, now)
  if (asks.length > 0) out.localModelRequests = asks
  // Best effort: before 733 (no table) or on a failed read, the calls wait for the next poll.
  const calls = await pendingLocalCalls(svc, userId, deviceId, now).catch(() => [] as PendingLocalCall[])
  // `waitedOn` only when true: a page before it reads the id alone.
  if (calls.length > 0) out.localModelCalls = calls.map((c) => (c.waitedOn ? { id: c.id, waitedOn: true } : { id: c.id }))
  return out
}

type PendingMessageRow = {
  id: string
  session_id: string
  text: string
  policy: 'steer' | 'queue'
  author: 'agent' | 'person'
  idempotency_key: string | null
  created_at: string
}

/** An unattended request (a loop's, an action's Start) that joined a live job (store.ts claimFolder keys it `start:<its key>`). */
function isLoopStart(m: Pick<PendingMessageRow, 'idempotency_key'>): boolean {
  return typeof m.idempotency_key === 'string' && m.idempotency_key.startsWith('start:') && isUnattendedKey(m.idempotency_key.slice('start:'.length))
}

/** Why a loop's request that joined a job was dropped (the thread and the ledger say it). */
export const LOOP_MESSAGE_EXPIRED = "your Mac didn't take it within 15 minutes, so the loop's request was dropped"

/**
 * Drop a loop's request the Mac didn't take in time: the message fails (CAS
 * on pending), the thread says so, a turn queued behind the one running no
 * longer opens for it, and a turn opened for it (still queued, never started,
 * no other message on its way) fails, which reports in the chat.
 */
async function expireLoopMessage(svc: Svc, userId: string, m: PendingMessageRow, r: DbSession): Promise<void> {
  const { data } = await svc
    .from('local_agent_message')
    .update({ status: 'failed', error: LOOP_MESSAGE_EXPIRED })
    .eq('id', m.id)
    .eq('user_id', userId)
    .eq('status', 'pending')
    .select('id')
    .maybeSingle()
  if (!data) return
  try {
    await svc.from('local_agent_event').insert({
      session_id: r.id,
      user_id: userId,
      source: 'server',
      kind: 'error',
      payload: { kind: 'error', message: `Your Mac couldn't take a message: ${LOOP_MESSAGE_EXPIRED}`, messageId: m.id },
    })
    if (r.pending_turn_text === m.text) {
      await svc.from('local_agent_session').update({ pending_turn_text: null }).eq('id', r.id).eq('user_id', userId).eq('pending_turn_text', m.text)
    }
    // A queued turn with no other message on its way was opened for this one.
    const { data: others } = await svc.from('local_agent_message').select('id').eq('session_id', r.id).eq('user_id', userId).eq('status', 'pending').limit(1)
    const ledger = ledgerSessionOf(r)
    if (((others ?? []) as unknown[]).length === 0 && (await turnStatus(svc, ledger)) === 'queued') {
      await moveTurn(svc, ledger, { type: 'fail', message: `Not run: ${LOOP_MESSAGE_EXPIRED}.` })
    }
    // An action's re-Start that joined this job and never ran: its turn is
    // over, so the action it marked working settles (store.ts).
    await settleDroppedStart(svc, userId, r.id, m.idempotency_key)
  } catch (err) {
    console.warn('[local-agent] dropping a late loop request failed:', err instanceof Error ? err.message : err)
  }
}

/** The message key an action's Start that joined a job carries (store.ts claimFolder: `start:<its key>`). */
function isActionStartMessage(key: string | null | undefined): boolean {
  return typeof key === 'string' && key.startsWith(`start:${ACTION_JOB_KEY_PREFIX}`)
}

/**
 * A joined action Start that never reached the Mac (dropped after 15
 * minutes, or its delivery failed): the job's turn for it is over, so the
 * action settles from the job as it is now (settleActionRunStatus, which
 * leaves it while anything else is on its way).
 */
async function settleDroppedStart(svc: Svc, userId: string, sessionId: string, messageKey: string | null | undefined): Promise<void> {
  if (!isActionStartMessage(messageKey)) return
  const { data } = await svc.from('local_agent_session').select(SESSION_SELECT).eq('id', sessionId).eq('user_id', userId).maybeSingle()
  if (data) await settleActionRunStatus(svc, null, data as DbSession)
}

async function failSession(svc: Svc, r: DbSession, message: string): Promise<void> {
  const { data } = await svc
    .from('local_agent_session')
    .update({ status: 'failed', error: message, ended_at: nowIso(), lease_expires_at: null })
    .eq('id', r.id)
    .eq('user_id', r.user_id)
    .eq('status', r.status)
    .select(SESSION_SELECT)
    .maybeSingle()
  if (data) {
    await moveTurn(svc, ledgerSessionOf(r), { type: 'fail', message })
    await settleActionRunStatus(svc, r, data as DbSession)
  }
}

// ── Claim ───────────────────────────────────────────────────────────────────

export interface ClaimResult {
  session: DbSession
  grantId: string
  mode: LocalAgentMode
  request: string
  resume: { eveSessionId: string; streamIndex: number } | null
  /** The model the session is recorded on now (migration 418): the relay hands it to the Mac's start and resume. */
  localModel: boolean
  /**
   * A background job (734, phase 5): grantId `background`, mode read, no
   * folder, a worker always. The computer starts it restricted to our tools
   * or refuses (`BACKGROUND_NOT_ALLOWED: …`).
   */
  background: boolean
  /**
   * An edit job's base branch (E3, local_agent_session.base_branch, stamped
   * at its start only for a Mac whose app resolves one): a local branch name
   * the Mac resolves itself (refs/heads/<name>, exact). Null: HEAD, and
   * always for a read job.
   */
  baseBranch: string | null
  /**
   * The coding agent the job runs on (migration 658, local_agent_session.
   * worker, stamped when the chat agent started it): the Mac runs it or
   * refuses with its own sentence. Null: Native Intelligence's own agent.
   */
  worker: string | null
  /**
   * The model and effort the person started it on (721,
   * local_agent_session.requested_model / requested_effort), for its coding
   * agent: the Mac starts the agent on them, every launch, or refuses with
   * its own sentence. Null: the agent's own default.
   */
  model: string | null
  effort: string | null
}

/** A session's model or effort as a claim hands it on (721): the column's shape again, else refused, never dropped. */
export function claimModelChoice(v: string | null | undefined): string | null {
  if (v === null || v === undefined) return null
  if (!isModelChoice(v)) throw new Error('claim failed: the session’s model or effort is not one a Mac names')
  return v
}

/**
 * A session's worker as a claim hands it on: the column's shape again. A
 * value that isn't one is refused (the claim throws), never handed on as
 * null: null would run the job on Native Intelligence's agent instead.
 */
export function claimWorker(row: Pick<DbSession, 'worker'>): string | null {
  if (row.worker === null || row.worker === undefined) return null
  if (!isWorkerId(row.worker)) throw new Error('claim failed: the session’s worker is not a coding agent’s id')
  return row.worker
}

/** A session's base branch as a claim hands it on: an edit job's, the strict pattern again, else null. */
export function claimBaseBranch(row: Pick<DbSession, 'mode' | 'base_branch'>): string | null {
  return row.mode === 'edit' && isBaseBranch(row.base_branch) ? row.base_branch : null
}

/**
 * Why a job on the person's own coding agent (migration 658) failed at its
 * claim: the page that claimed it predates workers (its relay doesn't say
 * `workers: true`), so it would start it on Native Intelligence's agent.
 */
/**
 * Why a job started on a chosen model or effort (721) failed at its claim:
 * the page that claimed it predates them (its relay doesn't say
 * `models: true`), so it would start the agent on its defaults instead.
 */
export const MODEL_PAGE_OUTDATED_REASON =
  'This job was started on a model you chose, and the Native Intelligence window on that Mac is out of date, so it didn’t start. Reload Native Intelligence on that Mac (or update the app), then start it again.'

export const WORKER_PAGE_OUTDATED_REASON =
  'This job is set to run on your own coding agent, and the Native Intelligence window on that Mac is out of date, so it didn’t start. Reload Native Intelligence on that Mac (or update the app), then ask again.'

/** What a claim answers when the Mac runs its own model and the server can't record it (migration 418). */
export const LOCAL_MODEL_UNRECORDED = 'LOCAL_MODEL_UNRECORDED'

/**
 * CAS queued → starting on this device's folder and set the lease. Null when
 * the CAS lost (another claim won, the session moved on, a stop was asked, or
 * it isn't this device's): the route answers 409.
 *
 * `localModel` (teammate plan, decided after the review of #892): a Mac on its
 * own model is recorded in the claim's own write, so C1 narrows the tools for
 * it. When that can't be written (migration 418 not applied) the claim is
 * refused (409 LOCAL_MODEL_UNRECORDED) and the job stays queued: it fails
 * closed. A relay Mac's `false` is written after, error-tolerant.
 */
export async function claimSession(
  svc: Svc,
  userId: string,
  sessionId: string,
  input: {
    deviceId: string
    runId: string
    localModel?: boolean
    /**
     * The claiming page's relay understands `worker` (migration 658). Without
     * it, a job that has one is failed here (WORKER_PAGE_OUTDATED_REASON):
     * an older page would drop the worker and run Native Intelligence's agent.
     */
    workers?: boolean
    /**
     * The claiming page's relay hands on `model` and `effort` (721). Without
     * it, a job that has either is failed here (MODEL_PAGE_OUTDATED_REASON):
     * an older page would drop them and run the agent on its defaults.
     */
    models?: boolean
  },
): Promise<ClaimResult | null> {
  if (!isUuid(sessionId)) throw new LocalAgentError('not_found', 'Local agent not found')
  if (!isUuid(input.deviceId)) throw new LocalAgentError('bad_request', 'deviceId must be a uuid')
  if (!isRunId(input.runId)) throw new LocalAgentError('bad_request', 'runId is required')
  const now = Date.now()
  const { data, error } = await svc
    .from('local_agent_session')
    .update({
      status: 'starting',
      run_id: input.runId,
      claimed_at: nowIso(now),
      lease_expires_at: nowIso(now + LEASE_MS),
      ...(input.localModel === true ? { local_model: true } : {}),
    })
    .eq('id', sessionId)
    .eq('user_id', userId)
    .eq('device_id', input.deviceId)
    .eq('status', 'queued')
    .is('stop_requested_at', null)
    .gt('expires_at', nowIso(now))
    .select(SESSION_SELECT)
    .maybeSingle()
  if (error) {
    if (input.localModel === true && /local_model/.test(error.message ?? '')) {
      throw new LocalAgentError(
        'conflict',
        "This Mac runs its own model, and Native Intelligence can't record that yet, so the job waits. Switch the Mac to Native Intelligence's model to run it now.",
        { code: LOCAL_MODEL_UNRECORDED },
      )
    }
    throw new Error(`claim failed: ${error.message}`)
  }
  if (!data) return null
  const row = data as DbSession
  const background = isBackgroundSession(row)
  if (background) {
    // A background job runs only on a coding agent allowed for them, and only
    // through a page that hands the worker on (it would run our agent unrestricted otherwise).
    if (!isWorkerId(row.worker) || !BACKGROUND_WORKERS.includes(row.worker)) {
      await failSession(svc, row, 'This background job has no coding agent that may run it.')
      return null
    }
    // Codex and GitHub Copilot only on an app that starts them restricted (its version, as it last said).
    if (codingAgentSpec(row.worker)?.minBackgroundVersion) {
      const { data: dev } = await svc.from('user_device').select('name, app_version').eq('id', input.deviceId).eq('user_id', userId).maybeSingle()
      const d = dev as { name?: string | null; app_version?: string | null } | null
      const tooOld = backgroundWorkerVersionRefusal(row.worker, d?.name || 'this computer', d?.app_version ?? null)
      if (tooOld) {
        await failSession(svc, row, tooOld)
        return null
      }
    }
    if (input.workers !== true) {
      await failSession(svc, row, WORKER_PAGE_OUTDATED_REASON)
      return null
    }
  } else if (!row.folder?.grant_id || row.folder.revoked_at) {
    await failSession(svc, row, 'This folder is no longer granted on your Mac.')
    return null
  }
  if (row.worker !== null && row.worker !== undefined && input.workers !== true) {
    await failSession(svc, row, WORKER_PAGE_OUTDATED_REASON)
    return null
  }
  if ((row.requested_model || row.requested_effort) && input.models !== true) {
    await failSession(svc, row, MODEL_PAGE_OUTDATED_REASON)
    return null
  }
  // The ledger row stays `queued` until the Mac's first word (its `starting`
  // status event): a job the Mac holds in its line for a free slot reads
  // "queued" on its card all the way through, server line and Mac line.
  // A relay Mac resets a session a local-model launch had marked (true went in the claim itself).
  if (input.localModel === false && row.local_model === true) await recordLocalModel(svc, userId, row.id, false)
  const localModel = input.localModel ?? row.local_model === true
  return {
    session: row,
    grantId: background ? BACKGROUND_GRANT : row.folder!.grant_id!,
    // Never an edit: the computer gives it no folder of the person's.
    mode: background ? 'read' : row.mode,
    // A Code job's agent learns its manager is the person (code-thread.ts); the stored request stays theirs alone.
    request: isCodeJob(row) ? codeJobClaimRequest(row.request, isWorkerId(row.worker) ? row.worker : null, LOCAL_AGENT_REQUEST_MAX_BYTES) : row.request,
    resume: resumeOf(row),
    localModel,
    background,
    baseBranch: background ? null : claimBaseBranch(row),
    worker: claimWorker(row),
    model: claimModelChoice(row.requested_model),
    effort: claimModelChoice(row.requested_effort),
  }
}

// ── Events ──────────────────────────────────────────────────────────────────

export interface DeviceEventInput {
  seq: number
  event: Record<string, unknown> & { kind: string }
}

/**
 * Kinds only the server writes. A device event of one of these is dropped at
 * the door, so the Mac can never write "the person" (or the Native Intelligence agent) into
 * its own transcript. `branch` is not reserved: Rust makes it.
 */
export const RESERVED_EVENT_KINDS: ReadonlySet<string> = new Set(['inbound'])

/** A device event's whole payload stays under this (migration 410's CHECK is 64 KiB of jsonb text). */
export const EVENT_BYTES_MAX = 48 * 1024

function jsonBytes(v: unknown): number {
  return Buffer.byteLength(JSON.stringify(v) ?? '', 'utf8')
}

/** Text Postgres jsonb accepts: no NUL, no lone surrogate. */
function storable(text: string): string {
  return text.replace(/\u0000/g, '').toWellFormed()
}

function cutText(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, Math.max(0, max - 1)).toWellFormed()}…` : text
}

/**
 * A device event's payload, flattened and capped: strings cut (and made
 * storable), nested values as JSON text, at most 20 fields, and the whole
 * payload within EVENT_BYTES_MAX (the longest fields are cut first). Null for
 * an off-shape event or a reserved kind.
 */
export function sanitizeEvent(event: unknown): (Record<string, unknown> & { kind: string }) | null {
  if (!event || typeof event !== 'object' || Array.isArray(event)) return null
  const e = event as Record<string, unknown>
  const kind = typeof e.kind === 'string' ? e.kind.trim() : ''
  if (!/^[a-z_]{1,40}$/.test(kind) || RESERVED_EVENT_KINDS.has(kind)) return null
  const out: Record<string, unknown> & { kind: string } = { kind }
  let n = 0
  for (const [key, value] of Object.entries(e)) {
    if (key === 'kind' || !/^[A-Za-z_][A-Za-z0-9_]{0,40}$/.test(key)) continue
    if (++n > 20) break
    if (typeof value === 'string') out[key] = cutText(storable(value), EVENT_STRING_MAX)
    else if (typeof value === 'number') out[key] = Number.isFinite(value) ? value : null
    else if (typeof value === 'boolean' || value === null) out[key] = value
    else if (value !== undefined) out[key] = cutText(storable(JSON.stringify(value) ?? ''), EVENT_STRING_MAX)
  }
  // The byte budget: escapes (a control character is six bytes of JSON) and
  // multibyte text can outgrow the character caps. Cut the longest string
  // until the payload fits; bounded by the field count.
  for (let guard = 0; guard < 64; guard++) {
    const size = jsonBytes(out)
    if (size <= EVENT_BYTES_MAX) break
    let longest: string | null = null
    let longestBytes = 0
    for (const [key, value] of Object.entries(out)) {
      if (key === 'kind' || typeof value !== 'string') continue
      const b = jsonBytes(value)
      if (b > longestBytes) {
        longest = key
        longestBytes = b
      }
    }
    if (!longest) break
    const text = out[longest] as string
    const keepBytes = Math.max(0, longestBytes - (size - EVENT_BYTES_MAX) - 64)
    const keepChars = Math.floor((text.length * keepBytes) / Math.max(1, longestBytes))
    out[longest] = keepChars > 0 ? cutText(text, keepChars) : ''
  }
  return out
}

export function parseEventUpload(body: unknown): { runId: string; events: DeviceEventInput[] } {
  const b = (body ?? {}) as Record<string, unknown>
  if (!isRunId(b.runId)) throw new LocalAgentError('bad_request', 'runId is required')
  if (!Array.isArray(b.events)) throw new LocalAgentError('bad_request', 'events must be an array')
  if (b.events.length > MAX_EVENTS_PER_UPLOAD) throw new LocalAgentError('bad_request', `at most ${MAX_EVENTS_PER_UPLOAD} events per upload`)
  const bySeq = new Map<number, DeviceEventInput>()
  for (const raw of b.events as unknown[]) {
    const r = (raw ?? {}) as Record<string, unknown>
    const seq = r.seq
    if (typeof seq !== 'number' || !Number.isInteger(seq) || seq < 0 || seq > 2_000_000_000) {
      throw new LocalAgentError('bad_request', 'each event needs an integer seq')
    }
    const rawKind = (r.event as { kind?: unknown } | null | undefined)?.kind
    // A server-only kind from a device is dropped (not stored, not derived); the rest of the upload stands.
    if (typeof rawKind === 'string' && RESERVED_EVENT_KINDS.has(rawKind.trim())) continue
    const event = sanitizeEvent(r.event)
    if (!event) throw new LocalAgentError('bad_request', 'each event needs a kind')
    if (!bySeq.has(seq)) bySeq.set(seq, { seq, event })
  }
  return { runId: b.runId, events: [...bySeq.values()].sort((a, b) => a.seq - b.seq) }
}

/** The device's job status as the session's. */
export function sessionStatusOf(deviceStatus: unknown): LocalAgentStatus | null {
  switch (deviceStatus) {
    case 'starting':
    case 'running':
    case 'waiting':
    case 'failed':
    case 'cancelled':
    case 'interrupted':
      return deviceStatus
    // A completed job is idle, still open to a message (it is not a server status).
    case 'completed':
      return 'waiting'
    default:
      return null
  }
}

const SETTLED: ReadonlySet<LocalAgentStatus> = new Set(['cancelled', 'failed', 'expired'])
/** A device may still report on these (interrupted: the Mac woke up and carries on). */
const DEVICE_WRITABLE: ReadonlySet<LocalAgentStatus> = new Set(['starting', 'running', 'waiting', 'interrupted'])
const LIVE: ReadonlySet<LocalAgentStatus> = new Set(['starting', 'running'])

export interface Derived {
  patch: Record<string, unknown>
  moves: LedgerMove[]
  status: LocalAgentStatus
  /** The turn ended in this upload with no question: a summary may need the last stored message. */
  needsLastMessage: boolean
  /** The upload ended the turn (turn_end, or a question the turn ended on). */
  turnEnded: boolean
  /** The turn ended on a NEW question in this upload. */
  askedAtEnd: boolean
}

/**
 * Fold one upload's NEW device events (in seq order) into the session's FINAL
 * state and at most one ledger move of each kind: whatever a Mac replays
 * inside one upload, it yields at most one step, one question, one turn end.
 * The moves follow from where the upload leaves the session, never from each
 * status on the way (a replayed running → finish → waiting ×100 is one turn
 * end, and a settled turn is never reopened by a device: ledger.ts).
 * An `interrupted` session that gets any new event of its current run is
 * running again (the Mac woke up), unless the upload says otherwise. Pure.
 */
export function deriveFromEvents(
  row: Pick<DbSession, 'status' | 'last_signal' | 'last_signal_text' | 'error'> & { mode?: LocalAgentMode },
  events: ReadonlyArray<{ kind: string; payload: Record<string, unknown> }>,
  opts: { lastMessage?: string | null; serverAsk?: boolean } = {},
): Derived {
  // The session's open question is the Mac body's to its teammate
  // (message_teammate: the server recorded it as it asked), not one the Mac
  // asked itself (an `ask` it uploaded). Only that one outlives a turn.
  const standing = row.last_signal === 'ask' && opts.serverAsk === true
  let status = row.status
  if (status === 'interrupted' && events.length > 0) status = 'running'
  let lastSignal = row.last_signal
  let lastSignalText = row.last_signal_text
  let lastMessage: string | null = opts.lastMessage ?? null
  let sawMessage = false
  let step: string | null = null
  let askedInBatch: string | null = null
  let endedInBatch = false
  let failure: string | null = null
  const patch: Record<string, unknown> = {}

  for (const { kind, payload } of events) {
    if (SETTLED.has(status)) break
    switch (kind) {
      case 'tool': {
        const name = typeof payload.name === 'string' ? payload.name : 'a tool'
        // The Mac body's teammate tools: the server records what they do.
        if (LEDGER_SILENT_TOOLS.has(name)) break
        step = stepFromTool(name, typeof payload.input === 'string' ? payload.input : '')
        break
      }
      case 'message':
        if (typeof payload.text === 'string' && payload.text.trim()) {
          lastMessage = payload.text
          sawMessage = true
        }
        break
      case 'ask': {
        const q = typeof payload.question === 'string' ? payload.question : ''
        lastSignal = 'ask'
        lastSignalText = q.slice(0, 20_000)
        askedInBatch = q
        break
      }
      case 'finish':
        // The Mac body asked its teammate during this turn (message_teammate:
        // the server set the question as it asked, so it isn't in this batch).
        // The question stands until it's answered; the finish stays in the
        // transcript, and the answer's turn reports when it ends.
        if (standing && lastSignal === 'ask' && askedInBatch === null) break
        lastSignal = 'finish'
        lastSignalText = (typeof payload.summary === 'string' ? payload.summary : '').slice(0, 20_000)
        break
      case 'branch':
        if (typeof payload.branch === 'string' && payload.branch) patch.branch = payload.branch.slice(0, 300)
        if (typeof payload.commit === 'string' && payload.commit) patch.commit_sha = payload.commit.slice(0, 64)
        break
      case 'error':
        if (typeof payload.message === 'string' && payload.message) patch.error = payload.message.slice(0, 4000)
        break
      case 'status': {
        const next = sessionStatusOf(payload.status)
        if (!next) break
        const reason = typeof payload.reason === 'string' && payload.reason ? payload.reason.slice(0, 4000) : null
        if (LIVE.has(next)) {
          // A new turn after an idle one: the last turn's signal is spent.
          // Except the Mac body's question to its teammate, set by the server
          // as it asked (this upload doesn't carry it): only an answer clears
          // that (addMessage), and the upload may simply be late. A question
          // the Mac asked itself is spent like any signal: the turn it runs
          // now (a queued message) is a new one.
          const keep = standing && lastSignal === 'ask' && askedInBatch === null
          if ((status === 'waiting' || status === 'interrupted') && lastSignal && !keep) {
            lastSignal = null
            lastSignalText = null
            askedInBatch = null
          }
          endedInBatch = false
        } else if (next === 'waiting') {
          // Only a turn that ran ends here: a resume of an idle session goes
          // starting → waiting and must not read as "finished".
          if (status === 'running' || status === 'interrupted') endedInBatch = true
        } else if (next === 'failed') {
          failure = reason ?? (patch.error as string | undefined) ?? row.error ?? 'The local agent failed on your Mac.'
          if (reason) patch.error = reason
        }
        status = next
        break
      }
      default:
        break
    }
  }

  const moves: LedgerMove[] = []
  let needsLastMessage = false
  let turnEnded = false
  let askedAtEnd = false
  if (!SETTLED.has(row.status)) {
    if (status === 'failed') moves.push({ type: 'fail', message: failure ?? row.error ?? 'The local agent failed on your Mac.' })
    else if (status === 'cancelled') moves.push({ type: 'cancel' })
    else if (status === 'interrupted') moves.push({ type: 'interrupted' })
    else if (status === 'waiting') {
      if (lastSignal === 'ask') {
        if (askedInBatch !== null) {
          moves.push({ type: 'ask', question: askedInBatch })
          askedAtEnd = true
          turnEnded = true
        }
      } else if (endedInBatch) {
        const summary = lastSignal === 'finish' ? lastSignalText : lastMessage
        if (!summary && !sawMessage && lastSignal !== 'finish') needsLastMessage = true
        // For you holds delivered artifacts only: an EDIT turn that finished
        // (the app commits every finish on its branch) is a review; anything
        // else is done, reported in the chat.
        const review = row.mode === 'edit' && (lastSignal === 'finish' || typeof patch.branch === 'string')
        moves.push({ type: 'turn_end', summary: summary ?? '', review })
        turnEnded = true
      }
    } else if (LIVE.has(status)) {
      const changed = status !== row.status
      moves.push(step !== null || changed ? { type: 'step', text: step ?? (status === 'starting' ? 'Starting on your Mac' : 'Working on your Mac') } : { type: 'beat' })
    }
  }

  if (status !== row.status) patch.status = status
  if (lastSignal !== row.last_signal) patch.last_signal = lastSignal
  if (lastSignalText !== row.last_signal_text) patch.last_signal_text = lastSignalText
  if (SETTLED.has(status) && !SETTLED.has(row.status)) patch.ended_at = nowIso()
  return { patch, moves, status, needsLastMessage, turnEnded, askedAtEnd }
}

/** The latest agent message stored for a session: a turn-end summary when the batch held none. */
async function lastStoredMessage(svc: Svc, userId: string, sessionId: string): Promise<string | null> {
  const { data } = await svc
    .from('local_agent_event')
    .select('payload')
    .eq('session_id', sessionId)
    .eq('user_id', userId)
    .eq('kind', 'message')
    .order('id', { ascending: false })
    .limit(1)
    .maybeSingle()
  const text = (data as { payload?: { text?: unknown } } | null)?.payload?.text
  return typeof text === 'string' ? text : null
}

/**
 * What a main-agent turn that ended with no finish says: the agent's last
 * words since the message that opened the turn (a session may answer many:
 * store.ts continueChatTurnSession), or nothing when it spoke none, or when
 * an error came after them (the row's `error` then says why). An earlier
 * turn's answer is never this one's.
 */
async function lastTurnWords(svc: Svc, userId: string, sessionId: string): Promise<string> {
  const { data } = await svc
    .from('local_agent_event')
    .select('kind, payload')
    .eq('session_id', sessionId)
    .eq('user_id', userId)
    .in('kind', ['message', 'inbound', 'error'])
    .order('id', { ascending: false })
    .limit(1)
    .maybeSingle()
  const row = data as { kind?: string; payload?: { text?: unknown } } | null
  return row?.kind === 'message' && typeof row.payload?.text === 'string' ? row.payload.text : ''
}

/**
 * The session's open question is the Mac body's to its teammate: the newest
 * server `ask` (askTeammate) holds the open question's words, and is newer
 * than the newest device `ask` of the session's current run. Another run's
 * events (a gap-fill after a restart, stored late with higher ids) don't
 * count: they're never derived. And after a relaunch (a new run), the Mac's
 * own question from the run before is invisible here, so the words decide: an
 * old, answered teammate question isn't the one open. An upload's own events
 * are stored before it's derived, so a question in this upload makes it the
 * device's; deriveFromEvents reads that one from the batch.
 */
async function serverAskIsNewest(svc: Svc, row: DbSession): Promise<boolean> {
  const asks = () => svc.from('local_agent_event').select('id, payload').eq('session_id', row.id).eq('user_id', row.user_id).eq('kind', 'ask')
  const [server, device] = await Promise.all([
    asks().eq('source', 'server').order('id', { ascending: false }).limit(SERVER_ASK_SCAN),
    row.run_id ? asks().eq('source', 'device').eq('run_id', row.run_id).order('id', { ascending: false }).limit(1).maybeSingle() : { data: null },
  ])
  // The server ask holding the open question's words: the newest few, since
  // two questions asked at once may land in either order.
  const held = ((server.data ?? []) as Array<{ id?: unknown; payload?: { question?: unknown } | null }>).find(
    (e) => typeof e.id === 'number' && e.payload?.question === row.last_signal_text,
  )
  const d = (device.data as { id?: unknown } | null)?.id
  if (!held) return false
  return typeof d !== 'number' || (held.id as number) > d
}

/** How many of a session's newest server asks the open question's words are looked for in. */
const SERVER_ASK_SCAN = 5

/** The lease patch for a session now in `status`: renewed only when it lapses within LEASE_RENEW_BELOW_MS. */
function leasePatch(row: Pick<DbSession, 'status' | 'lease_expires_at'>, status: LocalAgentStatus, now = Date.now()): Record<string, unknown> {
  if (LIVE.has(status)) {
    const left = row.lease_expires_at ? Date.parse(row.lease_expires_at) - now : -1
    return left < LEASE_RENEW_BELOW_MS ? { lease_expires_at: nowIso(now + LEASE_MS) } : {}
  }
  return row.lease_expires_at ? { lease_expires_at: null } : {}
}

/**
 * Apply derived state to the session (CAS on the status it was read with,
 * retried once on a lost race) and move the ledger. A turn that ends with a
 * queued message waiting (pending_turn_text) opens the next turn, the one
 * place besides addMessage that does. Returns the row as written.
 */
async function applyDerived(
  svc: Svc,
  row: DbSession,
  events: ReadonlyArray<{ kind: string; payload: Record<string, unknown> }>,
  extra: Record<string, unknown>,
): Promise<DbSession> {
  let current = row
  for (let attempt = 0; attempt < 2; attempt++) {
    // A short task (741) answers one too: its last words count when it never finished.
    const answersTurns = !!chatTurnOfKey(current.idempotency_key) || !!ownAgentTaskOfKey(current.idempotency_key)
    const serverAsk = current.last_signal === 'ask' && (await serverAskIsNewest(svc, current))
    let derived = deriveFromEvents(current, events, { serverAsk })
    if (derived.needsLastMessage && !answersTurns) {
      derived = deriveFromEvents(current, events, { serverAsk, lastMessage: await lastStoredMessage(svc, current.user_id, current.id) })
    }
    // A main-agent turn that ended with no finish: its last words are its reply
    // (own-agent-turn-brief.ts followUpText asks for just that). Written as the
    // finish, so an open session with no signal is one that hasn't answered.
    if (answersTurns && derived.turnEnded && !derived.askedAtEnd && !('last_signal' in derived.patch ? derived.patch.last_signal : current.last_signal)) {
      derived.patch.last_signal = 'finish'
      derived.patch.last_signal_text = (await lastTurnWords(svc, current.user_id, current.id)).slice(0, 20_000)
    }
    const nextTurnText = derived.turnEnded && !derived.askedAtEnd ? current.pending_turn_text ?? null : null
    const patch: Record<string, unknown> = {
      ...extra,
      ...derived.patch,
      ...leasePatch(current, derived.status),
      ...(derived.turnEnded && current.pending_turn_text ? { pending_turn_text: null } : {}),
    }
    let written: DbSession | null = current
    if (Object.keys(patch).length > 0) {
      const { data } = await svc
        .from('local_agent_session')
        .update(patch)
        .eq('id', current.id)
        .eq('user_id', current.user_id)
        .eq('status', current.status)
        .select(SESSION_SELECT)
        .maybeSingle()
      written = (data as DbSession | null) ?? null
    }
    if (written) {
      let ledger = ledgerSessionOf(written)
      for (const move of derived.moves) ledger = await moveTurn(svc, ledger, move)
      if (nextTurnText) await nextTurn(svc, ledger, { text: nextTurnText, status: 'queued' })
      // An action's Mac job (environments E2): its turn ended, it failed or
      // it was stopped, so the action's run status settles (store.ts), only
      // when this ended the job's own working turn: one that ran in this
      // upload, or that was open before it. (Not when a queued message opens
      // its next turn: it works on.)
      const ranHere = derived.turnEnded || events.some((e) => e.kind === 'status' && (e.payload.status === 'running' || e.payload.status === 'starting'))
      if (!nextTurnText && (written.status !== current.status || derived.turnEnded)) await settleActionRunStatus(svc, ranHere ? null : current, written)
      // A card's job began: its card leaves Backlog / Todo (store.ts moveCardOnBegin).
      await moveCardOnBegin(svc, current, written)
      return written
    }
    const { data: fresh } = await svc
      .from('local_agent_session')
      .select(SESSION_SELECT)
      .eq('id', current.id)
      .eq('user_id', current.user_id)
      .maybeSingle()
    if (!fresh) return current
    current = fresh as DbSession
    if (!DEVICE_WRITABLE.has(current.status)) return current
  }
  return current
}

/** Postgres refusals a retry can't fix (a CHECK, untranslatable text, bad JSON): 400, so the relay drops the batch. */
const REFUSED_SQLSTATES: ReadonlySet<string> = new Set(['23514', '22P05', '22021', '22P02', '22001'])

/**
 * Store a batch of device events (deduped on session, run, seq: a retried or
 * overlapping upload inserts nothing twice), derive the session's state from
 * the NEW events of its current run past the highest seq stored (a late older
 * batch can't reopen a turn), renew the lease and move the ledger. Events of
 * an older run (a gap-fill after a restart) are stored for the transcript
 * only; a settled session's are discarded.
 */
export async function ingestEvents(
  svc: Svc,
  userId: string,
  sessionId: string,
  input: { runId: string; events: DeviceEventInput[] },
): Promise<{ stopRequested: boolean; inserted: number }> {
  if (!isUuid(sessionId)) throw new LocalAgentError('not_found', 'Local agent not found')
  const { data: found, error } = await svc
    .from('local_agent_session')
    .select(SESSION_SELECT)
    .eq('id', sessionId)
    .eq('user_id', userId)
    .maybeSingle()
  if (error) throw new Error(`session read failed: ${error.message}`)
  if (!found) throw new LocalAgentError('not_found', 'Local agent not found')
  const row = found as DbSession
  // Settled: nothing more to keep, but the pull request of a push the person
  // allowed before it ended (C5: a stop, or another chat taking the folder,
  // mid-push). OK either way, so the relay moves on.
  if (input.events.length > 0 && SETTLED.has(row.status)) {
    const prs = input.events.filter((e) => e.event.kind === 'pull_request')
    if (prs.length > 0 && row.mode === 'edit' && (await pushWasAllowed(svc, row))) {
      const { data: kept } = await svc
        .from('local_agent_event')
        .upsert(
          prs.map((e) => ({ session_id: row.id, user_id: userId, source: 'device', run_id: input.runId, seq: e.seq, kind: e.event.kind, payload: e.event })),
          { onConflict: 'session_id,run_id,seq', ignoreDuplicates: true },
        )
        .select('seq, kind, payload')
      const fresh = (kept ?? []) as Array<{ kind: string; payload: Record<string, unknown> }>
      await keepPullRequest(svc, row, fresh)
      return { stopRequested: !!row.stop_requested_at, inserted: fresh.length }
    }
  }
  // Settled (or never claimed): nothing more to keep. OK, so the relay moves on.
  if (input.events.length === 0 || SETTLED.has(row.status) || (row.status === 'queued' && row.run_id === null)) {
    return { stopRequested: !!row.stop_requested_at, inserted: 0 }
  }

  const { data: inserted, error: insError } = await svc
    .from('local_agent_event')
    .upsert(
      input.events.map((e) => ({
        session_id: row.id,
        user_id: userId,
        source: 'device',
        run_id: input.runId,
        seq: e.seq,
        kind: e.event.kind,
        payload: e.event,
      })),
      { onConflict: 'session_id,run_id,seq', ignoreDuplicates: true },
    )
    .select('seq, kind, payload')
  if (insError) {
    if (insError.code && REFUSED_SQLSTATES.has(insError.code)) {
      throw new LocalAgentError('bad_request', 'These events cannot be stored', { sqlstate: insError.code })
    }
    throw new Error(`event insert failed: ${insError.message}`)
  }
  const fresh = ((inserted ?? []) as Array<{ seq: number; kind: string; payload: Record<string, unknown> }>).sort(
    (a, b) => a.seq - b.seq,
  )

  // Rust's seq is monotonic per job within one app run and restarts per run
  // (a relaunch starts at 1 again), so the mark (last_seq) only counts for the
  // run it was set on. It moves for the CURRENT run's uploads: onto this run
  // when it belonged to another, or up when this upload went past it.
  const maxSeq = input.events[input.events.length - 1].seq
  const currentRun = row.run_id === input.runId
  const markIsThisRun = row.last_seq_run_id === input.runId && typeof row.last_seq === 'number'
  const seqPatch: Record<string, unknown> =
    currentRun && (!markIsThisRun || maxSeq > (row.last_seq as number))
      ? { last_seq: maxSeq, last_seq_run_id: input.runId }
      : {}

  let after = row
  // Derive only past this run's mark (a late older batch of the same run can't reopen a turn).
  const floor = markIsThisRun ? (row.last_seq as number) : -1
  const derivable = currentRun && DEVICE_WRITABLE.has(row.status) ? fresh.filter((e) => e.seq > floor) : []
  if (derivable.length > 0) {
    after = await applyDerived(svc, row, derivable, seqPatch)
  } else {
    // Nothing new to derive (a duplicate upload, a late older batch, an old run's gap-fill): keep the seq mark and, for the live run, the lease.
    const live = currentRun && LIVE.has(row.status)
    const patch = { ...seqPatch, ...(live ? leasePatch(row, row.status) : {}) }
    if (Object.keys(patch).length > 0) {
      await svc.from('local_agent_session').update(patch).eq('id', row.id).eq('user_id', userId)
    }
    if (live) await moveTurn(svc, ledgerSessionOf(row), { type: 'beat' })
  }
  await keepPullRequest(svc, after, fresh)
  return { stopRequested: !!after.stop_requested_at, inserted: fresh.length }
}

/**
 * The Mac opened (or found) the pull request for the session's own branch
 * (teammate plan C5: Rust's `pull_request` event, gh or the server route):
 * the session keeps its URL. From any run, since a push running at quit is
 * reported at the next launch.
 *
 * Kept whenever its branch is the job's own, whatever GitHub repository it
 * is in (the desktop passes on only its own `pull_request` events, never the
 * agent's): a person who pushes to their fork and opens it there, or whose
 * repository was renamed, keeps it too. A folder not linked yet is linked by
 * the first one (store.ts linkFolderRepo); a folder linked to another
 * repository keeps its link (never re-linked), and one log line says so.
 */
async function keepPullRequest(svc: Svc, row: DbSession, events: ReadonlyArray<{ kind: string; payload: Record<string, unknown> }>): Promise<void> {
  if (row.mode !== 'edit') return
  const pr = events.findLast(
    (e) => e.kind === 'pull_request' && e.payload.ok === true && isGithubPullRequestUrl(e.payload.url) && isSessionBranch(e.payload.branch, row),
  )
  const url = pr?.payload.url as string | undefined
  if (!url || url === row.pr_url) return
  const linked = await folderLinkedRepo(svc, row)
  const repo = repoOfPullRequestUrl(url)
  if (linked && repo && linked.toLowerCase() !== repo.toLowerCase()) {
    loggedOnce(row.id, url, `[local-agent] session ${row.id}'s pull request is in ${repo}, not the folder's linked ${linked}: kept; the folder's link is left as it is (${url})`)
  }
  await recordPullRequest(svc, row.user_id, row.id, url)
}

/** The folder's linked repository: `owner/name`, null when it has none, undefined when it can't be read. */
async function folderLinkedRepo(svc: Svc, row: Pick<DbSession, 'folder_id' | 'user_id'>): Promise<string | null | undefined> {
  if (!isUuid(row.folder_id)) return null
  const { data, error } = await svc.from('device_folder_setting').select('repo_full_name').eq('device_folder_id', row.folder_id).maybeSingle()
  if (error) return undefined
  const repo = (data as { repo_full_name?: unknown } | null)?.repo_full_name
  return typeof repo === 'string' && repo.trim() ? repo.trim() : null
}

/** Pull requests already logged (a replayed upload logs nothing new). Bounded. */
const PR_LOGGED = new Set<string>()
function loggedOnce(sessionId: string, url: string, line: string): void {
  const key = `${sessionId} ${url}`
  if (PR_LOGGED.has(key)) return
  if (PR_LOGGED.size >= 1000) PR_LOGGED.clear()
  PR_LOGGED.add(key)
  console.warn(line)
}

// ── State lines (session, cursor, process exit) ─────────────────────────────

export interface StateUpdate {
  runId: string
  /**
   * Rebind: the run the session is bound to now (the claim's provisional run,
   * or the run a resume replaced). Rust mints the real run id only inside
   * local_agent_start / local_agent_resume, after the claim returned the
   * model token, so the relay claims with a provisional id P and then sends
   * `{runId: R, previousRunId: P}`.
   */
  previousRunId?: string
  /** Optional: when given, it must be the session's device. */
  deviceId?: string
  eveSessionId?: string
  streamIndex?: number
  status?: LocalAgentStatus
  error?: string
}

export function parseStateUpdate(body: unknown): StateUpdate {
  const b = (body ?? {}) as Record<string, unknown>
  if (!isRunId(b.runId)) throw new LocalAgentError('bad_request', 'runId is required')
  const out: StateUpdate = { runId: b.runId }
  if (b.previousRunId !== undefined && b.previousRunId !== null) {
    if (!isRunId(b.previousRunId)) throw new LocalAgentError('bad_request', 'invalid previousRunId')
    out.previousRunId = b.previousRunId
  }
  if (b.deviceId !== undefined && b.deviceId !== null) {
    if (!isUuid(b.deviceId)) throw new LocalAgentError('bad_request', 'deviceId must be a uuid')
    out.deviceId = b.deviceId
  }
  if (b.eveSessionId !== undefined && b.eveSessionId !== null) {
    if (typeof b.eveSessionId !== 'string' || !/^[A-Za-z0-9_.:-]{1,200}$/.test(b.eveSessionId)) {
      throw new LocalAgentError('bad_request', 'invalid eveSessionId')
    }
    out.eveSessionId = b.eveSessionId
  }
  if (b.streamIndex !== undefined && b.streamIndex !== null) {
    if (typeof b.streamIndex !== 'number' || !Number.isInteger(b.streamIndex) || b.streamIndex < 0) {
      throw new LocalAgentError('bad_request', 'invalid streamIndex')
    }
    out.streamIndex = b.streamIndex
  }
  if (b.status !== undefined && b.status !== null) {
    const s = sessionStatusOf(b.status)
    if (!s) throw new LocalAgentError('bad_request', 'invalid status')
    out.status = s
  }
  if (typeof b.error === 'string' && b.error.trim()) out.error = b.error.trim().slice(0, 4000)
  return out
}

/**
 * The launcher's `session` / `cursor` lines and process exits. Only the
 * session's current run may write; another run's line is ignored
 * (`applied: false`). With `previousRunId`, the line first rebinds the
 * session from that run to `runId` (CAS on run_id, a device-writable status
 * and, when `deviceId` is given, the session's device), then applies.
 */
export async function updateState(
  svc: Svc,
  userId: string,
  sessionId: string,
  input: StateUpdate,
): Promise<{ applied: boolean; stopRequested: boolean }> {
  if (!isUuid(sessionId)) throw new LocalAgentError('not_found', 'Local agent not found')
  const { data: found, error } = await svc
    .from('local_agent_session')
    .select(SESSION_SELECT)
    .eq('id', sessionId)
    .eq('user_id', userId)
    .maybeSingle()
  if (error) throw new Error(`session read failed: ${error.message}`)
  if (!found) throw new LocalAgentError('not_found', 'Local agent not found')
  let row = found as DbSession
  if (input.deviceId && row.device_id !== input.deviceId) {
    return { applied: false, stopRequested: !!row.stop_requested_at }
  }
  if (input.previousRunId && input.previousRunId !== input.runId && row.run_id !== input.runId) {
    if (row.run_id !== input.previousRunId || !DEVICE_WRITABLE.has(row.status)) {
      return { applied: false, stopRequested: !!row.stop_requested_at }
    }
    const { data: rebound } = await svc
      .from('local_agent_session')
      .update({ run_id: input.runId })
      .eq('id', row.id)
      .eq('user_id', userId)
      .eq('device_id', row.device_id)
      .eq('run_id', input.previousRunId)
      .in('status', [...DEVICE_WRITABLE])
      .select(SESSION_SELECT)
      .maybeSingle()
    if (!rebound) return { applied: false, stopRequested: !!row.stop_requested_at }
    row = rebound as DbSession
  }
  if (row.run_id !== input.runId || !DEVICE_WRITABLE.has(row.status)) {
    return { applied: false, stopRequested: !!row.stop_requested_at }
  }
  const extra: Record<string, unknown> = {}
  if (input.eveSessionId) extra.eve_session_id = input.eveSessionId
  if (input.streamIndex !== undefined) extra.stream_index = input.streamIndex
  if (input.error) extra.error = input.error
  const events = input.status ? [{ kind: 'status', payload: { status: input.status, ...(input.error ? { reason: input.error } : {}) } }] : []
  if (events.length === 0) {
    if (Object.keys(extra).length > 0) {
      await svc.from('local_agent_session').update(extra).eq('id', row.id).eq('user_id', userId).eq('run_id', input.runId)
    }
    return { applied: true, stopRequested: !!row.stop_requested_at }
  }
  const after = await applyDerived(svc, row, events, extra)
  return { applied: true, stopRequested: !!after.stop_requested_at }
}

// ── Message ack ─────────────────────────────────────────────────────────────

/** The Mac delivered (or failed to deliver) a message. Idempotent: an already-acked message answers `changed: false`. */
export async function ackMessage(
  svc: Svc,
  userId: string,
  messageId: string,
  input: { ok: boolean; error?: string | null },
): Promise<{ changed: boolean; status: 'pending' | 'delivered' | 'failed' }> {
  if (!isUuid(messageId)) throw new LocalAgentError('not_found', 'Message not found')
  const patch = input.ok
    ? { status: 'delivered', delivered_at: nowIso(), error: null }
    : { status: 'failed', error: (input.error ?? 'The Mac could not deliver this message.').slice(0, 4000) }
  const { data, error } = await svc
    .from('local_agent_message')
    .update(patch)
    .eq('id', messageId)
    .eq('user_id', userId)
    .eq('status', 'pending')
    .select('id, status, session_id, idempotency_key')
    .maybeSingle()
  if (error) throw new Error(`ack failed: ${error.message}`)
  if (data) {
    const status = (data as { status: 'delivered' | 'failed' }).status
    if (status === 'failed') await undelivered(svc, userId, data as { id: string; session_id?: string; idempotency_key?: string | null }, patch.error as string)
    return { changed: true, status }
  }
  const { data: existing } = await svc
    .from('local_agent_message')
    .select('id, status')
    .eq('id', messageId)
    .eq('user_id', userId)
    .maybeSingle()
  if (!existing) throw new LocalAgentError('not_found', 'Message not found')
  return { changed: false, status: (existing as { status: 'pending' | 'delivered' | 'failed' }).status }
}

/**
 * A revival the Mac refused (store.ts reviveSession; the message's `inbound`
 * event says `revived`): the chat ends again, `cancelled` with the Mac's own
 * reason, which is never continuable (transcript-view.ts isContinuableEnd), so
 * the person's next message starts a new chat. One CAS from the idle state it
 * was revived to, and only while no other message of theirs waits for the
 * Mac (a later one may still reach it). Its open turn is cancelled.
 */
async function endRefusedRevival(svc: Svc, userId: string, row: DbSession, messageId: string, reason: string): Promise<void> {
  if (row.status !== 'waiting') return
  const { data: inbound } = await svc
    .from('local_agent_event')
    .select('payload')
    .eq('session_id', row.id)
    .eq('user_id', userId)
    .eq('source', 'server')
    .eq('kind', 'inbound')
    .order('id', { ascending: false })
    .limit(50)
  const revival = ((inbound ?? []) as Array<{ payload?: Record<string, unknown> | null }>).some(
    (e) => e.payload?.messageId === messageId && e.payload?.revived === true,
  )
  if (!revival) return
  const { data: waiting } = await svc.from('local_agent_message').select('id').eq('session_id', row.id).eq('user_id', userId).eq('status', 'pending').limit(1)
  if ((waiting ?? []).length > 0) return
  const at = nowIso()
  let q = svc
    .from('local_agent_session')
    .update({ status: 'cancelled', error: revivalRefusedReason(reason), ended_at: at, lease_expires_at: null })
    .eq('id', row.id)
    .eq('user_id', userId)
    .eq('status', 'waiting')
    .eq('updated_at', row.updated_at)
  q = row.lease_expires_at ? q.eq('lease_expires_at', row.lease_expires_at) : q.is('lease_expires_at', null)
  const { data: ended } = await q.select(SESSION_SELECT).maybeSingle()
  if (ended) await moveTurn(svc, ledgerSessionOf(ended as DbSession), { type: 'cancel' })
}

/**
 * A message the Mac could not take: a server `error` event in the transcript
 * (the panel and read_local_agent show it) and, when its turn was waiting on
 * it, the ledger parks the turn on "send it again".
 */
async function undelivered(svc: Svc, userId: string, msg: { id: string; session_id?: string; idempotency_key?: string | null }, reason: string): Promise<void> {
  if (!msg.session_id) return
  try {
    const { error } = await svc.from('local_agent_event').insert({
      session_id: msg.session_id,
      user_id: userId,
      source: 'server',
      kind: 'error',
      payload: { kind: 'error', message: `Your Mac couldn't take a message: ${reason}`, messageId: msg.id },
    })
    if (error) console.warn('[local-agent] undelivered event insert failed:', error.message)
    const { data: row } = await svc
      .from('local_agent_session')
      .select(SESSION_SELECT)
      .eq('id', msg.session_id)
      .eq('user_id', userId)
      .maybeSingle()
    if (row) await moveTurn(svc, ledgerSessionOf(row as DbSession), { type: 'undelivered', reason })
    // The message picked an ended chat up again and the Mac can't (its copy tidied, the job gone, the folder unshared): ended again.
    if (row) await endRefusedRevival(svc, userId, row as DbSession, msg.id, reason)
    // An action's re-Start whose delivery failed: its turn is over (store.ts).
    if (row && isActionStartMessage(msg.idempotency_key)) await settleActionRunStatus(svc, null, row as DbSession)
  } catch (err) {
    console.warn('[local-agent] undelivered report failed:', err instanceof Error ? err.message : err)
  }
}
