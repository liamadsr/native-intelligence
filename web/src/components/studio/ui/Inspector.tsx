import { ShotControl } from './ShotLanes';
import React from 'react';
import { Icon } from './icons';
import type { EditorAsset, EditorClip, EditorProject, EditorZoom } from '@/lib/studio/engine/contracts';
import { scheduleProject } from '@/lib/studio/engine/timeline';
import { BackgroundPanel } from './BackgroundPanel';
import { AudioTracks } from './AudioTracks';
import { Transcript } from './Transcript';
import { MotionInspector } from './MotionInspector';
import { PresenterPanel } from './PresenterPanel';
import type { usePresenterRecorder } from './usePresenterRecorder';
import type { TranscriptionController } from './useTranscription';
import { Fold, NumberField, Section, Segments, Slider, Toggle } from './controls';
import { secondsLabel } from './Timeline';

export type InspectorTab = 'background' | 'cursor' | 'zoom' | 'clip' | 'motion' | 'presenter' | 'audio' | 'transcript';
type Transition={kind:'dissolve'|'dip-black'|'dip-white';seconds:number};
/** Cut, dissolve or a dip through black / white, with its length. */
function TransitionField({title,value,allowDissolve,onChange}:{title:string;value?:Transition;allowDissolve:boolean;onChange:(t?:Transition)=>void}){
  const kinds=[['cut',allowDissolve?'Cut':'Nothing'],...(allowDissolve?[['dissolve','Dissolve']]:[]),['dip-black',allowDissolve?'Dip to black':'Black'],['dip-white',allowDissolve?'Dip to white':'White']] as const;
  return <Section title={title}><div className="sx-chips" role="group" aria-label={title}>{kinds.map(([kind,words])=><button type="button" key={kind} className="sx-chip" aria-pressed={(value?.kind??'cut')===kind} onClick={()=>onChange(kind==='cut'?undefined:{kind:kind as Transition['kind'],seconds:value?.seconds??(allowDissolve?0.6:1)})}>{words}</button>)}</div>
    {value?<Slider label="How long" name={`${title}, how long`} value={value.seconds} min={0.05} max={3} step={0.05} unit=" s" resetValue={allowDissolve?0.6:1} onChange={seconds=>onChange({...value,seconds})}/>:null}</Section>;
}

