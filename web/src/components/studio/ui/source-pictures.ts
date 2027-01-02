// The pictures a recording has, by the person's names for them, and where each one's picture is at a moment of the video.
import type { EditorProject } from '@/lib/studio/engine/contracts';
import { isCameraSource, slideForClipFrame, sourceLabel, syncedTake, type ShotSource } from '@/lib/studio/engine/shots';
import { sourceTimeSeconds, type ScheduledClip } from '@/lib/studio/engine/timeline';

const severalCameras = (project: EditorProject) => !!project.sources?.some(source => source.kind === 'camera');
/** A lone camera is "Camera"; with others beside it, it is Camera A. */
export const pictureName = (project: EditorProject, id: ShotSource): string => id === 'camera' && severalCameras(project) ? 'Camera A' : sourceLabel(project, id);

/** Cameras first, in their letters' order, then the screen and the rest. */
export const inOrder = (project: EditorProject, ids: ShotSource[]): ShotSource[] => [...ids.filter(id => isCameraSource(project, id)), ...ids.filter(id => !isCameraSource(project, id))];

export type SourcePictureAt = { file: string; time: number; still?: boolean };
/** What `id` had at `localFrame` of a clip (its middle when not said); null: it has nothing of that take. */
export function pictureAt(project: EditorProject, id: ShotSource, s: ScheduledClip, localFrame = Math.floor((s.durationFrames - s.clip.holdEndFrames) / 2)): SourcePictureAt | null {
  const fileOf = (assetId: string | undefined) => project.assets.find(a => a.id === assetId)?.file;
  if (id === 'slides') { const file = fileOf(slideForClipFrame(project, s, localFrame)?.assetId); return file ? { file, time: 0, still: true } : null; }
  const time = sourceTimeSeconds(s.clip, s.asset, localFrame, project.output.fps);
  if (id === 'screen') return { file: s.asset.file, time };
  const take = syncedTake(project, id, s.asset.id), file = fileOf(take?.assetId);
  return take && file ? { file, time: Math.max(0, time - take.offsetSeconds) } : null;
}
