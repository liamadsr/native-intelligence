// What a video's Overview does to a clip (VideoStage.tsx), as plain functions over the project: which clip is where and
// what it is called, how much of its recording is used, and the few edits the clip card offers. Every edit is one the
// timeline already makes (engine/storyline.ts, engine/ops.ts); nothing here is a second way of editing.
import type { EditorClip, EditorProject, EditorZoom } from '@/lib/studio/engine/contracts';
import { applyOps } from '@/lib/studio/engine/ops';
import { syncedTake } from '@/lib/studio/engine/shots';
import { beatEnd, sortBeats } from '@/lib/studio/engine/storyboard';
import { scheduleProject, sourceTimeSeconds, type ScheduledClip } from '@/lib/studio/engine/timeline';
import { sourceLabel } from './source-label';

/** "0:08": a place in the video, whole seconds. */
export const clock = (seconds: number) => { const s = Math.max(0, Math.floor(seconds + 1e-6)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
/** "3.8": how long, one decimal. */
export const seconds = (frames: number, fps: number) => (frames / fps).toFixed(1);

/** One of the video's clips as the person sees it: its number, the scenes it covers and their name. */
export interface ShownClip { scheduled: ScheduledClip; number: number; scenes: number[]; title: string }

/** The video's clips in order. A clip under two scenes names both numbers; under none, its recording's name. */
export function shownClips(project: EditorProject): ShownClip[] {
  const beats = sortBeats(project.storyboard?.beats ?? []);
  return scheduleProject(project).map((scheduled, index) => {
    const from = scheduled.startFrame, to = from + scheduled.durationFrames;
    // A scene that only brushes the clip (a frame or two of rounding) is not one it covers.
    const slack = Math.min(3, scheduled.durationFrames / 2);
    const covered = beats.map((beat, i) => ({ beat, number: i + 1 })).filter(({ beat }) => Math.min(to, beatEnd(beat)) - Math.max(from, beat.startFrame) > slack);
    const title = covered.length === 1 ? covered[0]!.beat.label ?? sourceLabel(covered[0]!.beat.source)
      : covered.length ? `Scenes ${listed(covered.map(c => c.number))}` : isGraphic(scheduled) ? 'Graphic' : scheduled.asset.name.replace(/\.[a-z0-9]{2,4}$/i, '');
    return { scheduled, number: index + 1, scenes: covered.map(c => c.number), title };
  });
}
const listed = (numbers: number[]) => numbers.length < 3 ? numbers.join(' and ') : `${numbers[0]} to ${numbers.at(-1)}`;

/** Drawn in code or built from layers on an empty canvas: there is no footage under it to crop. */
export const isGraphic = (scheduled: ScheduledClip) => /^blank canvas/i.test(scheduled.asset.name);

/** The picture of a clip at one of its own frames: which file and when in it (a camera shot shows its camera). Null: nothing filmed. */
export function clipPicture(project: EditorProject, scheduled: ScheduledClip, clipFrame: number): { file: string; time: number } | null {
  if (isGraphic(scheduled)) return null;
  const at = sourceTimeSeconds(scheduled.clip, scheduled.asset, clipFrame, project.output.fps), view = scheduled.clip.view?.main ?? 'screen';
  if (view !== 'screen' && view !== 'slides') {
    const take = syncedTake(project, view, scheduled.asset.id), asset = take && project.assets.find(a => a.id === take.assetId);
    if (take && asset) return { file: asset.file, time: Math.max(0, at - take.offsetSeconds) };
  }
  return { file: scheduled.asset.file, time: at };
}

/** The part of a recording a filmstrip shows (source frames): all of it when the clip is a good part of it, else the clip with room at both sides. */
export function filmWindow(clip: EditorClip, sourceFrames: number, endFrame = clip.trimEndSourceFrame): { from: number; to: number } {
  const used = endFrame - clip.trimStartSourceFrame;
  if (sourceFrames <= used * 3) return { from: 0, to: sourceFrames };
  const room = Math.max(1, Math.round(used * 0.5));
  return { from: Math.max(0, clip.trimStartSourceFrame - room), to: Math.min(sourceFrames, endFrame + room) };
}

/** Where a trim handle may go: never past the recording, the other handle, or shorter than one frame of the video. */
export function trimBounds(scheduled: ScheduledClip, edge: 'start' | 'end', fps: number): { min: number; max: number } {
  const { clip, asset } = scheduled, least = Math.max(1, Math.ceil(asset.sourceFps! * clip.playbackRate / fps));
  return edge === 'start' ? { min: 0, max: clip.trimEndSourceFrame - least } : { min: clip.trimStartSourceFrame + least, max: asset.sourceFrames! };
}

export const CLIP_ZOOM_SECONDS = 2.5;
/** The clip's zoom at `clipFrame`, or the nearest one. */
export const zoomNear = (clip: EditorClip, clipFrame: number): EditorZoom | undefined =>
  clip.zooms.find(z => clipFrame >= z.startClipFrame && clipFrame < z.endClipFrame)
  ?? [...clip.zooms].sort((a, b) => Math.abs(a.startClipFrame - clipFrame) - Math.abs(b.startClipFrame - clipFrame))[0];

/** A new zoom on the clip from `clipFrame`, 2.5 seconds or what fits before its end and the next zoom. Null: no room there. */
export function addClipZoom(project: EditorProject, clipId: string, clipFrame: number, id: string): EditorProject | null {
  const scheduled = scheduleProject(project).find(s => s.clip.id === clipId); if (!scheduled) return null;
  const { clip, durationFrames } = scheduled, fps = project.output.fps, wanted = Math.round(CLIP_ZOOM_SECONDS * fps), least = Math.max(2, Math.round(fps * 0.5));
  const next = Math.min(durationFrames, ...clip.zooms.filter(z => z.startClipFrame >= clipFrame).map(z => z.startClipFrame));
  if (clip.zooms.some(z => clipFrame >= z.startClipFrame && clipFrame < z.endClipFrame)) return null;
  // Close to the clip's end it starts earlier, so it still lasts long enough to be seen.
  const previous = Math.max(0, ...clip.zooms.filter(z => z.endClipFrame <= clipFrame).map(z => z.endClipFrame));
  const start = Math.max(previous, Math.min(clipFrame, next - wanted)), end = Math.min(next, start + wanted);
  if (end - start < least) return null;
  const zoom: EditorZoom = { id, startClipFrame: start, endClipFrame: end, x: 0.5, y: 0.5, scale: 1.5, transitionFrames: Math.min(Math.round(fps * 0.4), Math.floor((end - start) / 2)) };
  return { ...project, clips: project.clips.map(c => c.id === clipId ? { ...c, zooms: [...c.zooms, zoom].sort((a, b) => a.startClipFrame - b.startClipFrame) } : c) };
}

/** Text over the clip from the playhead, as the timeline's Add menu puts it there: three seconds, or up to the clip's end when it is close. */
export function addClipText(project: EditorProject, scheduled: ScheduledClip, frame: number): { project: EditorProject; id: string | null } {
  const fps = project.output.fps, end = scheduled.startFrame + scheduled.durationFrames;
  const at = Math.max(scheduled.startFrame, Math.min(frame, end - 1)), length = Math.max(1, Math.min(3, (end - at) / fps));
  const { project: next, results } = applyOps(project, [{ op: 'add_text', args: { text: 'Your words here', at: +(at / fps).toFixed(3), duration: +length.toFixed(3), look: 'title' } }]);
  return { project: next, id: (results[0] as { id?: string } | undefined)?.id ?? null };
}
