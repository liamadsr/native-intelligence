import { sourceLabel } from './source-label';
import { studioPortal, studioKeys, studioCan } from '../studio-env';
import { assetHref } from '@/lib/studio/engine/asset-base';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Icon } from './icons';
import { Modal, StudioSelect } from './controls';
import { createPortal } from 'react-dom';
import type { EditorProject } from '@/lib/studio/engine/contracts';
import { applyOps } from '@/lib/studio/engine/ops';
import { beatEnd, cameraSlots, isPlaceholder, needsRecording, pictureSources, reorderBeats, sortBeats, StoryboardSchema, wordBudget, type Beat, type BeatSource, type Storyboard, type TrackInputs } from '@/lib/studio/engine/storyboard';
import { request } from './client';
import { rememberCameras } from './RecordDialog';
import { listBrowserDevices, openRecorder, unlockDeviceLabels, type DesktopApp, type DeviceOption } from '../record';
import { nativeRecorderAvailable } from '../record/desktop';

// The Storyboard track: the film's beats in order, on the timeline. Placeholders (beats still waiting for their take)
// are dashed; select one or several in a row and press Record in the track header: a countdown, the teleprompter
// shows those lines, and the take lands in their place. Which camera, window and mic feed the tracks is set once
// in the header (Inputs) and kept with the project.

export { sourceLabel };
export const sourceTone = (source: BeatSource) => source === 'camera:A' ? 'var(--st-hue-teal)' : source.startsWith('camera:') ? 'var(--st-hue-sky)' : source === 'screen' ? 'var(--st-hue-amber)' : source === 'generated' ? 'var(--st-hue-orange)' : source === 'component' ? 'var(--st-hue-blue)' : source === 'scene' ? 'var(--st-hue-magenta)' : 'var(--st-text-faint)';
export const statusLabel: Record<Beat['status'], string> = { planned: 'Planned', recorded: 'Recorded', generated: 'Generated', placed: 'Placed', done: 'Done' };
const board = (project: EditorProject): Storyboard => project.storyboard ?? { beats: [] };
const setBoard = (project: EditorProject, next: Storyboard): EditorProject => ({ ...project, storyboard: StoryboardSchema.parse({ ...next, beats: sortBeats(next.beats) }) });

/** Selection that stays contiguous: shift-click extends from the first selected beat to this one. */
export function nextSelection(beats: Beat[], current: string[], id: string, extend: boolean) {
  if (!extend || !current.length) return current.length === 1 && current[0] === id ? [] : [id];
  const order = sortBeats(beats).map(b => b.id), anchor = order.indexOf(current[0]!), at = order.indexOf(id);
  return order.slice(Math.min(anchor, at), Math.max(anchor, at) + 1);
}

