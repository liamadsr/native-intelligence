// A video's Overview under its picture (the Studio's design, 12-30, frames StudioVideo and StudioClip): the play bar,
// the clips, and the clip that is picked, changed right there. The picture itself is the editor's one player (App.tsx),
// the same on the Overview and the Timeline, so moving between the two never loads it again.
//
//   PlayBar     play, where it is, the whole length to press or drag along, and the video's shape.
//   ClipStrip   the video's clips side by side, as wide as they are long, no tracks. The line is the playhead.
//   ClipCard    the picked clip: a filmstrip with a handle at each end, and the changes a person makes most. Each is
//               one step to undo, and says what it did with Undo beside it. More is on the Timeline.
//   ZoomRing    on the picture: what the clip's zoom moves toward.
import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { EditorClip, EditorProject, EditorZoom } from '@/lib/studio/engine/contracts';
import { scheduleProject, type ScheduledClip } from '@/lib/studio/engine/timeline';
import { bladeClips, moveClips, rippleDelete } from '@/lib/studio/engine/storyline';
import type { LayerStyle, TextLook } from '@/lib/studio/engine/layers';
import { addClipText, addClipZoom, clipPicture, clock, filmWindow, isGraphic, seconds, shownClips, trimBounds, zoomNear, type ShownClip } from './clip-edits';
import { useFramePicture } from './frame-pictures';
import { useLiveFrame } from './live-frame';
import { resetMotionCrop, setClipMotion } from './preview-motion';
import { lookLabels, lookNames, lookOf, lookStyle } from './text-looks';
import { StudioSelect } from './controls';
import { Icon } from './icons';

type Change = (fn: (project: EditorProject) => EditorProject) => void;
type Say = (text: string, error?: boolean, offer?: { undo?: boolean }) => void;
/** What of the picked clip is open under its buttons, and on the picture. */
export type ClipTool = 'volume' | 'zoom' | 'crop' | 'text';

function Picture({ project, scheduled, clipFrame, name }: { project: EditorProject; scheduled: ScheduledClip; clipFrame: number; name?: string }) {
  const picture = clipPicture(project, scheduled, clipFrame), ref = useFramePicture(picture?.file ?? null, picture?.time ?? 0);
  return <span className="sx-pic">{picture ? <canvas ref={ref} aria-hidden="true" /> : <span className="sx-blank">{name ?? 'Graphic'}</span>}</span>;
}

/** Follows the picture frame by frame while it plays, without drawing the editor again. */
function useShownFrame(frame: number, playing: boolean) { const live = useLiveFrame(); return playing ? live : frame; }

export function PlayBar({ frame, duration, fps, playing, playPause, seek, disabled, shape, shuttle }: {
  frame: number; duration: number; fps: number; playing: boolean; playPause: () => void; seek: (frame: number) => void; disabled?: boolean; shape: React.ReactNode; shuttle?: React.ReactNode }) {
  const at = useShownFrame(frame, playing), last = Math.max(1, duration - 1), held = useRef<number | null>(null);
  const place = (event: React.PointerEvent<HTMLElement>) => { const box = event.currentTarget.getBoundingClientRect(); if (box.width) seek(Math.round(Math.max(0, Math.min(1, (event.clientX - box.left) / box.width)) * last)); };
  const key = (event: React.KeyboardEvent) => {
    const step = event.shiftKey ? fps : 1, to = event.key === 'ArrowLeft' || event.key === 'ArrowDown' ? frame - step : event.key === 'ArrowRight' || event.key === 'ArrowUp' ? frame + step
      : event.key === 'PageDown' ? frame - fps * 5 : event.key === 'PageUp' ? frame + fps * 5 : event.key === 'Home' ? 0 : event.key === 'End' ? last : null;
    if (to === null || event.metaKey || event.ctrlKey || event.altKey) return; event.preventDefault(); event.stopPropagation(); seek(to); };
  return <div className="sx-bar">
    <button type="button" className="sx-ib is-solid" aria-label={playing ? 'Pause' : 'Play'} title={`${playing ? 'Pause' : 'Play'} (space)`} disabled={disabled} onClick={playPause}><Icon name={playing ? 'pause' : 'play'} /></button>
    <span className="sx-num"><b>{clock(at / fps)}</b> / {clock(duration / fps)}</span>{shuttle}
    <span className="sx-seek" role="slider" tabIndex={disabled ? -1 : 0} aria-label="Position in the video" aria-disabled={disabled || undefined} aria-valuemin={0} aria-valuemax={last} aria-valuenow={Math.min(last, at)} aria-valuetext={`${clock(at / fps)} of ${clock(duration / fps)}`}
      style={{ ['--at' as string]: `${Math.min(1, at / last) * 100}%` }} onKeyDown={key}
      onPointerDown={event => { if (disabled || event.button !== 0) return; held.current = event.pointerId; event.currentTarget.setPointerCapture?.(event.pointerId); place(event); }}
      onPointerMove={event => { if (held.current === event.pointerId) place(event); }} onPointerUp={() => { held.current = null; }} onPointerCancel={() => { held.current = null; }} />
    {shape}
  </div>;
}

