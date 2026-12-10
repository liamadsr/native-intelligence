// The render a Studio video's share link plays (docs/plans/studio-share-link.md §1–2).
//
// Liam, 11-30: "share a recording from Studio without having to export and manually share a file, like a link". And,
// the same day: "for the export I don't even think we should have a backend export option, it's too heavy." So a
// link's video is a file that already exists, never one the server renders for it:
//   - a finished export of the video's current cut, whoever made it (one made on a Mac and uploaded for sharing, or a
//     server export finished before exports left our server, server-export.ts), taken at once;
//   - otherwise the person's own export on their Mac, started by the Share dialog in the desktop app with "upload for
//     sharing" (local-jobs.ts), named here by its job: the link says "Preparing" until the upload lands.
// Nothing in this file queues a job. "Update to the current cut" is the same, with the old render playing until the
// new one is ready. In a browser with no fresh export there is nothing to attach, and the share isn't made
// (NEEDS_RENDER: the dialog says the video is made in the Mac app).
//
// The state is the Studio's own (studio_record, collection SHARE_RENDERS, key = the share's id), read and written on
// the service client like every Studio table. The sweep (sweep.ts) keeps every export an active share names; once
// the share is revoked or expired the file follows the usual 30-day rule.
import type { SupabaseClient } from '@supabase/supabase-js'
import { getBlob } from './blobs'
import { isUuid, must, type StudioContext } from './context'
import { StudioError } from './errors'
import { isExportKind, LIGHT_FIELDS, type JobRow } from './jobs'
import { deleteRecord, getRecord, putRecord } from './records'
import { docDigest } from './stable'
import { openVideo } from './videos'

/** The studio_record collection a share's render state is kept in, keyed by the share's id. */
export const SHARE_RENDERS = 'share-renders'

/** A render: the export job, its file's key, and the digest of the edit it was made from. */
export type ShareRenderFile = { jobId: string; key: string; digest: string }
/** A share's render state. `next` is a render on its way (the first one, or an update). */
export type ShareRenderState = {
  current?: ShareRenderFile
  next?: { jobId: string; digest: string }
  /** The last render that failed, in words (cleared by the next one that starts). */
  failed?: string
}

/** What the dialog and the public page are told about a link's video. */
export type ShareRenderStatus = {
  /** ready: `current` plays. preparing: nothing plays yet, one is on its way. failed: nothing plays, the last try failed. */
  status: 'ready' | 'preparing' | 'failed' | 'none'
  /** A newer render is on its way while `current` plays. */
  updating: boolean
  /** The video was edited since the render that plays was made. */
  stale: boolean
  /** The file that plays, when ready. */
  key?: string
  failed?: string
}

/** How many recent finished exports are looked at for one of the current cut. */
const RECENT_EXPORTS = 5

type ExportRow = { id: string; kind: string; status: string; result: { key?: unknown; kept?: unknown } | null; input_digest: string | null; input_project: unknown }

/**
 * A finished export of the video kept on our server whose edit is `digest`, or null: one made for a link names its
 * digest; one made from the editor is compared by its frozen edit.
 */
export async function freshExport(ctx: StudioContext, videoId: string, digest: string): Promise<ShareRenderFile | null> {
  const rows = must(
    await ctx.supabase
      .from('studio_job')
      .select('id, kind, status, result, input_digest:input->>digest, input_project:input->project')
      .eq('workspace_id', ctx.workspaceId)
      .eq('video_id', videoId)
      .in('kind', ['export', 'local-export'])
      .eq('status', 'completed')
      .order('created_at', { ascending: false })
      .limit(RECENT_EXPORTS),
    'read the exports',
  ) as ExportRow[] | null
  for (const row of rows ?? []) {
    const key = typeof row.result?.key === 'string' ? row.result.key : null
    if (!key || row.result?.kept === 'computer') continue
    const same = row.input_digest ? row.input_digest === digest : !!row.input_project && docDigest(row.input_project) === digest
    if (!same) continue
    if (await getBlob(ctx, key)) return { jobId: row.id, key, digest }
  }
  return null
}

/** A share's render state (empty when it has none). */
export async function readShareRender(ctx: StudioContext, shareId: string): Promise<ShareRenderState> {
  return (await getRecord<ShareRenderState>(ctx, SHARE_RENDERS, shareId)) ?? {}
}

