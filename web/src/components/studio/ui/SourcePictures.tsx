// "Shows" as pictures (the design's StudioRecordAngles): each camera that recorded and the screen, as it was at that
// moment. In the Timeline's Clip settings (ShotLanes.tsx ShotControl) and in a recorded scene's settings (ScenePanel.tsx).
import React from 'react';
import { assetHref } from '@/lib/studio/engine/asset-base';
import { showPictureBetween } from '@/lib/studio/engine/camera-gaps';
import type { EditorProject } from '@/lib/studio/engine/contracts';
import { availableShotSources, clipView, isCameraSource, type ShotSource } from '@/lib/studio/engine/shots';
import { beatEnd, cameraSlots, StoryboardSchema, type Beat, type BeatSource } from '@/lib/studio/engine/storyboard';
import { scheduleProject, type ScheduledClip } from '@/lib/studio/engine/timeline';
import { useFramePicture } from './frame-pictures';
import { inWords } from './plain-words';
import { inOrder, pictureAt, pictureName, type SourcePictureAt } from './source-pictures';

function Picture({ at }: { at: SourcePictureAt | null }) {
  const ref = useFramePicture(at && !at.still ? at.file : null, at?.time ?? 0);
  return <span className="sx-pic">{at?.still ? <img src={assetHref(at.file)} alt="" /> : <canvas ref={ref} aria-hidden="true" />}</span>;
}

/** `at`: the clip and the frame of it the pictures are of. `value` null: they differ, or several show at once. */
export function SourcePictures({ project, at, value, pick, disabled }: { project: EditorProject; at: { clip: ScheduledClip; frame?: number } | null; value: ShotSource | null; pick: (id: ShotSource) => void; disabled?: boolean }) {
  return <div className="sx-angles" role="group" aria-label="Shows">{inOrder(project, availableShotSources(project)).map(id =>
    <button type="button" key={id} className="sx-angle" aria-pressed={value === id} disabled={disabled} onClick={() => pick(id)}><Picture at={at ? pictureAt(project, id, at.clip, at.frame) : null} />{pictureName(project, id)}</button>)}</div>;
}

/** Said where several cameras recorded: nothing is lost by choosing. Null with fewer than two. */
export function keptLine(project: EditorProject): string | null {
  const cameras = availableShotSources(project).filter(id => isCameraSource(project, id)).length;
  return cameras < 2 ? null : `${cameras === 2 ? 'Both' : `All ${inWords(cameras)}`} cameras are kept for the whole take, so you can change your mind later.`;
}

const beatSource = (id: ShotSource): BeatSource | null => id === 'screen' || id === 'slides' ? id : id === 'camera' ? 'camera:A'
  : cameraSlots.map((slot): [string, BeatSource] => [`src-camera-${slot.toLowerCase()}`, `camera:${slot}`]).find(([source]) => source === id)?.[1] ?? null;

/** A recorded scene's picture: what its take has. Before it is recorded (or with one picture only), `fallback`. */
export function ScenePicture({ project, beat, change, fallback = null }: { project: EditorProject; beat: Beat; change: (fn: (p: EditorProject) => EditorProject) => void; fallback?: React.ReactNode }) {
  const end = beatEnd(beat), middle = Math.floor((beat.startFrame + end) / 2);
  const clip = beat.takes?.length && beat.status !== 'planned' && availableShotSources(project).length > 1 ? scheduleProject(project).find(s => middle >= s.startFrame && middle < s.startFrame + s.durationFrames) : undefined;
  if (!clip) return <>{fallback}</>;
  const view = clipView(clip.clip);
  const pick = (id: ShotSource) => change(p => { const next = showPictureBetween(p, beat.startFrame, end, id), source = beatSource(id);
    return !source || !next.storyboard ? next : { ...next, storyboard: StoryboardSchema.parse({ ...next.storyboard, beats: next.storyboard.beats.map(b => b.id === beat.id ? { ...b, source } : b) }) }; });
  return <div className="sx-lab"><span>Picture</span><SourcePictures project={project} at={{ clip, frame: middle - clip.startFrame }} value={view.layout ? null : view.main} pick={pick} />{keptLine(project) ? <span className="sx-s">{keptLine(project)}</span> : null}</div>;
}
