import React, { useState } from 'react';
import { request } from './client';
import { StudioSelect } from './controls';
import { Icon } from './icons';
import { videoShapes } from './project-shapes';

const backgrounds = [{ color: '#f5f6fa', label: 'Light' }, { color: '#ffffff', label: 'White' }, { color: '#0e0f13', label: 'Dark' }, { color: '#000000', label: 'Black' }];

/** A new video without recording anything: a blank canvas of the chosen shape and length that layers, media and the
 *  agent fill in. Describe the video and, as soon as it opens, the description goes to the agent in the app's chat as
 *  the person's message (App.tsx, chat-note.ts askAgentInChat), which starts building it. */
export function NewProjectPanel({ close, created }: { close: () => void; created: (projectId: string, brief: string) => void }) {
  const [title, setTitle] = useState(''), [at, setAt] = useState(0), [seconds, setSeconds] = useState(15);
  const [color, setColor] = useState('#f5f6fa'), [fps, setFps] = useState(60), [brief, setBrief] = useState(''), [more, setMore] = useState(false);
  const [busy, setBusy] = useState(false), [error, setError] = useState<string | null>(null);
  const shape = videoShapes[at]!, own = !backgrounds.some(b => b.color === color);
  const create = async () => {
    setBusy(true); setError(null);
    try {
      const { project } = await request<{ project: { id: string } }>('/api/account/studio/projects/blank', { title: title.trim() || (brief.trim() ? brief.trim().slice(0, 60) : 'Untitled video'),
        seconds, color, fps, width: shape.width, height: shape.height });
      created(project.id, brief.trim());
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); setBusy(false); }
  };
  return <form className="sx-form sx-new" onSubmit={e => { e.preventDefault(); if (!busy) void create(); }}>
    <label className="sx-lab">What should it be?<textarea className="sx-in is-area" data-autofocus="" rows={3} value={brief} maxLength={4000} placeholder="A 15 second launch video for our new feature, light and playful" onChange={e => setBrief(e.target.value)} />
      <span className="sx-s">Your agent starts building from this. You can leave it empty.</span></label>
    <div className="sx-lab" role="group" aria-label="Shape">Shape<div className="sx-row sx-four">{videoShapes.map((s, i) => { const k = 36 / Math.max(s.height, s.width * .75); return <button type="button" key={s.ratio} className="sx-shape" aria-pressed={at === i} onClick={() => setAt(i)}>
      <span className="sx-shape-box"><i style={{ width: Math.round(s.width * k), height: Math.round(s.height * k) }} /></span><b>{s.ratio}</b><span className="sx-s">{s.use}</span></button>; })}</div></div>
    <div className="sx-row sx-name-row"><label className="sx-lab sx-main">Name<input className="sx-in" value={title} maxLength={250} placeholder="Untitled video" onChange={e => setTitle(e.target.value)} /></label>
      <label className="sx-lab sx-secs">Seconds<input className="sx-in" type="number" aria-label="Length in seconds" min={1} max={600} step={1} value={seconds} onChange={e => setSeconds(Math.max(1, Math.min(600, Number(e.target.value) || 1)))} /></label></div>
    <button type="button" className="sx-b is-quiet sx-fold" aria-expanded={more} onClick={() => setMore(v => !v)}><Icon name={more ? 'chevron' : 'chevronRight'} />Frame rate and background</button>
    {more ? <><div className="sx-f"><span>Frame rate</span><span className="sx-v"><StudioSelect size="normal" aria-label="Frame rate" value={fps} onChange={v => setFps(Number(v))}><option value={60}>60, smoother</option><option value={30}>30</option></StudioSelect></span></div>
      <div className="sx-f"><span>Background</span><span className="sx-v sx-row">{backgrounds.map(b => <button type="button" key={b.color} className="sx-sw" aria-label={b.label} title={b.label} aria-pressed={color === b.color} style={{ background: b.color }} onClick={() => setColor(b.color)} />)}
        <label className={`sx-sw sx-any${own ? ' is-on' : ''}`} title="Any color" style={own ? { background: color } : undefined}><input type="color" aria-label="Any color" value={color} onChange={e => setColor(e.target.value)} /></label></span></div></> : null}
    {error ? <p className="sx-s is-red" role="alert">{error}</p> : null}
    <div className="modal-actions"><button type="button" className="sx-b" onClick={close} disabled={busy}>Cancel</button><button type="submit" className="sx-b is-main" disabled={busy}>{busy ? 'Making it…' : 'Make it'}</button></div>
  </form>;
}