export function StoryboardLane({ project, duration, disabled, selected, select, seek, change, frame, notify }: {
  project: EditorProject; duration: number; disabled: boolean; selected: string[]; select: (ids: string[]) => void; seek: (frame: number) => void;
  change?: (fn: (p: EditorProject) => EditorProject) => void; frame: number; notify?: (text: string, error?: boolean) => void;
}) {
  const beats = board(project).beats, fps = project.output.fps;
  const [busy, setBusy] = useState(false);
  // Drag a beat sideways to put it elsewhere in the order (planned beats; ones with footage stay put).
  const drag = useRef<{ id: string; x: number; moved: boolean; lane: DOMRect } | null>(null), [dropAt, setDropAt] = useState<number | null>(null);
  const orderFor = (id: string, clientX: number, lane: DOMRect) => { const sorted = sortBeats(beats), frameAt = (clientX - lane.left) / lane.width * duration;
    const rest = sorted.filter(b => b.id !== id), index = rest.filter(b => b.startFrame + b.durationFrames / 2 < frameAt).length;
    return [...rest.slice(0, index).map(b => b.id), id, ...rest.slice(index).map(b => b.id)]; };
  const onDown = (event: React.PointerEvent<HTMLButtonElement>, id: string) => { if (!change || disabled || event.button !== 0) return;
    drag.current = { id, x: event.clientX, moved: false, lane: (event.currentTarget.parentElement as HTMLElement).getBoundingClientRect() }; event.currentTarget.setPointerCapture(event.pointerId); };
  const onMove = (event: React.PointerEvent<HTMLButtonElement>) => { const d = drag.current; if (!d) return; if (!d.moved && Math.abs(event.clientX - d.x) < 6) return; d.moved = true;
    setDropAt(Math.max(0, Math.min(1, (event.clientX - d.lane.left) / d.lane.width))); };
  const onUp = (event: React.PointerEvent<HTMLButtonElement>) => { const d = drag.current; drag.current = null; setDropAt(null); if (!d?.moved || !change) return;
    const order = orderFor(d.id, event.clientX, d.lane); if (order.join() === sortBeats(beats).map(b => b.id).join()) return;
    try { const next = reorderBeats(board(project), order); change(p => setBoard(p, next)); } catch (error) { notify?.(error instanceof Error ? error.message : String(error), true); } };
  const fromScript = async () => { if (!change) return; setBusy(true); try { await startFromScript(project, change, frame, duration); } finally { setBusy(false); } };
  const addBeat = () => { if (change) addBeatAt(change, frame, duration, fps); };
  return <div data-head="storyboard" className="storyboard-lane" role="group" aria-label="Storyboard track: the video's beats">
    {!beats.length ? <span className="storyboard-empty">{change ? <><button disabled={disabled || busy} onClick={() => void fromScript()}>Start from the script</button><button disabled={disabled} onClick={addBeat}><Icon name="plus" size={14}/>Beat at playhead</button><small>Beats are the video's plan: words, which camera, what's on screen. Record into them.</small></> : 'No storyboard'}</span> : null}
    {beats.map((beat, index) => { const on = selected.includes(beat.id), placeholder = isPlaceholder(beat), budget = wordBudget(beat, fps);
      return <button key={beat.id} className={`beat-block status-${beat.status} ${placeholder ? 'placeholder' : ''} ${on ? 'selected' : ''}`} disabled={disabled}
        style={{ left: `${beat.startFrame / duration * 100}%`, width: `${beat.durationFrames / duration * 100}%`, ['--beat-tone' as string]: sourceTone(beat.source) }}
        aria-pressed={on} title={`${index + 1}. ${beat.label ?? sourceLabel(beat.source)} · ${(beat.durationFrames / fps).toFixed(1)} s · ${statusLabel[beat.status]}${placeholder ? ' · waiting for its take' : ''}${beat.locked ? ' · locked' : ''}\n${beat.words}${budget.over ? `\n(${budget.over} words over what ${(beat.durationFrames / fps).toFixed(1)} s holds)` : ''}`}
        onPointerDown={event => onDown(event, beat.id)} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={() => { drag.current = null; setDropAt(null); }}
        onClick={event => { if (dropAt !== null) return; select(nextSelection(beats, selected, beat.id, event.shiftKey)); }} onDoubleClick={() => seek(beat.startFrame)}>
        <span className="beat-top"><b>{index + 1}</b><span className="beat-label">{beat.label ?? sourceLabel(beat.source)}</span>{beat.locked ? <i className="beat-lock" aria-label="Locked" title="Locked"><Icon name="lock" size={10}/></i> : null}
          {placeholder ? <i className="beat-rec" aria-label="Needs recording">●</i> : beat.status !== 'planned' ? <i className="beat-done" aria-label={statusLabel[beat.status]} title={statusLabel[beat.status]}><Icon name="check" size={12}/></i> : null}</span>
        <span className="beat-words">{beat.words || <em>{sourceLabel(beat.source)}</em>}</span>
        {beat.generation?.stillAssetId ? (() => { const a = project.assets.find(x => x.id === beat.generation!.stillAssetId); return a ? <img className="beat-thumb" src={assetHref(a.file)} alt="" /> : null; })() : null}
      </button>; })}
    {dropAt !== null ? <i className="beat-drop" style={{ left: `${dropAt * 100}%` }} aria-hidden="true" /> : null}
  </div>;
}