/** The playhead over the clips: its place goes by the clips' own widths, which have a gap between them. */
function StripLine({ clips, frame, playing }: { clips: ShownClip[]; frame: number; playing: boolean }) {
  const at = useShownFrame(frame, playing), total = clips.at(-1)!.scheduled.startFrame + clips.at(-1)!.scheduled.durationFrames;
  const index = Math.max(0, clips.findIndex(c => at < c.scheduled.startFrame + c.scheduled.durationFrames));
  const share = Math.min(1, at / total);
  return <span className="sx-head-line" aria-hidden="true" style={{ left: `calc((100% - ${(clips.length - 1) * 4}px) * ${share.toFixed(5)} + ${index * 4}px)` }} />;
}

export function ClipStrip({ project, frame, playing, selected, pick, disabled }: { project: EditorProject; frame: number; playing: boolean; selected: string[]; pick: (clipId: string) => void; disabled?: boolean }) {
  const clips = useMemo(() => shownClips(project), [project]), fps = project.output.fps, row = useRef<HTMLDivElement>(null);
  const move = (event: React.KeyboardEvent) => {
    const step = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0; if (!step || event.metaKey || event.ctrlKey || event.altKey) return;
    const buttons = [...row.current!.querySelectorAll<HTMLButtonElement>('button')], here = buttons.indexOf(event.target as HTMLButtonElement); if (here < 0) return;
    event.preventDefault(); event.stopPropagation(); buttons[Math.max(0, Math.min(buttons.length - 1, here + step))]?.focus(); };
  return <div className={`sx-strip${clips.length > 24 ? ' is-many' : ''}`} ref={row} role="group" aria-label="Clips in this video" data-studio-strip="" onKeyDown={move}>
    <StripLine clips={clips} frame={frame} playing={playing} />
    {clips.map(clip => { const on = selected.includes(clip.scheduled.clip.id), length = seconds(clip.scheduled.durationFrames, fps);
      return <button key={clip.scheduled.clip.id} type="button" data-clip={clip.scheduled.clip.id} disabled={disabled} aria-pressed={on} className={selected.length && !on ? 'is-dim' : undefined} style={{ ['--s' as string]: clip.scheduled.durationFrames }}
        title={`${clip.title}, ${length} s`} aria-label={`Clip ${clip.number}, ${clip.title}, ${length} seconds`} onClick={() => pick(clip.scheduled.clip.id)}>
        <Picture project={project} scheduled={clip.scheduled} clipFrame={Math.floor(clip.scheduled.durationFrames / 2)} name="" />
        <span><b>{clip.number}</b><span className="sx-cut">{length} s</span></span></button>; })}
  </div>;
}

const FILM_PICTURES = 9;

export interface ClipCardProps {
  project: EditorProject; selected: string[]; frame: number; tool: ClipTool | null; setTool: (tool: ClipTool | null) => void;
  change: Change; seek: (frame: number) => void; pause: () => void; say: Say; pick: (clipIds: string[]) => void; close: () => void; openTimeline: () => void;
  /** One drag, one step to undo (App.tsx begin/endTimelineEdit), and the trim it makes meanwhile. */
  beginEdit: () => void; endEdit: (cancel: boolean) => void; trim: (clipId: string, start: number, end: number) => void;
  /** The text the card put on the picture, and the zoom its ring moves. */
  textId: string | null; setText: (id: string | null) => void; zoomId: string | null; setZoom: (id: string | null) => void; disabled?: boolean;
}

