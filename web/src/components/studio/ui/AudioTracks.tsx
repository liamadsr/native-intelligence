import React from 'react';
import { Icon } from './icons';
import type { EditorProject } from '@/lib/studio/engine/contracts';
import { Field, NumberField, Section, Segments, Slider, Toggle } from './controls';
import { defaultDuck } from '@/lib/studio/engine/ducking';

export function AudioTracks({project,change,importMedia,busy}:{project:EditorProject;change:(fn:(p:EditorProject)=>EditorProject)=>void;importMedia:()=>void;busy:boolean}) {
  const [selected,setSelected]=React.useState<string|null>(null),track=project.audioTracks.find(t=>t.id===selected)??project.audioTracks[0];
  const update=(patch:Partial<NonNullable<typeof track>>)=>{if(track)change(p=>({...p,audioTracks:p.audioTracks.map(t=>t.id===track.id?{...t,...patch}:t)}));};
  const fps=project.output.fps;
  return <>{project.audioTracks.length?<div className="sx-chips" role="group" aria-label="Sound tracks">{project.audioTracks.map(t=><button type="button" key={t.id} className="sx-chip" aria-pressed={track?.id===t.id} onClick={()=>setSelected(t.id)}>{t.name}</button>)}</div>:<p className="sx-t sx-soft">Add music, a voice or an effect. A clip’s own sound is in Clip.</p>}
    {track?<>
      <div className="sx-group"><Field label="Kind"><Segments label="This track is" value={track.role} options={[['music','Music'],['voiceover','Voice'],['sfx','Effects']]} onChange={role=>update({role})}/></Field><Toggle label="Mute" name={`Mute ${track.name}`} checked={track.muted} onChange={muted=>update({muted})}/><Slider label="Volume" name={`${track.name}, volume`} value={Math.round(track.gain*100)} max={200} unit="%" resetValue={100} onChange={gain=>update({gain:gain/100})}/></div>
      {track.role==='music'?<Section title="Under the voice"><Toggle label="Dip while someone talks" checked={!!track.duck} onChange={on=>update({duck:on?defaultDuck:undefined})}/>{track.duck?<><Slider label="How much" value={track.duck.depthDb} min={1} max={30} step={1} unit=" dB" resetValue={defaultDuck.depthDb} onChange={depthDb=>update({duck:{...track.duck!,depthDb}})}/><Slider label="Comes back in" value={track.duck.releaseMs/1000} min={.05} max={2} step={.01} unit=" s" resetValue={defaultDuck.releaseMs/1000} onChange={seconds=>update({duck:{...track.duck!,releaseMs:Math.round(seconds*1000)}})}/></>:null}</Section>:null}
      {track.segments.map((segment,index)=>{const asset=project.assets.find(a=>a.id===segment.assetId),many=track.segments.length>1,piece=many?`Piece ${index+1}`:'This piece';const edit=(patch:Partial<typeof segment>)=>change(p=>({...p,audioTracks:p.audioTracks.map(t=>t.id===track.id?{...t,segments:t.segments.map(s=>s.id===segment.id?{...s,...patch}:s)}:t)}));
        return <Section key={segment.id} title={piece} end={<button type="button" className="sx-b is-sm is-quiet" onClick={()=>change(p=>({...p,audioTracks:p.audioTracks.map(t=>t.id===track.id?{...t,segments:t.segments.filter(s=>s.id!==segment.id)}:t)}))}>Remove</button>}>
          {asset?.name?<p className="sx-s sx-cut" title={asset.name}>{asset.name}</p>:null}
          <NumberField label="Plays from" name={`${piece}, plays from, in seconds`} unit="s" value={segment.startFrame/fps} max={36000} step={1/fps} onChange={n=>edit({startFrame:Math.round(n*fps)})}/>
          <div className="sx-pair"><NumberField label="Starts at" name={`${piece}, starts at, in seconds of the file`} unit="s" value={segment.trimStartSeconds} max={segment.trimEndSeconds-.001} step={.01} onChange={trimStartSeconds=>edit({trimStartSeconds})}/><NumberField label="Ends at" name={`${piece}, ends at, in seconds of the file`} unit="s" value={segment.trimEndSeconds} min={segment.trimStartSeconds+.001} max={asset?.durationSeconds??segment.trimEndSeconds} step={.01} onChange={trimEndSeconds=>edit({trimEndSeconds})}/></div>
          <Slider label="Volume" name={`${piece}, volume`} value={Math.round((segment.gain??1)*100)} max={400} unit="%" resetValue={100} onChange={gain=>edit({gain:gain/100})}/>
          <div className="sx-pair"><NumberField label="Fade in" name={`${piece}, fade in, in seconds`} unit="s" value={segment.fadeInSeconds??0} max={60} step={.05} onChange={fadeInSeconds=>edit({fadeInSeconds})}/><NumberField label="Fade out" name={`${piece}, fade out, in seconds`} unit="s" value={segment.fadeOutSeconds??0} max={60} step={.05} onChange={fadeOutSeconds=>edit({fadeOutSeconds})}/></div>
        </Section>;})}
    </>:null}
    <div className="sx-row"><button type="button" className="sx-b is-sm" disabled={busy} onClick={importMedia}><Icon name="plus"/>Add music or sound</button>{track?<button type="button" className="sx-b is-sm is-quiet is-red sx-push" onClick={()=>change(p=>({...p,audioTracks:p.audioTracks.filter(t=>t.id!==track.id)}))}>Remove track</button>:null}</div>
    <p className="sx-s">Ask your agent for new music, a sound for a moment, or a different voice.</p>
  </>;
}
