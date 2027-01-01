// One scene's settings, in Studio's side panel (SidePanel.tsx): making its shot, its words, who and what is in it,
// the scene itself and its takes. Several picked: record them in one take. What a beat inspector did, in plain words.
import React, { useEffect, useRef, useState } from 'react';
import { assetHref } from '@/lib/studio/engine/asset-base';
import type { EditorProject } from '@/lib/studio/engine/contracts';
import { cameraSlots, needsRecording, pictureSources, sortBeats, StoryboardSchema, wordBudget, type Beat, type BeatSource } from '@/lib/studio/engine/storyboard';
import { studioCan } from '../studio-env';
import { request } from './client';
import { seconds } from './clip-edits';
import { StudioSelect } from './controls';
import { Icon } from './icons';
import { capital, inWords } from './plain-words';
import { ScenePicture } from './SourcePictures';
import { sourceLabel } from './source-label';

type Change = (fn: (p: EditorProject) => EditorProject) => void;
const count = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;
type Pending = { what: 'still' | 'clip'; final: boolean; model?: string; credits?: number; tried?: { model: string; credits?: number; skipped?: string }[]; error?: string; busy?: boolean; progress?: number };
type ShotJob = { id: string; status: 'running' | 'completed' | 'failed' | 'cancelled'; progress: number; logs: string[]; error?: string; result?: { outcome?: string; error?: string; placed?: boolean; placeError?: string } };

export interface ScenePanelProps {
  project: EditorProject; sceneIds: string[]; change: Change; close: () => void; record?: (ids: string[]) => void; recording: boolean; playFrom: (frame: number) => void; say: (text: string, error?: boolean, offer?: { undo?: boolean }) => void;
  /** Put an earlier take of this scene back in the video. */
  onUseTake?: (beatId: string, sessionId: string) => void;
  /** Take a whole take back out: the edit returns to how it was just before it. */
  removeTake?: (sessionId: string) => void;
  beforeServerEdit?: () => Promise<boolean>; afterServerEdit?: () => void;
}

