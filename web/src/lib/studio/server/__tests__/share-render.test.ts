/**
 * The render a Studio video's share link plays (../share-render.ts; docs/plans/studio-share-link.md §1–2), over the
 * in-memory tables. Liam, 11-30: share a recording "like a link", and "for the export I don't even think we should
 * have a backend export option, it's too heavy". So:
 *
 *   - nothing in the share path ever queues a job;
 *   - a finished export of the current cut, whoever made it (a Mac's upload, or a server export while that path
 *     exists), is taken at once;
 *   - otherwise the person's own Mac export, uploading for sharing, is attached: "preparing" until the upload lands,
 *     then it plays; one whose upload failed (kept on the computer) says so; someone else's, another video's, or a
 *     server job is refused;
 *   - with neither, NEEDS_RENDER (a browser: the video is made in the Mac app);
 *   - "Update to the current cut" keeps the old render playing until the new one is ready;
 *   - the sweep keeps a shared render past 30 days while its link is on, and lets it go once the link is off.
 *
 * Made-up workspace and people.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createBlankVideo } from '../blank'
import { openVideo, saveVideo } from '../videos'
import { checkShareRenderSource, ensureShareRender, keptShareRenderKeys, MADE_IN_MAC_APP, settleShareRender, SHARE_RENDERS } from '../share-render'
import { sweepStudio } from '../sweep'
import { AVA, fakeContext, WS } from './fake'

let env: ReturnType<typeof fakeContext>
const SHARE = '5a5a5a5a-1111-4222-8333-000000000001'
const OTHER_SHARE = '5a5a5a5a-1111-4222-8333-000000000002'
const BEN = 'b2b2b2b2-1111-4222-8333-777777777777'

beforeEach(() => {
  env = fakeContext()
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
  vi.spyOn(console, 'info').mockImplementation(() => undefined)
})

const blank = () => createBlankVideo(env.ctx, { title: 'Launch walkthrough', seconds: 4, fps: 30 })
const jobCount = () => (env.tables.studio_job ?? []).length

/** An export job of the video, as the Mac (local-export) or the server (export) leaves it. */
function exportJob(videoId: string, over: Record<string, unknown> = {}) {
  const id = crypto.randomUUID()
  ;(env.tables.studio_job ??= []).push({ id, workspace_id: WS, video_id: videoId, kind: 'local-export', status: 'running', input: {}, result: null, error: null, cancel_requested: false, attempts: 1, created_by: AVA, created_at: new Date().toISOString(), updated_at: new Date().toISOString(), ...over })
  return id
}

/** The upload landing: its file stored, the job completed with the key. */
function land(jobId: string, at?: string) {
  const job = env.tables.studio_job!.find((j) => j.id === jobId)!
  const key = `exports/${jobId}/1/video.mp4`
  env.storage.put(`${WS}/${key}/0`, Uint8Array.from([0, 0, 0, 24, 102, 116, 121, 112]))
  ;(env.tables.studio_blob ??= []).push({ workspace_id: WS, key, bytes: 8, parts: 1, part_bytes: 32 * 1024 * 1024, content_type: 'video/mp4', sha256: null, created_at: at ?? new Date().toISOString() })
  Object.assign(job, { status: 'completed', result: { key, bytes: 8 } })
  return key
}