/** A beat at the playhead (up to 4 s, up to the next beat), unless one is already there. */
export function addBeatAt(change: (fn: (p: EditorProject) => EditorProject) => void, frame: number, duration: number, fps: number) {
  change(p => { const at = Math.min(frame, duration - 1), next = sortBeats(board(p).beats).find(b => b.startFrame > at), end = Math.min(duration, next?.startFrame ?? duration, at + Math.round(4 * fps));
    if (board(p).beats.some(b => at >= b.startFrame && at < beatEnd(b)) || end <= at) return p;
    return applyOps(p, [{ op: 'add_beat', args: { at: at / fps, seconds: (end - at) / fps } }]).project; });
}
/** Beats from this project's script (scripts/<id>), or one beat at the playhead when there's no script. */
export async function startFromScript(project: EditorProject, change: (fn: (p: EditorProject) => EditorProject) => void, frame: number, duration: number) {
  try { const { scripts } = await request<{ scripts: { id: string; beats: { text: string; seconds?: number; label?: string }[] }[] }>('/api/account/studio/scripts'); const script = scripts.find(s => s.id === project.id);
    if (!script) { addBeatAt(change, frame, duration, project.output.fps); return; }
    change(p => applyOps(p, [{ op: 'storyboard_from_script', args: { at: 0, lines: script.beats } }]).project); }
  catch { /* the storyboard stays empty; nothing to undo */ }
}
/** Where a floating panel sits: above its anchor (track header at the bottom) or below it (a toolbar at the top), never taller than the window's room on that side (it scrolls). */
const panelAt = (anchor: HTMLElement | null, below?: boolean): React.CSSProperties | undefined => { const box = anchor?.getBoundingClientRect(); if (!box) return undefined;
  return below ? { left: Math.max(8, Math.min(box.left, window.innerWidth - 340)), top: box.bottom + 8, maxHeight: Math.max(160, window.innerHeight - box.bottom - 16), overflowY: 'auto' } : { left: Math.max(8, box.left), top: Math.max(8, box.top - 8), transform: 'translateY(-100%)', maxHeight: Math.max(160, box.top - 16), overflowY: 'auto' }; };

/** Track header: Record the selected beats, and Inputs (which device feeds which track). */
export function StoryboardHead({ project, selected, record, change, recording, beforeServerEdit, afterServerEdit }: {
  project: EditorProject; selected: string[]; record?: (ids: string[]) => void; change?: (fn: (p: EditorProject) => EditorProject) => void; recording: boolean;
  beforeServerEdit?: () => Promise<boolean>; afterServerEdit?: () => void;
}) {
  const [open, setOpen] = useState(false), [history, setHistory] = useState(false), anchor = useRef<HTMLButtonElement>(null), historyAnchor = useRef<HTMLButtonElement>(null);
  const beats = board(project).beats, chosen = beats.filter(b => selected.includes(b.id)), recordable = chosen.some(needsRecording);
  const browserPicks = useBrowserChoosesScreen(), inputs = board(project).inputs, missing = !inputs?.screen && !browserPicks, spent = Math.round(beats.reduce((n, b) => n + (b.generation?.spentCredits ?? 0), 0) * 100) / 100;
  const label = !chosen.length ? 'Select beats to record' : !recordable ? 'These beats have nothing to record' : `Record ${chosen.length === 1 ? 'this beat' : `${chosen.length} beats`}: countdown, then the teleprompter shows their lines`;
  return <>
    <div className="th-row"><span className="th-chip storyboard" /><span className="th-name">Storyboard</span>
      <button className="th-btn rec" disabled={!record || recording || !recordable} title={label} aria-label={label} onClick={() => missing ? setOpen(true) : record?.(chosen.map(b => b.id))}><Icon name="record" size={14}/></button>
      <button ref={anchor} className={`th-btn ${open ? 'on' : ''}`} title="Inputs: which camera, window and microphone feed the tracks" aria-label="Recording inputs" aria-expanded={open} disabled={!change} onClick={() => setOpen(v => !v)}><Icon name="settings" size={14}/></button>
      <button ref={historyAnchor} className={`th-btn ${history ? 'on' : ''}`} title="Earlier versions of the storyboard (one before each change the agent makes)" aria-label="Storyboard versions" aria-expanded={history} disabled={!beforeServerEdit} onClick={() => setHistory(v => !v)}><Icon name="history" size={14}/></button></div>
    <span className="th-sub">{beats.length ? `${beats.filter(isPlaceholder).length} to record · ${chosen.length ? `${chosen.length} selected` : 'shift-click for several'}${spent ? ` · ${spent} credits spent` : ''}` : 'No beats yet'}</span>
    {open && change ? createPortal(<InputsPanel project={project} change={change} close={() => setOpen(false)} />, studioPortal()) : null}
    {history && beforeServerEdit ? createPortal(<VersionsPanel project={project} close={() => setHistory(false)} beforeServerEdit={beforeServerEdit} afterServerEdit={afterServerEdit} />, studioPortal()) : null}
  </>;
}

