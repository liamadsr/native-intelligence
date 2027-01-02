/**
 * How every /api/widget route starts: the key, a light limit, and who it
 * speaks for. Server only.
 *
 * The limit is per key (a stolen one can't be used to read in a loop) and in
 * this process's memory: a guard, not a quota. Guessing a key is hopeless
 * (256 random bits), so a wrong one is only answered 401.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { rateLimited, serverError, unauthorized } from '@/lib/api-errors'
import { getServiceClient } from '@/lib/supabase/service'
import { hashWidgetKey, resolveWidgetKey, widgetKeyOf, type WidgetCaller } from './key'

const WINDOW_MS = 60_000
export const WIDGET_REQUESTS_PER_MINUTE = 60
const MAX_TRACKED = 5_000
const windows = new Map<string, { count: number; until: number }>()

/** Whether one more is fine for `who` in this window. */
export function withinLimit(who: string, limit: number, windowMs = WINDOW_MS, now = Date.now()): boolean {
  const open = windows.get(who)
  if (!open || open.until <= now) {
    if (windows.size >= MAX_TRACKED) {
      for (const [key, w] of windows) if (w.until <= now) windows.delete(key)
      // Still full: the oldest goes, so the map never grows past its size.
      if (windows.size >= MAX_TRACKED) windows.delete(windows.keys().next().value as string)
    }
    windows.set(who, { count: 1, until: now + windowMs })
    return true
  }
  open.count += 1
  return open.count <= limit
}

/** The caller and the service client, or the answer to send instead. */
export async function requireWidgetKey(request: Request): Promise<{ svc: SupabaseClient; caller: WidgetCaller } | Response> {
  const key = widgetKeyOf(request.headers.get('authorization'))
  if (!key) return unauthorized()
  try {
    const svc = getServiceClient()
    const caller = await resolveWidgetKey(svc, key)
    if (!caller) return unauthorized()
    if (!withinLimit(`key:${hashWidgetKey(key)}`, WIDGET_REQUESTS_PER_MINUTE)) return rateLimited()
    return { svc, caller }
  } catch (err) {
    return widgetFailure('key', err)
  }
}

/** A failure, in the log without anything of the person's, and as a 500. */
export function widgetFailure(what: string, err: unknown): Response {
  console.error(`[widget] ${what} failed:`, err instanceof Error ? err.message.slice(0, 200) : 'unknown')
  return serverError('The widget could not be read')
}