/** What the person is told when there is nothing to play and nothing on its way (a browser, no fresh export). */
export const MADE_IN_MAC_APP = 'A shared video is made in the Mac app: open this video in the Studio there and share it. The link plays once it has uploaded.'

/** 409 NEEDS_RENDER: no finished export of the current cut, and no export from this person's Mac to wait for. */
export const needsRenderError = () => new StudioError(MADE_IN_MAC_APP, 409, 'NEEDS_RENDER')

/** What a link says when its Mac export kept the file on the Mac (the upload failed). local-export.ts's words. */
const UPLOAD_LOST = 'It could not be uploaded for sharing.'

/**
 * The person's own export on their Mac, of this video, to attach to a share (queued or running, or finished and
 * uploaded): its id, or why not. Never a server export: the share path makes none and attaches none.
 */
async function attachableLocalExport(ctx: StudioContext, videoId: string, jobId: unknown): Promise<string> {
  if (!isUuid(jobId)) throw new StudioError('That is not an export.', 400, 'INVALID')
  const job = must(
    await ctx.supabase.from('studio_job').select('id, kind, status, video_id, created_by, result').eq('workspace_id', ctx.workspaceId).eq('id', jobId).maybeSingle(),
    'read that export',
  ) as { id: string; kind: string; status: string; video_id: string | null; created_by: string | null; result: { kept?: unknown } | null } | null
  if (!job || job.kind !== 'local-export' || job.video_id !== videoId || !ctx.userId || job.created_by !== ctx.userId) {
    throw new StudioError('That export is not one of this video from your computer.', 404, 'NOT_FOUND')
  }
  if (job.status === 'failed' || job.status === 'cancelled') throw new StudioError('That export ended without a file.', 409, 'ENDED')
  if (job.status === 'completed' && job.result?.kept === 'computer') throw new StudioError(UPLOAD_LOST, 409, 'KEPT_ON_COMPUTER')
  return job.id
}

/**
 * Whether the video has a finished export of its current cut (any kind, whoever made it): the dialog then shares at
 * once, without asking the Mac for one.
 */
export async function hasFreshExport(ctx: StudioContext, videoId: string, digest: string): Promise<boolean> {
  return !!(await freshExport(ctx, videoId, digest))
}

/**
 * Whether a share of this video can be made now: the person's own Mac export named by `jobId`, or a finished export
 * of the current cut. Throws NEEDS_RENDER when neither (the share is then not made).
 */
export async function checkShareRenderSource(ctx: StudioContext, videoId: string, jobId?: unknown): Promise<void> {
  const { projectDigest } = await openVideo(ctx, videoId)
  if (jobId !== undefined && jobId !== null) {
    await attachableLocalExport(ctx, videoId, jobId)
    return
  }
  if (!(await freshExport(ctx, videoId, projectDigest))) throw needsRenderError()
}

/**
 * Give a share something to play, or to wait for: a finished export of the current cut when there is one, else the
 * person's own Mac export `jobId` (uploading for sharing). `refresh` ("Update to the current cut") does this even when
 * the share already plays a render; the old one keeps playing until the new one is ready. With neither, a share
 * already waiting for this cut keeps waiting, and anything else is refused (NEEDS_RENDER). Never queues a job.
 */
export async function ensureShareRender(ctx: StudioContext, shareId: string, videoId: string, options: { refresh?: boolean; jobId?: unknown } = {}): Promise<ShareRenderState> {
  const state = await readShareRender(ctx, shareId)
  const { projectDigest } = await openVideo(ctx, videoId)
  if (state.current && !options.refresh) return state
  if (state.current?.digest === projectDigest) return state
  const fresh = await freshExport(ctx, videoId, projectDigest)
  let next: ShareRenderState
  if (fresh) next = { current: fresh }
  else if (options.jobId !== undefined && options.jobId !== null) {
    next = { ...(state.current ? { current: state.current } : {}), next: { jobId: await attachableLocalExport(ctx, videoId, options.jobId), digest: projectDigest } }
  } else if (state.next?.digest === projectDigest) return state
  else throw needsRenderError()
  await putRecord(ctx, SHARE_RENDERS, shareId, next)
  return next
}

