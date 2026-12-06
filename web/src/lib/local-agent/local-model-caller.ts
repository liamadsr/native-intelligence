/**
 * Who a local-model call is for (src/app/api/internal/local-model/v1/*): a
 * server job's run, authenticated the way its agent authenticates to its own
 * internal routes, as the ChatGPT plan proxy's callers are
 * (src/lib/chatgpt/plan-caller.ts). No new secret: the family's existing
 * internal secret and its verified, unexpired run token must both hold.
 *
 * Two families run a job on a computer's model (docs/plans/models-and-jobs.md,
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
import type { JobKey } from '@/lib/ai/jobs/catalog'
import { deviceOfLocalSlug } from './local-model-wire'
import type { LocalCallSubject } from './local-model-calls'

export type LocalCallerFamily = 'agent_run' | 'utility'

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

const FAMILIES = [
  { family: 'agent_run', secretHeader: AGENT_RUN_SECRET_HEADER, tokenHeader: AGENT_RUN_TOKEN_HEADER, verifySecret: verifyAgentRunSecret, callerOf: agentRunCaller },
  { family: 'utility', secretHeader: UTILITY_SECRET_HEADER, tokenHeader: UTILITY_TOKEN_HEADER, verifySecret: verifyUtilityInternalSecret, callerOf: utilityCaller },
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
}
