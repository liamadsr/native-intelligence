/**
 * Who a local-model call is for (src/app/api/internal/local-model/v1/*): a
 * server job's run, authenticated the way its agent authenticates to its own
 * internal routes, as the ChatGPT plan proxy's callers are
 * (src/lib/chatgpt/plan-caller.ts). No new secret: the family's existing
 * internal secret and its verified, unexpired run token must both hold.
 *
 * Three families run a job on a computer's model (docs/plans/models-and-jobs.md,
 * phase 4):
 *   - agent_run (the work agent: the Dreamer, helpers, meeting prep): the
 *     run's row in the claimed workspace, the person a member of it, and the
 *     run DISPATCHED to a computer (agent_run.local_model_device_id, stamped
 *     by work-run-execute for a run the person started themselves, with no
 *     teammate or flow). The token's person is the computer's owner.
 *   - utility (one-shots: drafts, memory, notes, the look-ahead): the token
 *     was minted to run on that computer (`local-model/<device>`), for a
 *     person, who is a member of the workspace it names (or exists, with
 *     none).
 *
 *   - chat (the main agent's conversation turns, "Built: conversations on a
 *     local model"): the chat-run token bound to its live rows
 *     (chatRunBinding), its person a member of its workspace, and the turn
 *     one of the person's own home thread (localConversationJob: never a
 *     teammate's chat, a guest, a device ask, a phone call, a relay or the
 *     server's compaction). The computer is never what the caller says: it
 *     is re-read each call from the person's CURRENT setting for the turn's
 *     job (readConversationJobSetting), which must still be a local model
 *     the job may take. Each call is given CHAT_LOCAL_CALL_MS (its `until`).
 *
 *   - live (a meeting's copilot, its notes and the pass after it): the live
 *     agent's turn token was minted to run on that computer
 *     (`local-model/<device>`, by the cloud route from the person's Meetings
 *     setting), for a person who is a member of its workspace. A token past
 *     its call's lease (`notAfter`) verifies no more.
 *
 * The computer is always the token's own person's (the route reads it by
 * (user, device): another person's computer is never reached).
 *
 * Header-only (never a `?token=` query fallback).
 */
import {
  AGENT_RUN_SECRET_HEADER,
  AGENT_RUN_TOKEN_HEADER,
  verifyAgentRunToken,
  verifyInternalSecret as verifyAgentRunSecret,
} from '@/lib/agent-run/agent-run-token'
import {
  UTILITY_SECRET_HEADER,
  UTILITY_TOKEN_HEADER,
  verifyUtilityInternalSecret,
  verifyUtilityToken,
} from '@/lib/eve/utility-run-token'
import { getServiceClient } from '@/lib/admin'
import { workRunJobKey } from '@/lib/agent-run/run-work-spec-rebuild'
import { WORK_RUN_USAGE_FEATURE } from '@/lib/agent-run/work-run-usage'
import { utilityJobKey, UTILITY_KIND_SPECS } from '@/lib/eve/utility/spec'
import { engineSelectableFor, jobDefinition, type JobKey } from '@/lib/ai/jobs/catalog'
import {
  CHAT_RUN_SECRET_HEADER,
  CHAT_RUN_TOKEN_HEADER,
  verifyChatRunToken,
  verifyInternalSecret as verifyChatSecret,
} from '@/lib/chat/chat-run-token'
import { chatRunBinding } from '@/lib/chat/surface-run-guard'
import { CHAT_USAGE_FEATURE } from '@/lib/chat/chat-usage-meter'
import { readConversationJobSetting } from '@/lib/ai/jobs/conversation-setting'
import { CHAT_LOCAL_CALL_MS, localConversationJob, localTurnJob } from '@/lib/ai/jobs/local-route'
import {
  LIVE_AGENT_SECRET_HEADER,
  LIVE_AGENT_TOKEN_HEADER,
  verifyInternalSecret as verifyLiveAgentSecret,
  verifyLiveAgentRunToken,
} from '@/lib/live-agent/live-agent-run-token'
import { deviceOfLocalSlug } from './local-model-wire'
import type { LocalCallSubject } from './local-model-calls'