export function ClipCard(props: ClipCardProps) {
  const { project, selected, frame, tool, setTool, change, seek, pause, say, pick, close, openTimeline, beginEdit, endEdit, trim, textId, setText, zoomId, setZoom, disabled } = props;
  const fps = project.output.fps, all = useMemo(() => shownClips(project), [project]), clips = all.filter(c => selected.includes(c.scheduled.clip.id));
  const card = useRef<HTMLElement>(null);
  if (!clips.length) return null;
  const first = clips[0]!, last = clips.at(-1)!, start = first.scheduled.startFrame, end = last.scheduled.startFrame + last.scheduled.durationFrames;
  // Zoom, crop and text go on the clip under the playhead when two are picked (just split), else on the one that is.
  const here = clips.find(c => frame >= c.scheduled.startFrame && frame < c.scheduled.startFrame + c.scheduled.durationFrames) ?? first;
  const together = clips.length > 1 && clips.every((c, i) => !i || c.number === clips[i - 1]!.number + 1 && c.scheduled.asset.id === first.scheduled.asset.id && c.scheduled.clip.trimStartSourceFrame === clips[i - 1]!.scheduled.clip.trimEndSourceFrame);
  const names = clips.map(c => c.number), heading = clips.length === 1 ? `Clip ${names[0]}` : `Clip ${names.length === 2 ? names.join(' and ') : `${names[0]} to ${names.at(-1)}`}`;
  const whole = seconds(first.scheduled.asset.sourceFrames! / first.scheduled.asset.sourceFps! / first.scheduled.clip.playbackRate * fps, fps);
  const sounding = clips.filter(c => c.scheduled.asset.hasAudio), muted = sounding.length > 0 && sounding.every(c => c.scheduled.clip.audio.muted), volume = sounding[0]?.scheduled.clip.audio.gain ?? 1;
  const ids = clips.map(c => c.scheduled.clip.id), audio = (patch: Partial<EditorClip['audio']>) => change(p => ({ ...p, clips: p.clips.map(c => ids.includes(c.id) ? { ...c, audio: { ...c.audio, ...patch } } : c) }));
  const lone = ids.length >= project.clips.length;

  const split = () => {
    const result = bladeClips(project, frame, ids);
    if (!result.created.length) { say(`Move the line to where ${clips.length > 1 ? 'one of the clips' : `clip ${first.number}`} should be cut, then split.`); return; }
    change(p => p === project ? result.project : p);
    const index = result.project.clips.findIndex(c => c.id === result.created[0]);
    pick([result.project.clips[index - 1]!.id, result.created[0]!]); setTool(null); say(`Split in two. Clip ${index + 1} starts here`, false, { undo: true }); };
  const remove = () => { if (lone) return; const text = clips.length > 1 ? `${heading.replace('Clip', 'Clips')} are out and the others closed up` : `Clip ${first.number} is out and the others closed up`;
    change(p => rippleDelete(p, ids)); close(); say(text, false, { undo: true }); };
  const move = (by: -1 | 1) => { const at = first.number - 1 + by; if (at < 0 || last.number - 1 + by >= all.length) return;
    change(p => moveClips(p, ids, at)); say(`Clip ${first.number} is clip ${first.number + by} now`, false, { undo: true }); };
  const toggle = (next: ClipTool) => {
    if (tool === next) { setTool(null); return; }
    if (next === 'zoom') { pause();
      const clipFrame = frame - here.scheduled.startFrame, inside = Math.max(0, Math.min(clipFrame, here.scheduled.durationFrames - 1)); let zoom: EditorZoom | undefined = zoomNear(here.scheduled.clip, inside);
      if (!zoom) { const id = crypto.randomUUID(), made = addClipZoom(project, here.scheduled.clip.id, inside, id);
        if (!made) { say('This clip is too short to zoom in on.', true); return; }
        change(p => p === project ? made : p); zoom = made.clips.find(c => c.id === here.scheduled.clip.id)!.zooms.find(z => z.id === id)!; say(`Clip ${here.number} zooms in from ${clock((here.scheduled.startFrame + zoom.startClipFrame) / fps)}`, false, { undo: true }); }
      setZoom(zoom.id); seek(here.scheduled.startFrame + zoom.startClipFrame); }
    if (next === 'crop') { pause(); if (frame < here.scheduled.startFrame || frame >= here.scheduled.startFrame + here.scheduled.durationFrames) seek(here.scheduled.startFrame); }
    if (next === 'text') { pause(); const added = addClipText(project, here.scheduled, frame); if (!added.id) return; change(p => p === project ? added.project : p); setText(added.id); say('Text added', false, { undo: true }); }
    setTool(next); };

  const zoom = tool === 'zoom' ? here.scheduled.clip.zooms.find(z => z.id === zoomId) : undefined;
  const text = tool === 'text' ? project.layers?.find(l => l.id === textId) : undefined;
  const changeZoom = (patch: Partial<EditorZoom>) => change(p => ({ ...p, clips: p.clips.map(c => c.id === here.scheduled.clip.id ? { ...c, zooms: c.zooms.map(z => z.id === zoomId ? { ...z, ...patch } : z) } : c) }));
  const changeText = (patch: Partial<LayerStyle>) => change(p => ({ ...p, layers: (p.layers ?? []).map(l => l.id === textId ? { ...l, style: { ...l.style, ...patch } } : l) }));
  const cropped = JSON.stringify(here.scheduled.clip.motion.primary.crop) !== '{"x":0,"y":0,"width":1,"height":1}';

  return <section className="sx-card is-pad sx-clip" ref={card} aria-label={heading} data-studio-clip="" onKeyDown={event => { if (event.key === 'Escape' && !event.defaultPrevented) { event.preventDefault(); event.stopPropagation(); if (tool) setTool(null); else close(); } }}>
    <div className="sx-head"><h2 className="sx-h">{heading}</h2><span className="sx-s sx-cut">{clips.length === 1 ? first.title : ''}</span>
      <span className="sx-s sx-num sx-push">{clips.length === 1 ? `${seconds(first.scheduled.durationFrames, fps)} of ${whole} seconds` : `${clips.map(c => seconds(c.scheduled.durationFrames, fps)).join(' and ')} seconds`}</span>
      <button type="button" className="sx-b is-sm is-main" onClick={close}>Done</button></div>
    {clips.length === 1 || together ? <Film key={ids.join()} project={project} clips={clips} frame={frame} disabled={disabled} beginEdit={beginEdit} endEdit={endEdit} trim={trim} seek={seek} say={say} /> : null}
    <div className="sx-row is-wrap" role="group" aria-label="Change this clip">
      <button type="button" className="sx-b is-sm" disabled={disabled} onClick={split} title="Cut the clip where the line is (⌘B)"><Icon name="split" />Split here</button>
      {sounding.length ? <><button type="button" className="sx-b is-sm" disabled={disabled} aria-pressed={muted} onClick={() => audio({ muted: !muted })}><Icon name={muted ? 'muted' : 'audio'} />Mute</button>
        <button type="button" className="sx-b is-sm" disabled={disabled} aria-pressed={tool === 'volume'} onClick={() => toggle('volume')}><Icon name="audio" />Volume</button></> : null}
      <button type="button" className="sx-b is-sm" disabled={disabled} aria-pressed={tool === 'zoom'} onClick={() => toggle('zoom')}><Icon name="zoom" />Zoom in</button>
      {isGraphic(here.scheduled) ? null : <button type="button" className="sx-b is-sm" disabled={disabled} aria-pressed={tool === 'crop'} onClick={() => toggle('crop')}><Icon name="crop" />Crop</button>}
      <button type="button" className="sx-b is-sm" disabled={disabled} aria-pressed={tool === 'text'} onClick={() => toggle('text')}><Icon name="type" />Add text</button>
    </div>
    {tool === 'volume' && sounding.length ? <div className="sx-f"><span>Volume</span><input className="sx-range" type="range" aria-label="Volume" min={0} max={2} step={0.01} value={volume} style={{ ['--at' as string]: `${volume * 50}%` }} aria-valuetext={`${Math.round(volume * 100)}%`} onChange={e => audio({ gain: Number(e.target.value), muted: false })} /><output className="sx-out">{Math.round(volume * 100)}%</output></div> : null}
    {zoom ? <><div className="sx-f"><span>How close</span><input className="sx-range" type="range" aria-label="How close" min={1} max={4} step={0.05} value={zoom.scale} style={{ ['--at' as string]: `${(zoom.scale - 1) / 3 * 100}%` }} aria-valuetext={`${zoom.scale.toFixed(1)} times`} onChange={e => changeZoom({ scale: Number(e.target.value) })} /><output className="sx-out">{zoom.scale.toFixed(1)}×</output></div>
      <p className="sx-s">Drag the ring on the picture to pick what it moves toward. The zoom starts at {clock((here.scheduled.startFrame + zoom.startClipFrame) / fps)} and lasts {seconds(zoom.endClipFrame - zoom.startClipFrame, fps)} seconds.</p>
      <div className="sx-row">{frame !== here.scheduled.startFrame + zoom.startClipFrame ? <button type="button" className="sx-b is-sm is-quiet" onClick={() => { pause(); seek(here.scheduled.startFrame + zoom.startClipFrame); }}>Show the ring</button> : null}
        <button type="button" className="sx-b is-sm is-quiet is-red" onClick={() => { change(p => ({ ...p, clips: p.clips.map(c => c.id === here.scheduled.clip.id ? { ...c, zooms: c.zooms.filter(z => z.id !== zoom.id) } : c) })); setTool(null); say('The zoom is out', false, { undo: true }); }}>Take the zoom out</button></div></> : null}
    {tool === 'crop' && !isGraphic(here.scheduled) ? <div className="sx-row"><p className="sx-s">Drag the edges on the picture.</p><button type="button" className="sx-b is-sm is-quiet sx-push" disabled={!cropped} onClick={() => change(p => { const c = p.clips.find(x => x.id === here.scheduled.clip.id); return c ? setClipMotion(p, c.id, resetMotionCrop(c.motion, 'primary')) : p; })}>Reset</button></div> : null}
    {text ? <div className="sx-pair"><label className="sx-lab"><span>Words</span><input className="sx-in" aria-label="Words" autoFocus onFocus={e => e.currentTarget.select()} maxLength={500} value={text.style.text ?? ''} onChange={e => { if (e.target.value) changeText({ text: e.target.value }); }} /></label>
      <div className="sx-lab"><span>Look</span><StudioSelect aria-label="Look" size="normal" value={lookOf(text.style) ?? 'custom'} onChange={v => { if (v !== 'custom') changeText(lookStyle(v as TextLook)); }}>{lookOf(text.style) ? null : <option value="custom">Its own</option>}{lookNames.map(look => <option key={look} value={look}>{lookLabels[look]}</option>)}</StudioSelect></div></div> : null}
    <div className="sx-row sx-foot">
      <button type="button" className="sx-b is-sm is-quiet" disabled={disabled || first.number === 1} onClick={() => move(-1)}><Icon name="arrowLeft" />Earlier</button>
      <button type="button" className="sx-b is-sm is-quiet" disabled={disabled || last.number === all.length} onClick={() => move(1)}><Icon name="arrowRight" />Later</button>
      <button type="button" className="sx-b is-sm is-quiet is-red" disabled={disabled || lone} title={lone ? 'A video keeps at least one clip.' : undefined} aria-describedby={lone ? 'sx-keeps-one' : undefined} onClick={remove}><Icon name="trash" />Delete</button>
      {lone ? <span id="sx-keeps-one" className="sx-s">A video keeps at least one clip.</span> : null}
      <button type="button" className="sx-b is-sm is-quiet sx-push" onClick={openTimeline}><Icon name="timeline" />Open in Timeline</button>
    </div>
  </section>;
}