export function ScenePanel(props: ScenePanelProps) {
  const { project, sceneIds, change, close, record, recording, playFrom, say, onUseTake, removeTake, beforeServerEdit, afterServerEdit } = props;
  const beats = sortBeats(project.storyboard?.beats ?? []), fps = project.output.fps;
  if (sceneIds.length > 1) { const chosen = beats.filter(b => sceneIds.includes(b.id)), waiting = chosen.filter(needsRecording);
    return <div className="sx-props"><p className="sx-t">{waiting.length ? 'Record them in one take. The words show on screen one scene at a time, and Next line marks where each one starts.' : 'These scenes have nothing to record.'}</p>
      {waiting.length && record ? <button type="button" className="sx-b is-main" disabled={recording} onClick={() => record(waiting.map(b => b.id))}><Icon name="record" />Record {count(waiting.length, 'scene')}</button> : null}</div>; }
  const beat = beats.find(b => b.id === sceneIds[0]); if (!beat) return null;
  const board = project.storyboard!, index = beats.indexOf(beat), budget = wordBudget(beat, fps), cast = board.cast ?? [], g = beat.generation;
  const save = (list: (b: Beat[]) => Beat[]) => change(p => p.storyboard ? { ...p, storyboard: StoryboardSchema.parse({ ...p.storyboard, beats: sortBeats(list(p.storyboard.beats)) }) } : p);
  const patch = (fields: Partial<Beat>) => save(list => list.map(b => b.id === beat.id ? { ...b, ...fields } : b));
  const lengthen = (value: number) => { if (!(value > 0)) return; const frames = Math.max(1, Math.round(value * fps)), next = beats[index + 1]; patch({ durationFrames: next ? Math.min(frames, next.startFrame - beat.startFrame) : frames }); };
  const made = beat.source === 'generated' || !!g, references = g?.references ?? [];
  const photo = (id?: string) => { const a = project.assets.find(x => x.id === id); return a ? assetHref(a.file) : null; };
  return <div className="sx-props" key={beat.id}>
    {beat.source === 'component' || beat.source === 'scene' ? <p className="sx-note">Your agent drew this one{beat.source === 'scene' ? ' in code' : ' from your product’s screens'}. Ask in the chat to change how it moves.</p> : null}
    {!made ? null : studioCan('generatedShots') ? <Making project={project} beat={beat} patch={patch} beforeServerEdit={beforeServerEdit} afterServerEdit={afterServerEdit} /> : <section className="sx-sec"><h3 className="sx-h">Making the shot</h3><p className="sx-s">Shots can’t be made in this workspace yet. The scene keeps its plan, and you can record it meanwhile.</p></section>}
    <section className="sx-sec"><h3 className="sx-h">Words</h3><textarea className="sx-ta" rows={3} aria-label="What is said in this scene" placeholder="No words, picture only" value={beat.words} onChange={e => patch({ words: e.target.value })} />
      <p className={`sx-s${budget.over ? ' is-amber' : ''}`}>{count(budget.words, 'word')}. {capital(seconds(beat.durationFrames, fps))} seconds hold about {inWords(budget.budget)}{budget.over ? `, so ${inWords(budget.over)} too many` : ''}.</p></section>
    {made && cast.length ? <section className="sx-sec"><h3 className="sx-h">Who and what is in it</h3><div className="sx-chips">{cast.map(c => { const on = references.includes(c.id), src = photo(c.assetIds[0]);
      return <button type="button" key={c.id} className="sx-chip" aria-pressed={on} onClick={() => patch({ generation: { ...g, references: on ? references.filter(r => r !== c.id) : [...references, c.id] } })}>{src ? <img className="sx-face" src={src} alt="" /> : null}{c.name}</button>; })}</div><p className="sx-s">Their photos go along with the shot, so they look the same every time.</p></section> : null}
    {made ? <section className="sx-sec"><h3 className="sx-h">What to make</h3><textarea className="sx-ta" rows={5} aria-label="What to make" placeholder="Who does what, second by second. The camera, the light, and what to leave out." value={g?.prompt ?? ''} onChange={e => patch({ generation: { ...g, prompt: e.target.value || undefined } })} />
      <label className="sx-lab"><span>Final model</span><input className="sx-in" placeholder="seedance_2_5" value={g?.model ?? ''} onChange={e => patch({ generation: { ...g, model: e.target.value.trim() || undefined } })} /></label></section> : null}
    <section className="sx-sec"><h3 className="sx-h">Scene</h3>
      <label className="sx-lab"><span>Name</span><input className="sx-in" maxLength={80} placeholder={sourceLabel(beat.source)} value={beat.label ?? ''} onChange={e => patch({ label: e.target.value || undefined })} /></label>
      <label className="sx-lab"><span>Length in seconds</span><input className="sx-in" type="number" min={0.2} step={0.1} disabled={beat.status !== 'planned'} value={+(beat.durationFrames / fps).toFixed(2)} onChange={e => lengthen(Number(e.target.value))} />{beat.status !== 'planned' ? <span className="sx-s">It comes from the {beat.takes?.length ? 'take' : 'clip'}.</span> : null}</label>
      <ScenePicture project={project} beat={beat} change={change} fallback={<div className="sx-lab"><span>Picture</span><StudioSelect size="normal" aria-label="Picture" value={beat.source} onChange={v => patch({ source: v as BeatSource })}>{pictureSources.map(s => <option key={s} value={s}>{sourceLabel(s)}</option>)}{cameraSlots.map(slot => <option key={slot} value={`camera:${slot}`}>{`Camera ${slot}, ${board.inputs?.cameras?.[slot]?.name ?? 'not used'}`}</option>)}</StudioSelect></div>} />
      <label className="sx-lab"><span>What’s on screen</span><textarea className="sx-ta" rows={2} value={beat.shot ?? ''} onChange={e => patch({ shot: e.target.value || undefined })} /></label>
      <label className="sx-f sx-switch"><span className="sx-main">Keep my agent from changing it</span><input className="toggle" type="checkbox" role="switch" checked={!!beat.locked} onChange={e => patch({ locked: e.target.checked || undefined })} /></label></section>
    {beat.takes?.length ? <section className="sx-sec"><h3 className="sx-h">Takes</h3>{beat.takes.map((take, i) => { const active = (beat.activeTake ?? beat.takes!.at(-1)!.sessionId) === take.sessionId, last = i === beat.takes!.length - 1;
      return <div className="sx-take" key={take.sessionId}><span className="sx-main"><span className="sx-t">Take {i + 1}</span><span className="sx-s">{[new Date(take.at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }), take.attempts ? `${take.attempts} ${take.attempts === 1 ? 'try' : 'tries'}` : '', take.startMs !== undefined && take.endMs !== undefined ? `${((take.endMs - take.startMs) / 1000).toFixed(1)} s` : ''].filter(Boolean).join(', ')}</span></span>
        {active ? <span className="sx-s is-green">In the video</span> : <button type="button" className="sx-b is-sm" disabled={!onUseTake || recording || take.startMs === undefined} onClick={() => onUseTake?.(beat.id, take.sessionId)}>Use this take</button>}
        {last && removeTake ? <button type="button" className="sx-ib" disabled={recording} aria-label={`Remove take ${i + 1}`} title="Take it out: the video goes back to how it was before you recorded it" onClick={() => removeTake(take.sessionId)}><Icon name="trash" /></button> : null}</div>; })}</section> : null}
    {needsRecording(beat) && record ? <button type="button" className={`sx-b${beat.status === 'planned' ? ' is-main' : ''}`} disabled={recording} onClick={() => record([beat.id])}><Icon name="record" />{beat.status === 'planned' ? 'Record this scene' : 'Record it again'}</button> : null}
    <div className="sx-row sx-foot"><button type="button" className="sx-b is-sm is-quiet" onClick={() => playFrom(beat.startFrame)}><Icon name="play" />Play from here</button>
      <button type="button" className="sx-b is-sm is-quiet is-red sx-push" disabled={beat.locked} title={beat.locked ? 'It is kept from changes. Turn that off first.' : 'Its clips and text stay in the video'} onClick={() => { save(list => list.filter(b => b.id !== beat.id)); close(); say(`Scene ${index + 1} is out. Its clips stay in the video`, false, { undo: true }); }}>Delete scene</button></div>
  </div>;
}