export type LocalCallerFamily = 'agent_run' | 'utility' | 'chat' | 'live'

export interface LocalModelCaller {
  family: LocalCallerFamily
  userId: string
  workspaceId: string | null
  deviceId: string
  jobKey: JobKey
  /** The usage row's feature (the same the job's own rows carry). */
  feature: string
  subject: LocalCallSubject
  /** Epoch ms the caller stops waiting (a one-shot's one deadline, C7); absent: the route's own time-outs. */
  until?: number
  /** A chat turn's conversation (its usage row names it). */
  conversationId?: string
}

/** A member row for (user, workspace); false on absence or a failed read. */
async function isMember(userId: string, workspaceId: string): Promise<boolean> {
  try {
    const { data, error } = await getServiceClient()
      .from('member')
      .select('id')
      .eq('user_id', userId)
      .eq('workspace_id', workspaceId)
      .maybeSingle<{ id: string }>()
    return !error && !!data
  } catch {
    return false
  }
}

async function userExists(userId: string): Promise<boolean> {
  try {
    const { data, error } = await getServiceClient().auth.admin.getUserById(userId)
    return !error && data.user?.id === userId
  } catch {
    return false
  }
}

type RunRow = { id: string; local_model_device_id: string | null; server_helper: string | null; origin: string | null }

async function agentRunCaller(token: string | null): Promise<LocalModelCaller | null> {
  const claims = verifyAgentRunToken(token)
  // A follow-up chat turn on a settled run is the person talking to it: not the background job.
  if (!claims || claims.chat) return null
  let run: RunRow | null = null
  try {
    const { data, error } = await getServiceClient()
      .from('agent_run')
      .select('id, local_model_device_id, server_helper, origin')
      .eq('id', claims.agentRunId)
      .eq('workspace_id', claims.workspaceId)
      .maybeSingle<RunRow>()
    if (error || !data) return null
    run = data
  } catch {
    return null
  }
  if (!run.local_model_device_id) return null
  if (!(await isMember(claims.userId, claims.workspaceId))) return null
  return {
    family: 'agent_run',
    userId: claims.userId,
    workspaceId: claims.workspaceId,
    deviceId: run.local_model_device_id,
    jobKey: workRunJobKey(run.server_helper, run.origin),
    feature: WORK_RUN_USAGE_FEATURE,
    subject: { kind: 'agent_run', id: run.id },
  }
}

async function utilityCaller(token: string | null): Promise<LocalModelCaller | null> {
  const claims = verifyUtilityToken(token)
  if (!claims?.userId) return null
  const deviceId = deviceOfLocalSlug(claims.model)
  if (!deviceId) return null
  const ok = claims.workspaceId ? await isMember(claims.userId, claims.workspaceId) : await userExists(claims.userId)
  if (!ok) return null
  return {
    family: 'utility',
    userId: claims.userId,
    workspaceId: claims.workspaceId,
    deviceId,
    jobKey: utilityJobKey(claims.kind),
    feature: UTILITY_KIND_SPECS[claims.kind].feature,
    subject: { kind: 'utility' },
    ...(claims.until !== undefined ? { until: claims.until } : {}),
  }
}