/** True when this page records through the browser, whose own picker chooses the screen at record time: there is no screen to set in Inputs first. */
export function useBrowserChoosesScreen(): boolean {
  const [browser, setBrowser] = useState(false);
  useEffect(() => { let alive = true; void nativeRecorderAvailable().then(native => { if (alive) setBrowser(!native); }); return () => { alive = false; }; }, []);
  return browser;
}

/** What Inputs lists: the Record dialog's own source (record/). `apps` null: no screen app to choose (a plain browser's picker chooses at record time). */
type InputLists = { cameras: DeviceOption[]; microphones: DeviceOption[]; apps: DesktopApp[] | null; refused?: string };
/** Ask the recorder this page records with: the Mac app's cameras, microphones and apps, else the browser's devices (`unlock`: ask for them first, so their names show). */
async function inputLists(unlock: boolean): Promise<InputLists> {
  const opened = await openRecorder();
  try {
    if (opened.kind === 'desktop') { const found = await opened.recorder.targets(); return { cameras: found.cameras, microphones: found.microphones, apps: found.apps }; }
    // Camera and microphone, else the microphone alone (no camera, or the camera refused).
    const refused = unlock ? await unlockDeviceLabels(true, true) && await unlockDeviceLabels(false, true) : null;
    return { ...await listBrowserDevices(), apps: null, ...(refused ? { refused } : {}) };
  } finally { if (opened.kind !== 'unavailable') opened.recorder.dispose(); }
}

/** Which real device feeds each track; remembered with the project. */
export function InputsPanel({ project, change, close }: { project: EditorProject; change: (fn: (p: EditorProject) => EditorProject) => void; close: () => void }) {
  const [lists, setLists] = useState<InputLists | null>(null), [error, setError] = useState(''), alive = useRef(true);
  const load = useCallback((unlock: boolean) => { void inputLists(unlock).then(found => { if (!alive.current) return; setLists(found); setError(found.refused ?? ''); }).catch(cause => { if (alive.current) setError(String(cause instanceof Error ? cause.message : cause)); }); }, []);
  useEffect(() => { alive.current = true; load(false); return () => { alive.current = false; }; }, [load]);
  // A camera or microphone plugged in or out while Inputs is open.
  useEffect(() => { const media = typeof navigator === 'undefined' ? undefined : navigator.mediaDevices; if (!media?.addEventListener) return; const changed = () => load(false); media.addEventListener('devicechange', changed); return () => media.removeEventListener('devicechange', changed); }, [load]);
  const inputs: TrackInputs = board(project).inputs ?? {};
  const set = (patch: Partial<TrackInputs>) => { change(p => setBoard(p, { ...board(p), inputs: { ...(board(p).inputs ?? {}), ...patch } }));
    // Keep the Record dialog on the same cameras.
    if (patch.cameras !== undefined) rememberCameras(patch.cameras.A?.deviceId ?? null, (['B', 'C', 'D'] as const).flatMap(k => patch.cameras![k] ? [patch.cameras![k]!.deviceId] : [])); };
  const cams = (lists?.cameras ?? []).filter(c => !/Desk View/i.test(c.name)), apps = lists?.apps ? [...new Map(lists.apps.filter(a => a.windows.length).map(a => [a.bundleId, a])).values()] : null;
  const row = (label: string, note: string, control: React.ReactNode) => <div className="sx-f"><span>{label}{note ? <small className="sx-s">{note}</small> : null}</span><span className="sx-v">{control}</span></div>;
  const camera = (slot: typeof cameraSlots[number]) => { const value = inputs.cameras?.[slot]?.deviceId ?? '';
    return <React.Fragment key={slot}>{row(`Camera ${slot}`, slot === 'A' ? 'the main one' : '', <StudioSelect size="normal" aria-label={`Camera ${slot}`} value={value} onChange={v => { const device = cams.find(c => c.id === v), cameras = { ...(inputs.cameras ?? {}) }; if (device) cameras[slot] = { deviceId: device.id, name: device.name }; else delete cameras[slot]; set({ cameras }); }}>
      <option value="">Not used</option>{value && !cams.some(c => c.id === value) ? <option value={value}>{`${inputs.cameras?.[slot]?.name}, not connected`}</option> : null}
      {cams.map(c => <option key={c.id} value={c.id} disabled={Object.entries(inputs.cameras ?? {}).some(([s, d]) => s !== slot && d?.deviceId === c.id)}>{c.name}</option>)}</StudioSelect>)}</React.Fragment>; };
  return <Modal title="Cameras and mic" description="Which device feeds each picture. Kept with this video." close={close} className="sx-dialog"><div className="sx-form">
    {error ? <p className="sx-s is-red" role="alert">{error}</p> : null}
    {camera('A')}
    {row('Screen', '', apps ? <StudioSelect size="normal" aria-label="Screen" value={inputs.screen?.bundleId ?? ''} onChange={v => { const app = apps.find(a => a.bundleId === v); set({ screen: app ? { bundleId: app.bundleId, appName: app.appName } : undefined }); }}>
      <option value="">Pick an app to record</option>{inputs.screen?.bundleId && !apps.some(a => a.bundleId === inputs.screen!.bundleId) ? <option value={inputs.screen.bundleId}>{`${inputs.screen.appName}, not open`}</option> : null}
      {apps.map(a => <option key={a.bundleId} value={a.bundleId}>{a.appName}</option>)}</StudioSelect> : <span className="sx-s">{lists ? 'Your browser asks when you record' : 'Looking…'}</span>)}
    {row('Microphone', '', <StudioSelect size="normal" aria-label="Microphone" value={inputs.microphone?.deviceId ?? ''} onChange={v => { const mic = lists?.microphones.find(m => m.id === v); set({ microphone: mic ? { deviceId: mic.id, name: mic.name } : undefined }); }}>
      <option value="">The computer’s own choice</option>{inputs.microphone?.deviceId && lists && !lists.microphones.some(m => m.id === inputs.microphone!.deviceId) ? <option value={inputs.microphone.deviceId}>{`${inputs.microphone.name}, not connected`}</option> : null}
      {(lists?.microphones ?? []).map(m => <option key={m.id} value={m.id}>{m.name}</option>)}</StudioSelect>)}
    {(['B', 'C', 'D'] as const).map(camera)}
    {row('Countdown', '', <div className="sx-seg" role="group" aria-label="Countdown">{[0, 3, 5].map(n => <button type="button" key={n} aria-pressed={(inputs.countdown ?? 3) === n} onClick={() => set({ countdown: n })}>{n ? `${n} s` : 'None'}</button>)}</div>)}
    </div><div className="modal-actions"><button type="button" className="sx-b is-quiet" onClick={() => load(!apps)}><Icon name="refresh" />Look again</button><button type="button" className="sx-b is-main" data-autofocus="" onClick={close}>Done</button></div></Modal>;
}