describe('a link plays a file that exists: never one the server renders for it', () => {
  it('with no export of the current cut and no Mac export: NEEDS_RENDER ("made in the Mac app"), and no job', async () => {
    const video = await blank()
    const before = jobCount()
    await expect(checkShareRenderSource(env.ctx, video.id)).rejects.toMatchObject({ status: 409, code: 'NEEDS_RENDER', message: MADE_IN_MAC_APP })
    await expect(ensureShareRender(env.ctx, SHARE, video.id)).rejects.toMatchObject({ code: 'NEEDS_RENDER' })
    expect(jobCount()).toBe(before)
  })

  it("attaches the person's own Mac export: preparing until the upload lands, then it plays", async () => {
    const video = await blank()
    const { projectDigest } = await openVideo(env.ctx, video.id)
    const job = exportJob(video.id)
    const before = jobCount()
    await checkShareRenderSource(env.ctx, video.id, job)
    expect(await ensureShareRender(env.ctx, SHARE, video.id, { jobId: job })).toEqual({ next: { jobId: job, digest: projectDigest } })
    expect(jobCount()).toBe(before)
    expect(await settleShareRender(env.ctx, SHARE, projectDigest)).toEqual({ status: 'preparing', updating: false, stale: false })
    const key = land(job)
    expect(await settleShareRender(env.ctx, SHARE, projectDigest)).toEqual({ status: 'ready', updating: false, stale: false, key })
  })

  it('a Mac export whose upload failed (kept on the computer) says so', async () => {
    const video = await blank()
    const job = exportJob(video.id)
    await ensureShareRender(env.ctx, SHARE, video.id, { jobId: job })
    Object.assign(env.tables.studio_job!.find((j) => j.id === job)!, { status: 'completed', result: { kept: 'computer' } })
    expect(await settleShareRender(env.ctx, SHARE, null)).toEqual({ status: 'failed', updating: false, stale: false, failed: 'It could not be uploaded for sharing.' })
  })

  it("refuses someone else's Mac export, another video's, a server job, and one that ended", async () => {
    const video = await blank()
    const other = await blank()
    await expect(checkShareRenderSource(env.ctx, video.id, exportJob(video.id, { created_by: BEN }))).rejects.toMatchObject({ status: 404 })
    await expect(checkShareRenderSource(env.ctx, video.id, exportJob(other.id))).rejects.toMatchObject({ status: 404 })
    await expect(checkShareRenderSource(env.ctx, video.id, exportJob(video.id, { kind: 'export' }))).rejects.toMatchObject({ status: 404 })
    await expect(checkShareRenderSource(env.ctx, video.id, exportJob(video.id, { status: 'failed' }))).rejects.toMatchObject({ status: 409 })
    await expect(checkShareRenderSource(env.ctx, video.id, 'not-a-job')).rejects.toMatchObject({ status: 400 })
  })

  it('takes a finished export of the current cut at once, whoever made it (a server one too, while that path exists)', async () => {
    const video = await blank()
    const { project, projectDigest } = await openVideo(env.ctx, video.id)
    const job = exportJob(video.id, { kind: 'export', created_by: BEN, input: { project } })
    const key = land(job)
    await checkShareRenderSource(env.ctx, video.id)
    expect((await ensureShareRender(env.ctx, OTHER_SHARE, video.id)).current).toEqual({ jobId: job, key, digest: projectDigest })
  })

  it('"Update to the current cut" waits for the new Mac export; the link keeps the old render until then', async () => {
    const video = await blank()
    const first = exportJob(video.id)
    await ensureShareRender(env.ctx, SHARE, video.id, { jobId: first })
    const oldKey = land(first)
    await settleShareRender(env.ctx, SHARE, null)

    const { project, projectDigest } = await openVideo(env.ctx, video.id)
    const newDigest = (await saveVideo(env.ctx, { ...project, title: 'Launch walkthrough v2' }, projectDigest)).projectDigest
    expect(await settleShareRender(env.ctx, SHARE, newDigest)).toMatchObject({ status: 'ready', stale: true, key: oldKey })

    // In a browser there is nothing to wait for: refused, and the old render keeps playing.
    await expect(ensureShareRender(env.ctx, SHARE, video.id, { refresh: true })).rejects.toMatchObject({ code: 'NEEDS_RENDER' })
    const second = exportJob(video.id)
    await ensureShareRender(env.ctx, SHARE, video.id, { refresh: true, jobId: second })
    expect(await settleShareRender(env.ctx, SHARE, newDigest)).toEqual({ status: 'ready', updating: true, stale: true, key: oldKey })
    const newKey = land(second)
    expect(await settleShareRender(env.ctx, SHARE, newDigest)).toEqual({ status: 'ready', updating: false, stale: false, key: newKey })
  })
})

describe('retention: a shared render lives as long as its link', () => {
  const NOW = new Date('2031-09-01T12:00:00Z')
  const daysAgo = (d: number) => new Date(NOW.getTime() - d * 86400_000).toISOString()

  it('the sweep keeps a 40-day-old render an active link plays, and removes it once the link is off', async () => {
    const video = await blank()
    const job = exportJob(video.id)
    await ensureShareRender(env.ctx, SHARE, video.id, { jobId: job })
    const key = land(job, daysAgo(40))
    await settleShareRender(env.ctx, SHARE, null)
    // Another 40-day-old export no link plays.
    const stray = `exports/${crypto.randomUUID()}/1/video.mp4`
    env.storage.put(`${WS}/${stray}/0`, Uint8Array.from([1]))
    env.tables.studio_blob!.push({ workspace_id: WS, key: stray, bytes: 1, parts: 1, part_bytes: 32, content_type: 'video/mp4', sha256: null, created_at: daysAgo(40) })
    const share = { id: SHARE, workspace_id: WS, shareable_type: 'studio_video', shareable_id: video.id, is_active: true, expires_at: null as string | null }
    env.tables.share = [share]

    expect([...(await keptShareRenderKeys(env.ctx.supabase, NOW.getTime()))]).toContain(`${WS}:${key}`)
    await sweepStudio(env.ctx.supabase, { now: NOW, storage: env.storage })
    const keys = () => env.tables.studio_blob!.map((b) => b.key)
    expect(keys()).toContain(key)
    expect(keys()).not.toContain(stray)

    // An expired link keeps nothing; nor does a revoked one.
    share.expires_at = daysAgo(1)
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
