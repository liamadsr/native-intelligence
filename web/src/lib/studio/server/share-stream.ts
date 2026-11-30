// GET /api/share/<token>/video and /poster: a shared Studio video's file, to anyone the share lets in
// (docs/plans/studio-share-link.md §3–4).
//
// Every request is checked from the start, the <video> element's byte-range requests included: the address's
// signature and expiry (share-video.ts), then the share read again (active, not expired, an email share's signed-in
// person, its video in its workspace and not in the trash, the Studio switched on). So revoking a link stops
// playback at the player's next request (Liam, 11-30: public vs. private "the same way you can share a capture").
// The bytes come through the app with byte ranges (files.ts serveBlob): Storage's own links never reach the viewer.
// Every refusal is the same 404, as the share page's (no telling a revoked link from a wrong one).
import 'server-only'
import type { SupabaseClient } from '@supabase/supabase-js'
import { shareTargetAllowed } from '@/lib/share-target'
import { studioSwitchedOn } from './auth'
import { getBlob } from './blobs'
import { serveBlob, type PartFetch } from './files'
import { settleShareRender } from './share-render'
import { playSignatureValid, type PublicShareRow } from './share-video'
import { thumbnailKey } from './thumbnails'

/** Requests one address (IP) may make per minute: a player asks for many ranges, so this is generous. */
export const STREAM_REQUESTS_PER_MINUTE = 600

const hits = new Map<string, { count: number; resetAt: number }>()

/** Whether this caller may make another request now (in memory, per process, as the share comments route). */
export function streamAllowed(caller: string, now = Date.now()): boolean {
  const entry = hits.get(caller)
  if (!entry || now > entry.resetAt) {
    if (hits.size > 50_000) hits.clear()
    hits.set(caller, { count: 1, resetAt: now + 60_000 })
    return true
  }
  if (entry.count >= STREAM_REQUESTS_PER_MINUTE) return false
  entry.count++
  return true
}

/** Forget the counts (tests). */
export function forgetStreamHits(): void {
  hits.clear()
}

const notAvailable = () => new Response(JSON.stringify({ error: 'not_found' }), { status: 404, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } })

export type StreamDeps = {
  service: SupabaseClient
  /** The signed-in viewer's address, for an email share (null signed out). */
  viewerEmail: () => Promise<string | null>
  now?: number
  fetchPart?: PartFetch
  storage?: import('./storage').StudioStorage
  env?: Record<string, string | undefined>
}

/** Answer a shared video's file (`what`: the render, or its poster frame) for a share token, or the 404. */
export async function serveSharedVideo(request: Request, token: string, what: 'video' | 'poster', deps: StreamDeps): Promise<Response> {
  const now = deps.now ?? Date.now()
  const url = new URL(request.url)
  const caller = request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || request.headers.get('x-real-ip') || 'unknown'
  if (!streamAllowed(caller, now)) return new Response(JSON.stringify({ error: 'rate_limited' }), { status: 429, headers: { 'content-type': 'application/json', 'retry-after': '60' } })
  if (!/^[A-Za-z0-9]{8,64}$/.test(token)) return notAvailable()
  if (!playSignatureValid(token, url.searchParams.get('e'), url.searchParams.get('s'), now, deps.env)) return notAvailable()

  const { data } = await deps.service.from('share').select('*').eq('share_token', token).eq('is_active', true).maybeSingle()
  const share = data as PublicShareRow | null
  if (!share || share.shareable_type !== 'studio_video') return notAvailable()
  if (share.expires_at && Date.parse(share.expires_at) <= now) return notAvailable()
  if (share.share_type === 'email') {
    const want = share.shared_with_email?.trim().toLowerCase()
    const email = (await deps.viewerEmail())?.trim().toLowerCase()
    if (!want || email !== want) return notAvailable()
  }
  if (!(await shareTargetAllowed(deps.service, share))) return notAvailable()
  if (!(await studioSwitchedOn(deps.service, share.workspace_id))) return notAvailable()

  const ctx = { supabase: deps.service, workspaceId: share.workspace_id, userId: null, ...(deps.storage ? { storage: deps.storage } : {}) }
  let key: string | null
  if (what === 'poster') key = thumbnailKey(share.shareable_id)
  else key = (await settleShareRender(ctx, share.id, null)).key ?? null
  const blob = key ? await getBlob(ctx, key) : null
  if (!blob) return notAvailable()
  const response = await serveBlob(ctx, blob, request, deps.fetchPart ? { fetchPart: deps.fetchPart } : {})
  // A shared link's file is never kept by a cache between the viewer and us: revoking must stop it.
  response.headers.set('cache-control', 'private, no-store')
  response.headers.set('x-robots-tag', 'noindex')
  return response
}
