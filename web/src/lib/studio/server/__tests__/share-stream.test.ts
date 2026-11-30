/**
 * Who may play a shared Studio video (../share-stream.ts, ../share-video.ts; docs/plans/studio-share-link.md §3–4),
 * over the in-memory tables and bucket. Every request (each byte range a <video> asks for) is checked from the start:
 *
 *   - a public link plays, with byte ranges, and is never cached on the way;
 *   - revoked, expired, or its video in the trash: the same 404 as a wrong token, on the very next request;
 *   - an email share ("private": one named person, signed in) plays only for that signed-in address: signed out,
 *     or anyone else (a non-member included), 404;
 *   - a playback address past its expiry, minted too far out, or signed for another token: 404;
 *   - the Studio switched off for the workspace: 404.
 *
 * Liam, 11-30: "set its setting to public vs. private the same way you can share a capture with your team or
 * external". Made-up workspace and people.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const studio = vi.hoisted(() => ({ on: true }))
vi.mock('../auth', () => ({ studioSwitchedOn: async () => studio.on }))

import { createBlankVideo } from '../blank'
import { ensureShareRender } from '../share-render'
import { forgetStreamHits, serveSharedVideo, STREAM_REQUESTS_PER_MINUTE } from '../share-stream'
import { PLAY_LINK_SECONDS, playAddresses, playSignatureValid } from '../share-video'
import { thumbnailKey } from '../thumbnails'
import { AVA, fakeContext, WS } from './fake'

const ENV = { SUPABASE_SERVICE_ROLE_KEY: 'test-service-role-key', NODE_ENV: 'test' }
const TOKEN = 'Pub1icL1nkT0kenAbCdEfG'
const EMAIL_TOKEN = 'Ema1lL1nkT0kenAbCdEfGh'
const BYTES = Uint8Array.from({ length: 64 }, (_, i) => i)

let env: ReturnType<typeof fakeContext>
let videoId: string
let viewer: string | null

/** The bucket's bytes, as Storage would answer a ranged read of a part. */
const fetchPart = async (url: string, from: number, to: number) => {
  const path = url.replace('fake://read/', '')
  const bytes = env.storage.objects.get(path)!.bytes.slice(from, to + 1)
  return new ReadableStream<Uint8Array>({ start: (c) => { c.enqueue(bytes); c.close() } })
}

const shareRow = (over: Record<string, unknown> = {}) => ({
  id: '5a5a5a5a-1111-4222-8333-000000000001',
  workspace_id: WS,
  shareable_type: 'studio_video',
  shareable_id: videoId,
  share_type: 'link',
  shared_with_email: null,
  share_token: TOKEN,
  is_active: true,
  expires_at: null,
  created_by: 'member-ava',
  ...over,
})

function play(token: string, init: { range?: string; now?: number; query?: string; what?: 'video' | 'poster' } = {}) {
  const now = init.now ?? Date.now()
  const { src, poster } = playAddresses(token, now, ENV)
  const path = init.query !== undefined ? `/api/share/${token}/video?${init.query}` : init.what === 'poster' ? poster : src
  const request = new Request(`https://app.example.test${path}`, { headers: { ...(init.range ? { range: init.range } : {}), 'x-forwarded-for': '203.0.113.7' } })
  return serveSharedVideo(request, token, init.what ?? 'video', {
    service: env.ctx.supabase,
    viewerEmail: async () => viewer,
    now,
    fetchPart,
    storage: env.storage,
    env: ENV,
  })
}

beforeEach(async () => {
  env = fakeContext()
  studio.on = true
  viewer = null
  forgetStreamHits()
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
  videoId = (await createBlankVideo(env.ctx, { title: 'Onboarding tour', seconds: 4, fps: 30 })).id
  env.tables.share = [shareRow(), shareRow({ id: '5a5a5a5a-1111-4222-8333-000000000002', share_type: 'email', shared_with_email: 'Client@Example.test', share_token: EMAIL_TOKEN })]
  // Both shares' render: the person's Mac export, uploaded for sharing.
  const job = { id: crypto.randomUUID(), workspace_id: WS, video_id: videoId, kind: 'local-export', status: 'running', input: {}, result: null as unknown, created_by: AVA }
  ;(env.tables.studio_job ??= []).push(job)
  for (const share of env.tables.share) await ensureShareRender(env.ctx, String(share.id), videoId, { jobId: job.id })
  const key = `exports/${job.id}/1/video.mp4`
  env.storage.put(`${WS}/${key}/0`, BYTES)
  env.tables.studio_blob!.push({ workspace_id: WS, key, bytes: BYTES.length, parts: 1, part_bytes: 32 * 1024 * 1024, content_type: 'video/mp4', sha256: null, created_at: new Date().toISOString() })
  Object.assign(job, { status: 'completed', result: { key } })
})

