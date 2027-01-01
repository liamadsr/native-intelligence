// A video's Cast tab (the Studio's design, 12-30): who and what its made shots keep the same. Characters, sets and props,
// each with its photos; one opens in Studio's side panel. A cast is shared by every video in the project. (In the data:
// person, location, prop.)
import React, { useState } from 'react';
import { assetHref } from '@/lib/studio/engine/asset-base';
import type { EditorProject } from '@/lib/studio/engine/contracts';
import { sortBeats, StoryboardSchema, type Storyboard } from '@/lib/studio/engine/storyboard';
import { Modal } from './controls';
import { Icon } from './icons';
import { sceneTitle } from './Scenes';

type Change = (fn: (p: EditorProject) => EditorProject) => void;
type Member = NonNullable<Storyboard['cast']>[number];
type Kind = Member['kind'];
const KINDS: { kind: Kind; one: string; many: string; line: string }[] = [{ kind: 'person', one: 'Character', many: 'Characters', line: 'The same face in every shot' }, { kind: 'location', one: 'Set', many: 'Sets', line: 'Where it happens' }, { kind: 'prop', one: 'Prop', many: 'Props', line: 'Things that have to look right' }];
const photosOf = (project: EditorProject, member: Member) => member.assetIds.map(id => project.assets.find(a => a.id === id)).filter(a => !!a);
const scenesOf = (project: EditorProject, member: Member) => sortBeats(project.storyboard?.beats ?? []).map((beat, i) => ({ beat, number: i + 1 })).filter(({ beat }) => beat.generation?.references?.includes(member.id));
const setCast = (project: EditorProject, cast: Member[]): EditorProject => ({ ...project, storyboard: StoryboardSchema.parse({ ...(project.storyboard ?? { beats: [] }), cast }) });

export function CastPage({ project, picked, pick, add, disabled }: { project: EditorProject; picked: string | null; pick: (id: string) => void; add: () => void; disabled: boolean }) {
  const cast = project.storyboard?.cast ?? [];
  if (!cast.length) return <div className="film-pages sx-page"><section className="sx-empty" aria-label="No cast yet"><span className="sx-mark"><Icon name="people" /></span><h2 className="sx-title">Who’s in it, and where?</h2><p className="sx-t sx-soft">Add the people, places and things your made shots should keep the same. Every video in the project shares them.</p><button type="button" className="sx-b is-main" disabled={disabled} onClick={add}>Add to the cast</button></section></div>;
  return <div className="film-pages sx-page"><div className="sx-wrap">{KINDS.map(({ kind, many, line }) => { const members = cast.filter(c => c.kind === kind); if (!members.length) return null;
    return <section className="sx-group" key={kind} aria-label={many}><div className="sx-head"><h2 className="sx-h">{many}</h2><span className="sx-s">{line}</span></div>
      <div className="sx-grid is-2">{members.map(member => { const photos = photosOf(project, member), scenes = scenesOf(project, member);
        return <button type="button" key={member.id} className="sx-person" data-cast={member.id} aria-pressed={picked === member.id} onClick={() => pick(member.id)}>
          <span className={`sx-shots is-${Math.min(3, photos.length)}`}>{photos.length ? <><span className="sx-pic"><img src={assetHref(photos[0]!.file)} alt="" loading="lazy" /></span>{photos.length > 1 ? <span>{photos.slice(1, 3).map(a => <span className="sx-pic" key={a.id}><img src={assetHref(a.file)} alt="" loading="lazy" /></span>)}</span> : null}</> : <span className="sx-pic"><span className="sx-blank">No photo</span></span>}</span>
          <span className="sx-txt"><span className="sx-row"><b className="sx-h sx-cut">{member.name}</b>{kind === 'person' ? <span className={`sx-s sx-push ${member.consent ? 'is-green' : 'is-amber'}`}>{member.consent ? 'Agreed' : 'Hasn’t agreed'}</span> : null}</span><span className="sx-s">{scenes.length ? `Scene${scenes.length === 1 ? '' : 's'} ${scenes.map(s => s.number).join(', ')}` : 'Not in a scene yet'}</span>{member.notes ? <span className="sx-s sx-two">{member.notes}</span> : null}</span></button>; })}</div></section>; })}</div></div>;
}

