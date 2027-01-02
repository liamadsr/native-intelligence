// A video's Overview: what stands under its picture and clips (VideoStage.tsx) while no clip is picked. The one card is
// the agent's: what is still worth doing before the video goes out, each with the button that goes to its fix. A video
// with nothing in it yet asks what it is about instead.
import React, { useEffect, useMemo, useState } from 'react';
import type { Check } from '@/lib/studio/engine/checklist';
import type { EditorProject } from '@/lib/studio/engine/contracts';
import { AgentOrb } from '@/components/agent-orb/agent-orb';
import { request } from './client';
import { Icon, type IconName } from './icons';
import { capital, checkName, inWords, plainWords, problemOf, type Fix } from './plain-words';

/** The checks on the saved video, read again after each save. */
export function useChecks(projectId: string, savedKey: string, on: boolean) {
  const [checks, setChecks] = useState<Check[] | null>(null), [error, setError] = useState('');
  useEffect(() => { setChecks(null); setError(''); }, [projectId]);
  useEffect(() => { if (!on) return; let alive = true; const timer = setTimeout(() => { void request<{ checks: Check[] }>(`/api/account/studio/projects/${encodeURIComponent(projectId)}/checklist`)
    .then(r => { if (alive) { setChecks(r.checks); setError(''); } }).catch(e => { if (alive) setError(e instanceof Error ? e.message : String(e)); }); }, 400);
    return () => { alive = false; clearTimeout(timer); }; }, [projectId, savedKey, on]);
  return { checks, error };
}

const ICON: Record<string, IconName> = { Takes: 'record', 'Generated shots': 'image', 'Words fit': 'transcript', Sound: 'sound', Rhythm: 'timeline', 'Visual check': 'review' };
/** Rows shown before "Show all": the card says how many there are, and stays a glance long. */
const SHOWN = 4;

export function ReadyCard({ project, checks, error, go, watched }: { project: EditorProject; checks: Check[] | null; error: string; go: (fix: Fix) => void; watched: boolean }) {
  const [all, setAll] = useState(false);
  const { problems, passing, total } = useMemo(() => { const groups = new Map<string, Check[]>(); for (const c of checks ?? []) groups.set(c.check, [...(groups.get(c.check) ?? []), c]);
    const passing = [...groups].filter(([, list]) => list.every(c => c.ok));
    return { problems: (checks ?? []).filter(c => !c.ok).map(c => ({ check: c.check, ...problemOf(project, c) })), passing: passing.map(([name, list]) => ({ name, detail: list[0]!.detail })), total: groups.size }; }, [checks, project]);
  const heading = error ? 'The checks could not be read' : !checks ? 'Looking at your video' : !problems.length ? 'Ready to export' : `${capital(inWords(problems.length))} ${problems.length === 1 ? 'thing' : 'things'} to look at before you export`;
  const shown = all ? problems : problems.slice(0, SHOWN), more = problems.length - SHOWN;
  return <section className="sx-card" aria-label="Before you export" data-studio-ready="">
    <div className="sx-agent"><AgentOrb size={28} watched={watched} state={error ? 'failed' : !checks ? 'working' : problems.length ? 'needs' : 'done'} />
      <h2 className="sx-h" role="status">{heading}</h2>{all && checks ? <span className="sx-s sx-num sx-push">{passing.length} of {total} pass</span> : null}</div>
    {error ? <p className="sx-li sx-s">{error}</p> : null}
    {shown.map((p, i) => <div className="sx-li" key={`${p.check}${i}`} data-check={p.check}><span className="sx-mark is-amber"><Icon name={ICON[p.check] ?? 'warning'} /></span>
      <div className="sx-main"><div className="sx-t">{p.title}</div><div className="sx-s">{p.detail}</div></div>
      {p.fix ? <button type="button" className="sx-b is-sm" onClick={() => go(p.fix!)}>{p.fix.label}</button> : null}</div>)}
    {all ? passing.map(p => <div className="sx-li" key={p.name}><span className="sx-mark is-green"><Icon name="check" /></span><div className="sx-main"><div className="sx-t">{checkName(p.name)}</div><div className="sx-s">{capital(plainWords(p.detail))}</div></div></div>) : null}
    {checks && total ? <div className="sx-li">{all ? <span className="sx-main" /> : <><span className="sx-mark is-green"><Icon name="check" /></span><span className="sx-s sx-main">{more > 0 ? `${more} more to look at, and ` : ''}{passing.length} {problems.length ? 'other ' : ''}{passing.length === 1 ? 'check passes' : 'checks pass'}</span></>}
      <button type="button" className="sx-b is-sm is-quiet" aria-expanded={all} onClick={() => setAll(v => !v)}>{all ? 'Show less' : 'Show all'}</button></div> : null}
  </section>;
}

/** Nothing in it yet: the chat is the way in, and three others under it. */
export function EmptyVideo({ record, add, plan, disabled, watched }: { record: () => void; add: () => void; plan: () => void; disabled?: boolean; watched: boolean }) {
  return <section className="sx-empty" aria-label="An empty video"><AgentOrb size={56} watched={watched} state="resting" />
    <h2 className="sx-title">What’s this video about?</h2>
    <p className="sx-t sx-soft">Tell your agent in the chat. It can write the scenes, make the shots and put them together for you to look at.</p>
    <div className="sx-start">
      <button type="button" disabled={disabled} onClick={record}><Icon name="camera" /><b className="sx-h">Record</b><span className="sx-s">Your screen, camera and voice in one take</span></button>
      <button type="button" disabled={disabled} onClick={add}><Icon name="clip" /><b className="sx-h">Add your own clips</b><span className="sx-s">Video, sound or a picture for the background</span></button>
      <button type="button" disabled={disabled} onClick={plan}><Icon name="storyboard" /><b className="sx-h">Plan the scenes</b><span className="sx-s">Start from a script or add them one by one</span></button>
    </div></section>;
}

/** Nothing has been put in it: one empty canvas, no scenes, layers or sound. */
export const isEmptyVideo = (p: EditorProject) => p.clips.length === 1 && /^blank canvas/i.test(p.assets.find(a => a.id === p.clips[0]!.assetId)?.name ?? '') && !p.storyboard?.beats.length && !p.layers?.length && !p.audioTracks.some(t => t.segments.length);
