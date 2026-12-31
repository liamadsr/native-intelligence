// A video's Scenes tab (the Studio's design, 12-30): its plan, one scene after another, as pictures (Board) or as words
// (Script). A press opens the scene's settings in the app's right column (ScenePanel.tsx); a drag changes the order;
// ⇧ click (or Pick several) takes a run of them, to record in one take. A scene is a storyboard beat: what the agent, the
// routes and the project call it is unchanged. Everything edits the same project through `change`, so undo and the
// agent's edits work as on the timeline.
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { assetHref } from '@/lib/studio/engine/asset-base';
import type { EditorProject } from '@/lib/studio/engine/contracts';
import { isPlaceholder, needsRecording, reorderBeats, sortBeats, StoryboardSchema, wordCount, type Beat } from '@/lib/studio/engine/storyboard';
import { scheduleProject, sourceTimeSeconds } from '@/lib/studio/engine/timeline';
import { DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuShortcut, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { request } from './client';
import { clock, seconds } from './clip-edits';
import { Modal } from './controls';
import { Icon } from './icons';
import { sourceLabel } from './source-label';
import { addBeatAt, InputsPanel, nextSelection, startFromScript, useBrowserChoosesScreen, VersionsPanel } from './Storyboard';

type Change = (fn: (p: EditorProject) => EditorProject) => void;
type Say = (text: string, error?: boolean, offer?: { undo?: boolean; open?: () => void }) => void;
export const sceneTitle = (beat: Beat) => beat.label ?? sourceLabel(beat.source);
const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** Where a scene stands, in a word or two, and its color. */
export function sceneState(beat: Beat): { text: string; tone: '' | 'is-green' | 'is-amber' } {
  const stage = beat.generation ? beat.generation.stage ?? 'planned' : null;
  if (stage === 'still') return { text: 'Still to approve', tone: 'is-amber' };
  if (stage === 'final') return { text: 'Final clip', tone: 'is-green' };
  if (stage === 'clip') return { text: 'Draft clip', tone: '' };
  if (stage === 'still-approved') return { text: 'Still approved', tone: '' };
  if (stage === 'planned' && beat.status === 'planned') return { text: 'Not made yet', tone: '' };
  if (isPlaceholder(beat)) return { text: 'To record', tone: 'is-amber' };
  return { planned: { text: 'Planned', tone: '' as const }, recorded: { text: 'Recorded', tone: 'is-green' as const }, generated: { text: 'Made', tone: 'is-green' as const }, placed: { text: 'In the video', tone: '' as const }, done: { text: 'Done', tone: '' as const } }[beat.status];
}

/** What to show for a scene: its clip, its still, the frame of the footage under it, or nothing. */
export function sceneMedia(project: EditorProject, beat: Beat): { kind: 'image' | 'video'; url: string; poster?: string; time?: number; playable?: boolean } | null {
  const asset = (id?: string) => id ? project.assets.find(a => a.id === id) : undefined, g = beat.generation, still = asset(g?.stillAssetId), clip = asset(g?.clipAssetId);
  if (clip?.kind === 'video') return { kind: 'video', url: assetHref(clip.file), ...(still ? { poster: assetHref(still.file) } : {}), time: 0.05, playable: true };
  if (still?.kind === 'image') return { kind: 'image', url: assetHref(still.file) };
  const at = beat.startFrame + Math.floor(beat.durationFrames / 2), shot = scheduleProject(project).find(s => at >= s.startFrame && at < s.startFrame + s.durationFrames);
  if (!shot || /^blank canvas/i.test(shot.asset.name)) return null;
  if (shot.asset.kind === 'image') return { kind: 'image', url: assetHref(shot.asset.file) };
  if (shot.asset.kind !== 'video') return null;
  return { kind: 'video', url: assetHref(shot.asset.file), time: sourceTimeSeconds(shot.clip, shot.asset, at - shot.startFrame, project.output.fps) };
}

/** A scene's picture; a made clip plays while pointed at. */
export function ScenePicture({ project, beat, play, children }: { project: EditorProject; beat: Beat; play?: boolean; children?: React.ReactNode }) {
  const media = useMemo(() => sceneMedia(project, beat), [project.assets, project.clips, project.output.fps, beat]); // eslint-disable-line react-hooks/exhaustive-deps
  const [failed, setFailed] = useState(false), video = useRef<HTMLVideoElement>(null);
  useEffect(() => setFailed(false), [media?.url]);
  useEffect(() => { const v = video.current; if (!v || !media?.playable) return; if (play) void v.play().catch(() => undefined); else v.pause(); }, [play, media?.url, media?.playable]);
  return <span className="sx-pic">{!media || failed ? <span className="sx-blank">{sourceLabel(beat.source)}</span>
    : media.kind === 'image' ? <img src={media.url} alt="" loading="lazy" draggable={false} onError={() => setFailed(true)} />
    : <video ref={video} src={media.time !== undefined ? `${media.url}#t=${media.time.toFixed(2)}` : media.url} poster={media.poster} muted loop={media.playable} playsInline preload="metadata" onError={() => setFailed(true)} />}{children}</span>;
}

export type ScenesView = 'board' | 'script';
export type ScenesDialog = 'inputs' | 'versions' | 'document' | null;

/** The tab row's right end on Scenes: Board or Script, Record, and what else there is to do with the plan. */
export function ScenesActions({ project, view, setView, selected, record, recording, disabled, openDialog, several, setSeveral, fromScript }: { project: EditorProject; view: ScenesView; setView: (view: ScenesView) => void; selected: string[]; record: (ids: string[]) => void; recording: boolean; disabled: boolean;
  openDialog: (dialog: ScenesDialog) => void; several: boolean; setSeveral: (on: boolean) => void; fromScript: () => void }) {
  const beats = sortBeats(project.storyboard?.beats ?? []), browserChoosesScreen = useBrowserChoosesScreen(), chosen = beats.filter(b => selected.includes(b.id)), waiting = beats.filter(isPlaceholder);
  // Nothing picked: the first run of scenes still waiting for a take.
  const run = chosen.length ? chosen.filter(needsRecording) : waiting.slice(0, waiting.findIndex((b, i) => i > 0 && beats.indexOf(b) !== beats.indexOf(waiting[i - 1]!) + 1) >>> 0);
  const label = run.length ? `Record ${run.length === 1 ? `scene ${beats.indexOf(run[0]!) + 1}` : `scenes ${beats.indexOf(run[0]!) + 1} to ${beats.indexOf(run.at(-1)!) + 1}`}` : chosen.length ? 'These scenes have nothing to record' : 'No scene is waiting to be recorded';
  return <>{beats.length ? <div className="sx-seg" role="group" aria-label="How the scenes show"><button type="button" aria-pressed={view === 'board'} onClick={() => setView('board')}>Board</button><button type="button" aria-pressed={view === 'script'} onClick={() => setView('script')}>Script</button></div> : null}
    {beats.length ? <button type="button" className="sx-b is-sm is-quiet" disabled={recording || disabled || !run.length} title={label} aria-label={label} data-studio-record-scenes="" onClick={() => !project.storyboard?.inputs?.screen && !browserChoosesScreen ? openDialog('inputs') : record(run.map(b => b.id))}><Icon name="record" />Record</button> : null}
    <DropdownMenu><DropdownMenuTrigger asChild><button type="button" className="sx-ib" aria-label="More for scenes" title="More for scenes"><Icon name="more" /></button></DropdownMenuTrigger>
      <DropdownMenuContent align="end"><DropdownMenuItem onSelect={() => openDialog('inputs')}>Cameras and mic</DropdownMenuItem><DropdownMenuItem onSelect={() => openDialog('versions')}>Earlier versions</DropdownMenuItem>
        <DropdownMenuItem disabled={disabled} onSelect={fromScript}>Start from the script</DropdownMenuItem>
        {beats.length > 1 ? <><DropdownMenuSeparator /><DropdownMenuCheckboxItem checked={several} onCheckedChange={on => setSeveral(on === true)}>Pick several<DropdownMenuShortcut>⇧ click</DropdownMenuShortcut></DropdownMenuCheckboxItem></> : null}</DropdownMenuContent></DropdownMenu></>;
}

export function ScenesPage({ project, change, frame, duration, disabled, view, selected, select, several, editAt, openDocuments, say }: { project: EditorProject; change: Change; frame: number; duration: number; disabled: boolean; view: ScenesView; selected: string[]; select: (ids: string[]) => void; several: boolean; editAt: (frame: number) => void; openDocuments: () => void; say: Say }) {
  const beats = sortBeats(project.storyboard?.beats ?? []), fps = project.output.fps, list = useRef<HTMLDivElement>(null);
  const [hover, setHover] = useState<string | null>(null), [drag, setDrag] = useState<{ id: string; over?: string; after?: boolean } | null>(null), [busy, setBusy] = useState(false);
  const spent = Math.round(beats.reduce((n, b) => n + (b.generation?.spentCredits ?? 0), 0) * 100) / 100, words = beats.reduce((n, b) => n + wordCount(b.words), 0);
  const pick = (id: string, extend: boolean) => select(nextSelection(beats, selected, id, extend || several));
  const reorder = (order: string[]) => { if (order.join() === beats.map(b => b.id).join()) return;
    // A scene whose footage is in the video stays with its clip (engine reorderBeats): said here in the page's words.
    let at = beats[0]?.startFrame ?? 0; const stays = order.map(id => { const beat = beats.find(b => b.id === id)!, moved = beat.status !== 'planned' && beat.startFrame !== at; at += beat.durationFrames; return moved ? beat : null; }).find(b => b);
    if (stays) return say(`Scene ${beats.indexOf(stays) + 1} has its clip in the video. Move the clip in the Timeline instead`, true);
    try { const next = reorderBeats(project.storyboard!, order); change(p => ({ ...p, storyboard: StoryboardSchema.parse({ ...p.storyboard!, beats: sortBeats(next.beats) }) })); } catch (error) { say(error instanceof Error ? error.message : String(error), true); } };
  const drop = (target: string, after: boolean) => { const moving = drag?.id; setDrag(null); if (!moving || moving === target) return; const rest = beats.map(b => b.id).filter(id => id !== moving), at = rest.indexOf(target) + (after ? 1 : 0); reorder([...rest.slice(0, at), moving, ...rest.slice(at)]); };
  const go = (to: number) => { const next = beats[Math.max(0, Math.min(beats.length - 1, to))]; if (!next) return; select([next.id]); list.current?.querySelector<HTMLElement>(`[data-scene="${CSS.escape(next.id)}"]`)?.focus(); };
  const key = (event: React.KeyboardEvent, beat: Beat, index: number) => {
    if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); event.stopPropagation(); pick(beat.id, event.shiftKey); return; }
    if (event.key === 'Escape' && selected.length) { event.preventDefault(); event.stopPropagation(); select([]); return; }
    if (event.metaKey || event.ctrlKey) return;
    const columns = view === 'script' ? 1 : Math.max(1, getComputedStyle(list.current!).gridTemplateColumns.split(' ').length), step = { ArrowRight: view === 'script' ? 0 : 1, ArrowLeft: view === 'script' ? 0 : -1, ArrowDown: columns, ArrowUp: -columns }[event.key];
    if (!step) return; event.preventDefault(); event.stopPropagation();
    // ⌥ with an arrow moves the scene itself, as a drag does.
    if (event.altKey) { const to = index + step; if (disabled || to < 0 || to >= beats.length) return; const rest = beats.map(b => b.id).filter(id => id !== beat.id); reorder([...rest.slice(0, to), beat.id, ...rest.slice(to)]); return; }
    go(index + step); };
  const add = () => { const before = new Set(beats.map(b => b.id)); change(p => { let made = p; addBeatAt(fn => { made = fn(p); }, frame, duration, fps); if (made === p) addBeatAt(fn => { made = fn(p); }, beats.length ? Math.min(duration - 1, beats.at(-1)!.startFrame + beats.at(-1)!.durationFrames) : 0, duration, fps);
      if (made === p) queueMicrotask(() => say('Every moment of the video has a scene already. Make one shorter, or add a clip first.')); return made; }); void before; };
  if (!beats.length) return <div className="film-pages sx-page"><section className="sx-empty" aria-label="No scenes yet"><span className="sx-mark"><Icon name="storyboard" /></span><h2 className="sx-title">Plan it scene by scene</h2>
    <p className="sx-t sx-soft">Each scene has its words, its picture and how long it lasts. Record or make them one at a time.</p>
    <div className="sx-row"><button type="button" className="sx-b is-main" disabled={disabled || busy} onClick={() => { setBusy(true); void startFromScript(project, change, frame, duration).finally(() => setBusy(false)); }}>Start from the script</button><button type="button" className="sx-b" disabled={disabled} onClick={add}>Add a scene</button><button type="button" className="sx-b is-quiet" disabled={disabled} onClick={openDocuments}>Use a document</button></div></section></div>;
  const common = (beat: Beat, index: number) => ({ role: 'option', 'aria-selected': selected.includes(beat.id), 'data-scene': beat.id, tabIndex: selected.at(-1) === beat.id || (!selected.length && index === 0) ? 0 : -1, draggable: !disabled,
    title: 'Double-click to open it in the Timeline', onClick: (e: React.MouseEvent) => pick(beat.id, e.shiftKey), onDoubleClick: () => editAt(beat.startFrame), onKeyDown: (e: React.KeyboardEvent) => key(e, beat, index),
    onMouseEnter: () => setHover(beat.id), onMouseLeave: () => setHover(h => h === beat.id ? null : h),
    onDragStart: (e: React.DragEvent) => { e.dataTransfer.setData('application/x-ni-studio-beat', beat.id); e.dataTransfer.effectAllowed = 'move'; setDrag({ id: beat.id }); },
    onDragOver: (e: React.DragEvent) => { if (!drag || !e.dataTransfer.types.includes('application/x-ni-studio-beat')) return; e.preventDefault(); e.dataTransfer.dropEffect = 'move'; const box = e.currentTarget.getBoundingClientRect(), after = view === 'script' ? e.clientY > box.top + box.height / 2 : e.clientX > box.left + box.width / 2; if (drag.over !== beat.id || drag.after !== after) setDrag({ ...drag, over: beat.id, after }); },
    onDrop: (e: React.DragEvent) => { if (!drag) return; e.preventDefault(); e.stopPropagation(); drop(beat.id, !!drag.after); }, onDragEnd: () => setDrag(null) });
  const dragged = (beat: Beat) => `${drag?.id === beat.id ? ' is-dragged' : ''}${drag?.over === beat.id && drag.id !== beat.id ? drag.after ? ' is-after' : ' is-before' : ''}`;
  if (view === 'script') return <div className="film-pages sx-page"><div className="sx-wrap sx-mid">
    <div className="sx-head"><span className="sx-s">{count(words, 'word')} in {count(beats.length, 'scene')}</span><ScriptDocument project={project} disabled={disabled} say={say} /><button type="button" className="sx-b is-sm is-quiet" disabled={disabled} onClick={openDocuments}><Icon name="page" />Use a document</button></div>
    <div className="sx-script" role="listbox" aria-label="Scenes" aria-multiselectable="true" ref={list}>{beats.map((beat, i) => { const state = sceneState(beat);
      return <div key={beat.id} className={`sx-line2${dragged(beat)}`} {...common(beat, i)} aria-label={`Scene ${i + 1}, ${sceneTitle(beat)}, ${state.text}`}><ScenePicture project={project} beat={beat} play={hover === beat.id} />
        <span className="sx-main"><span className="sx-words">{beat.words.trim() || <span className="sx-soft">{beat.shot || 'Picture only, no words'}</span>}</span><span className="sx-s sx-cut">{i + 1}, {sceneTitle(beat)}{state.tone === 'is-green' ? '' : `, ${state.text.toLowerCase()}`}</span></span><span className="sx-s sx-num">{clock(beat.startFrame / fps)}, {seconds(beat.durationFrames, fps)} s</span></div>; })}</div></div></div>;
  return <div className="film-pages sx-page"><div className="sx-wrap">
    <div className="sx-head"><span className="sx-s">{count(beats.length, 'scene')}, {Math.round(duration / fps)} seconds. {selected.length > 1 ? `${selected.length} picked.` : 'Drag to change the order.'}</span>{spent ? <span className="sx-s sx-push sx-num">{count(spent, 'credit')} spent</span> : null}</div>
    <div className="sx-grid sx-board" role="listbox" aria-label="Scenes" aria-multiselectable="true" ref={list}>{beats.map((beat, i) => { const state = sceneState(beat);
      return <div key={beat.id} className={`sx-tile${dragged(beat)}`} {...common(beat, i)} aria-label={`Scene ${i + 1}, ${sceneTitle(beat)}, ${seconds(beat.durationFrames, fps)} seconds, ${state.text}`}>
        <ScenePicture project={project} beat={beat} play={hover === beat.id || selected.length === 1 && selected[0] === beat.id}><span className="sx-tag is-br">{seconds(beat.durationFrames, fps)} s</span></ScenePicture>
        <span className="sx-meta"><span className="sx-n">{i + 1}</span><span className="sx-cut">{sceneTitle(beat)}</span>{beat.locked ? <span className="sx-mark sx-push" title="Your agent leaves it as it is"><Icon name="lock" size={13} /></span> : null}</span>
        <span className="sx-s sx-two">{beat.words.trim() || 'Picture only, no words'}</span><span className={`sx-state ${state.tone}`}>{state.text}</span></div>; })}
      <button type="button" className="sx-tile sx-add" disabled={disabled} onClick={add}><span className="sx-pic"><span className="sx-blank"><Icon name="plus" />Add a scene</span></span></button></div></div></div>;
}

