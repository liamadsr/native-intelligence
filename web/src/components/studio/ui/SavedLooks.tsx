// How a video looks (background, frame, cursor), kept under a name for the workspace: in the Look settings, and from
// the header's More menu.
import React from 'react';
import type { EditorPreset } from '@/lib/studio/engine/contracts';

const fill = (p: EditorPreset) => { const b = p.presentation.background; return b.kind === 'none' ? '#000' : b.kind === 'gradient' ? `linear-gradient(${b.angle}deg,${b.color},${b.color2})` : b.color; };

export function SavedLooks({ looks, apply, startOver, name, setName, save, busy }: { looks: EditorPreset[]; apply: (look: EditorPreset) => void; startOver: () => void; name: string; setName: (name: string) => void; save: () => void; busy: boolean }) {
  return <>
    {looks.length ? <div className="sx-chips">{looks.map(look => <button type="button" key={look.id} className="sx-chip" onClick={() => apply(look)}><span className="sx-dot" style={{ background: fill(look) }} />{look.name}</button>)}</div>
      : <p className="sx-s">Keep how this video looks, and use it on the next one.</p>}
    <form className="sx-row" onSubmit={event => { event.preventDefault(); if (name.trim() && !busy) save(); }}><input className="sx-in" aria-label="Name this look" placeholder="Name this look" maxLength={80} value={name} onChange={event => setName(event.target.value)} />
      <button type="submit" className="sx-b is-sm" disabled={!name.trim() || busy}>Save</button></form>
    <button type="button" className="sx-b is-sm is-quiet" onClick={startOver}>Start the look over</button>
  </>;
}