describe('a public link', () => {
  it('plays the render with byte ranges, inline, never cached', async () => {
    const whole = await play(TOKEN)
    expect(whole.status).toBe(200)
    expect(whole.headers.get('content-type')).toBe('video/mp4')
    expect(whole.headers.get('cache-control')).toBe('private, no-store')
    expect(whole.headers.get('content-disposition')).toBeNull()
    expect(new Uint8Array(await whole.arrayBuffer())).toEqual(BYTES)

    const range = await play(TOKEN, { range: 'bytes=10-19' })
    expect(range.status).toBe(206)
    expect(range.headers.get('content-range')).toBe(`bytes 10-19/${BYTES.length}`)
    expect(new Uint8Array(await range.arrayBuffer())).toEqual(BYTES.slice(10, 20))
  })

  it('serves the poster frame under the same check', async () => {
    env.storage.put(`${WS}/${thumbnailKey(videoId)}/0`, Uint8Array.from([0xff, 0xd8, 0xff]))
    env.tables.studio_blob!.push({ workspace_id: WS, key: thumbnailKey(videoId), bytes: 3, parts: 1, part_bytes: 32, content_type: 'image/jpeg', sha256: null, created_at: new Date().toISOString() })
    expect((await play(TOKEN, { what: 'poster' })).status).toBe(200)
    env.tables.share![0]!.is_active = false
    expect((await play(TOKEN, { what: 'poster' })).status).toBe(404)
  })

  it('revoked: the next request is refused, mid-playback', async () => {
    expect((await play(TOKEN, { range: 'bytes=0-9' })).status).toBe(206)
    env.tables.share![0]!.is_active = false
    expect((await play(TOKEN, { range: 'bytes=10-19' })).status).toBe(404)
  })

  it('expired share, or its video in the trash: 404', async () => {
    env.tables.share![0]!.expires_at = new Date(Date.now() - 1000).toISOString()
    expect((await play(TOKEN)).status).toBe(404)
    env.tables.share![0]!.expires_at = null
    env.tables.studio_video!.find((v) => v.id === videoId)!.archived_at = new Date().toISOString()
    expect((await play(TOKEN)).status).toBe(404)
  })

  it('the Studio switched off for the workspace: 404', async () => {
    studio.on = false
    expect((await play(TOKEN)).status).toBe(404)
  })

  it('a share of something that is not a video never streams', async () => {
    env.tables.share![0]!.shareable_type = 'document'
    expect((await play(TOKEN)).status).toBe(404)
  })
})

describe('the signed playback address', () => {
  it('works until it runs out, then 404', async () => {
    const minted = Date.now()
    const { src } = playAddresses(TOKEN, minted, ENV)
    const query = src.split('?')[1]!
    expect((await play(TOKEN, { query, now: minted + 60_000 })).status).toBe(200)
    expect((await play(TOKEN, { query, now: minted + (PLAY_LINK_SECONDS + 1) * 1000 })).status).toBe(404)
  })

  it('refuses a missing, forged or far-future signature, and one made for another token', async () => {
    const now = Date.now()
    expect((await play(TOKEN, { query: '' })).status).toBe(404)
    const far = Math.floor(now / 1000) + 86400
    expect((await play(TOKEN, { query: `e=${far}&s=abc` })).status).toBe(404)
    const other = playAddresses(EMAIL_TOKEN, now, ENV).src.split('?')[1]!
    expect((await play(TOKEN, { query: other })).status).toBe(404)
    // Signed with another key.
    expect(playSignatureValid(TOKEN, ...pair(playAddresses(TOKEN, now, { SUPABASE_SERVICE_ROLE_KEY: 'another-key' }).src), now, ENV)).toBe(false)
  })
})

describe('an email share (one named person, signed in)', () => {
  it('plays for that signed-in address only: signed out, or anyone else (a non-member), 404', async () => {
    viewer = null
    expect((await play(EMAIL_TOKEN)).status).toBe(404)
    viewer = 'someone.else@example.test'
    expect((await play(EMAIL_TOKEN)).status).toBe(404)
    viewer = 'client@example.test'
    expect((await play(EMAIL_TOKEN)).status).toBe(200)
  })
})

it('rate limits one caller', async () => {
  for (let i = 0; i < STREAM_REQUESTS_PER_MINUTE; i++) await play(TOKEN, { range: 'bytes=0-0' }).then((r) => r.body?.cancel())
  expect((await play(TOKEN)).status).toBe(429)
})

function pair(src: string): [string | null, string | null] {
  const q = new URLSearchParams(src.split('?')[1])
  return [q.get('e'), q.get('s')]
}