/** Puts this video's script in a new document, linked to the video, and opens it. Hidden while there is no script. */
function ScriptDocument({ project, disabled, say }: { project: EditorProject; disabled: boolean; say: Say }) {
  const base = `/api/account/studio/scripts/${encodeURIComponent(project.id)}`, [has, setHas] = useState(false), [busy, setBusy] = useState(false);
  useEffect(() => { let alive = true; void request<{ script: unknown }>(base).then(r => { if (alive) setHas(!!r.script); }).catch(() => undefined); return () => { alive = false; }; }, [base]);
  const open = async () => { setBusy(true); try { const { document: made } = await request<{ document: { id: string; title: string } }>(`${base}/to-document`, {}), { openTarget } = await import('@/lib/chat-cards/open-card');
    say(`Made the document “${made.title}”`, false, { open: () => openTarget({ type: 'document', id: made.id, title: made.title }, { from: 'studio' }) }); } catch (error) { say(error instanceof Error ? error.message : String(error), true); } finally { setBusy(false); } };
  return has ? <button type="button" className="sx-b is-sm is-quiet sx-push" disabled={busy || disabled} onClick={() => void open()}><Icon name="page" />{busy ? 'Making it…' : 'Open as a document'}</button> : <span className="sx-push" />;
}

/** The plan's dialogs: which device feeds each picture, the plan as it was, and a document for a script. */
export function ScenesDialogs({ dialog, close, project, change, beforeServerEdit, afterServerEdit, say }: { dialog: ScenesDialog; close: () => void; project: EditorProject; change: Change; beforeServerEdit: () => Promise<boolean>; afterServerEdit: () => void; say: Say }) {
  if (dialog === 'inputs') return <InputsPanel project={project} change={change} close={close} />;
  if (dialog === 'versions') return <VersionsPanel project={project} close={close} beforeServerEdit={beforeServerEdit} afterServerEdit={afterServerEdit} />;
  if (dialog === 'document') return <UseDocument project={project} close={close} say={say} />;
  return null;
}
type DocRow = { id: string; title: string | null };
function UseDocument({ project, close, say }: { project: EditorProject; close: () => void; say: Say }) {
  const [docs, setDocs] = useState<DocRow[] | null>(null), [filter, setFilter] = useState(''), [error, setError] = useState(''), [busy, setBusy] = useState<string | null>(null);
  useEffect(() => { let alive = true; void request<{ documents: DocRow[] }>('/api/account/documents').then(r => { if (alive) setDocs((r.documents ?? []).slice(0, 50)); }).catch(e => { if (alive) setError(e instanceof Error ? e.message : String(e)); }); return () => { alive = false; }; }, []);
  const take = async (doc: DocRow) => { setBusy(doc.id); setError(''); try { const r = await request<{ script: { beats: unknown[] } }>(`/api/account/studio/scripts/${encodeURIComponent(project.id)}/from-document`, { documentId: doc.id });
    say(`“${doc.title || 'Untitled'}” is the script now, ${count(r.script.beats.length, 'scene')}. Choose Start from the script to use it`); close(); } catch (e) { setError(e instanceof Error ? e.message : String(e)); setBusy(null); } };
  const wanted = filter.trim().toLowerCase(), shown = (docs ?? []).filter(d => !wanted || (d.title ?? '').toLowerCase().includes(wanted)).slice(0, 12);
  return <Modal title="Use a document" close={close} className="sx-dialog"><input className="sx-in" data-autofocus="" aria-label="Find a document" placeholder="Find a document" value={filter} onChange={e => setFilter(e.target.value)} />
    <div className="sx-list">{!docs && !error ? <p className="sx-s">Reading your documents…</p> : shown.map(d => <button type="button" key={d.id} className="sx-line" disabled={!!busy} onClick={() => void take(d)}><Icon name="page" /><span className="sx-main sx-cut">{d.title || 'Untitled'}</span>{busy === d.id ? <span className="sx-s">Reading it…</span> : null}</button>)}{docs && !shown.length ? <p className="sx-s">{wanted ? 'No document has that name.' : 'There are no documents yet.'}</p> : null}</div>
    {error ? <p className="sx-s is-red" role="alert">{error}</p> : null}<p className="sx-s">Its paragraphs become the script. Your scenes don’t change until you choose Start from the script.</p></Modal>;
}