export function CastPanel({ project, memberId, change, openScene, close, say }: { project: EditorProject; memberId: string; change: Change; openScene: (id: string) => void; close: () => void; say: (text: string, error?: boolean, offer?: { undo?: boolean }) => void }) {
  const member = project.storyboard?.cast?.find(c => c.id === memberId); if (!member) return null;
  const photos = photosOf(project, member), scenes = scenesOf(project, member);
  return <div className="sx-props">
    <section className="sx-sec"><h3 className="sx-h">Photos</h3>{photos.length ? <div className="sx-photos">{photos.map(a => <span className="sx-pic" key={a.id}><img src={assetHref(a.file)} alt={a.name} loading="lazy" /></span>)}</div> : <p className="sx-s">No photo yet.</p>}</section>
    {member.notes ? <section className="sx-sec"><h3 className="sx-h">Notes</h3><p className="sx-t">{member.notes}</p><p className="sx-s">Your agent keeps these. Ask in the chat to change them.</p></section> : null}
    <section className="sx-sec"><h3 className="sx-h">In this video</h3>{scenes.length ? <div className="sx-chips">{scenes.map(({ beat, number }) => <button type="button" className="sx-chip" key={beat.id} onClick={() => openScene(beat.id)}>{number}, {sceneTitle(beat)}</button>)}</div> : <p className="sx-s">Not in a scene yet. Pick a scene to put {member.kind === 'person' ? 'them' : 'it'} in.</p>}</section>
    {member.kind === 'person' ? <section className="sx-sec"><h3 className="sx-h">Consent</h3><p className="sx-t">{member.consent ? 'These photos are of you, or of someone who agreed to be in made shots.' : 'Nobody has said this person agreed to be in made shots.'}</p></section> : null}
    <div className="sx-row sx-foot"><button type="button" className="sx-b is-sm is-quiet is-red" onClick={() => { change(p => setCast(p, (p.storyboard?.cast ?? []).filter(c => c.id !== member.id))); close(); say(`${member.name} is out of the cast`, false, { undo: true }); }}>Take out of the cast</button></div></div>;
}

const MAX_PHOTOS = 12;
export function AddToCast({ project, change, close, added }: { project: EditorProject; change: Change; close: () => void; added: (id: string) => void }) {
  const images = project.assets.filter(a => a.kind === 'image'), [draft, setDraft] = useState<{ name: string; kind: Kind; assetIds: string[]; consent: boolean }>({ name: '', kind: 'person', assetIds: [], consent: false });
  const ready = !!draft.name.trim() && draft.assetIds.length > 0 && (draft.kind !== 'person' || draft.consent);
  const save = () => { if (!ready) return; const cast = project.storyboard?.cast ?? [], base = draft.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60) || `cast-${cast.length + 1}`;
    change(p => setCast(p, [...(p.storyboard?.cast ?? []).filter(c => c.id !== base), { id: base, name: draft.name.trim(), kind: draft.kind, assetIds: draft.assetIds, ...(draft.kind === 'person' ? { consent: true } : {}) }])); close(); added(base); };
  return <Modal title="Add to the cast" close={close} className="sx-dialog"><form className="sx-form" onSubmit={e => { e.preventDefault(); save(); }}>
    <label className="sx-lab"><span>Name</span><input className="sx-in" data-autofocus="" maxLength={80} value={draft.name} onChange={e => setDraft({ ...draft, name: e.target.value })} /></label>
    <div className="sx-lab"><span id="sx-cast-kind">What it is</span><div className="sx-seg" role="group" aria-labelledby="sx-cast-kind">{KINDS.map(k => <button type="button" key={k.kind} aria-pressed={draft.kind === k.kind} onClick={() => setDraft({ ...draft, kind: k.kind })}>{k.one}</button>)}</div></div>
    <div className="sx-lab"><span>Photos</span>{images.length ? <div className="sx-photos is-pick">{images.slice(-24).map(a => { const on = draft.assetIds.includes(a.id); return <button type="button" key={a.id} className="sx-pic" aria-pressed={on} aria-label={a.name} title={a.name} disabled={!on && draft.assetIds.length >= MAX_PHOTOS} onClick={() => setDraft({ ...draft, assetIds: on ? draft.assetIds.filter(x => x !== a.id) : [...draft.assetIds, a.id] })}><img src={assetHref(a.file)} alt="" />{on ? <Icon name="check" /> : null}</button>; })}</div> : <span className="sx-s">Add photos to this video first, then pick them here.</span>}</div>
    {draft.kind === 'person' ? <label className="sx-check"><input type="checkbox" checked={draft.consent} onChange={e => setDraft({ ...draft, consent: e.target.checked })} /><span>These are photos of me, or of someone who agreed to be in made shots</span></label> : null}
    <div className="modal-actions"><button type="button" className="sx-b" onClick={close}>Cancel</button><button type="submit" className="sx-b is-main" disabled={!ready}>Add</button></div></form></Modal>;
}