/**
 * A share's render as it stands: a `next` render that finished takes `current`'s place (written back); one that
 * failed or was cancelled is dropped, with why. `videoDigest` (the video's digest now) says whether what plays is
 * stale; null when not known.
 */
export async function settleShareRender(ctx: StudioContext, shareId: string, videoDigest: string | null): Promise<ShareRenderStatus> {
  let state = await readShareRender(ctx, shareId)
  if (state.next && isUuid(state.next.jobId)) {
    const job = must(
      await ctx.supabase.from('studio_job').select(LIGHT_FIELDS).eq('workspace_id', ctx.workspaceId).eq('id', state.next.jobId).maybeSingle(),
      'read that render',
    ) as (Pick<JobRow, 'id' | 'kind' | 'status' | 'result' | 'error'>) | null
    let settled: ShareRenderState | null = null
    if (!job || !isExportKind(job.kind) || job.status === 'failed' || job.status === 'cancelled') {
      settled = { ...(state.current ? { current: state.current } : {}), failed: job?.error || 'The export on the Mac ended without a file.' }
    } else if (job.status === 'completed') {
      // An export from a Mac that kept its file there (its upload failed) has nothing for the link.
      const key = typeof job.result?.key === 'string' && (job.result as { kept?: unknown }).kept !== 'computer' ? job.result.key : null
      settled = key && (await getBlob(ctx, key))
        ? { current: { jobId: job.id, key, digest: state.next.digest } }
        : { ...(state.current ? { current: state.current } : {}), failed: UPLOAD_LOST }
    }
    if (settled) {
      await putRecord(ctx, SHARE_RENDERS, shareId, settled)
      state = settled
    }
  }
  const stale = !!state.current && !!videoDigest && state.current.digest !== videoDigest
  if (state.current) return { status: 'ready', updating: !!state.next, stale, key: state.current.key }
  if (state.next) return { status: 'preparing', updating: false, stale: false }
  if (state.failed) return { status: 'failed', updating: false, stale: false, failed: state.failed }
  return { status: 'none', updating: false, stale: false }
}

/** Forget a share's render (its share was deleted): the file then follows the usual 30-day rule. */
export async function forgetShareRender(ctx: StudioContext, shareId: string): Promise<void> {
  await deleteRecord(ctx, SHARE_RENDERS, shareId)
}

/**
 * Every export key an active, unexpired Studio video share plays or is about to (`current`, and a finished `next`
 * not yet settled), per workspace: the sweep keeps these whatever their age. Read in one pass over the active
 * shares (few) and their render records.
 */
export async function keptShareRenderKeys(supabase: SupabaseClient, now = Date.now()): Promise<Set<string>> {
  const kept = new Set<string>()
  const shares = must(
    await supabase.from('share').select('id, workspace_id, expires_at').eq('shareable_type', 'studio_video').eq('is_active', true).limit(5000),
    'list the shared videos',
  ) as { id: string; workspace_id: string; expires_at: string | null }[] | null
  const live = (shares ?? []).filter((s) => !s.expires_at || Date.parse(s.expires_at) > now)
  for (let at = 0; at < live.length; at += 200) {
    const chunk = live.slice(at, at + 200)
    const rows = must(
      await supabase.from('studio_record').select('workspace_id, key, value').eq('collection', SHARE_RENDERS).in('key', chunk.map((s) => s.id)),
      'read the shared renders',
    ) as { workspace_id: string; key: string; value: ShareRenderState }[] | null
    const own = new Map(chunk.map((s) => [s.id, s.workspace_id]))
    for (const row of rows ?? []) {
      if (own.get(row.key) !== row.workspace_id) continue
      if (row.value.current?.key) kept.add(`${row.workspace_id}:${row.value.current.key}`)
      // A next render that finished but no one has looked since: its file is under exports/<job>/…
      if (row.value.next?.jobId && isUuid(row.value.next.jobId)) kept.add(`${row.workspace_id}:exports/${row.value.next.jobId}/`)
    }
  }
  return kept
}

/** Whether the sweep must keep this export (keptShareRenderKeys' answer). */
export function keptByShare(kept: Set<string>, workspaceId: string, key: string): boolean {
  if (kept.has(`${workspaceId}:${key}`)) return true
  const job = /^exports\/([0-9a-f-]{36})\//.exec(key)?.[1]
  return !!job && kept.has(`${workspaceId}:exports/${job}/`)
}
