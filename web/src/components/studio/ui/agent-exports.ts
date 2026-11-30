/**
 * The agent's exports, made on the person's own computer (exports on our server off: the server's
 * STUDIO_SERVER_EXPORT, lib/studio/server/server-export.ts). The agent's export_studio_video queues a `local-export`
 * for the person when their desktop app is open (media.ts agentExport); nothing on the server makes it. The app's
 * main window asks every so often which are waiting (GET /api/account/studio/local-exports/waiting) and offers each
 * one once ("Save on this computer" / "Not now"):
 *
 *   Save on this computer   the app's status (its first-time download when it needs one), the save panel with the
 *                           video's name, a token for that job (the editor's own local-token), then the app's start,
 *                           uploaded for sharing so the agent can hand the person its link. The Export dialog follows
 *                           it like any export on this computer.
 *   Not now                 the export is stopped, so the agent's wait ends at once with "cancelled".
 *
 * An offer not taken ends by itself 15 minutes after it was queued (jobs.ts endUntakenLocalExports).
 */
import type { StudioExportDestination } from '@/lib/tauri-bridge';
import { studioRefusal } from '@/lib/tauri-bridge';
import { capabilityFor, readLocalCapability, rememberDestination, type LocalBridge } from './local-export';
import { exportFileName } from './save-export';
import type { EditorProject } from '@/lib/studio/engine/contracts';

/** One export the agent queued for this computer (local-jobs.ts WaitingExport). */
export type WaitingExport = { jobId: string; title: string; videoId: string | null; queuedAt: string; takeBy: string };

const NO_SCENES = { layers: [] } as unknown as EditorProject;

type Request = <T>(path: string, body?: unknown) => Promise<T>;
export type AgentExportDeps = {
  request: Request;
  bridge: Pick<LocalBridge, 'status' | 'start'> & { prepare: () => Promise<void> };
  pick: (suggestedName: string) => Promise<StudioExportDestination | null>;
};
export type AgentExportOutcome = { kind: 'started'; name: string } | { kind: 'closed' } | { kind: 'failed'; message: string };

/** The waiting exports the server answered, kept to well-formed ones. Pure. */
export function waitingOf(answer: unknown): WaitingExport[] {
  const list = (answer as { exports?: unknown } | null)?.exports;
  if (!Array.isArray(list)) return [];
  return list.filter((item): item is WaitingExport => !!item && typeof item === 'object' && typeof (item as WaitingExport).jobId === 'string' && typeof (item as WaitingExport).title === 'string');
}

/** Stop an export the person turned down or that can't run here (the agent's wait then ends). Never throws. */
export async function declineAgentExport(jobId: string, request: Request): Promise<void> {
  try { await request(`/api/account/studio/jobs/${encodeURIComponent(jobId)}/cancel`, {}); } catch { /* it ends untaken in 15 minutes */ }
}

/**
 * "Save on this computer": run the agent's export here. A computer that can't (the app's reason) stops it, saying
 * why; a closed save panel leaves it waiting (offered again by the next look, until it ends untaken).
 */
export async function runAgentExport(item: WaitingExport, deps: AgentExportDeps): Promise<AgentExportOutcome> {
  // The server already refused a video with code scenes for the computer (media.ts queueLocalExport): only this
  // computer's own readiness is read here, in the words for exports on this computer only.
  const capability = capabilityFor(await readLocalCapability(deps.bridge), NO_SCENES, false);
  if (capability.kind === 'unavailable' || capability.kind === 'browser') {
    const message = capability.kind === 'unavailable' ? capability.reason : 'This computer can’t export.';
    await declineAgentExport(item.jobId, deps.request);
    return { kind: 'failed', message };
  }
  const destination = await deps.pick(exportFileName('', item.title || 'video'));
  if (!destination) return { kind: 'closed' };
  try {
    if (capability.kind === 'prepare') await deps.bridge.prepare();
    const { token } = await deps.request<{ token: string }>(`/api/account/studio/jobs/${encodeURIComponent(item.jobId)}/local-token`, {});
    rememberDestination(item.jobId, destination);
    await deps.bridge.start({ jobId: item.jobId, token, destinationId: destination.destinationId, upload: true });
    return { kind: 'started', name: destination.name };
  } catch (error) {
    const said = studioRefusal(error);
    await declineAgentExport(item.jobId, deps.request);
    return { kind: 'failed', message: said.message || 'This computer could not start the export.' };
  }
}

/**
 * Which waiting exports to offer now: those not offered before in this window (`offered`, updated), and the offers
 * to withdraw: offered ones the server no longer lists (taken, stopped, ended). Pure but for `offered`.
 */
export function newOffers(waiting: readonly WaitingExport[], offered: Set<string>): { offer: WaitingExport[]; withdraw: string[] } {
  const listed = new Set(waiting.map((item) => item.jobId));
  const withdraw = [...offered].filter((id) => !listed.has(id));
  for (const id of withdraw) offered.delete(id);
  const offer = waiting.filter((item) => !offered.has(item.jobId));
  for (const item of offer) offered.add(item.jobId);
  return { offer, withdraw };
}
