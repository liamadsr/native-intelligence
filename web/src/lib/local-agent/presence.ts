/**
 * A computer coming back online (docs/plans/models-and-jobs.md §4, phase 3):
 * the heartbeat that ends an offline spell sends ONE `device/online` Inngest
 * event, which wakes the jobs waiting for that computer (src/lib/ai/jobs/waits.ts,
 * an Inngest `step.waitForEvent`). Nothing polls.
 *
 * Cheap: the heartbeat already reads the device row (heartbeat's first
 * select); only a beat that finds it last seen more than ONLINE_WINDOW_MS ago
 * does anything here. A beat while online costs nothing extra.
 *
 * Race-safe: two beats at once (a retry, two app windows) both see the old
 * time, but only one wins the conditional write below (last_seen_at still
 * stale, moved to now, returning the row): that one sends the event, the
 * other sees no row and sends nothing. The event id is the device and the
 * moment, so a resend of the same transition is one event to Inngest.
 *
 * Sent after the beat is stored, and retried on the next beat (C3): an event
 * that can't be sent puts the old last-seen time back (only if no later beat
 * moved it), so the next beat still finds the offline spell and sends it.
 *
 * Never throws: a beat never fails for this. A missed event costs a waiting
 * job at most one of its wait's pieces (src/lib/inngest/ai-job-wait.ts
 * checks the computer itself between them, and before the rule's outcome).
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { ONLINE_WINDOW_MS } from './store'

type Svc = SupabaseClient

export const DEVICE_ONLINE_EVENT = 'device/online'

export interface DeviceOnlineData {
  userId: string
  deviceId: string
  /** When the beat brought it back, ISO. */
  at: string
}

export type SendEvent = (event: { name: string; id?: string; data: Record<string, unknown> }) => Promise<unknown>

async function sendWithInngest(event: { name: string; id?: string; data: Record<string, unknown> }): Promise<unknown> {
  const { inngest } = await import('@/lib/inngest/client')
  return inngest.send(event)
}

/** Whether a last-seen time is an offline spell's (seen once, longer ago than the online window). Pure. */
export function wasOffline(lastSeenAt: string | null | undefined, now: number): boolean {
  if (typeof lastSeenAt !== 'string' || !lastSeenAt) return false
  const t = Date.parse(lastSeenAt)
  return Number.isFinite(t) && t < now - ONLINE_WINDOW_MS
}

/**
 * Called by the heartbeat with the device's last_seen_at as it read it
 * BEFORE this beat. Sends `device/online` once per offline-to-online
 * transition; true when this beat sent it.
 */
export async function noteDeviceBeat(
  svc: Svc,
  args: { userId: string; deviceId: string; lastSeenAt: string | null | undefined; now: number },
  deps: { send?: SendEvent } = {},
): Promise<boolean> {
  if (!wasOffline(args.lastSeenAt, args.now)) return false
  try {
    const at = new Date(args.now).toISOString()
    const staleBefore = new Date(args.now - ONLINE_WINDOW_MS).toISOString()
    const { data, error } = await svc
      .from('user_device')
      .update({ last_seen_at: at })
      .eq('user_id', args.userId)
      .eq('id', args.deviceId)
      .lt('last_seen_at', staleBefore)
      .select('id')
    if (error || !Array.isArray(data) || data.length === 0) return false
    const payload: DeviceOnlineData = { userId: args.userId, deviceId: args.deviceId, at }
    try {
      await (deps.send ?? sendWithInngest)({ name: DEVICE_ONLINE_EVENT, id: `device-online:${args.deviceId}:${at}`, data: { ...payload } })
    } catch (err) {
      // Not sent: the next beat tries again (it finds the spell as this one did).
      await svc
        .from('user_device')
        .update({ last_seen_at: args.lastSeenAt })
        .eq('user_id', args.userId)
        .eq('id', args.deviceId)
        .eq('last_seen_at', at)
      throw err
    }
    return true
  } catch (err) {
    console.warn('[local-agent] device/online not sent:', err instanceof Error ? err.message : err)
    return false
  }
}
