/**
 * The render a Studio video's share link plays (../share-render.ts; docs/plans/studio-share-link.md §1–2), over the
 * in-memory tables: making a link queues one server export of the current cut ("preparing"), or takes a finished
 * export of that cut at once; a finished render is what plays; "Update to the current cut" keeps the old one playing
 * until the new one is ready; a failed render says so; two links of one video share one render; the sweep keeps a
 * shared render past 30 days while its link is on, and lets it go once the link is off. Made-up workspace.
 *
 * Liam, 11-30: share a recording from Studio "without having to export and manually share a file, like a link".
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createBlankVideo } from '../blank'
import { openVideo, saveVideo } from '../videos'
import { ensureShareRender, keptShareRenderKeys, settleShareRender, SHARE_RENDERS } from '../share-render'
import { sweepStudio } from '../sweep'
import { fakeContext, WS } from './fake'

let env: ReturnType<typeof fakeContext>
const SHARE = '5a5a5a5a-1111-4222-8333-000000000001'
const OTHER_SHARE = '5a5a5a5a-1111-4222-8333-000000000002'

beforeEach(() => {
  env = fakeContext()
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
  vi.spyOn(console, 'info').mockImplementation(() => undefined)
})

const blank = () => createBlankVideo(env.ctx, { title: 'Launch walkthrough', seconds: 4, fps: 30 })
const jobs = () => (env.tables.studio_job ?? []).filter((j) => j.kind === 'export')

/** The worker finishing an export job: its file stored, the job completed with the key. */
function finish(jobId: string, at?: string) {
  const job = env.tables.studio_job!.find((j) => j.id === jobId)!
  const key = `exports/${jobId}/1/video.mp4`
  env.storage.put(`${WS}/${key}/0`, Uint8Array.from([0, 0, 0, 24, 102, 116, 121, 112]))
  ;(env.tables.studio_blob ??= []).push({ workspace_id: WS, key, bytes: 8, parts: 1, part_bytes: 32 * 1024 * 1024, content_type: 'video/mp4', sha256: null, created_at: at ?? new Date().toISOString() })
  Object.assign(job, { status: 'completed', result: { key, bytes: 8, width: 1920, height: 1080, fps: 30, durationSeconds: 4 } })
  return key
}

describe('render on share', () => {
  it('queues one server export of the current cut, says preparing, then plays it once finished', async () => {
    const video = await blank()
    const { projectDigest } = await openVideo(env.ctx, video.id)
    const state = await ensureShareRender(env.ctx, SHARE, video.id)
    expect(jobs()).toHaveLength(1)
    // Nobody is emailed about it (delivery.ts reads only 'editor' and 'agent'), and it names the cut it renders.
    expect(jobs()[0]!.input).toMatchObject({ source: 'share', digest: projectDigest })
    expect(state).toEqual({ next: { jobId: jobs()[0]!.id, digest: projectDigest } })
    expect(await settleShareRender(env.ctx, SHARE, projectDigest)).toEqual({ status: 'preparing', updating: false, stale: false })

    const key = finish(String(jobs()[0]!.id))
    expect(await settleShareRender(env.ctx, SHARE, projectDigest)).toEqual({ status: 'ready', updating: false, stale: false, key })
    // Asking again does not render again.
    await ensureShareRender(env.ctx, SHARE, video.id)
    expect(jobs()).toHaveLength(1)
  })

  it('takes a finished export of the same cut at once, without rendering', async () => {
    const video = await blank()
    const { projectDigest } = await openVideo(env.ctx, video.id)
    await ensureShareRender(env.ctx, SHARE, video.id)
    const key = finish(String(jobs()[0]!.id))
    const state = await ensureShareRender(env.ctx, OTHER_SHARE, video.id)
    expect(state.current).toEqual({ jobId: jobs()[0]!.id, key, digest: projectDigest })
    expect(jobs()).toHaveLength(1)
  })

  it('two links of one video wait for the same render', async () => {
    const video = await blank()
    const a = await ensureShareRender(env.ctx, SHARE, video.id)
    const b = await ensureShareRender(env.ctx, OTHER_SHARE, video.id)
    expect(jobs()).toHaveLength(1)
    expect(b.next?.jobId).toBe(a.next?.jobId)
  })

  it('"Update to the current cut" renders the edit as it is now; the link keeps the old render until then', async () => {
    const video = await blank()
    await ensureShareRender(env.ctx, SHARE, video.id)
    const oldKey = finish(String(jobs()[0]!.id))

    const { project, projectDigest } = await openVideo(env.ctx, video.id)
    const saved = await saveVideo(env.ctx, { ...project, title: 'Launch walkthrough v2' }, projectDigest)
    const newDigest = saved.projectDigest
    expect(await settleShareRender(env.ctx, SHARE, newDigest)).toMatchObject({ status: 'ready', stale: true, key: oldKey })

    await ensureShareRender(env.ctx, SHARE, video.id, { refresh: true })
    expect(jobs()).toHaveLength(2)
    expect(await settleShareRender(env.ctx, SHARE, newDigest)).toEqual({ status: 'ready', updating: true, stale: true, key: oldKey })

    const newKey = finish(String(jobs()[1]!.id))
    expect(await settleShareRender(env.ctx, SHARE, newDigest)).toEqual({ status: 'ready', updating: false, stale: false, key: newKey })
  })

  it('a failed render says so, and making the link again tries again', async () => {
    const video = await blank()
    await ensureShareRender(env.ctx, SHARE, video.id)
    Object.assign(env.tables.studio_job!.find((j) => j.kind === 'export')!, { status: 'failed', error: 'The worker ran out of memory.' })
    expect(await settleShareRender(env.ctx, SHARE, null)).toEqual({ status: 'failed', updating: false, stale: false, failed: 'The worker ran out of memory.' })
    await ensureShareRender(env.ctx, SHARE, video.id)
    expect(jobs()).toHaveLength(2)
    expect(await settleShareRender(env.ctx, SHARE, null)).toMatchObject({ status: 'preparing' })
  })
})