async function chatCaller(token: string | null, now = Date.now()): Promise<LocalModelCaller | null> {
  const claims = verifyChatRunToken(token)
  if (!claims) return null
  if (!localConversationJob(claims)) return null
  if ((await chatRunBinding(claims).catch(() => null)) !== 'bound') return null
  if (!(await isMember(claims.userId, claims.workspaceId))) return null
  // The person's chat during one of their own calls follows Meetings (localTurnJob).
  let jobKey = await localTurnJob(getServiceClient(), claims, now)
  if (!jobKey) return null
  // The computer comes from the person's current setting, never from the caller.
  let setting = await readConversationJobSetting(getServiceClient(), claims.userId, jobKey)
  // A call's chat whose Meetings setting is not a computer: the turn can only
  // be here under the conversation's own job (it did not ask as live).
  if (jobKey === 'meetings' && (!setting || setting.engine !== 'local' || !setting.deviceId)) {
    jobKey = localConversationJob(claims)
    if (!jobKey) return null
    setting = await readConversationJobSetting(getServiceClient(), claims.userId, jobKey)
  }
  if (!setting || setting.engine !== 'local' || !setting.deviceId) return null
  if (!engineSelectableFor(jobDefinition(jobKey), 'local')) return null
  return {
    family: 'chat',
    userId: claims.userId,
    workspaceId: claims.workspaceId,
    deviceId: setting.deviceId,
    jobKey,
    feature: CHAT_USAGE_FEATURE,
    // local_model_call's subject is 'agent_run' or 'utility' (migration 733):
    // a chat call is a one-call subject like a utility's, its conversation
    // carried on the usage row.
    subject: { kind: 'utility' },
    until: now + CHAT_LOCAL_CALL_MS,
    conversationId: claims.conversationId,
  }
}

async function liveCaller(token: string | null): Promise<LocalModelCaller | null> {
  const claims = verifyLiveAgentRunToken(token)
  if (!claims) return null
  const deviceId = deviceOfLocalSlug(claims.model)
  if (!deviceId) return null
  if (!(await isMember(claims.userId, claims.workspaceId))) return null
  return {
    family: 'live',
    userId: claims.userId,
    workspaceId: claims.workspaceId,
    deviceId,
    jobKey: 'meetings',
    feature: LIVE_AGENT_USAGE_FEATURE,
    subject: { kind: 'utility' },
    // No call outlives the turn: a call turn's lease, else the token itself.
    until: Math.min(claims.notAfter ?? claims.exp, claims.exp),
  }
}

/** The feature a live turn's usage rows carry (src/app/api/ai/live-agent/route.ts). */
export const LIVE_AGENT_USAGE_FEATURE = 'live_agent'

const FAMILIES = [
  { family: 'agent_run', secretHeader: AGENT_RUN_SECRET_HEADER, tokenHeader: AGENT_RUN_TOKEN_HEADER, verifySecret: verifyAgentRunSecret, callerOf: agentRunCaller },
  { family: 'utility', secretHeader: UTILITY_SECRET_HEADER, tokenHeader: UTILITY_TOKEN_HEADER, verifySecret: verifyUtilityInternalSecret, callerOf: utilityCaller },
  { family: 'chat', secretHeader: CHAT_RUN_SECRET_HEADER, tokenHeader: CHAT_RUN_TOKEN_HEADER, verifySecret: verifyChatSecret, callerOf: (t: string | null) => chatCaller(t) },
  { family: 'live', secretHeader: LIVE_AGENT_SECRET_HEADER, tokenHeader: LIVE_AGENT_TOKEN_HEADER, verifySecret: verifyLiveAgentSecret, callerOf: liveCaller },
] as const

/** The call's job, person and computer, or null: no family, a bad secret, a bad token, or claims that don't bind. */
export async function localModelCallerFrom(request: Request): Promise<LocalModelCaller | null> {
  const family = FAMILIES.find((f) => request.headers.has(f.secretHeader))
  if (!family) return null
  if (!family.verifySecret(request.headers.get(family.secretHeader))) return null
  return family.callerOf(request.headers.get(family.tokenHeader))
}

/** The headers each family authenticates with (the agents' local-model proxies send these; drift-tested). */
export const LOCAL_CALLER_HEADERS: Readonly<Record<LocalCallerFamily, { secret: string; token: string }>> = {
  agent_run: { secret: AGENT_RUN_SECRET_HEADER, token: AGENT_RUN_TOKEN_HEADER },
  utility: { secret: UTILITY_SECRET_HEADER, token: UTILITY_TOKEN_HEADER },
  chat: { secret: CHAT_RUN_SECRET_HEADER, token: CHAT_RUN_TOKEN_HEADER },
  live: { secret: LIVE_AGENT_SECRET_HEADER, token: LIVE_AGENT_TOKEN_HEADER },
}
