// A share link's video, made on this Mac (docs/plans/studio-share-link.md §1).
//
// Liam, 11-30: "for the export I don't even think we should have a backend export option, it's too heavy." So when a
// video has no finished export of its current cut, the Share dialog in the desktop app makes one here: the person's
// own export on this computer, saved where they choose and uploaded for sharing (local-export.ts's path, the desktop
// app's `upload`). The share then waits for that job ("Preparing" on the link) until the upload lands.
//
// Unlike the Export dialog's start (startOnComputer), nothing here ever falls back to our server: a computer that
// can't make this video says why and no share is made.
import type { EditorJob } from '@/lib/studio/engine/api';
import type { EditorProject } from '@/lib/studio/engine/contracts';
import { STUDIO_RENDER_VERSION } from '@/lib/studio/engine/render-version';
import { studioRefusal, type StudioExportDestination } from '@/lib/tauri-bridge';
import { capabilityFor, readLocalCapability, rememberDestination, type LocalBridge } from './local-export';
import { exportFileName } from './save-export';

type Request = <T>(path: string, body?: unknown) => Promise<T>;

/** What the dialog is told when this computer can't make the video yet. */
export const SHARE_RENDER_WORDS = {
  prepare: 'This Mac needs to get ready to export first: open Export once, then share.',
  notHere: "This Mac can't export this video, so it can't be shared from here yet.",
  failedStart: "The export couldn't start on this Mac. Try again.",
} as const;

/**
 * Start the export of `project` (saved first by the caller) on this computer, uploaded for sharing. Answers its job, why
 * not, or null when the person closed the save panel. Never queues anything on our server.
 */
export async function startShareRender(
  project: EditorProject,
  deps: { request: Request; bridge: Pick<LocalBridge, 'status' | 'start' | 'pickDestination'> },
): Promise<{ jobId: string } | { error: string } | null> {
  // `server: false`: a share's video is never made on our server (Liam, 11-30), so its refusal never says it goes there.
  const capability = capabilityFor(await readLocalCapability(deps.bridge), project, false);
  if (capability.kind === 'prepare') return { error: SHARE_RENDER_WORDS.prepare };
  if (capability.kind !== 'ready') return { error: capability.kind === 'unavailable' ? capability.reason || SHARE_RENDER_WORDS.notHere : SHARE_RENDER_WORDS.notHere };
  let destination: StudioExportDestination | null;
  try { destination = await deps.bridge.pickDestination(exportFileName('', project.title || 'video')); }
  catch (error) { return { error: studioRefusal(error).message || SHARE_RENDER_WORDS.failedStart }; }
  if (!destination) return null;
  let queued: { job: EditorJob; local?: { token: string } };
  try { queued = await deps.request('/api/account/studio/export', { project, where: 'computer', renderVersion: STUDIO_RENDER_VERSION }); }
  catch (error) { return { error: error instanceof Error && error.message ? error.message : SHARE_RENDER_WORDS.failedStart }; }
  rememberDestination(queued.job.id, destination);
  try {
    if (!queued.local?.token) throw new Error(SHARE_RENDER_WORDS.failedStart);
    await deps.bridge.start({ jobId: queued.job.id, token: queued.local.token, destinationId: destination.destinationId, upload: true });
    return { jobId: queued.job.id };
  } catch (error) {
    // Not left waiting for a computer that won't take it.
    await deps.request(`/api/account/studio/jobs/${encodeURIComponent(queued.job.id)}/cancel`, {}).catch(() => undefined);
    return { error: studioRefusal(error).message || SHARE_RENDER_WORDS.failedStart };
  }
}
