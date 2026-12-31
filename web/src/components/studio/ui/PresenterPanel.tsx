import React,{useRef} from 'react';
import type {EditorAsset,EditorProject,MotionVisual} from '@/lib/studio/engine/contracts';
import {projectDuration} from '@/lib/studio/engine/timeline';
import type {usePresenterRecorder} from './usePresenterRecorder';
import {Icon} from './icons';
import {NumberField,Section,Segments,Slider,Toggle} from './controls';
import {resetPresenterMoves,presenterMoveFrames} from '@/lib/studio/engine/presenter-position';
import type {PresenterStyle} from '@/lib/studio/engine/contracts';
export const presenterStyleKey='ni:studio:presenter-style-v1';
export function preferredPresenterStyle():PresenterStyle{try{const value=JSON.parse(localStorage.getItem(presenterStyleKey)??'null');if(value&&(value.shape==='circle'||value.shape==='rounded')&&typeof value.radius==='number')return value;}catch{}return{shape:'circle',radius:.18};}

type Recorder=ReturnType<typeof usePresenterRecorder>;
type Props={project:EditorProject;change:(fn:(project:EditorProject)=>EditorProject)=>void;recorder:Recorder;retained:EditorAsset[];disabled:boolean;onUseRetained:(asset:EditorAsset)=>void;onStartRecording:()=>Promise<void>};
export function PresenterPanel({project,change,recorder,retained,disabled,onUseRetained,onStartRecording}:Props){
 const file=useRef<HTMLInputElement>(null),track=project.presenterTrack,segment=track?.segments[0],asset=project.assets.find(item=>item.id===track?.assetId),fps=project.output.fps;
 const updateVisual=(fn:(visual:MotionVisual)=>MotionVisual)=>{if(!segment)return;change(current=>current.presenterTrack?.id===track?.id?{...current,presenterTrack:{...current.presenterTrack,segments:current.presenterTrack.segments.map(item=>item.id===segment.id?{...item,visual:fn(item.visual)}:item)}}:current);};
 const moves=presenterMoveFrames(project);
 const setStyle=(patch:Partial<PresenterStyle>)=>change(current=>{if(current.presenterTrack?.id!==track?.id||!current.presenterTrack)return current;const style={...(current.presenterTrack.style??preferredPresenterStyle()),...patch};try{localStorage.setItem(presenterStyleKey,JSON.stringify(style));}catch{}return{...current,presenterTrack:{...current.presenterTrack,style}};});
 const setSize=(width:number)=>updateVisual(visual=>({...visual,rect:{...visual.rect,width,height:width*project.output.width/project.output.height}}));
 const short=!!segment&&segment.endFrame<projectDuration(project),shape=track?.style?.shape??'circle';
 return <>{track&&segment?<>
  {short?<p className="sx-note is-amber">You’re in it until {(segment.endFrame/fps).toFixed(1)} s of {(projectDuration(project)/fps).toFixed(1)}. Record again to cover the rest.</p>:null}
  <Section title="Bubble"><Segments label="Shape" value={shape} options={[['circle','Circle'],['rounded','Rounded']]} onChange={next=>setStyle({shape:next})}/>
   {track.style?.shape==='rounded'?<Slider label="Corners" value={Math.round(track.style.radius*200)} min={0} max={100} unit="%" onChange={value=>setStyle({radius:value/200})}/>:null}
   <Slider label="Size" name="Bubble size" value={segment.visual.rect.width*100} min={1} max={100} step={1} unit="%" onChange={value=>setSize(value/100)}/>
   {moves.length?<Toggle label="Stay in one place" hint={`It moves ${moves.length===1?'once':`${moves.length} times`} in this video.`} checked={false} disabled={disabled} onChange={()=>change(current=>current.presenterTrack?.id===track.id?{...current,presenterTrack:{...current.presenterTrack,segments:current.presenterTrack.segments.map((item,index)=>index===0?resetPresenterMoves(item):item)}}:current)}/>:null}
   <div className="sx-pair"><NumberField label="Left" name="Bubble from the left, percent" unit="%" value={segment.visual.rect.x*100} min={-200} max={200} step={1} onChange={value=>updateVisual(visual=>({...visual,rect:{...visual.rect,x:value/100}}))}/><NumberField label="Top" name="Bubble from the top, percent" unit="%" value={segment.visual.rect.y*100} min={-200} max={200} step={1} onChange={value=>updateVisual(visual=>({...visual,rect:{...visual.rect,y:value/100}}))}/></div>
   <p className="sx-s">Drag it on the picture to move it from that moment on.</p></Section>
  <Section title="Your voice">{asset?.hasAudio?<><Toggle label="Mute your mic" checked={track.audio.muted} onChange={muted=>change(current=>current.presenterTrack?.id===track.id?{...current,presenterTrack:{...current.presenterTrack,audio:{...current.presenterTrack.audio,muted}}}:current)}/><Slider label="Volume" name="Your voice, volume" resetValue={100} value={Math.round(track.audio.gain*100)} min={0} max={200} step={5} unit="%" onChange={gain=>change(current=>current.presenterTrack?.id===track.id?{...current,presenterTrack:{...current.presenterTrack,audio:{...current.presenterTrack.audio,gain:gain/100}}}:current)}/></>:<p className="sx-s">This camera video has no sound.</p>}</Section>
  <div className="sx-row"><button type="button" className="sx-b is-sm is-quiet is-red" disabled={disabled} onClick={()=>change(current=>({...current,presenterTrack:null}))}>Take it out</button><span className="sx-s">The video of you is kept.</span></div>
 </>:<>
  {recorder.phase==='idle'||recorder.phase==='error'?<><p className="sx-t sx-soft">Put yourself in a bubble over the video. Drag it on the picture to move it from that moment on.</p><div className="sx-row"><button type="button" className="sx-b is-main is-sm" disabled={disabled||!!recorder.rawUrl} onClick={()=>void recorder.prepare()}><Icon name="camera"/>Record yourself</button><button type="button" className="sx-b is-sm" disabled={disabled||!!recorder.rawUrl} onClick={()=>file.current?.click()}>Add a video of you</button></div><input ref={file} className="file-input" type="file" accept="video/mp4,video/webm,video/quicktime,.mp4,.mov,.webm" aria-label="Add a video of you" onChange={event=>{const selected=event.target.files?.[0];event.target.value='';if(selected)void recorder.importFile(selected);}}/><p className="sx-s">The video plays while you record, so you can talk along.</p></>:null}
  {recorder.phase==='requesting'?<p className="sx-s" role="status">Waiting for your camera and microphone…</p>:null}
  {recorder.phase==='ready'||recorder.phase==='countdown'?<><p className="sx-t" role="status">{recorder.phase==='countdown'?`Starting in ${recorder.countdown}…`:'You’re live in the bubble. Check how you look, then start.'}</p><div className="sx-row">{recorder.phase==='ready'?<button type="button" className="sx-b is-main is-sm" disabled={disabled} onClick={()=>void onStartRecording()}>Start recording</button>:null}<button type="button" className="sx-b is-sm" onClick={recorder.cancel}>Cancel</button></div></>:null}
  {recorder.phase==='recording'?<div role="status" className="sx-group"><p className="sx-h">Recording you</p><p className="sx-s">The video plays along. If something stops it, what you have so far is kept.</p><button type="button" className="sx-b is-main is-sm" onClick={()=>recorder.stop('Stopped early; the footage so far was kept')}>Stop and keep it</button></div>:null}
  {recorder.phase==='finalizing'?<p className="sx-s" role="status">Saving it and fitting it to the video…</p>:null}
  {recorder.error?<div className="sx-note is-amber is-stack" role="alert"><span>{recorder.error}</span>{recorder.rawUrl?<span className="sx-row"><button type="button" className="sx-b is-sm" onClick={recorder.retry}>Try again</button><a className="sx-b is-sm is-quiet" href={recorder.rawUrl} download="presenter-original.webm">Download it</a><button type="button" className="sx-b is-sm is-quiet is-red" onClick={recorder.discardRaw}>Discard</button></span>:null}</div>:null}
  {recorder.partial&&recorder.phase==='idle'?<p className="sx-s">{recorder.partial}</p>:null}
  {retained.length?<Section title="Earlier videos of you">{retained.map(item=><div className="sx-row" key={item.id}><span className="sx-main sx-t sx-cut" title={item.name}>{item.name}</span><button type="button" className="sx-b is-sm" disabled={disabled} onClick={()=>onUseRetained(item)}>Use it</button></div>)}</Section>:null}
 </>}</>;
}
