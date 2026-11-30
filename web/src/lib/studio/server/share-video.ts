// A Studio video behind a share link (docs/plans/studio-share-link.md §3–4): who may make one, and the short-lived
// signed address its player streams from.
//
// Liam, 11-30: "you should be able to set its setting to public vs. private the same way you can share a capture
// with your team or external. It should use the same sharing settings, not something new." So the share row is
// public.share's (migration 728); this file only adds what a video needs beyond a capture: the Studio's own rule for
// who may share one, and a playback address.
//
// The address: /api/share/<token>/video?e=<expiry>&s=<signature>, an HMAC of (token, expiry), good for
// PLAY_LINK_SECONDS. It carries no access of its own: every request the player makes (each byte range) reads the
// share again (active, not expired, its video not in the trash, the Studio still on), so revoking a link stops
// playback at the player's next request, and the signature only bounds how long a copied address works at all.
import 'server-only'
import { createHmac, timingSafeEqual } from 'node:crypto'
import type { SupabaseClient } from '@supabase/supabase-js'
import { studioSwitchedOn } from './auth'
import { isUuid, type StudioContext } from './context'

/** How long a playback address works: the page asks for a fresh one before then. */
export const PLAY_LINK_SECONDS = 10 * 60

/**
 * The signing key: derived from the service role key with a domain of its own (no new setting). Outside production
 * without one, a fixed development key.
 */
function playKey(env: Record<string, string | undefined> = process.env): string {
  const base = env.SUPABASE_SERVICE_ROLE_KEY
  if (base) return createHmac('sha256', base).update('ni-share-video-play-v1').digest('base64url')
  if (env.NODE_ENV === 'production') throw new Error('SUPABASE_SERVICE_ROLE_KEY is required to sign share video links')
  return 'dev-share-video-play'
}

const sign = (token: string, expires: number, key: string) => createHmac('sha256', key).update(`share-video:${token}:${expires}`).digest('base64url')

/** The signed query of a playback address for a share token, good for PLAY_LINK_SECONDS from `now`. */
export function playQuery(token: string, now = Date.now(), env?: Record<string, string | undefined>): { e: string; s: string; expiresAt: string } {
  const expires = Math.floor(now / 1000) + PLAY_LINK_SECONDS
  return { e: String(expires), s: sign(token, expires, playKey(env)), expiresAt: new Date(expires * 1000).toISOString() }
}

/** A share's playback and poster addresses (relative, same origin). */
export function playAddresses(token: string, now = Date.now(), env?: Record<string, string | undefined>): { src: string; poster: string; expiresAt: string } {
  const q = playQuery(token, now, env)
  const query = `e=${q.e}&s=${encodeURIComponent(q.s)}`
  const base = `/api/share/${encodeURIComponent(token)}`
  return { src: `${base}/video?${query}`, poster: `${base}/poster?${query}`, expiresAt: q.expiresAt }
}

/** Whether a playback address's signature is this token's and has not run out. */
export function playSignatureValid(token: string, e: string | null, s: string | null, now = Date.now(), env?: Record<string, string | undefined>): boolean {
  if (!e || !s || !/^\d{1,12}$/.test(e)) return false
  const expires = Number(e)
  if (expires * 1000 <= now) return false
  // An address can't be minted further out than one link's life (a key leak aside).
  if (expires * 1000 > now + (PLAY_LINK_SECONDS + 60) * 1000) return false
  const want = new TextEncoder().encode(sign(token, expires, playKey(env)))
  const got = new TextEncoder().encode(s)
  return want.length === got.length && timingSafeEqual(want, got)
}

/**
 * The Studio's rule for making a share of a video (migration 728's share_target_visible says the same in the
 * database): a member of the workspace who is not a guest, the Studio switched on, the video there and not in the
 * trash. Answers the Studio context to act in, or why not.
 */
export async function studioShareContext(
  service: SupabaseClient,
  userId: string,
  workspaceId: string,
  videoId: string,
): Promise<{ ctx: StudioContext; title: string; digest: string } | { status: 403 | 404; error: string }> {
  if (!isUuid(videoId)) return { status: 404, error: 'Video not found' }
  const { data: member } = await service.from('member').select('role').eq('user_id', userId).eq('workspace_id', workspaceId).maybeSingle()
  if (!member || (member as { role?: string | null }).role === 'guest') return { status: 403, error: "Guests can't share Studio videos." }
  if (!(await studioSwitchedOn(service, workspaceId))) return { status: 403, error: 'The Studio is not enabled for this workspace.' }
  const { data: video } = await service.from('studio_video').select('id, title, digest, archived_at').eq('id', videoId).eq('workspace_id', workspaceId).maybeSingle()
  const row = video as { title: string; digest: string; archived_at: string | null } | null
  if (!row || row.archived_at) return { status: 404, error: 'Video not found' }
  return { ctx: { supabase: service, workspaceId, userId }, title: row.title, digest: row.digest }
}

/**
 * True when the database refused a Studio video's share row as it does before migration 728: 447's insert policy
 * knows no 'studio_video' (42501, checked before the CHECK), or the CHECK itself (23514). Asked only after
 * studioShareContext allowed the share, so a refusal here is the missing migration, not the person.
 */
export function isShareKindMissing(error: { code?: string; message?: string } | null | undefined): boolean {
  return !!error && (error.code === '42501' || (error.code === '23514' && /shareable_type/.test(error.message ?? '')))
}

/** What a person is told when migration 728 is not applied yet. */
export const SHARE_KIND_MISSING = "Sharing Studio videos needs an update to the database that isn't applied yet."

/** A share row as the public routes read it. */
export type PublicShareRow = {
  id: string
  workspace_id: string
  shareable_type: string
  shareable_id: string
  share_type: string
  shared_with_email: string | null
  is_active: boolean
  expires_at: string | null
  created_by: string
}

/** What the public page shows of a shared video. `src` and `poster` only when it is ready to play. */
export type SharedVideoView = {
  title: string
  durationSeconds: number | null
  width: number | null
  height: number | null
  status: 'ready' | 'preparing' | 'failed'
  src?: string
  poster?: string
  /** When `src` stops working: the page asks for a fresh one before then. */
  expiresAt?: string
}

/**
 * A shared video as the public page shows it, or null when it doesn't open (the Studio switched off, the video
 * gone or in the trash). The share itself (active, not expired, the email's person, shareTargetAllowed) is checked
 * by the caller, as for a capture.
 */
export async function sharedVideoView(service: SupabaseClient, share: PublicShareRow, token: string, now = Date.now()): Promise<SharedVideoView | null> {
  if (!(await studioSwitchedOn(service, share.workspace_id))) return null
  const { data } = await service.from('studio_video').select('title, digest, summary, archived_at').eq('id', share.shareable_id).eq('workspace_id', share.workspace_id).maybeSingle()
  const video = data as { title: string; digest: string; summary: { durationSeconds?: number; width?: number; height?: number } | null; archived_at: string | null } | null
  if (!video || video.archived_at) return null
  const { settleShareRender } = await import('./share-render')
  const render = await settleShareRender({ supabase: service, workspaceId: share.workspace_id, userId: null }, share.id, video.digest)
  const base = {
    title: video.title,
    durationSeconds: typeof video.summary?.durationSeconds === 'number' ? video.summary.durationSeconds : null,
    width: typeof video.summary?.width === 'number' ? video.summary.width : null,
    height: typeof video.summary?.height === 'number' ? video.summary.height : null,
  }
  if (render.status === 'ready') return { ...base, status: 'ready', ...playAddresses(token, now) }
  return { ...base, status: render.status === 'preparing' ? 'preparing' : 'failed' }
}