export function Inspector({tab, project, presenter, retainedPresenterAssets, onUseRetainedPresenter, startPresenterRecording, clip, zoom, motionSelection, selectMotionLayer, selectMotionTrack, change, changeClip, changeZoom, importMedia, selectZoom, removeZoom, focus, reorder, append, busy, frame, selectedClipIds, seek, setBusy, notify, transcription, importedSource, newRecordingProject,selectedWordIds,selectWord,clearWordSelection,deleteWords,savedLooks}: {
  tab: InspectorTab; project: EditorProject;presenter:ReturnType<typeof usePresenterRecorder>;retainedPresenterAssets:EditorAsset[];onUseRetainedPresenter:(asset:EditorAsset)=>void;startPresenterRecording:()=>Promise<void>; clip: EditorClip | undefined; zoom: EditorZoom | undefined; motionSelection:{layerId:string;trackId:string|null};selectMotionLayer:(id:string)=>void;selectMotionTrack:(id:string|null)=>void;
  change: (fn:(p: EditorProject)=>EditorProject)=>void; changeClip:(fn:(c:EditorClip)=>EditorClip)=>void; changeZoom:(fn:(z:EditorZoom)=>EditorZoom)=>void;
  importMedia:(kind:'video'|'image'|'audio')=>void; selectZoom:(id:string)=>void; removeZoom:()=>void; focus:()=>void; reorder:(offset:number)=>void; append:(asset:EditorAsset)=>void; busy:boolean;frame:number;selectedClipIds:string[];seek:(frame:number)=>void;setBusy:(message:string|null)=>void;notify:(message:string,error?:boolean)=>void;transcription:TranscriptionController;importedSource:{assetId:string;token:string}|null;newRecordingProject:(asset:EditorAsset)=>void;selectedWordIds:string[];selectWord:(id:string,multiple:boolean,range:boolean)=>void;clearWordSelection:()=>void;deleteWords:()=>void;savedLooks?:React.ReactNode;
}) {
  const asset=project.assets.find((a)=>a.id===clip?.assetId), sched=scheduleProject(project).find((s)=>s.clip.id===clip?.id), fps=project.output.fps;
  const cursor=(patch:Partial<EditorProject['cursor']>)=>change((s)=>({...s,cursor:{...s.cursor,...patch}}));
  const first=!!clip&&project.clips[0]?.id===clip.id,last=!!clip&&project.clips.at(-1)?.id===clip.id,seconds=(frames:number)=>(frames/fps).toFixed(1);
  return <aside className="sx-props" aria-label={`${tab} settings`}>
    {tab==='background'?<BackgroundPanel project={project} change={change} busy={busy} importMedia={kind=>importMedia(kind)} savedLooks={savedLooks}/>:null}
    {tab==='cursor'?<>
      <Segments label="Pointer" value={project.cursor.style} options={[['none','None'],['glass','Glass'],['arrow','Arrow']]} onChange={style=>cursor({style})}/>
      <div className="sx-group"><Slider resetValue={18} label="Size" name="Pointer size" value={project.cursor.size} min={6} max={100} onChange={n=>cursor({size:n})}/><Toggle label="Show clicks" checked={project.cursor.clickFeedback} onChange={v=>cursor({clickFeedback:v})}/></div>
      <p className="sx-s">{asset?.trace&&asset.sourceCursorHidden?'It follows where your real pointer went.':asset?.sourceCursorHidden?'Where the pointer went wasn’t recorded for this clip, so none is drawn on it.':'It follows where your real pointer went. A clip that already shows a pointer keeps its own, and this one does.'}</p></>:null}
    {tab==='clip'?<>{clip&&asset&&sched?<>
      <Section title="Trim"><div className="sx-pair"><NumberField label="Starts at" name="Clip starts at, in seconds" unit="s" value={clip.trimStartSourceFrame/asset.sourceFps!} max={(clip.trimEndSourceFrame-1)/asset.sourceFps!} step={1/asset.sourceFps!} onChange={n=>changeClip(c=>({...c,trimStartSourceFrame:Math.round(n*asset.sourceFps!)}))}/><NumberField label="Ends at" name="Clip ends at, in seconds" unit="s" value={clip.trimEndSourceFrame/asset.sourceFps!} min={(clip.trimStartSourceFrame+1)/asset.sourceFps!} max={asset.sourceFrames!/asset.sourceFps!} step={1/asset.sourceFps!} onChange={n=>changeClip(c=>({...c,trimEndSourceFrame:Math.round(n*asset.sourceFps!)}))}/></div>
        <p className="sx-s sx-break">{seconds(sched.durationFrames)} seconds of {asset.name}, {asset.width} × {asset.height} at {Math.round(asset.sourceFps??0)} fps.</p></Section>
      <ShotControl project={project} clipIds={selectedClipIds} change={change}/>
      <TransitionField title="Starts with" value={clip.transitionIn} allowDissolve={!first} onChange={t=>changeClip(c=>{const {transitionIn:_x,...rest}=c;return t?{...rest,transitionIn:t}:rest;})}/>
      {last?<TransitionField title="Ends with" value={clip.transitionOut} allowDissolve={false} onChange={t=>changeClip(c=>{const {transitionOut:_x,...rest}=c;return t?{...rest,transitionOut:t}:rest;})}/>:null}
      <Section title="Its own sound">{asset.hasAudio?<><Toggle label="Mute this clip" checked={clip.audio.muted} onChange={v=>changeClip(c=>({...c,audio:{...c.audio,muted:v}}))}/><Slider resetValue={100} label="Volume" name="Clip volume" value={Math.round(clip.audio.gain*100)} max={200} unit="%" onChange={n=>changeClip(c=>({...c,audio:{...c.audio,gain:n/100}}))}/></>:<p className="sx-s">This clip has no sound of its own.</p>}</Section>
      <Section title="Order"><div className="sx-row"><button type="button" className="sx-b is-sm" disabled={first} onClick={()=>reorder(-1)}><Icon name="arrowLeft"/>Earlier</button><button type="button" className="sx-b is-sm" disabled={last} onClick={()=>reorder(1)}>Later<Icon name="arrowRight"/></button></div></Section>
    </>:<p className="sx-s">Pick one clip to trim it or change its sound.</p>}
    <Fold title="Footage in this video"><button type="button" className="sx-b is-sm" disabled={busy} onClick={()=>importMedia('video')}><Icon name="plus"/>Add a video</button>
      {project.assets.filter(a=>a.kind==='video').map(a=><div className="sx-card sx-foot-item" key={a.id}><p className="sx-t sx-cut" title={a.name}>{a.name}</p><p className="sx-s">{a.durationSeconds?.toFixed(1)} s, {a.width} × {a.height}</p><div className="sx-row"><button type="button" className="sx-b is-sm" onClick={()=>append(a)}>Add at the end</button><button type="button" className="sx-b is-sm is-quiet" disabled={busy} title="Makes a new video at this recording's own frame rate" onClick={()=>newRecordingProject(a)}>New video from it</button></div></div>)}</Fold></>:null}
    {tab==='zoom'?<>{clip&&sched?<>{clip.zooms.length>1?<div className="sx-chips" role="group" aria-label="Zooms in this clip">{clip.zooms.map(z=><button type="button" key={z.id} className="sx-chip" aria-pressed={zoom?.id===z.id} onClick={()=>selectZoom(z.id)}>{secondsLabel((sched.startFrame+z.startClipFrame)/fps).replace(/\.\d+$/,'')}</button>)}</div>:null}{zoom?<>
      <div className="sx-group"><div className="sx-pair"><NumberField label="Starts at" name="Zoom starts at, in seconds" unit="s" value={zoom.startClipFrame/fps} max={(zoom.endClipFrame-1)/fps} step={1/fps} onChange={n=>changeZoom(z=>({...z,startClipFrame:Math.round(n*fps)}))}/><NumberField label="Ends at" name="Zoom ends at, in seconds" unit="s" value={zoom.endClipFrame/fps} min={(zoom.startClipFrame+1)/fps} max={sched.durationFrames/fps} step={1/fps} onChange={n=>changeZoom(z=>({...z,endClipFrame:Math.round(n*fps)}))}/></div><p className="sx-s">Counted from the start of its clip.</p>
        <Slider resetValue={1.5} label="How close" value={zoom.scale} min={1} max={4} step={.05} unit="×" onChange={n=>changeZoom(z=>({...z,scale:n}))}/><Slider resetValue={Math.round(1200/fps)/100} label="Ease in and out" value={Math.round(zoom.transitionFrames/fps*100)/100} step={1/fps} max={Math.min(180,Math.floor((zoom.endClipFrame-zoom.startClipFrame)/2))/fps} unit=" s" onChange={n=>changeZoom(z=>({...z,transitionFrames:Math.round(n*fps)}))}/></div>
      <Section title="Where to"><p className="sx-s">Drag the ring on the picture, or type it.</p><div className="sx-pair"><NumberField label="Across" name="Zoom, across, percent" unit="%" value={zoom.x*100} max={100} step={1} onChange={n=>changeZoom(z=>({...z,x:n/100}))}/><NumberField label="Down" name="Zoom, down, percent" unit="%" value={zoom.y*100} max={100} step={1} onChange={n=>changeZoom(z=>({...z,y:n/100}))}/></div></Section>
      <div className="sx-row"><button type="button" className="sx-b is-sm" onClick={focus}>Pick it on the picture</button><button type="button" className="sx-b is-sm is-quiet is-red sx-push" onClick={removeZoom}>Remove</button></div></>:<p className="sx-s">Add a zoom where the playhead is with Zoom, above the timeline.</p>}</>:<p className="sx-s">Pick a clip to add a zoom to it or change one.</p>}</>:null}
    {tab==='motion'?<MotionInspector project={project} clip={clip} frame={frame} selection={motionSelection} selectLayer={selectMotionLayer} selectTrack={selectMotionTrack} changeClip={changeClip} busy={busy}/>:null}
    {tab==='presenter'?<PresenterPanel project={project} change={change} recorder={presenter} retained={retainedPresenterAssets} disabled={busy||presenter.active} onUseRetained={onUseRetainedPresenter} onStartRecording={startPresenterRecording}/>:null}
    {tab==='audio'?<AudioTracks project={project} change={change} importMedia={()=>importMedia('audio')} busy={busy}/>:null}
    <div hidden={tab!=='transcript'}><Transcript key={project.id} project={project} frame={frame} selectedClipIds={selectedClipIds} change={change} seek={seek} setBusy={setBusy} busy={busy} notify={notify} transcription={transcription} importedSource={importedSource} selectedWordIds={selectedWordIds} selectWord={selectWord} clearWordSelection={clearWordSelection} deleteWords={deleteWords}/></div>
  </aside>;
}
