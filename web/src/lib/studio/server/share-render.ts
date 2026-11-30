// The render a Studio video's share link plays (docs/plans/studio-share-link.md §1–2).
//
// Liam, 11-30: "share a recording from Studio without having to export and manually share a file, like a link".
// So making a link (public.share, shareable_type 'studio_video', migration 728) also makes sure there is a file to
// play: a finished export of the video's current cut when there is one, else one server export queued for the link
// (input.source 'share': delivery.ts never emails anyone about it). Until it finishes the link says it is preparing.
// "Update to the current cut" queues a new one; the link keeps playing the one it has until the new one is ready.
//
// The state is the Studio's own (studio_record, collection SHARE_RENDERS, key = the share's id), read and written on
// the service client like every Studio table. The sweep (sweep.ts) keeps every export an active share names; once
// the share is revoked or expired the file follows the usual 30-day rule.
import type { SupabaseClient } from '@supabase/supabase-js'
import { getBlob } from './blobs'
import { isUuid, must, type StudioContext } from './context'
import { isExportKind, LIGHT_FIELDS, type JobRow } from './jobs'
import { queueExport } from './media'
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

/** A share render of this cut still queued or running, by its job id, or null. */
async function openShareRender(ctx: StudioContext, videoId: string, digest: string): Promise<string | null> {
  const rows = must(
    await ctx.supabase.from('studio_job').select('id').eq('workspace_id', ctx.workspaceId).eq('video_id', videoId).eq('kind', 'export')
      .in('status', ['queued', 'running']).eq('cancel_requested', false).eq('input->>digest', digest).order('created_at', { ascending: false }).limit(1),
    'read the renders on their way',
  ) as { id: string }[] | null
  return rows?.[0]?.id ?? null
}

/** A share's render state (empty when it has none). */
export async function readShareRender(ctx: StudioContext, shareId: string): Promise<ShareRenderState> {
  return (await getRecord<ShareRenderState>(ctx, SHARE_RENDERS, shareId)) ?? {}
}

/**
 * Make sure a share has something to play, or is on its way to: the current cut's export when there is one,
 * otherwise a server export queued. `refresh` (the dialog's "Update to the current cut") does this even when the
 * share already plays a render; the old one keeps playing until the new one is ready. Answers the state written.
 */
export async function ensureShareRender(ctx: StudioContext, shareId: string, videoId: string, options: { refresh?: boolean } = {}): Promise<ShareRenderState> {
  const state = await readShareRender(ctx, shareId)
  const { project, projectDigest } = await openVideo(ctx, videoId)
  if (state.current && !options.refresh) return state
  if (state.current?.digest === projectDigest) return state
  if (state.next?.digest === projectDigest) return state
  const fresh = await freshExport(ctx, videoId, projectDigest)
  // A render of this cut already on its way (another share of the video asked for it) is waited for, not doubled.
  const jobId = fresh ? null : (await openShareRender(ctx, videoId, projectDigest)) ?? (await queueExport(ctx, project, 'share', { digest: projectDigest })).id
  const next: ShareRenderState = fresh
    ? { current: fresh }
    : { ...(state.current ? { current: state.current } : {}), next: { jobId: jobId!, digest: projectDigest } }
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
      settled = { ...(state.current ? { current: state.current } : {}), failed: job?.error || "The video couldn't be prepared." }
    } else if (job.status === 'completed') {
      const key = typeof job.result?.key === 'string' ? job.result.key : null
      settled = key && (await getBlob(ctx, key))
        ? { current: { jobId: job.id, key, digest: state.next.digest } }
        : { ...(state.current ? { current: state.current } : {}), failed: "The video couldn't be prepared." }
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