/** The plan before each pass of the agent; going back brings that plan and never moves recorded footage. */
export function VersionsPanel({ project, close, beforeServerEdit, afterServerEdit }: { project: EditorProject; close: () => void; beforeServerEdit: () => Promise<boolean>; afterServerEdit?: () => void }) {
  const [versions, setVersions] = useState<{ id: string; at: string; by: string; beats: number }[] | null>(null), [error, setError] = useState('');
  useEffect(() => { void request<{ versions: { id: string; at: string; by: string; beats: number }[] }>(`/api/account/studio/projects/${encodeURIComponent(project.id)}/storyboard/versions`).then(r => setVersions(r.versions)).catch(e => setError(String(e instanceof Error ? e.message : e))); }, [project.id]);
  const restore = async (id: string) => { if (!await beforeServerEdit()) return; try { await request(`/api/account/studio/projects/${encodeURIComponent(project.id)}/storyboard/versions/${id}/restore`, {}); afterServerEdit?.(); close(); } catch (e) { setError(String(e instanceof Error ? e.message : e)); } };
  return <Modal title="Earlier versions" description="Your scenes as they were before each change your agent made. Going back keeps what you recorded." close={close} className="sx-dialog"><div className="sx-list">
    {error ? <p className="sx-s is-red" role="alert">{error}</p> : null}
    {!versions ? error ? null : <p className="sx-s">Reading them…</p> : !versions.length ? <p className="sx-s">There are none yet. One is kept each time your agent changes your scenes.</p>
      : versions.map(v => <div className="sx-take" key={v.id}><span className="sx-main"><span className="sx-t">{new Date(v.at).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}, {v.beats} scenes</span><span className="sx-s">{v.by}</span></span><button type="button" className="sx-b is-sm" onClick={() => void restore(v.id)}>Go back to this</button></div>)}</div></Modal>;
}
