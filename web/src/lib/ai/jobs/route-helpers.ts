/**
 * Small pieces the /api/account/ai-jobs routes share. Server only.
 */
import { forbidden } from '@/lib/api-errors'
import { isDeviceToken } from '@/lib/device-tokens'
import type { AgentModelId } from '../agent-model'
import { AGENT_MODEL_JOB } from '../agent-model-store'
import type { StoredJobSetting } from './view'

/**
 * A device token (the ESP32 hardware's `nid_…`) is refused: it is no
 * signed-in session, and a setting can raise the person's spend.
 */
export function deviceTokenRefusal(request: Request): Response | null {
  const header = request.headers.get('authorization') ?? ''
  return header.startsWith('Bearer ') && isDeviceToken(header.slice(7).trim()) ? forbidden('AI job settings are set from a signed-in session') : null
}

/** The main agent's pick as read from the account (no row yet), as a setting; null for Auto. */
export function accountAgentModelSetting(model: AgentModelId | null): StoredJobSetting | null {
  if (!model) return null
  return {
    stored: 'account',
    setting: {
      jobKey: AGENT_MODEL_JOB,
      engine: 'ours',
      model,
      effort: null,
      deviceId: null,
      ifUnavailable: null,
      waitMinutes: null,
      waitThen: null,
      updatedAt: null,
    },
  }
}
