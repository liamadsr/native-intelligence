/**
 * The iPhone widget's key (widget_key, migration 765). The widget runs in a
 * process of its own and is not signed in; sharing the app's session could
 * sign the app out, so the app asks for this key (POST
 * /api/account/widget-key) and hands it to the widget.
 *
 * The key is `niw_` and 32 random bytes. Only its SHA-256 is kept, and it is
 * answered once. It opens /api/widget and nothing else: no other route knows
 * it. It is one person's, in one workspace, for WIDGET_KEY_DAYS; the app asks
 * for another while it is used. One per install: asking again replaces the
 * one before, including when somebody else signed in on that phone.
 *
 * Everything here runs on the service client (no session), so every read and
 * write names the key's row, and {@link resolveWidgetKey} checks on every
 * request that the person still belongs to the workspace.
 */
import { createHash, randomBytes } from 'node:crypto'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { ApnsEnvironment } from '@/lib/push/apns'

const PREFIX = 'niw_'
const KEY = /^niw_[A-Za-z0-9_-]{43}$/
export const WIDGET_KEY_DAYS = 90
const DAY_MS = 24 * 60 * 60_000

/** Who a key speaks for. */
export interface WidgetCaller {
  keyId: string
  userId: string
  workspaceId: string
  memberId: string
  memberName: string | null
  timeZone: string | null
}

export function hashWidgetKey(key: string): string {
  return createHash('sha256').update(key).digest('hex')
}

/** The key in an Authorization header, or null for anything that isn't shaped like one. */
export function widgetKeyOf(authorization: string | null): string | null {
  const key = /^Bearer +(\S+)$/i.exec(authorization ?? '')?.[1] ?? ''
  return KEY.test(key) ? key : null
}

/** A new key for an install: answered once, its hash stored. Throws when it can't be stored. */
export async function issueWidgetKey(
  svc: SupabaseClient,
  input: { installId: string; userId: string; workspaceId: string; bundleId: string; environment: ApnsEnvironment; now?: number },
): Promise<{ key: string; expiresAt: string }> {
  const now = input.now ?? Date.now()
  const key = PREFIX + randomBytes(32).toString('base64url')
  const expiresAt = new Date(now + WIDGET_KEY_DAYS * DAY_MS).toISOString()

  const before = await svc.from('widget_key').select('user_id, bundle_id, environment').eq('install_id', input.installId).maybeSingle()
  if (before.error) throw new Error(`widget_key read failed: ${before.error.message}`)
  const was = before.data as { user_id: string; bundle_id: string; environment: string } | null
  // WidgetKit gives its token once: a renewal keeps it, and a push still owed. Another person's, or another build's, starts without.
  const keepsToken = was?.user_id === input.userId && was.bundle_id === input.bundleId && was.environment === input.environment

  const { error } = await svc.from('widget_key').upsert(
    {
      install_id: input.installId,
      user_id: input.userId,
      workspace_id: input.workspaceId,
      key_hash: hashWidgetKey(key),
      bundle_id: input.bundleId,
      environment: input.environment,
      expires_at: expiresAt,
      created_at: new Date(now).toISOString(),
      last_used_at: null,
      ...(keepsToken ? {} : { push_token: null, push_due: false, pushed_at: null }),
    },
    { onConflict: 'install_id' },
  )
  if (error) throw new Error(`widget_key write failed: ${error.message}`)

  // The person's keys that ran out (phones they no longer have) go. Best effort.
  const old = await svc.from('widget_key').delete().eq('user_id', input.userId).lt('expires_at', new Date(now).toISOString())
  if (old.error) console.warn('[widget] old keys not removed:', old.error.message)
  return { key, expiresAt }
}

/**
 * Who a key speaks for now, or null: unknown, run out, replaced, revoked, or
 * the person no longer belongs to the workspace. Throws when it can't be
 * read, so a failure is never taken for a bad key (the phone would drop it).
 */
export async function resolveWidgetKey(svc: SupabaseClient, key: string, now = Date.now()): Promise<WidgetCaller | null> {
  const { data, error } = await svc.from('widget_key').select('id, user_id, workspace_id, expires_at').eq('key_hash', hashWidgetKey(key)).maybeSingle()
  if (error) throw new Error(`widget_key read failed: ${error.message}`)
  const row = data as { id: string; user_id: string; workspace_id: string; expires_at: string } | null
  if (!row || !(Date.parse(row.expires_at) > now)) return null

  const member = await svc.from('member').select('id, display_name, time_zone').eq('user_id', row.user_id).eq('workspace_id', row.workspace_id).maybeSingle()
  if (member.error) throw new Error(`member read failed: ${member.error.message}`)
  const who = member.data as { id: string; display_name: string | null; time_zone: string | null } | null
  if (!who) return null

  // When it was last used, for us to see. Nothing waits for it.
  svc.from('widget_key').update({ last_used_at: new Date(now).toISOString() }).eq('id', row.id).then(
    () => {},
    () => {},
  )
  return { keyId: row.id, userId: row.user_id, workspaceId: row.workspace_id, memberId: who.id, memberName: who.display_name, timeZone: who.time_zone }
}

/** Takes a key back. False: it wasn't a live one. */
export async function revokeWidgetKey(svc: SupabaseClient, key: string, now = Date.now()): Promise<boolean> {
  const { data, error } = await svc.from('widget_key').delete().eq('key_hash', hashWidgetKey(key)).select('expires_at')
  if (error) throw new Error(`widget_key delete failed: ${error.message}`)
  const row = (data as { expires_at: string }[] | null)?.[0]
  return !!row && Date.parse(row.expires_at) > now
}

/** A token as WidgetKit gives it, in hex. */
export function widgetPushToken(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const token = value.trim().toLowerCase()
  return /^[0-9a-f]{64,200}$/.test(token) ? token : null
}

/** Saves the token WidgetKit gave the widget on its key, or takes it off. */
export async function saveWidgetPushToken(svc: SupabaseClient, keyId: string, token: string | null): Promise<void> {
  if (token) {
    // The app installed again has a new install id and the same phone: one row per token, so the phone is pushed once.
    const other = await svc.from('widget_key').update({ push_token: null, push_due: false }).eq('push_token', token).neq('id', keyId)
    if (other.error) throw new Error(`widget_key write failed: ${other.error.message}`)
  }
  const { error } = await svc.from('widget_key').update(token ? { push_token: token } : { push_token: null, push_due: false }).eq('id', keyId)
  if (error) throw new Error(`widget_key write failed: ${error.message}`)
}
