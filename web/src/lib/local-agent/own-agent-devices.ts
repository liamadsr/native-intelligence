/**
 * The person's computers as phase 5 of models-and-jobs reads them (their
 * background-jobs yes, capabilities and coding agent offers). Server only;
 * the rules are src/lib/ai/jobs/own-agent.ts.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { cleanWorkerOffers, isMissingColumnError, type MacWorkerOffer } from '@/lib/environments/types'
import type { OwnAgentDevice } from '@/lib/ai/jobs/own-agent'
import { isOnline } from './store'

type DeviceRow = { id: string; name: string | null; last_seen_at: string | null; platform?: string | null; app_version?: string | null; capabilities?: unknown; background_agents?: unknown; local_models?: unknown }

function toDevice(r: DeviceRow, offers: Map<string, MacWorkerOffer[] | null>, now: number): OwnAgentDevice {
  return {
    deviceId: r.id,
    name: r.name ?? '',
    online: isOnline(r.last_seen_at, now),
    platform: r.platform ?? '',
    appVersion: r.app_version ?? null,
    capabilities: Array.isArray(r.capabilities) ? (r.capabilities as unknown[]).filter((c): c is string => typeof c === 'string') : [],
    backgroundAgents: Array.isArray(r.background_agents) ? (r.background_agents as unknown[]).filter((w): w is string => typeof w === 'string') : null,
    offers: offers.has(r.id) ? (offers.get(r.id) ?? null) : null,
    localModels: r.local_models ?? null,
  }
}

/**
 * The person's own computers, as phase 5 reads them, or one of them
 * (`deviceId`). Before 734 (no background_agents column): none, so nothing
 * is offered and a saved job runs as its rule says. Never throws: none on any
 * error.
 */
export async function readOwnAgentDevices(svc: SupabaseClient, userId: string, opts: { deviceId?: string; now?: number } = {}): Promise<OwnAgentDevice[]> {
  const now = opts.now ?? Date.now()
  try {
    let q = svc.from('user_device').select('id, name, last_seen_at, platform, app_version, capabilities, background_agents, local_models').eq('user_id', userId).is('removed_at', null)
    if (opts.deviceId) q = q.eq('id', opts.deviceId)
    const { data, error } = await q
    if (error) return []
    const rows = (data ?? []) as DeviceRow[]
    if (rows.length === 0) return []
    let envQ = svc.from('environment').select('device_id, offered_workers').eq('kind', 'mac').eq('owner_user_id', userId)
    if (opts.deviceId) envQ = envQ.eq('device_id', opts.deviceId)
    const envs = await envQ
    const offers = new Map<string, MacWorkerOffer[] | null>()
    if (!envs.error) {
      for (const e of (envs.data ?? []) as Array<{ device_id: string; offered_workers?: unknown }>) offers.set(e.device_id, cleanWorkerOffers(e.offered_workers))
    } else if (!isMissingColumnError(envs.error)) {
      console.warn('[ai-jobs] own agent offers read failed:', envs.error.message)
    }
    return rows.map((r) => toDevice(r, offers, now))
  } catch {
    return []
  }
}