describe('retention: a shared render lives as long as its link', () => {
  const NOW = new Date('2031-09-01T12:00:00Z')
  const daysAgo = (d: number) => new Date(NOW.getTime() - d * 86400_000).toISOString()

  it('the sweep keeps a 40-day-old render an active link plays, and removes it once the link is off', async () => {
    const video = await blank()
    await ensureShareRender(env.ctx, SHARE, video.id)
    const key = finish(String(jobs()[0]!.id), daysAgo(40))
    await settleShareRender(env.ctx, SHARE, null)
    // Another 40-day-old export no link plays.
    const strayJob = crypto.randomUUID()
    const stray = `exports/${strayJob}/1/video.mp4`
    env.storage.put(`${WS}/${stray}/0`, Uint8Array.from([1]))
    env.tables.studio_blob!.push({ workspace_id: WS, key: stray, bytes: 1, parts: 1, part_bytes: 32, content_type: 'video/mp4', sha256: null, created_at: daysAgo(40) })
    const share = { id: SHARE, workspace_id: WS, shareable_type: 'studio_video', shareable_id: video.id, is_active: true, expires_at: null }
    env.tables.share = [share]

    expect([...(await keptShareRenderKeys(env.ctx.supabase, NOW.getTime()))]).toContain(`${WS}:${key}`)
    await sweepStudio(env.ctx.supabase, { now: NOW, storage: env.storage })
    const keys = () => env.tables.studio_blob!.map((b) => b.key)
    expect(keys()).toContain(key)
    expect(keys()).not.toContain(stray)

    // An expired link keeps nothing; nor does a revoked one.
    share.expires_at = daysAgo(1) as never
    expect((await keptShareRenderKeys(env.ctx.supabase, NOW.getTime())).size).toBe(0)
    share.expires_at = null
    share.is_active = false
    await sweepStudio(env.ctx.supabase, { now: NOW, storage: env.storage })
    expect(keys()).not.toContain(key)
  })

  it('a render record of another workspace never keeps a file', async () => {
    env.tables.share = [{ id: SHARE, workspace_id: WS, shareable_type: 'studio_video', shareable_id: 'x', is_active: true, expires_at: null }]
    env.tables.studio_record = [{ workspace_id: '0c0c0c0c-1111-4222-8333-555555555555', collection: SHARE_RENDERS, key: SHARE, value: { current: { jobId: 'j', key: 'exports/j/1/video.mp4', digest: 'd' } } }]
    expect((await keptShareRenderKeys(env.ctx.supabase)).size).toBe(0)
  })
})