/** The three steps to a made shot: a still, once approved a draft clip, then the final. The price comes first, every time. */
function Making({ project, beat, patch, beforeServerEdit, afterServerEdit }: { project: EditorProject; beat: Beat; patch: (fields: Partial<Beat>) => void; beforeServerEdit?: () => Promise<boolean>; afterServerEdit?: () => void }) {
  const g = beat.generation ?? {}, [pending, setPending] = useState<Pending | null>(null), alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const url = (id?: string) => { const a = project.assets.find(x => x.id === id); return a ? assetHref(a.file) : null; };
  // A spend is a job on the Studio worker (minutes for a clip): followed here like an export until it is filed.
  const follow = async (job: ShotJob, base: Pending) => { for (let j = job; alive.current;) {
    if (j.status !== 'running') { const r = j.result; if (j.status === 'completed' && r?.outcome === 'made') { setPending(r.placed === false ? { ...base, busy: false, error: r.placeError ?? 'It was made, but could not be put in the scene.' } : null); afterServerEdit?.(); } else setPending({ ...base, busy: false, error: r?.error ?? j.error ?? 'It stopped before it finished. Check the cost first, since it may have charged for the try.' }); return; }
    setPending({ ...base, busy: true, progress: j.progress }); await new Promise(resolve => setTimeout(resolve, 1500)); if (!alive.current) return; j = (await request<{ job: ShotJob }>(`/api/account/studio/jobs/${encodeURIComponent(j.id)}`)).job; } };
  const call = async (what: 'still' | 'clip', final: boolean, confirm?: { model: string; credits: number }) => { if (!beforeServerEdit || !await beforeServerEdit()) return;
    setPending({ what, final, busy: true, ...confirm });
    try { const out = await request<{ quote?: { model: string; credits: number }; tried?: Pending['tried']; job?: ShotJob }>(`/api/account/studio/projects/${encodeURIComponent(project.id)}/beats/${encodeURIComponent(beat.id)}/generate`, { what, final, ...(confirm ? { confirm } : {}) });
      if (!confirm) setPending({ what, final, model: out.quote!.model, credits: out.quote!.credits, tried: out.tried }); else if (out.job) await follow(out.job, { what, final, ...confirm }); else { setPending(null); afterServerEdit?.(); } }
    catch (error) { if (alive.current) setPending({ what, final, error: error instanceof Error ? error.message : String(error) }); } };
  const stage = g.stage ?? 'planned', still = url(g.stillAssetId), clip = url(g.clipAssetId), canClip = !!g.stillAssetId && stage !== 'still' && stage !== 'planned', canFinal = stage === 'clip' || stage === 'final';
  const at = stage === 'final' ? 3 : stage === 'clip' ? 2 : stage === 'still-approved' ? 1 : 0;
  const steps = [['Still', 'A picture to get right first'], ['Draft clip', 'It moves, at low quality'], ['Final clip', 'Full quality, for the video']] as const, name = (p: Pending) => p.what === 'still' ? 'a new still' : p.final ? 'the final clip' : 'a draft clip';
  const quoted = pending?.tried?.filter(t => t.credits).length ?? 0;
  return <section className="sx-sec"><h3 className="sx-h">Making the shot</h3>
    <ol className="sx-steps">{steps.map(([title, detail], i) => <li key={title} aria-current={i === at ? 'step' : undefined} className={i < at ? 'is-done' : i === at ? 'is-now' : undefined}><span className="sx-dot">{i < at ? <Icon name="check" size={13} /> : i + 1}</span><span className="sx-main"><span className="sx-t">{title}</span><span className="sx-s">{detail}</span></span></li>)}</ol>
    {clip ? <video className="sx-shot" src={clip} muted loop autoPlay playsInline aria-label={stage === 'final' ? 'The final clip' : 'The draft clip'} /> : still ? <img className="sx-shot" src={still} alt="The still" /> : null}
    <div className="sx-row is-wrap">{stage === 'still' ? <button type="button" className="sx-b is-sm is-main" onClick={() => patch({ generation: { ...g, stage: 'still-approved' } })}>Approve still</button> : null}
      <button type="button" className="sx-b is-sm" disabled={!!pending?.busy} onClick={() => void call('still', false)}>{still ? 'Make another still' : 'Make a still'}</button>
      {canClip ? <button type="button" className={`sx-b is-sm${stage === 'still-approved' ? ' is-main' : ''}`} disabled={!!pending?.busy} onClick={() => void call('clip', false)}>{clip ? 'Another draft clip' : 'Make a draft clip'}</button> : null}
      {canFinal ? <button type="button" className={`sx-b is-sm${stage === 'clip' ? ' is-main' : ''}`} disabled={!!pending?.busy} onClick={() => void call('clip', true)}>{stage === 'final' ? 'Make it again' : 'Make the final clip'}</button> : null}</div>
    {pending ? <div className="sx-note is-stack" role="status">{pending.error ? <><span className="is-red">{pending.error}</span><span className="sx-row"><button type="button" className="sx-b is-sm is-main" onClick={() => void call(pending.what, pending.final)}>Try again</button><button type="button" className="sx-b is-sm" onClick={() => setPending(null)}>Close</button></span></>
      : pending.busy ? <span>{pending.credits !== undefined ? `Making ${name(pending)}${pending.progress ? `, ${Math.round(pending.progress * 100)}%` : ''}. You can keep editing.` : 'Asking for the price…'}</span>
      : <><span>{count(pending.credits!, 'credit')} for {name(pending)} with {pending.model}{quoted > 1 ? `, the cheapest of ${quoted} prices` : ''}.</span><span className="sx-row"><button type="button" className="sx-b is-sm is-main" onClick={() => void call(pending.what, pending.final, { model: pending.model!, credits: pending.credits! })}>Spend {count(pending.credits!, 'credit')}</button><button type="button" className="sx-b is-sm" onClick={() => setPending(null)}>Not now</button></span></>}</div> : null}
    {g.spentCredits ? <p className="sx-s">{count(g.spentCredits, 'credit')} spent on this scene.</p> : null}</section>;
}