/** The clip's recording as a row of pictures: what is used between the two handles, what is cut off shaded. */
function Film({ project, clips, frame, disabled, beginEdit, endEdit, trim, seek, say }: { project: EditorProject; clips: ShownClip[]; frame: number; disabled?: boolean } & Pick<ClipCardProps, 'beginEdit' | 'endEdit' | 'trim' | 'seek' | 'say'>) {
  const first = clips[0]!.scheduled, last = clips.at(-1)!.scheduled, asset = first.asset, fps = project.output.fps, strip = useRef<HTMLDivElement>(null);
  const from = first.clip.trimStartSourceFrame, to = last.clip.trimEndSourceFrame;
  // What the strip shows stays put while a handle moves, so the handle stays under the pointer.
  const [window_, setWindow] = useState(() => filmWindow(first.clip, asset.sourceFrames!, to)), drag = useRef<{ edge: 'start' | 'end'; pointerId: number | null; before: number } | null>(null);
  useEffect(() => { if (!drag.current && (from < window_.from || to > window_.to)) setWindow(filmWindow(first.clip, asset.sourceFrames!, to)); }, [from, to]); // eslint-disable-line react-hooks/exhaustive-deps
  const span = Math.max(1, window_.to - window_.from), left = (from - window_.from) / span * 100, right = (window_.to - to) / span * 100, perSource = fps / asset.sourceFps! / first.clip.playbackRate;
  const under = clips.find(c => frame >= c.scheduled.startFrame && frame < c.scheduled.startFrame + c.scheduled.durationFrames)?.scheduled;
  const now = under ? (under.clip.trimStartSourceFrame + (frame - under.startFrame) / perSource - window_.from) / span * 100 : null;
  const latest = useRef({ first, last }); latest.current = { first, last };
  const set = (edge: 'start' | 'end', source: number) => { const { first: a, last: b } = latest.current, target = edge === 'start' ? a : b, { min, max } = trimBounds(target, edge, fps), next = Math.max(min, Math.min(max, Math.round(source)));
    if (edge === 'start') { if (next === a.clip.trimStartSourceFrame) return; trim(a.clip.id, next, a.clip.trimEndSourceFrame); seek(a.startFrame); }
    else { if (next === b.clip.trimEndSourceFrame) return; trim(b.clip.id, b.clip.trimStartSourceFrame, next); seek(b.startFrame + Math.max(0, Math.round((next - b.clip.trimStartSourceFrame) * perSource) - 1)); } };
  const finish = (cancel: boolean) => { const held = drag.current; if (!held) return; drag.current = null; const target = held.edge === 'start' ? latest.current.first : latest.current.last, changed = target.durationFrames !== held.before;
    endEdit(cancel || !changed); if (!cancel && changed) say(`Clip ${clips[held.edge === 'start' ? 0 : clips.length - 1]!.number} is ${seconds(target.durationFrames, fps)} seconds now`, false, { undo: true }); };
  const begin = (edge: 'start' | 'end', pointerId: number | null) => { if (drag.current) return; drag.current = { edge, pointerId, before: (edge === 'start' ? first : last).durationFrames }; beginEdit(); };
  const finishRef = useRef(finish); finishRef.current = finish;
  useEffect(() => () => finishRef.current(false), []);
  const handle = (edge: 'start' | 'end') => { const target = edge === 'start' ? first : last, bounds = trimBounds(target, edge, fps), value = edge === 'start' ? from : to;
    return <span role="slider" tabIndex={disabled ? -1 : 0} className={`sx-handle is-${edge}`} aria-label={edge === 'start' ? 'Where the clip starts' : 'Where the clip ends'} aria-orientation="horizontal" aria-valuemin={bounds.min} aria-valuemax={bounds.max} aria-valuenow={value}
      aria-valuetext={`${(value / asset.sourceFps!).toFixed(1)} seconds into the recording, clip ${seconds(target.durationFrames, fps)} seconds long`} title="Drag to trim. Arrow keys move it one frame." data-trim={edge}
      onPointerDown={event => { if (disabled || event.button !== 0) return; event.preventDefault(); event.currentTarget.focus(); event.currentTarget.setPointerCapture?.(event.pointerId); begin(edge, event.pointerId); }}
      onPointerMove={event => { const box = strip.current?.getBoundingClientRect(); if (drag.current?.pointerId !== event.pointerId || !box?.width) return; set(edge, window_.from + (event.clientX - box.left) / box.width * span); }}
      onPointerUp={event => { if (drag.current?.pointerId === event.pointerId) finish(false); }} onPointerCancel={() => finish(true)}
      onKeyDown={event => { if (event.key === 'Escape' && drag.current) { event.preventDefault(); event.stopPropagation(); finish(true); return; }
        const by = event.key === 'ArrowLeft' ? -1 : event.key === 'ArrowRight' ? 1 : 0; if (!by || disabled || event.metaKey || event.ctrlKey) return; event.preventDefault(); event.stopPropagation(); begin(edge, null); set(edge, value + by * (event.shiftKey ? 10 : 1) / perSource); }}
      onKeyUp={event => { if (event.key.startsWith('Arrow') && drag.current?.pointerId === null) finish(false); }} onBlur={() => { if (drag.current?.pointerId === null) finish(false); }} />; };
  return <div className="sx-film" ref={strip} data-studio-film="">
    <span className="sx-frames" aria-hidden="true">{Array.from({ length: FILM_PICTURES }, (_, i) => <FilmPicture key={i} project={project} scheduled={first} source={window_.from + (i + 0.5) / FILM_PICTURES * span} />)}</span>
    <span className="sx-cutoff" style={{ left: 0, width: `${left}%` }} /><span className="sx-cutoff" style={{ right: 0, width: `${right}%` }} />
    {clips.slice(1).map(c => <span key={c.scheduled.clip.id} className="sx-cutline" style={{ left: `${(c.scheduled.clip.trimStartSourceFrame - window_.from) / span * 100}%` }} />)}
    <span className="sx-keep" style={{ left: `${left}%`, right: `${right}%` }} role="group" aria-label="Drag either end to trim">{handle('start')}{handle('end')}</span>
    {now !== null ? <span className="sx-now" aria-hidden="true" style={{ left: `${now}%` }} /> : null}
  </div>;
}
function FilmPicture({ project, scheduled, source }: { project: EditorProject; scheduled: ScheduledClip; source: number }) {
  const { clip, asset } = scheduled, clipFrame = (source - clip.trimStartSourceFrame) / asset.sourceFps! / clip.playbackRate * project.output.fps;
  return <Picture project={project} scheduled={{ ...scheduled, clip: { ...clip, trimEndSourceFrame: asset.sourceFrames! } }} clipFrame={clipFrame} name="" />;
}

/** On the picture: what the clip's zoom moves toward. Drawn where the zoom has not started, so the picture is whole. */
export function ZoomRing({ project, clipId, zoomId, frame, previewWidth, change, beginEdit, endEdit }: { project: EditorProject; clipId: string; zoomId: string; frame: number; previewWidth: number; change: Change; beginEdit: () => void; endEdit: (cancel: boolean) => void }) {
  const scheduled = scheduleProject(project).find(s => s.clip.id === clipId), zoom = scheduled?.clip.zooms.find(z => z.id === zoomId), held = useRef(false);
  const endRef = useRef(endEdit); endRef.current = endEdit;
  useEffect(() => () => { if (held.current) { held.current = false; endRef.current(false); } }, []);
  if (!scheduled || !zoom || frame !== scheduled.startFrame + zoom.startClipFrame) return null;
  const { output, presentation } = project, scale = previewWidth / output.width, padding = Math.min(presentation.padding + presentation.inset, Math.min(output.width, output.height) * 0.45);
  const fit = Math.min((output.width - padding * 2) / scheduled.asset.width!, (output.height - padding * 2) / scheduled.asset.height!), width = scheduled.asset.width! * fit * scale, height = scheduled.asset.height! * fit * scale;
  const x0 = (output.width * scale - width) / 2, y0 = (output.height * scale - height) / 2;
  const put = (x: number, y: number) => change(p => ({ ...p, clips: p.clips.map(c => c.id === clipId ? { ...c, zooms: c.zooms.map(z => z.id === zoomId ? { ...z, x: Math.max(0, Math.min(1, x)), y: Math.max(0, Math.min(1, y)) } : z) } : c) }));
  const end = (cancel: boolean) => { if (!held.current) return; held.current = false; endEdit(cancel); };
  return <div className="sx-aimbox"><button type="button" className="sx-aim" aria-label={`Where it zooms to: ${Math.round(zoom.x * 100)}% across, ${Math.round(zoom.y * 100)}% down. Arrow keys move it`} style={{ left: x0 + zoom.x * width, top: y0 + zoom.y * height }}
    onPointerDown={event => { if (event.button !== 0) return; event.preventDefault(); event.stopPropagation(); event.currentTarget.focus(); event.currentTarget.setPointerCapture?.(event.pointerId); held.current = true; beginEdit(); }}
    onPointerMove={event => { const box = event.currentTarget.closest('.preview-shell')?.getBoundingClientRect(); if (!held.current || !box) return; put((event.clientX - box.left - x0) / width, (event.clientY - box.top - y0) / height); }}
    onPointerUp={() => end(false)} onPointerCancel={() => end(true)}
    onKeyDown={event => { const step = event.shiftKey ? 0.05 : 0.01, by = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[event.key]; if (!by) return; event.preventDefault(); event.stopPropagation(); put(zoom.x + by[0]!, zoom.y + by[1]!); }} /></div>;
}
