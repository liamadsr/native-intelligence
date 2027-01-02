import { recordingController } from '../record/controller';
import { droppedLine } from '../record/inputs';
import { BringBackButtons } from './BringBack';
import { UnsavedNotice } from './Unsaved';
import { studioKeys, studioCan, setStudioCapabilities, previewCodeScenes } from '../studio-env';
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { SafeZones, ShapeButton, useOtherShapes } from './FormatPicker';
import { deliveredProject } from '@/lib/studio/engine/formats';
import { previewProject } from '@/lib/studio/engine/preview-scale';
import { liveFrame, markCommit, markRender, noteFrame as perfFrame, noteWaiting as perfWaiting, perf, setPlaying as perfPlaying, useLiveFrame } from './live-frame';
import { Player, type PlayerRef } from '@remotion/player';
import { EditorComposition } from '@/lib/studio/engine/composition';
import { familyOf, type FontFace } from '@/lib/studio/engine/font-faces';
import { EditorProjectSchema, parseEditorProject, defaultPresentation, neutralMotion, type EditorAsset, type EditorClip, type EditorPreset, type EditorProject, type EditorZoom, type MotionTrack } from '@/lib/studio/engine/contracts';
import { normalizeProjectZooms, projectDuration, scheduleProject } from '@/lib/studio/engine/timeline';
import { bladeAll, bladeClips, deleteSelection, moveClips, rippleDelete, rippleTrim } from '@/lib/studio/engine/storyline';
import { hasShots, setShotRange } from '@/lib/studio/engine/shots';
import type { AdStatus, AppProfileSummary, CampaignSummary, EditorJob } from '@/lib/studio/engine/api';
import { bootstrap, importFile, remove as removeRequest, request, saveProject } from './client';
import { toast } from '@/lib/toast';
import { CardHeaderSlot, CardHeaderTrail, useCardHeaderSlots } from '@/components/chat-cards/card-header-slot';
import { EntityIcon } from '@/components/entities/entity-icon';
import { Icon } from './icons';
import { IconButton, Modal, StudioSelect } from './controls';
import { Inspector, type InspectorTab } from './Inspector';
import { SideToolContext } from './SideTool';
import { panelTabs, panelWords, type StudioPanel } from './inspector-panel';
import { Timeline, secondsLabel } from './Timeline';
import { PreviewMotionControls } from './PreviewMotionControls';
import { motionControlOwnsKey, newPlaybackSession, progressPlayback, seekPlayback, spacePlaybackAllowed, startPlayback } from './timeline-input';
import { addZoomBump } from '@/lib/studio/engine/automation';
import { cleanupWords, deleteTimelineRanges, transcriptWords, wordCutRanges } from '@/lib/studio/engine/transcript';
import { ProjectChooser } from './ProjectChooser';
import { filmPages, type FilmPage } from './FilmPages';
import { ScenesActions, ScenesDialogs, ScenesPage, sceneTitle, type ScenesDialog, type ScenesView } from './Scenes';
import { ScenePanel } from './ScenePanel';
import { AddToCast, CastPage, CastPanel } from './Cast';
import { ClipCard, ClipStrip, PlayBar, ZoomRing, type ClipTool } from './VideoStage';
import { EmptyVideo, isEmptyVideo, ReadyCard, useChecks } from './Overview';
import { CostPanel, DetailsPanel, useCosts } from './Details';
import { clock, shownClips } from './clip-edits';
import { scenesInOneTake, type Fix } from './plain-words';
import { statusLabel } from './project-shapes';
import { StudioTab } from './StudioTab';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuSeparator, DropdownMenuShortcut, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { NewProjectPanel } from './NewProject';
import { AppsPanel, type AppProfileEditor } from './AppsPanel';
import { cutSelectedWords,selectTimedWord,type WordSelection } from './word-selection';
import { projectFromRecording } from './project-from-recording';
import { useTranscription } from './useTranscription';
import { transcriptionTarget } from './transcription-target';
import { droppedMedia, fileTransfer, type ImportKind } from './media-drop';
import { BROWSER_DRAG, BrowserPanel, browserImport, type BrowserItem } from './BrowserPanel';
import { AppRail } from './AppRail';
import { Crumb, CrumbButton, StudioHeaderScope } from './studio-header';
import { SavedLooks } from './SavedLooks';
import { CampaignPage, type ProjectTab } from './CampaignPage';
import { editMotionLayerSpan } from '@/lib/studio/engine/motion-authoring';
import { applyTypingSpeed,applyAllTypingSpeeds,resetTypingSpeed,dismissTypingSuggestion } from '@/lib/studio/engine/speed';
import { parseRecoveryDraft,recoveryMatchesSaved,recoveryCopy,serializeRecoveryDraft } from './recovery';
import { createPresenterTrack } from '@/lib/studio/engine/presenter';
import { usePresenterRecorder } from './usePresenterRecorder';
import { PreviewPresenterControls } from './PreviewPresenterControls';
import { LayerInspector } from './LayerInspector';
import { liveItems, type TimelineItem } from '@/lib/studio/engine/timeline-selection';
import { applyOps } from '@/lib/studio/engine/ops';
import { startFromScript } from './Storyboard';
import { PreviewLayoutControls } from './PreviewLayoutControls';
import { PreviewLayerControls } from './PreviewLayerControls';
import { RecordDialog, type PunchTarget } from './RecordDialog';
import { setLocalAsset } from '@/lib/studio/engine/asset-base';
import { adoptFiled, hrefsFor, withoutTranscripts, withWords, type ProvisionalRecord } from '../record/provisional';
import { adoptKept, carriedDigest, OwedSaves, remoteAddedTranscripts, saveOwedAfter, historyWithWords, lateTranscripts, markEditorAdopted, notSavedHere, rewriteHistory, saveRefusal, whenIdle, withRetries, withTranscripts, WORDS_ARRIVED, WORDS_LATER } from './provisional-editor';
import { plainStep } from './record-steps';
import { ExportDialog, exportFor, type ExportChoice, type ExportReceipt } from './ExportDialog';
import { ShareDialog } from '@/app/account/(dashboard)/components/share-dialog';
import { startShareRender } from './share-render-local';
import { continueOnComputer, destinationOf, finishedWords, startOnComputer, whenSavedHere } from './local-export';
import { studioLocalExport, studioRefusal } from '@/lib/tauri-bridge';
import { isDesktopApp } from '@/lib/platform';
import { arrivalNotice, useExportArrival } from './export-arrival';
import { exportFileName, saveExport } from './save-export';
import { beatEnd, prompterFor, slotFor, sortBeats } from '@/lib/studio/engine/storyboard';
import { askAgentInChat, editorChatNote, type EditorChatLink } from './chat-note';
import { preferredPresenterStyle } from './PresenterPanel';
import { presenterRadius } from '@/lib/studio/engine/presenter';
import { useManualRecording, type RecordingSession, type RecordingStart } from './useManualRecording';
import { canAutoOpenManual, manualContextUnchanged, manualOriginMatches, type ManualOpenIntent } from './manual-open';
import { usePageCreate } from '@/lib/create/page-create';

type History = { past: EditorProject[]; current: EditorProject; future: EditorProject[]; group?: number|null };
type Dialog = 'delete'|'presets'|'record'|'export'|'navigate'|'new-project'|null;
type RecoveryOffer = { draft: EditorProject; savedAt?: number; same: boolean; base: { digest: string; signature: string } | null; otherProject: boolean };
const conflictPattern = /changed somewhere else/;
const draftTime = (at?: number) => { if (!at) return 'your last session'; const d = new Date(at), today = new Date().toDateString() === d.toDateString(); return today ? `today at ${d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}` : d.toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }); };
const draftKey = 'ni:studio:editor-draft-v1';
const id = () => crypto.randomUUID();
const errorText = (error:unknown) => error instanceof Error ? error.message : String(error);
const clockLabel=(ms:number)=>{const total=Math.floor(ms/1000);return `${Math.floor(total/60)}:${String(total%60).padStart(2,"0")}`;};

/** `openVideoId`: the video to open on (a link to one video, the agent showing one); `openPage`: which of its pages. */
/** `onPlace`: told which video is open and on which page, whenever that changes (the page keeps it, so the Studio opens there again and the agent knows what the person is looking at). */
/** `openStudioProjectId`: the Studio project to open on, its own page (a link to one Studio project, the agent showing one). */
/** `openAsk`: which request `openVideoId`/`openPage`/`openStudioProjectId` are (a new number asks again). */
/** `onLive`: handed what the app's agent is told when the person messages it with the Studio in front (chat-note.ts), and null as the editor goes. */
/** The place reported to `onPlace` names the open video's Studio project (`studioProject`) once it is known; a lone video has none. */
/** `front`: the Studio's card is the page in front. Leaving it lets go of what was picked. */
export function App({ openVideoId = null, openPage, openStudioProjectId = null, openAsk, front = true, onPlace, onLive }: { front?: boolean; openVideoId?: string | null; openPage?: FilmPage; openStudioProjectId?: string | null; openAsk?: number; onPlace?: (place: { videoId: string | null; title: string | null; page: FilmPage; studioProject?: { id: string; title: string } | null }) => void; onLive?: (link: EditorChatLink | null) => void } = {}) {
  const [notSetUp,setNotSetUp]=useState(false),[booted,setBooted]=useState(false);
  markRender(); useLayoutEffect(() => { markCommit(); });
  const [history,setHistory]=useState<History|null>(null), project=history?.current;
  /** A new video's description, sent to the agent in the app's chat once that video is open. */
  const [agentBrief,setAgentBrief]=useState<{projectId:string;text:string}|null>(null);
  const [projects,setProjects]=useState<{id:string;title:string}[]>([]), [presets,setPresets]=useState<EditorPreset[]>([]);
  const [saved,setSaved]=useState(''),savedRef=useRef(''), projectDigest=useRef<string|null|undefined>(undefined), saveInFlight=useRef<Promise<boolean>|null>(null), failedSaveSignature=useRef(''), [saveError,setSaveError]=useState<string|null>(null), [savingProject,setSavingProject]=useState(false), [chooserOpen,setChooserOpen]=useState(false), [busy,setBusy]=useState<string|null>('Opening video');
  const [dialog,setDialog]=useState<Dialog>(null), [pendingProject,setPendingProject]=useState<string|null>(null),[pendingRecording,setPendingRecording]=useState<EditorProject|null>(null);
  // The Create dialog's Studio video (Liam, 11-20): the Studio's own New video.
  usePageCreate('studio_video',()=>setDialog('new-project'));
  /** Unsaved edits kept in this browser from an earlier session, offered in a slim banner (never a blocking dialog). */
  const [recoveryOffer,setRecoveryOffer]=useState<RecoveryOffer|null>(null);
  /** The agent saved this video while it had unsaved edits here: load its version or keep these. */
  const [agentUpdate,setAgentUpdate]=useState<string|null>(null);
  const [manualIntent,setManualIntent]=useState<ManualOpenIntent|null>(null),[manualFollowUp,setManualFollowUp]=useState<RecordingSession|null>(null),claimedManualSessions=useRef(recordingController().claimed as Set<string>),manualOpenLock=useRef(false);
  /** The Mac app's take open before the Studio filed it (record/provisional.ts): its video id. Saving keeps it on this
      computer, Export waits; once filed the edit carries on from the Studio's copies (adoptFiledTake). */
  const provisionalOpen=useRef<string|null>(null),[provisionalId,setProvisionalId]=useState<string|null>(null),adopting=useRef(new Set<string>());
  /** Filed takes still played from this computer while their video is open: their files go when the editor leaves it. */
  const playedLocally=useRef(new Map<string,{sessionId:string;draftId:string;files:string[]}>());
  /** Where an open draft's files play from (made from this run's key when it opened; never stored). */
  const draftHrefs=useRef(new Map<string,Record<string,string>>());
  /** Filed takes whose edit is yet to be saved over the Studio's (the video's id → its draft's): their record and files stay until it is. */
  const serverSaveOwed=useRef(new OwedSaves());
  /** Videos carried on before the Mac's words reached the Studio: the transcript the Studio adds later is folded in, never a conflict. */
  const lateWords=useRef(new Set<string>());
  /** Filed takes the open editor waits on the Mac's words for (the header says so). */
  const [waitingWords,setWaitingWords]=useState<string|null>(null);
  /** Filed takes the editor could not carry on from the Studio's copies yet: the header keeps a Try again for them. */
  const [adoptOwed,setAdoptOwed]=useState<string[]>([]);
  const [showAppSettings,setShowAppSettings]=useState(false),pendingNavigation=useRef<(()=>Promise<void>|void)|null>(null),[appProfiles,setAppProfiles]=useState<AppProfileSummary[]>([]);
  const [profileDirty,setProfileDirty]=useState(false),profileEditor=useRef<AppProfileEditor|null>(null);
  const registerProfileEditor=useCallback((editor:AppProfileEditor|null)=>{profileEditor.current=editor;},[]);
  const [wordSelection,setWordSelection]=useState<WordSelection>({ids:[],anchor:null});
  /**
   * What stands in Studio's tab of the app's right column (inspector-panel.ts, StudioTab.tsx): one thing at a time, or nothing. A scene
   * or a cast member picked on its page is `scene` or `cast`. Never remembered: a video opens without it, and leaving
   * Studio closes it. ⌥⌘B and ⌥⌘0 are the Browser's and the inspector's keys, as before.
   */
  const [panel,putPanel]=useState<StudioPanel|null>(null),[asked,setAsked]=useState(0);
  /** `asked` counts the picks: each one goes to the tab, the same scene or clip picked again from the chat's included. */
  const setPanel=useCallback((next:React.SetStateAction<StudioPanel|null>)=>{putPanel(next);if(typeof next==='string')setAsked(n=>n+1);},[]);
  /** Closes the panel that is showing, for Escape pressed anywhere in Studio; null with none. */
  const closeForKeys=useRef<(()=>void)|null>(null),leavePanel=useRef(()=>{});
  useEffect(()=>{if(!front)leavePanel.current();},[front]);
  /** What the Timeline put in the panel itself (SideTool.tsx): its heading, and the element it draws in. */
  const [sideTool,setSideTool]=useState<{id:string;title:string;detail?:string}|null>(null),[sideHost,setSideHost]=useState<HTMLElement|null>(null);
  const openSideTool=useCallback((tool:{id:string;title:string;detail?:string})=>{setSideTool(tool);putPanel('tool');},[]);
  const pageForKeys=useRef<(next:FilmPage)=>void>(()=>{});
  useEffect(()=>{const toggle=(e:KeyboardEvent)=>{const next:StudioPanel|null=!(e.metaKey&&e.altKey)?null:e.code==='KeyB'?'media':e.code==='Digit0'?'settings':null;if(!next||!currentRef.current)return;e.preventDefault();if(pageRef.current!=='edit'){pageForKeys.current('edit');setPanel(next);}else setPanel(v=>v===next?null:next);};studioKeys.addEventListener('keydown',toggle);return()=>studioKeys.removeEventListener('keydown',toggle);},[]);
  const [selectedIds,setSelectedIds]=useState<string[]>([]), [selectedZoom,setSelectedZoom]=useState<string|null>(null), [selectedMotionLayerId,setSelectedMotionLayerId]=useState('primary'), [selectedMotionTrackId,setSelectedMotionTrackId]=useState<string|null>(null), [tab,setTab]=useState<InspectorTab>('background');
  const [importedSource,setImportedSource]=useState<{assetId:string;token:string}|null>(null);
  const [frame,setFrame]=useState(0), [playing,setPlaying]=useState(false), [focusMode,setFocusMode]=useState(false), [job,setJob]=useState<EditorJob|null>(null);
  const [presetName,setPresetName]=useState(''), [exportSize,setExportSize]=useState('native');
  const [exportReceipt,setExportReceipt]=useState<ExportReceipt|null>(null),exportReceiptRef=useRef<ExportReceipt|null>(null);exportReceiptRef.current=exportReceipt;
  const [fileDrag,setFileDrag]=useState(false),fileDragDepth=useRef(0),fileImportLock=useRef(false),recordingLock=useRef(false),[retainedPresenterAssets,setRetainedPresenterAssets]=useState<EditorAsset[]>([]);
  const [previewBox,setPreviewBox]=useState({width:900,height:600});
  const [timelineHeight,setTimelineHeight]=useState(()=>typeof window!=='undefined'&&window.innerHeight<=760?220:330);
  const timelineResize=useRef<{startY:number;height:number}|null>(null);
  const lastFrameCommit=useRef(0);
  const player=useRef<PlayerRef>(null), playbackSession=useRef(newPlaybackSession()), stage=useRef<HTMLDivElement>(null), fileInput=useRef<HTMLInputElement>(null), importKind=useRef<'video'|'image'|'audio'>('video');
  const navigationSeq=useRef(0),projectOpenSeq=useRef(0);
  const manualUiRef=useRef({dialog:null as Dialog,appSettingsOpen:false,presenterRecording:false});
  const pageRef=useRef<FilmPage>('overview');
  const historyRef=useRef(history), gestureHistory=useRef<History|null>(null); historyRef.current=history;
  const currentRef=useRef(project), busyRef=useRef(busy), noticeId=useRef<string|number|null>(null), undoRef=useRef<()=>void>(()=>{}), groupCounter=useRef(0), activeGroup=useRef<number|null>(null);
  currentRef.current=project; busyRef.current=busy;savedRef.current=saved;
  const serialized=useMemo(()=>project?JSON.stringify(project):'', [project]), dirty=!!project&&serialized!==saved;
  const duration=project?projectDuration(project):1;
  const words=useMemo(()=>project?transcriptWords(project):[],[project]);
  const schedule=useMemo(()=>project?scheduleProject(project):[],[project]);
  // The preview draws the edit at preview resolution (preview-scale.ts); exports use the real project.
  const shownProject=useMemo(()=>project?previewProject(project):null,[project]);
  // The preview's shape is the chosen platform format (a reframed view of the edit, drawn by the composition itself).
  const deliveredOutput=useMemo(()=>shownProject?deliveredProject(shownProject).output:null,[shownProject]);
  const [safeZones,setSafeZones]=useState(false);
  // Fonts the film uses: listed by the server (it downloads new ones in the background), handed to the player.
  const [fontFaces,setFontFaces]=useState<FontFace[]>([]);
  const familiesKey=useMemo(()=>[...new Set((shownProject?.layers??[]).map(l=>familyOf(l.style.font)))].sort().join('|'),[shownProject]);
  useEffect(()=>{let alive=true,tries=0;const want=familiesKey?familiesKey.split('|'):[];
    const load=()=>{void request<{faces:FontFace[]}>(`/api/account/studio/fonts?families=${encodeURIComponent(familiesKey)}`).then(r=>{if(!alive)return;setFontFaces(r.faces);const have=new Set(r.faces.map(f=>f.family.toLowerCase()));
      if(want.some(f=>!have.has(f.toLowerCase()))&&++tries<10)setTimeout(load,2500);}).catch(()=>{});};
    load();return()=>{alive=false;};},[familiesKey]);
  // Code scenes run in their locked frame only where the server runs them; otherwise each draws as a labelled box (studio-env.ts).
  const codeScenes=previewCodeScenes();
  const playerInputProps=useMemo(()=>({project:shownProject!,fonts:fontFaces,codeScenes}),[shownProject,fontFaces,codeScenes]);
  const clip=selectedIds.length===1?project?.clips.find(c=>c.id===selectedIds[0]):undefined;
  const zoom=clip?.zooms.find(z=>z.id===selectedZoom);
  // The app's notifications (sonner, mounted by the dashboard shell above every dialog): one Studio notice at a time, as its own toast was.
  // Errors stay longer; a notice about a change Undo can take back carries the app's Undo action.
  const say=useCallback((text:string,error=false,offer?:{undo?:boolean;open?:()=>void;retry?:()=>void})=>{if(noticeId.current!==null)toast.dismiss(noticeId.current);noticeId.current=error&&offer?.retry?toast.error(text,{action:{label:'Try again',onClick:offer.retry}}):error&&offer?.open?toast.error(text,{action:{label:'Open',onClick:offer.open}}):error?toast.error(text,{duration:15000}):offer?.undo?toast(text,{action:{label:'Undo',onClick:()=>undoRef.current()}}):offer?.open?toast(text,{action:{label:'Open',onClick:offer.open},duration:15000}):toast(text);},[]);
  const manual=useManualRecording(say);
  // While a take records, the editor is locked like during a presenter take; a take going into this edit keeps it locked until it lands.
  const manualLocked=!!manual.active&&(manual.active.status!=='finalizing'||!!manual.active.punch);
  useEffect(()=>{if(!manualLocked)return;recordingLock.current=true;return()=>{recordingLock.current=false;};},[manualLocked]);
  const refreshAppProfiles=useCallback(async()=>{try{setAppProfiles((await request<{profiles:AppProfileSummary[]}>('/api/account/studio/app-profiles')).profiles);}catch(error){say(errorText(error),true);}},[say]);
  useEffect(()=>{void refreshAppProfiles();},[refreshAppProfiles]);
  const change=useCallback((fn:(p:EditorProject)=>EditorProject)=>{
    const group=activeGroup.current; if(recordingLock.current)return; setHistory(h=>{if(!h) return h; let next:EditorProject; try{const raw=fn(h.current);if(raw===h.current)return h;next=normalizeProjectZooms(raw);}catch(error){say(errorText(error),true);return h;} const result=EditorProjectSchema.safeParse(next); if(!result.success) {say(result.error.issues[0]?.message??'This edit is outside the supported range.',true); return h;} if(next===h.current) return h; return {past:group!==null&&h.group===group?h.past:[...h.past,h.current].slice(-80),current:next,future:[],group};});
  },[say]);
  // Device choices (cameras, screen, mic) aren't edits: undo and redo keep today's, whatever the earlier state had.
  const keepInputs=(from:EditorProject,to:EditorProject):EditorProject=>from.storyboard?.inputs&&to.storyboard?{...to,storyboard:{...to.storyboard,inputs:from.storyboard.inputs}}:to;
  const undo=useCallback(()=>{if(recordingLock.current)return;setHistory(h=>gestureHistory.current||!h?.past.length?h:{past:h.past.slice(0,-1),current:keepInputs(h.current,h.past.at(-1)!),future:[h.current,...h.future].slice(0,80)});},[]);
  undoRef.current=undo;
  const redo=useCallback(()=>{if(recordingLock.current)return;setHistory(h=>gestureHistory.current||!h?.future.length?h:{past:[...h.past,h.current].slice(-80),current:keepInputs(h.current,h.future[0]!),future:h.future.slice(1)});},[]);
  const seek=useCallback((n:number,deliberate=true)=>{if(recordingLock.current)return;const p=currentRef.current; if(!p)return; const next=seekPlayback(playbackSession.current,n,projectDuration(p),deliberate);playbackSession.current=next;player.current?.seekTo(next.frame);setFrame(next.frame);},[]);
  const pause=useCallback(()=>{player.current?.pause();setPlaying(false);},[]);
  const openAppSettings=()=>navigate(()=>{pause();setFileDrag(false);setShowAppSettings(true);});
  /** Open one of the project's ads in the editor (from the project overview). */
  const openAd=(adId:string)=>{if(adId===currentRef.current?.id){setPage('overview');return;}navigate(async()=>{await openProject(adId);});};
  /** A Studio project's page (CampaignPage.tsx), from the Studio's home or a link to the project: shown with one of its
      videos open behind it, the one open now when it is in the project, else the project's latest. A project with no
      video yet has no page: the Studio's home shows it, with its New video. */
  const showStudioProject=(c:CampaignSummary):boolean=>{const videos=c.ads.filter(a=>!a.variantOf),here=currentRef.current;
    if(c.single||!videos.length){leaveSettings(()=>setChooserOpen(true));return false;}
    if(here&&c.ads.some(a=>a.id===here.id)){leaveSettings(()=>{setChooserOpen(false);setPage('project');});return true;}
    const latest=[...videos].sort((a,b)=>Date.parse(b.updatedAt)-Date.parse(a.updatedAt))[0]!;
    leaveSettings(()=>navigate(async()=>{pendingProjectPage.current=latest.id;if(await openProject(latest.id))setChooserOpen(false);else{pendingProjectPage.current=null;releasePlace();}}));return true;};
  const openStudioProject=async(campaignId:string)=>{try{const {campaigns}=await request<{campaigns:CampaignSummary[]}>('/api/account/studio/campaigns');const c=campaigns.find(item=>item.id===campaignId);
    if(!c){say('That Studio project is not in this workspace any more.',true);setChooserOpen(true);releasePlace();return;}
    if(!c.single&&!c.ads.some(a=>!a.variantOf))say(`“${c.title}” has no videos yet. Make its first one with New video, beside its name.`);
    if(!showStudioProject(c))releasePlace();}catch(error){say(errorText(error),true);releasePlace();}};
  /** A lone video becomes a Studio project of its own (as the Studio's home does it), shown on its project's page. */
  const makeStudioProject=()=>{const p=currentRef.current;if(!p)return;void request<{campaign:CampaignSummary}>('/api/account/studio/campaigns',{title:p.title,projectIds:[p.id]}).then(({campaign})=>{
    setVideoCampaign({videoId:p.id,id:campaign.id,title:campaign.title,single:false,campaign});setCampaignTick(n=>n+1);if(currentRef.current?.id===p.id)setPage('project');},error=>say(errorText(error),true));};
  // A link to one Studio project (the card's place, studio-card.tsx): asked once the Studio has opened, again for each new ask.
  const projectAsk=useRef('');
  // Until a Studio project asked for when the Studio opens shows its page, the video the Studio opened on is not the
  // card's place: nothing is reported (no stray step in the card's history, nothing saved). Let go when the page is
  // up (the place report below), when it cannot be shown, or when the person moves to a page themselves.
  const placeHold=useRef<string|null>(openStudioProjectId);
  const [placeTick,setPlaceTick]=useState(0);
  const releasePlace=()=>{if(placeHold.current){placeHold.current=null;setPlaceTick(n=>n+1);}};
  useEffect(()=>{if(!booted||notSetUp||!openStudioProjectId)return;const key=`${openAsk??0}:${openStudioProjectId}`;if(projectAsk.current===key)return;projectAsk.current=key;void openStudioProject(openStudioProjectId);},[booted,notSetUp,openStudioProjectId,openAsk]);// eslint-disable-line react-hooks/exhaustive-deps
  /** Leave Apps setup (from the rail or Back to project), then do `then`. Only unsaved app-profile edits ask first. */
  const leaveSettings=(then?:()=>void)=>{if(!showAppSettings){then?.();return;}if(profileEditor.current?.dirty()){navigate(()=>{setShowAppSettings(false);then?.();});return;}setShowAppSettings(false);then?.();};
  const beginTimelineEdit=useCallback(()=>{pause();gestureHistory.current=historyRef.current;activeGroup.current=++groupCounter.current;},[pause]);
  const endTimelineEdit=useCallback((cancel:boolean)=>{if(cancel&&gestureHistory.current&&historyRef.current?.current.id===gestureHistory.current.current.id){setHistory(gestureHistory.current);try{localStorage.setItem(draftKey,serializeRecoveryDraft(gestureHistory.current.current,projectDigest.current,savedRef.current));}catch{}}gestureHistory.current=null;activeGroup.current=null;},[]);
  const editTimelineZoom=useCallback((clipId:string,next:EditorZoom)=>change(p=>{
    const c=p.clips.find(v=>v.id===clipId),z=c?.zooms.find(v=>v.id===next.id);
    if(!z||z.startClipFrame===next.startClipFrame&&z.endClipFrame===next.endClipFrame&&z.transitionFrames===next.transitionFrames)return p;
    return {...p,clips:p.clips.map(v=>v.id===clipId?{...v,zooms:v.zooms.map(z=>z.id===next.id?next:z)}:v)};
  }),[change]);
  const editTimelineMotion=useCallback((clipId:string,next:MotionTrack)=>change(p=>{const current=p.clips.find(clip=>clip.id===clipId);if(!current?.motion.tracks.some(track=>track.id===next.id))return p;return {...p,clips:p.clips.map(clip=>clip.id===clipId?{...clip,motion:{...clip.motion,tracks:clip.motion.tracks.map(track=>track.id===next.id?next:track)}}:clip)};}),[change]);
  const editTimelineMotionLayer=useCallback((clipId:string,layerId:string,mode:'move'|'start'|'end',delta:number)=>{const base=gestureHistory.current?.current;change(project=>{const source=base??project,original=source.clips.find(item=>item.id===clipId),scheduled=scheduleProject(source).find(item=>item.clip.id===clipId);if(!original||!scheduled)return project;const motion=editMotionLayerSpan(original.motion,layerId,mode,delta,scheduled.durationFrames,source.output.fps,source.assets);return {...project,clips:project.clips.map(item=>item.id===clipId?{...item,motion}:item)};});},[change]);
  const editTimelineClip=useCallback((clipId:string,start:number,end:number)=>{const base=gestureHistory.current?.current;change(p=>{
    const c=p.clips.find(v=>v.id===clipId);return !c||c.trimStartSourceFrame===start&&c.trimEndSourceFrame===end?p:rippleTrim(base??p,clipId,start,end);
  });},[change]);
  const [shuttleRate,setShuttleRate]=useState(1);
  /** J, K and L: play backward, stop, play forward; pressed again while playing that way, twice as fast (to 8×). */
  const shuttle=useCallback((direction:-1|0|1)=>{const ref=player.current,p=currentRef.current;if(recordingLock.current||!ref||!p)return;if(direction===0){ref.pause();setShuttleRate(1);return;}
    const playing=ref.isPlaying();
    // The new rate reaches the player before it starts, so the first frames already play at it.
    flushSync(()=>setShuttleRate(rate=>playing&&Math.sign(rate)===direction?Math.max(-8,Math.min(8,rate*2)):direction));if(!playing){if(direction>0&&ref.getCurrentFrame()>=projectDuration(p)-1)ref.seekTo(0);ref.play();}},[]);
  const playPause=useCallback(()=>{if(recordingLock.current)return;const ref=player.current,p=currentRef.current;if(!ref||!p)return;setShuttleRate(1);if(ref.isPlaying()){ref.pause();return;}const next=startPlayback({...playbackSession.current,frame:ref.getCurrentFrame()},projectDuration(p));playbackSession.current=next.session;if(next.seekTo!==null){ref.seekTo(next.seekTo);setFrame(next.seekTo);}ref.play();},[]);
  const clearWordSelection=useCallback(()=>setWordSelection({ids:[],anchor:null}),[]);
  const selectWord=useCallback((wordId:string,multiple:boolean,range:boolean)=>{const p=currentRef.current;if(!p)return;const current=transcriptWords(p),row=current.find(row=>row.id===wordId);if(!row)return;setWordSelection(selection=>selectTimedWord(current,selection,wordId,multiple,range));setSelectedZoom(null);setFocusMode(false);setTab('transcript');seek(row.startFrame);},[seek]);
  const deleteWords=useCallback(()=>{const p=currentRef.current;if(!p||busyRef.current||activeGroup.current!==null)return;const ids=wordSelection.ids;try{cutSelectedWords(p,ids);change(latest=>latest.id===p.id?cutSelectedWords(latest,ids):latest);clearWordSelection();}catch(error){say(errorText(error),true);}},[wordSelection.ids,change,clearWordSelection,say]);
  useEffect(()=>{const valid=new Set(words.map(row=>row.id));setWordSelection(previous=>{const ids=previous.ids.filter(id=>valid.has(id)),anchor=previous.anchor&&valid.has(previous.anchor)?previous.anchor:null;return ids.length===previous.ids.length&&anchor===previous.anchor?previous:{ids,anchor};});},[words]);
  const load=useCallback((p:EditorProject,digest?:string|null)=>{projectOpenSeq.current++;projectDigest.current=digest;failedSaveSignature.current='';setSaveError(null);pause();clearWordSelection();setImportedSource(null);gestureHistory.current=null;activeGroup.current=null;setHistory({past:[],current:p,future:[]});setSaved(JSON.stringify(p));setSelectedIds([]);setSelectedZoom(null);setSelectedMotionLayerId('primary');setSelectedMotionTrackId(null);playbackSession.current=newPlaybackSession();setFrame(0);player.current?.seekTo(0);setFocusMode(false);setExportSize('native');},[pause,clearWordSelection]);
  const readCurrentProject=useCallback(()=>currentRef.current,[]),isEditing=useCallback(()=>activeGroup.current!==null||recordingLock.current,[]);
  const getPlayer=useCallback(()=>player.current,[]),setPresenterLock=useCallback((locked:boolean)=>{recordingLock.current=locked;},[]);
  const attachPresenter=useCallback((asset:EditorAsset,projectId:string,signature:string,maxFrames?:number)=>{
    const current=currentRef.current;
    if(!current||current.id!==projectId||JSON.stringify(current)!==signature||current.presenterTrack)return false;
    try{const generated={...createPresenterTrack(current,asset),style:preferredPresenterStyle()},track=maxFrames===undefined?generated:{...generated,segments:generated.segments.map(segment=>({...segment,endFrame:Math.min(segment.endFrame,maxFrames)}))};
      const next=EditorProjectSchema.parse({...current,assets:current.assets.some(item=>item.id===asset.id)?current.assets:[...current.assets,asset],presenterTrack:track});
      recordingLock.current=false;change(value=>value.id===projectId&&JSON.stringify(value)===signature?next:value);setTab('presenter');return true;
    }catch(error){say(errorText(error),true);return false;}
  },[change,say]);
  const retainPresenter=useCallback((asset:EditorAsset)=>setRetainedPresenterAssets(current=>current.some(item=>item.id===asset.id)?current:[...current,asset]),[]);
  const presenter=usePresenterRecorder({projectId:project?.id??null,readProject:readCurrentProject,getPlayer,setLock:setPresenterLock,attach:attachPresenter,retain:retainPresenter,notify:say});
  useEffect(()=>{const move=(event:PointerEvent)=>{const resizing=timelineResize.current;if(resizing)setTimelineHeight(Math.max(150,Math.min(Math.floor(window.innerHeight*.65),resizing.height+resizing.startY-event.clientY)));};const end=()=>{timelineResize.current=null;};const key=(event:KeyboardEvent)=>{if(event.key==='Escape'&&timelineResize.current){timelineResize.current=null;event.preventDefault();}};window.addEventListener('pointermove',move);window.addEventListener('pointerup',end);window.addEventListener('pointercancel',end);studioKeys.addEventListener('keydown',key);return()=>{window.removeEventListener('pointermove',move);window.removeEventListener('pointerup',end);window.removeEventListener('pointercancel',end);studioKeys.removeEventListener('keydown',key);};},[]);
  manualUiRef.current={dialog,appSettingsOpen:showAppSettings,presenterRecording:presenter.active};
  const transcription=useTranscription({readProject:readCurrentProject,change,editing:isEditing,notify:say});
  // Any project with spoken audio gets a local transcript as soon as it opens, so the Words lane fills in by itself.
  const autoTranscribed=useRef(new Set<string>());
  useEffect(()=>{const p=currentRef.current;if(!p||recordingLock.current||transcription.info?.ready===false||provisionalOpen.current===p.id)return;
    for(const clip of p.clips){const asset=p.assets.find(item=>item.id===clip.assetId);
      if(!asset?.hasAudio||p.transcripts.some(item=>item.assetId===asset.id))continue;
      const key=`${p.id}:${asset.id}`;if(autoTranscribed.current.has(key))continue;autoTranscribed.current.add(key);
      try{if(!transcription.retarget(asset,p))transcription.start(asset,transcriptionTarget(p,asset.id));}catch{autoTranscribed.current.delete(key);}}
  // eslint-disable-next-line react-hooks/exhaustive-deps
  },[project?.id,transcription.info?.ready]);
  /** Offer a browser draft back: resumable when its saved base is unchanged, otherwise only as a separate copy, on request. */
  const offerRecovery=(recovered:ReturnType<typeof parseRecoveryDraft>,opened:EditorProject,openedDigest:string)=>{
    const offer=(saved:EditorProject|null,digest:string,otherProject:boolean)=>{const same=!!saved&&recoveryMatchesSaved(recovered,saved,digest);
      setRecoveryOffer({draft:recovered.project,...(recovered.savedAt?{savedAt:recovered.savedAt}:{}),same,base:same?{digest,signature:JSON.stringify(saved)}:null,otherProject});};
    if(recovered.project.id===opened.id){offer(opened,openedDigest,false);return;}
    void request<{project:EditorProject;projectDigest:string}>(`/api/account/studio/projects/${encodeURIComponent(recovered.project.id)}`).then(other=>{if(JSON.stringify(other.project)!==JSON.stringify(recovered.project))offer(other.project,other.projectDigest,true);else{try{localStorage.removeItem(draftKey);}catch{}}}).catch(()=>offer(null,'',true));
  };
  const discardRecovery=()=>{try{localStorage.removeItem(draftKey);}catch{}setRecoveryOffer(null);};
  const restoreRecovery=(asCopy:boolean)=>{const offer=recoveryOffer;if(!offer)return;setRecoveryOffer(null);
    navigate(()=>{if(!asCopy&&offer.same&&offer.base){load(offer.draft,offer.base.digest);setSaved(offer.base.signature);savedRef.current=offer.base.signature;}else{load(recoveryCopy(offer.draft,id()),null);setSaved('');savedRef.current='';}setChooserOpen(false);});};
  useEffect(()=>{let alive=true; bootstrap(openVideoId).then(data=>{if(!alive)return;setStudioCapabilities((data as {capabilities?:unknown}).capabilities);setProjects(data.projects);setPresets(data.presets);const project0=data.project;if(openVideoId&&project0?.id!==openVideoId){askedVideo.current=openVideoId;void openProject(openVideoId);}if(!project0){setHistory(null);return;}const opened={...data,project:project0,projectDigest:data.projectDigest??''};load(opened.project,opened.projectDigest);if((data.job?.kind==='transcribe'||data.job?.kind==='model-download'))transcription.restore(data.job,opened.project,data.assets);else if(data.job?.kind==='export')setJob(data.job);if(data.job?.status==='running'&&data.job.kind==='export')setDialog('export');try{const raw=localStorage.getItem(draftKey);if(raw){const recovered=parseRecoveryDraft(raw);if(JSON.stringify(recovered.project)!==JSON.stringify(opened.project))offerRecovery(recovered,opened.project,opened.projectDigest);}}catch{/* A bad browser draft never prevents opening a saved project. */}}).catch(e=>{if(!alive)return;if((e as {code?:string}).code==='STUDIO_NOT_SET_UP'){setNotSetUp(true);return;}say(errorText(e),true);}).finally(()=>{if(alive){setBusy(null);setBooted(true);}});return()=>{alive=false;};},[load,say]);
  // While a filed take's save is owed, the owed edit itself is kept beside the take (with the digest its save goes over):
  // the Record dialog's "Put my edits on it" saves that, never an older draft.
  useEffect(()=>{const p=project;if(!dirty||!p)return;const draftId=serverSaveOwed.current.draftOf(p.id);if(draftId===undefined)return;
    const write=()=>{const now=currentRef.current;if(now?.id!==p.id||!serverSaveOwed.current.has(p.id))return;const over=projectDigest.current;
      void manual.records()?.update(draftId,r=>r.saveOwed?{...r,owedEdit:now,...(over?{owedDigest:over}:{})}:r).catch(()=>undefined);};
    // The page going (a reload, a closed window) writes it at once rather than losing the last 600 ms.
    const timer=setTimeout(write,600),leave=()=>{clearTimeout(timer);write();};window.addEventListener('pagehide',leave);
    return()=>{clearTimeout(timer);window.removeEventListener('pagehide',leave);};},[dirty,serialized]);// eslint-disable-line react-hooks/exhaustive-deps
  useEffect(()=>{if(!dirty)return;const timer=setTimeout(()=>{try{localStorage.setItem(draftKey,serializeRecoveryDraft(project!,projectDigest.current,savedRef.current));}catch{say('The browser could not keep a recovery copy. Save the video to keep these edits.',true);}},600);return()=>clearTimeout(timer);},[dirty,serialized,say]);
  useEffect(()=>{const before=(e:BeforeUnloadEvent)=>{if(dirty||profileDirty||recordingLock.current){e.preventDefault();e.returnValue='';}};window.addEventListener('beforeunload',before);return()=>window.removeEventListener('beforeunload',before);},[dirty,profileDirty]);
  useEffect(()=>{const node=stage.current;if(!node)return;const observer=new ResizeObserver(entries=>{const box=entries[0]?.contentRect;if(box&&box.width>0&&box.height>0)setPreviewBox({width:Math.max(100,box.width),height:Math.max(100,box.height)});});observer.observe(node);return()=>observer.disconnect();},[!!project]);
  useEffect(()=>{const ref=player.current;if(!ref)return;const onFrame=(e:{detail:{frame:number}})=>{presenter.noteFrame(e.detail.frame);playbackSession.current=progressPlayback(playbackSession.current,e.detail.frame);liveFrame.set(e.detail.frame);perfFrame(e.detail.frame);
    // While playing, the editor catches up ~5 times a second; the playhead and timecode follow every frame (live-frame.ts).
    const now=performance.now();if(!perf.throttle||!ref.isPlaying()||now-lastFrameCommit.current>=200){lastFrameCommit.current=now;setFrame(e.detail.frame);}}, onPlay=()=>{perfPlaying(true);setPlaying(true);},onPause=()=>{perfPlaying(false);setPlaying(false);const f=ref.getCurrentFrame();liveFrame.set(f);setFrame(f);};ref.addEventListener('frameupdate',onFrame);ref.addEventListener('play',onPlay);ref.addEventListener('pause',onPause);ref.addEventListener('ended',onPause);ref.addEventListener('ended',presenter.onEnded);ref.addEventListener('waiting',presenter.onWaiting);ref.addEventListener('waiting',perfWaiting);return()=>{ref.removeEventListener('frameupdate',onFrame);ref.removeEventListener('play',onPlay);ref.removeEventListener('pause',onPause);ref.removeEventListener('ended',onPause);ref.removeEventListener('ended',presenter.onEnded);ref.removeEventListener('waiting',presenter.onWaiting);ref.removeEventListener('waiting',perfWaiting);};},[!!project,presenter.noteFrame,presenter.onEnded,presenter.onWaiting]);
  useEffect(()=>{if(frame>=duration)seek(duration-1,false); if(project)setSelectedIds(ids=>{const next=ids.filter(v=>project.clips.some(c=>c.id===v));return next.length===ids.length?ids:next;});},[duration,project,frame,seek]);
  const save=useCallback(async()=>{
    // A take not yet filed is kept on this computer (with what maps it to the Studio's copies), never sent: nothing the
    // computer says about its media is stored on the Studio.
    {const p=currentRef.current;if(p&&provisionalOpen.current===p.id){const signature=JSON.stringify(p),records=manual.records();
      // Kept beside the take through the app; a write that fails says so ("Not saved"), and the edit stays in the editor.
      try{if(!records)throw new Error('the app is not answering');const kept=await records.update(p.id,r=>({...r,draft:p}));if(!kept)throw new Error('the edit kept beside the recording could not be read: it is listed under Record');}
      catch(error){if(currentRef.current?.id===p.id){failedSaveSignature.current=signature;setSaveError(notSavedHere(error));}return false;}
      if(currentRef.current?.id===p.id){savedRef.current=signature;setSaved(signature);failedSaveSignature.current='';setSaveError(null);}try{localStorage.removeItem(draftKey);}catch{}return true;}}
    if(saveInFlight.current)return saveInFlight.current;
    const p=currentRef.current;
    if(!p||busyRef.current||gestureHistory.current||activeGroup.current!==null||recordingLock.current)return false;
    const signature=JSON.stringify(p);
    const task=(async()=>{
      setSavingProject(true);setSaveError(null);
      try{
        let digest=projectDigest.current;
        if(digest===undefined){
          const remote=await request<{project:EditorProject;projectDigest:string}>(`/api/account/studio/projects/${encodeURIComponent(p.id)}`);
          if(JSON.stringify(remote.project)!==savedRef.current)throw new Error('This video changed somewhere else since you opened it. Your edits are kept here; open it again before saving.');
          digest=remote.projectDigest;
        }
        const result=await saveProject<{project:EditorProject;projectDigest:string}>(p.id,p,digest).catch(async error=>{
          // The Mac's words reached the video meanwhile (all that changed): folded into the edit, and saved once more.
          const folded=lateWords.current.has(p.id)&&saveRefusal(error)==='conflict'?await request<{project:EditorProject;projectDigest:string}>(`/api/account/studio/projects/${encodeURIComponent(p.id)}`).then(remote=>foldLateWordsRef.current(p.id,remote),()=>null):null;
          if(!folded)throw error;
          return saveProject<{project:EditorProject;projectDigest:string}>(p.id,folded.add(p),folded.digest);});
        if(currentRef.current?.id!==p.id)return false;
        projectDigest.current=result.projectDigest;
        savedRef.current=JSON.stringify(result.project);setSaved(savedRef.current);
        failedSaveSignature.current='';setSaveError(null);
        // A filed take's edit is now on the Studio: its record and files may go (once the Studio holds every byte).
        void serverSaveOwed.current.saved(p.id,manual.records());
        setProjects(list=>[...list.filter(v=>v.id!==p.id),{id:p.id,title:p.title}]);
        try{const current=currentRef.current;if(current&&JSON.stringify(current)!==savedRef.current)localStorage.setItem(draftKey,serializeRecoveryDraft(current,projectDigest.current,savedRef.current));else localStorage.removeItem(draftKey);}catch{}
        return true;
      }catch(error){
        if(currentRef.current?.id===p.id){failedSaveSignature.current=signature;setSaveError(errorText(error));try{localStorage.setItem(draftKey,serializeRecoveryDraft(currentRef.current,projectDigest.current,savedRef.current));}catch{}}
        return false;
      }finally{setSavingProject(false);saveInFlight.current=null;}
    })();
    saveInFlight.current=task;return task;
  },[]);
  useEffect(()=>{if(!dirty||!project||busy||saveError&&failedSaveSignature.current===serialized)return;let timer:ReturnType<typeof setTimeout>;let alive=true;
    const run=()=>{if(!alive)return;if(gestureHistory.current||activeGroup.current!==null||busyRef.current||recordingLock.current){timer=setTimeout(run,350);return;}void save();};
    timer=setTimeout(run,750);return()=>{alive=false;clearTimeout(timer);};
  },[dirty,serialized,project?.id,busy,saved,save,saveError]);
  const saveAll=useCallback(async()=>{
    if(profileEditor.current?.dirty()&&!await profileEditor.current.save())return false;
    for(let attempt=0;attempt<5;attempt++){
      if(currentRef.current&&JSON.stringify(currentRef.current)!==savedRef.current&&!await save())return false;
      if(!profileEditor.current?.dirty()&&(!currentRef.current||JSON.stringify(currentRef.current)===savedRef.current))return true;
    }
    say('Edits are still arriving. Finish editing and try again.',true);return false;
  },[save,say]);
  const startPresenterRecording=async()=>{if(recordingLock.current||busyRef.current)return;if(!await saveAll())return;if(recordingLock.current||busyRef.current)return;presenter.begin();};
  const useRetainedPresenter=(asset:EditorAsset)=>{const current=currentRef.current;if(!current||current.presenterTrack||recordingLock.current)return;attachPresenter(asset,current.id,JSON.stringify(current));};
  /** Blade at the playhead (⌘B): the selected clips under it, else the clip under it. With `all` (⇧⌘B), every clip, sound and layer under it. */
  const split=useCallback((all=false)=>{const p=currentRef.current;if(!p)return;const at=frame;
    try{if(all){let n=0;const cutIds=()=>`cut${Date.now().toString(36)}${++n}`,result=bladeAll(p,at,cutIds);if(!result.cuts){say('Nothing plays here to cut.');return;}change(v=>v===p?result.project:v);say(`Cut ${result.cuts} item${result.cuts===1?'':'s'} at ${secondsLabel(at/p.output.fps)} · ⌘Z to undo`);return;}
      const under=scheduleProject(p).filter(s=>selectedIds.includes(s.clip.id)&&at>s.startFrame&&at<s.startFrame+s.durationFrames).map(s=>s.clip.id);
      const result=bladeClips(p,at,under.length?under:undefined);
      if(!result.created.length){say('Move to a place inside a clip to cut it.');return;}change(v=>v===p?result.project:v);}
    catch(error){say(errorText(error),true);}},[selectedIds,frame,change,say]);
  const editTyping=(action:'apply'|'all'|'reset'|'remove',target:string,rate:number)=>{
    const current=currentRef.current;if(!current)return;
    try{
      const next=action==='apply'?applyTypingSpeed(current,target,rate):action==='all'?applyAllTypingSpeeds(current,rate):action==='reset'?resetTypingSpeed(current,target):dismissTypingSuggestion(current,target);
      if(next===current)return;
      change(project=>project===current?next:project);
      if(action==='apply'){
        const created=next.clips.find(item=>item.playbackRate>1&&!current.clips.some(previous=>previous.id===item.id));
        if(created)setSelectedIds([created.id]);
      }
    }catch(error){say(errorText(error),true);}
  };
  const remove=useCallback(()=>{const p=currentRef.current;if(!p||!selectedIds.length)return;if(selectedIds.length>=p.clips.length){say('A video keeps at least one clip.',true);return;}const ids=selectedIds;change(v=>rippleDelete(v,ids));setSelectedIds([]);},[selectedIds,change,say]);
  /** Punch-in: record a new take over the selected words, or insert one at the playhead. The Record dialog opens set up for
      it (the screen share in a browser needs the person's own click); the take lands in this edit as one undoable step. */
  const [punch,setPunch]=useState<PunchTarget|null>(null);
  const beginPunch=useCallback(async()=>{const p=currentRef.current;if(!p||recordingLock.current||manual.active||manual.working)return;const fps=p.output.fps,rows=transcriptWords(p),schedule=scheduleProject(p);
    let from=frame,to=frame;
    const words=rows.filter(row=>wordSelection.ids.includes(row.id));
    if(words.length){const ranges=wordCutRanges(rows,words,fps);from=Math.min(...ranges.map(r=>r.startFrame));to=Math.max(...ranges.map(r=>r.endFrame));}
    // Only highlighted words mark a stretch to replace; otherwise the take goes in at the playhead (a selected clip is not a punch range).
    void schedule;
    const time=(f:number)=>secondsLabel(f/fps);
    const target:PunchTarget={projectId:p.id,fromFrame:from,toFrame:to,...(p.slideDeck?{deckId:p.slideDeck.id}:{}),label:to>from?`This take replaces ${time(from)} to ${time(to)}. Everything else stays as it is.`:`This take goes in at ${time(from)}. Everything else stays as it is.`};
    pause();
    setPunch(target);setDialog('record');void manual.refreshSessions();
  },[frame,wordSelection.ids,selectedIds,manual,pause]);
  const removeSelectionRef=useRef<()=>void>(()=>{});
  /** Delete with a zoom selected removes only that zoom — never the clip it sits on. */
  const removeSelectedZoom=useCallback(()=>{const zoomId=selectedZoom;if(!zoomId)return;change(p=>({...p,clips:p.clips.map(clip=>clip.zooms.some(z=>z.id===zoomId)?{...clip,zooms:clip.zooms.filter(z=>z.id!==zoomId)}:clip)}));setSelectedZoom(null);},[selectedZoom,change]);
  /** One click: cut filler sounds, filler "like", "you know" asides and stutters from picture, voice, camera and slides together. */
  const cleanUp=useCallback(()=>{const p=currentRef.current;if(!p||busyRef.current||activeGroup.current!==null)return;
    const found=cleanupWords(transcriptWords(p));if(!found.length){say('No filler words or repeats found');return;}
    const ranges=wordCutRanges(transcriptWords(p),found,p.output.fps);
    try{deleteTimelineRanges(p,ranges);change(latest=>latest.id===p.id?deleteTimelineRanges(latest,ranges):latest);clearWordSelection();
      say(`Removed ${found.length} filler word${found.length===1?'':'s'} and repeat${found.length===1?'':'s'} · ⌘Z to undo`,false,{undo:true});}catch(error){say(errorText(error),true);}},[change,clearWordSelection,say]);
  /** The button last pressed with the pointer: it has the focus, but Space still plays. */
  const pressed=useRef<Element|null>(null);
  useEffect(()=>{const down=(e:PointerEvent)=>{pressed.current=e.target instanceof Element?e.target.closest('button,[role=button],[role=tab],[role=option],a[href]'):null;},tab=(e:KeyboardEvent)=>{if(e.key==='Tab')pressed.current=null;};document.addEventListener('pointerdown',down,true);document.addEventListener('keydown',tab,true);return()=>{document.removeEventListener('pointerdown',down,true);document.removeEventListener('keydown',tab,true);};},[]);
  /** The Overview's keys: the player's, and the picked clip's (split, delete), as on the Timeline. True: the key was used. */
  const overviewKeys=(e:KeyboardEvent,target:HTMLElement,command:boolean)=>{if(dialog||gestureHistory.current||target.isContentEditable||target.closest('input,select,textarea,[role=combobox],[role=dialog],[role=menu],[role=listbox],[contenteditable=true]'))return false;
    if(command&&e.key.toLowerCase()==='b'&&!e.shiftKey&&!e.altKey){e.preventDefault();split(false);return true;}
    if(command||e.altKey)return false;
    if(e.key===' '||e.code==='Space'){e.preventDefault();if(spacePlaybackAllowed(e,false))playPause();return true;}
    if(e.key==='Enter'&&!e.shiftKey){e.preventDefault();player.current?.pause();playbackSession.current={...playbackSession.current,frame:0,startFrame:0};seek(0);return true;}
    if(e.key==='ArrowLeft'||e.key==='ArrowRight'){e.preventDefault();seek(frame+(e.key==='ArrowRight'?1:-1)*(e.shiftKey?10:1));return true;}
    if((e.key==='Backspace'||e.key==='Delete')&&selectedIds.length){e.preventDefault();remove();setClipTool(null);return true;}
    if(e.key==='Escape'&&selectedIds.length){e.preventDefault();setSelectedIds([]);setClipTool(null);return true;}
    return false;};
  /** Whether a key pressed now is the edit page's to act on: the same rule this page's own keys follow below. */
  const editPageOwnsKey=useCallback((e:KeyboardEvent)=>{const target=e.target instanceof HTMLElement?e.target:document.body,command=e.metaKey||e.ctrlKey;
    return !recordingLock.current&&!chooserOpen&&pageRef.current==='edit'&&!showAppSettings&&!gestureHistory.current&&!dialog&&!motionControlOwnsKey(target,e.key,command)&&!target.closest('.project-sidebar,.asset-browser')&&!target.isContentEditable&&!target.closest('input,select,[role=combobox],textarea,[role=dialog],[contenteditable=true],[contenteditable=plaintext-only]');},[chooserOpen,showAppSettings,dialog]);
  useEffect(()=>{const handle=(e:KeyboardEvent)=>{if(e.defaultPrevented||e.isComposing)return;const target=e.target instanceof HTMLElement?e.target:document.body; const command=e.metaKey||e.ctrlKey;
    // Space on a button reached with the keyboard presses it; on one just clicked it plays, as anywhere else.
    const held=target.closest('button,[role=button],[role=tab],[role=option],a[href]'),own=!!held&&held!==pressed.current;
    if((e.key===' '||e.key==='Enter')&&own&&!command&&!recordingLock.current)return;
    if(recordingLock.current){if(command&&['s','z'].includes(e.key.toLowerCase())||['Space','ArrowLeft','ArrowRight','Backspace','Delete'].includes(e.code))e.preventDefault();return;}if(command&&e.key.toLowerCase()==='s'){e.preventDefault();if(!dialog)void saveAll();return;}if(chooserOpen)return;if(e.key==='Escape'&&closeForKeys.current&&!command&&!dialog&&!showAppSettings&&!gestureHistory.current&&!target.closest('[role=dialog],[role=menu],[role=listbox]')){e.preventDefault();closeForKeys.current();return;}if(pageRef.current==='overview'&&!showAppSettings&&overviewKeys(e,target,command))return;if(pageRef.current!=='edit'&&!showAppSettings){if(command&&e.key.toLowerCase()==='z'&&!dialog&&!target.isContentEditable&&!target.closest('input,select,[role=combobox],textarea,[role=dialog]')){e.preventDefault();if(e.shiftKey)redo();else undo();}return;}if(showAppSettings||gestureHistory.current||dialog||motionControlOwnsKey(target,e.key,command)||target.closest('.project-sidebar')||target.closest('.asset-browser')||target.isContentEditable||target.closest('input,select,[role=combobox],textarea,[role=dialog],[contenteditable=true],[contenteditable=plaintext-only]'))return;if(command&&['ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(e.key)){e.preventDefault();window.dispatchEvent(new CustomEvent('ni-studio-timeline-zoom',{detail:{axis:e.key==='ArrowLeft'||e.key==='ArrowRight'?'time':'lanes',direction:e.key==='ArrowRight'||e.key==='ArrowUp'?1:-1}}));}else if(command&&e.key.toLowerCase()==='z'){e.preventDefault();if(e.shiftKey)redo();else undo();}else if(e.key==='Enter'&&!e.shiftKey&&!e.altKey&&!target.closest('button,[role=button],a,input,textarea,select')){e.preventDefault();player.current?.pause();playbackSession.current={...playbackSession.current,frame:0,startFrame:0};seek(0);}else if(!command&&!e.altKey&&e.shiftKey&&(e.key==='a'||e.key==='A')){e.preventDefault();setAutomationView(v=>!v);}else if(e.code==='Space'||e.key===' '){const blocked=!!target.closest('input,textarea,select,[role=combobox],[contenteditable=true],[contenteditable=plaintext-only],[role=dialog]');const toggle=spacePlaybackAllowed(e,blocked);if(!blocked&&!e.metaKey&&!e.ctrlKey&&!e.altKey){e.preventDefault();if(toggle)playPause();}}else if(e.key==='ArrowLeft'||e.key==='ArrowRight'){e.preventDefault();seek(frame+(e.key==='ArrowRight'?1:-1)*(e.shiftKey?10:1));}else if(e.key==='Backspace'||e.key==='Delete'){e.preventDefault();removeSelectionRef.current();}};studioKeys.addEventListener('keydown',handle);return()=>studioKeys.removeEventListener('keydown',handle);},[dialog,frame,redo,undo,saveAll,playPause,seek,remove,wordSelection.ids,deleteWords,showAppSettings,selectedZoom,removeSelectedZoom,chooserOpen,selectedIds,split]);// eslint-disable-line react-hooks/exhaustive-deps
  // ⌘O shows the projects (and hides them again when a project is open).
  useEffect(()=>{const key=(e:KeyboardEvent)=>{if(!(e.metaKey||e.ctrlKey)||e.key.toLowerCase()!=='o'||e.shiftKey||e.altKey)return;e.preventDefault();if(dialog||showAppSettings||recordingLock.current)return;setChooserOpen(open=>currentRef.current?!open:true);};studioKeys.addEventListener('keydown',key);return()=>studioKeys.removeEventListener('keydown',key);},[dialog,showAppSettings]);
  const append=useCallback((asset:EditorAsset)=>{const clipId=id();change(p=>({...p,assets:p.assets.some(a=>a.id===asset.id)?p.assets:[...p.assets,asset],clips:[...p.clips,{id:clipId,assetId:asset.id,trimStartSourceFrame:0,trimEndSourceFrame:asset.sourceFrames!,audio:{muted:false,gain:1},holdEndFrames:0,playbackRate:1,dismissedActionIndices:[],zooms:[],motion:neutralMotion()}]}));setSelectedIds([clipId]);setSelectedZoom(null);setSelectedMotionLayerId('primary');setSelectedMotionTrackId(null);setTab('clip');return clipId;},[change]);
  const beginImport=(kind:'video'|'image'|'audio')=>{if(busy||recordingLock.current)return;importKind.current=kind;if(fileInput.current){fileInput.current.accept=kind==='video'?'video/*':kind==='image'?'image/png,image/jpeg,image/webp':'audio/*';fileInput.current.click();}};
  /** Put a freshly imported asset into the film: video as a clip, sound as a track, a still as the background. */
  const placeImported=(asset:EditorAsset,original:EditorProject)=>{let clipIds:string[]=[],segmentIds:string[]=[];
    if(asset.kind==='video')clipIds=[append(asset)];else {const trackId=id(),segmentId=id();if(asset.kind==='audio')segmentIds=[segmentId];change(p=>p.id!==original.id?p:({...p,assets:p.assets.some(a=>a.id===asset.id)?p.assets:[...p.assets,asset],...(asset.kind==='image'?{presentation:{...p.presentation,background:{...p.presentation.background,kind:'image' as const,assetId:asset.id}}}:{audioTracks:[...p.audioTracks,{id:trackId,name:asset.name,role:'voiceover' as const,gain:1,muted:false,segments:[{id:segmentId,assetId:asset.id,startFrame:0,trimStartSeconds:0,trimEndSeconds:asset.durationSeconds!}]}]})}));}
    if(asset.kind!=='image'){setImportedSource({assetId:asset.id,token:id()});setTab('transcript');if(asset.hasAudio){const imported={...original,assets:original.assets.some(a=>a.id===asset.id)?original.assets:[...original.assets,asset]};transcription.start(asset,transcriptionTarget(imported,asset.id,clipIds,segmentIds));say(`${asset.name} added. Reading its words now.`);}else say(`${asset.name} added. It has no sound, so there are no words to read.`);}else say(`${asset.name} added`);
  };
  const importMediaFile=async(file:File,expected:ImportKind,fromDrop=false)=>{if(recordingLock.current){say('Stop recording yourself first, then add it.',true);return;}const original=currentRef.current;if(!original||busyRef.current||fileImportLock.current)return;fileImportLock.current=true;setBusy(`Adding ${file.name}`);try{const {asset}=await importFile<{asset:EditorAsset}>(file);if(asset.kind!==expected)throw new Error(`Choose a ${expected} file.`);if(currentRef.current?.id!==original.id)return;placeImported(asset,original);
  }catch(error){say(errorText(error),true);}finally{fileImportLock.current=false;setBusy(null);}};
  /** Add a file from the Browser: the server imports it from its folder (no upload), then it lands like any import. */
  const importFromBrowser=async(item:BrowserItem)=>{if(recordingLock.current){say('Stop recording yourself first, then add it.',true);return;}const original=currentRef.current;if(!original||busyRef.current||fileImportLock.current)return;fileImportLock.current=true;setBusy(`Adding ${item.name}`);try{const {asset}=await browserImport(item);if(currentRef.current?.id!==original.id)return;placeImported(asset,original);
  }catch(error){say(errorText(error),true);}finally{fileImportLock.current=false;setBusy(null);}};

  const onImport=async(e:React.ChangeEvent<HTMLInputElement>)=>{const file=e.target.files?.[0];e.target.value='';if(file)await importMediaFile(file,importKind.current);};
  const resetFileDrag=()=>{fileDragDepth.current=0;setFileDrag(false);};
  useEffect(()=>{const reset=()=>{fileDragDepth.current=0;setFileDrag(false);};const escape=(e:KeyboardEvent)=>{if(e.key==='Escape')reset();};window.addEventListener('blur',reset);window.addEventListener('dragend',reset);studioKeys.addEventListener('keydown',escape);return()=>{window.removeEventListener('blur',reset);window.removeEventListener('dragend',reset);studioKeys.removeEventListener('keydown',escape);};},[]);
  const externalDrag=(e:React.DragEvent)=>fileTransfer(Array.from(e.dataTransfer.types))||e.dataTransfer.types.includes(BROWSER_DRAG);
  const onFileDrop=(e:React.DragEvent)=>{if(!externalDrag(e))return;e.preventDefault();resetFileDrag();if(showAppSettings){say('Go back to the video to add something.',true);return;}if(recordingLock.current){say('Stop recording yourself first, then add it.',true);return;}if(!currentRef.current||busyRef.current||fileImportLock.current||dialog||gestureHistory.current||false){say('Finish the current operation before dropping a file.',true);return;}const fromBrowser=e.dataTransfer.getData(BROWSER_DRAG);if(fromBrowser){if(!(e.target as HTMLElement).closest('.asset-browser'))void importFromBrowser(JSON.parse(fromBrowser) as BrowserItem);return;}const result=droppedMedia(Array.from(e.dataTransfer.files));if('error'in result){say(result.error,true);return;}void importMediaFile(result.file,result.kind,true);};

  const changeClip=(fn:(c:EditorClip)=>EditorClip)=>{if(!clip)return;change(p=>{const current=p.clips.find(c=>c.id===clip.id)!;const next=fn(current);if(next.trimStartSourceFrame!==current.trimStartSourceFrame||next.trimEndSourceFrame!==current.trimEndSourceFrame)return rippleTrim(p,current.id,next.trimStartSourceFrame,next.trimEndSourceFrame);return {...p,clips:p.clips.map(c=>c.id===clip.id?next:c)};});};
  const changeZoom=(fn:(z:EditorZoom)=>EditorZoom)=>{if(!zoom)return;changeClip(c=>{const current=c.zooms.find(z=>z.id===zoom.id)!;const next=fn(current);if(c.zooms.some(z=>z.id!==next.id&&next.startClipFrame<z.endClipFrame&&next.endClipFrame>z.startClipFrame)){say('Zoom segments cannot overlap. Adjust the start or end to leave room.',true);return c;}return {...c,zooms:c.zooms.map(z=>z.id===zoom.id?{...next,transitionFrames:Math.min(next.transitionFrames,Math.floor((next.endClipFrame-next.startClipFrame)/2))}:z)};});};
  const [automationView,setAutomationView]=useState(false);
  /** A timeline layer (text, callout, spotlight) whose settings fill the inspector. */
  const [selectedLayerId,setSelectedLayerId]=useState<string|null>(null);
  /** A clip selection set together with picked items (marquee, ⌘A): the effects below leave those items alone. */
  const pairedIds=useRef<string[]|null>(null);
  useEffect(()=>{if(selectedIds!==pairedIds.current)setSelectedLayerId(null);},[selectedIds,project?.id]);
  // A take or an edit by the agent can split or replace clips: forget selections of clips that no longer exist.
  useEffect(()=>{if(!project)return;const ids=new Set(project.clips.map(c=>c.id));setSelectedIds(current=>current.every(id=>ids.has(id))?current:(()=>{const kept=current.filter(id=>ids.has(id));return kept;})());},[project]);
  /** Storyboard beats selected on the Storyboard track (a run of beats, to record into or edit). */
  const [selectedBeatIds,setSelectedBeatIds]=useState<string[]>([]);
  useEffect(()=>{setSelectedBeatIds([]);},[project?.id]);
  /** A video's tabs: Overview, Scenes (`storyboard`), Cast and Timeline (`edit`). It opens on Overview, unless a link names another. */
  const [page,setPageState]=useState<FilmPage>('overview'),[pageOwner,setPageOwner]=useState<string|null>(null);
  // A Studio project's page asked for before its video has opened (a link to the project, a new Studio project):
  // taken as that video opens. The page is never remembered as the video's own (it is one level up).
  const pendingProjectPage=useRef<string|null>(null);
  useLayoutEffect(()=>{const p=currentRef.current;if(!p)return;const toProject=pendingProjectPage.current===p.id;pendingProjectPage.current=null;
    setPageOwner(p.id);setPageState(toProject?'project':openPage&&p.id===openVideoId?openPage:'overview');setPanel(null);setClipTool(null);setPickedCast(null);setSeveralScenes(false);},[project?.id]);
  // The page was asked for another video while the Studio is open (the agent shows the one it just made).
  const askedVideo=useRef<string|null>(openVideoId), seenAsk=useRef(openAsk);
  useEffect(()=>{if(seenAsk.current!==openAsk){seenAsk.current=openAsk;askedVideo.current=null;}if(!openVideoId)return;if(askedVideo.current===openVideoId){if(openPage&&currentRef.current?.id===openVideoId&&pageRef.current!==openPage)setPageState(openPage);return;}askedVideo.current=openVideoId;if(currentRef.current?.id!==openVideoId)navigate(()=>{void openProject(openVideoId);});else if(openPage||pageRef.current==='project')setPageState(openPage??'overview');},[openVideoId,openPage,openAsk]);
  pageRef.current=page;
  const onPlaceRef=useRef(onPlace);onPlaceRef.current=onPlace;
  // The open video's Studio project (a lone video's is the server's `single-` wrapper): the header's breadcrumb, and
  // whether the video has a project page at all. Read again as another video opens, as the Studio's home closes (videos
  // move there) and when the project page says it changed.
  const [videoCampaign,setVideoCampaign]=useState<{videoId:string;id:string;title:string;single:boolean;campaign:CampaignSummary}|null>(null),[campaignTick,setCampaignTick]=useState(0);
  const projectId=project?.id??null,filed=!!projectId&&provisionalId!==projectId;
  useEffect(()=>{if(!projectId||!filed){setVideoCampaign(null);return;}let alive=true;
    void request<{campaign:CampaignSummary}>(`/api/account/studio/campaigns/for/${encodeURIComponent(projectId)}`).then(({campaign})=>{if(alive&&campaign)setVideoCampaign({videoId:projectId,id:campaign.id,title:campaign.title,single:!!campaign.single,campaign});},()=>{if(alive)setVideoCampaign(v=>v?.videoId===projectId?v:null);});
    return()=>{alive=false;};},[projectId,filed,campaignTick,chooserOpen]);
  const campaignHere=videoCampaign&&videoCampaign.videoId===projectId?videoCampaign:null;
  const studioProject=campaignHere&&!campaignHere.single?{id:campaignHere.id,title:campaignHere.title}:null;
  // A lone video has no Studio project's page: one remembered or asked for opens the video's own first page instead.
  useEffect(()=>{const p=currentRef.current;if(page==='project'&&campaignHere?.single&&p)setPage('overview');},[page,campaignHere?.single]);// eslint-disable-line react-hooks/exhaustive-deps
  // Reported once the page is settled: the project's page only when its project is known (the card's place is then the
  // Studio project itself, studio-card.tsx), never the moment before a lone video leaves it.
  useEffect(()=>{if(!project||pageOwner!==project.id)return;
    const held=placeHold.current;if(held){if(!(page==='project'&&studioProject?.id===held))return;placeHold.current=null;}
    if(page==='project'&&!studioProject)return;
    onPlaceRef.current?.({videoId:project.id,title:project.title,page,studioProject});},[project?.id,project?.title,page,pageOwner,studioProject?.id,studioProject?.title,placeTick]);// eslint-disable-line react-hooks/exhaustive-deps
  // A save made after the draft was taken (autosave, the agent) means the draft can no longer resume in place.
  useEffect(()=>{setRecoveryOffer(offer=>offer&&offer.same&&offer.base&&!offer.otherProject&&project?.id===offer.draft.id&&saved!==offer.base.signature?{...offer,same:false,base:null}:offer);},[saved,project?.id]);
  const setPage=(next:FilmPage)=>{setPageState(next);if(currentRef.current&&next!=='project')releasePlace();
    // What a tab's pick had in Studio's side tab goes with the page's tab; the video's details and cost are the same on every tab.
    if(next!==pageRef.current){setPanel(v=>next!=='project'&&(v==='details'||v==='cost')?v:null);setClipTool(null);setFocusMode(false);}
    // The Overview and the Timeline show the one player, so it plays on between them.
    if(next!=='edit'&&next!=='overview')pause();};
  pageForKeys.current=setPage;
  /** The Overview's clip card: what is open under its buttons, the text it added and the zoom its ring moves. */
  const [clipTool,setClipTool]=useState<ClipTool|null>(null),[clipText,setClipText]=useState<string|null>(null);
  /** Scenes: how they show, picking a run without ⇧, the plan's dialogs. Cast: who is open, adding someone. */
  const [projectTab,setProjectTab]=useState<ProjectTab>('videos');
  const [scenesView,setScenesView]=useState<ScenesView>('board'),[severalScenes,setSeveralScenes]=useState(false),[scenesDialog,setScenesDialog]=useState<ScenesDialog>(null),[pickedCast,setPickedCast]=useState<string|null>(null),[addingCast,setAddingCast]=useState(false);
  const selectedLayer=selectedLayerId?project?.layers?.find(layer=>layer.id===selectedLayerId)??null:null;
  /** Audio segments and layers picked on the timeline (click, Shift/⌘-click, marquee, ⌘A). One layer alone opens the layer inspector. */
  const [selectedItems,setSelectedItems]=useState<TimelineItem[]>([]);
  useEffect(()=>{if(selectedIds!==pairedIds.current)setSelectedItems([]);},[selectedIds,project?.id]);
  useEffect(()=>{if(project)setSelectedItems(current=>{const live=liveItems(project,current);return live.length===current.length?current:live;});},[project]);
  const selectItems=useCallback((items:TimelineItem[])=>{setSelectedItems(items);const only=items.length===1?items[0]:undefined;setSelectedLayerId(only?.kind==='layer'?only.id:null);
    if(items.length){const none:string[]=[];pairedIds.current=none;setSelectedIds(none);setSelectedBeatIds([]);clearWordSelection();setSelectedZoom(null);setSelectedMotionLayerId('primary');setSelectedMotionTrackId(null);setFocusMode(false);setShowAppSettings(false);if(only?.kind==='audio')setTab('audio');if(pageRef.current==='edit')setPanel('settings');}},[clearWordSelection]);
  /** Clips and items picked together (a marquee across the clip lane, ⌘A): one selection Delete removes in one step. */
  const selectMixed=useCallback((clipIds:string[],items:TimelineItem[])=>{selectItems(items);const ids=[...clipIds];pairedIds.current=ids;setSelectedIds(ids);if(ids.length){clearWordSelection();setSelectedZoom(null);setSelectedMotionLayerId('primary');setSelectedMotionTrackId(null);if(!items.length)setTab('clip');if(pageRef.current==='edit')setPanel('settings');}},[selectItems,clearWordSelection]);
  /** Delete / Backspace and the trash button remove whatever is selected, most specific first: words, picked audio segments and layers, a layer, beats, a zoom, a motion layer, then clips. */
  const removeSelection=()=>{if(wordSelection.ids.length){deleteWords();return;}
    if(selectedItems.length){const items=selectedItems,ids=selectedIds;change(p=>deleteSelection(p,ids,items));selectItems([]);if(ids.length)setSelectedIds([]);return;}
    if(selectedLayer){const layerId=selectedLayer.id;change(p=>({...p,layers:(p.layers??[]).filter(layer=>layer.id!==layerId)}));setSelectedLayerId(null);return;}
    if(selectedBeatIds.length){const ids=selectedBeatIds;change(p=>applyOps(p,ids.map(id=>({op:'remove_beat',args:{id}}))).project);setSelectedBeatIds([]);return;}
    if(selectedZoom){removeSelectedZoom();return;}
    const motionClip=selectedIds.length===1?project?.clips.find(c=>c.id===selectedIds[0]):undefined,layerId=selectedMotionLayerId;
    if(motionClip&&layerId!=='primary'&&motionClip.motion.layers.some(layer=>layer.id===layerId)){change(p=>({...p,clips:p.clips.map(c=>c.id===motionClip.id?{...c,motion:{...c.motion,layers:c.motion.layers.filter(layer=>layer.id!==layerId),tracks:c.motion.tracks.filter(track=>track.target!==layerId)}}:c)}));setSelectedMotionLayerId('primary');setSelectedMotionTrackId(null);return;}
    remove();};
  removeSelectionRef.current=removeSelection;
  /** Add zoom: a smooth zoom in and out at the playhead on the timeline-wide Zoom lane (whatever is in front zooms). */
  /** Open the inspector on a tab because the person asked (a layer just added, a layout to finish): `undefined` keeps its tab. */
  const showInspector=(next?:InspectorTab)=>{if(next)setTab(next);setPanel('settings');};
  /** The ⋯ menu's Cursor: the edit page, nothing picked that would fill the inspector instead, and the inspector open on the cursor's settings. */
  const showCursor=()=>{if(page!=='edit')setPage('edit');selectItems([]);setSelectedBeatIds([]);setFocusMode(false);showInspector('cursor');};
  const addZoom=()=>{if(!project)return;change(p=>addZoomBump(p,frame,projectDuration(p)));setAutomationView(true);say(hasShots(project)?'There’s a zoom here now. Change it on the Zoom curve, on the picture’s row':'There’s a zoom here now. Undo takes it out. To set one by hand, pick the clip and press Zoom in');};
  const reorder=(source:string,target:string)=>{if(source===target)return;change(p=>{const from=p.clips.findIndex(c=>c.id===source),to=p.clips.findIndex(c=>c.id===target);if(from<0||to<0)return p;return moveClips(p,[source],to);});};
  const openProject=async(projectId:string)=>{const token=++projectOpenSeq.current,navToken=navigationSeq.current;pause();setBusy('Opening video');try{const data=await request<{project:EditorProject;projectDigest:string}>(`/api/account/studio/projects/${encodeURIComponent(projectId)}`);if(token!==projectOpenSeq.current||navToken!==navigationSeq.current)return false;load(data.project,data.projectDigest);setBusy(null);localStorage.removeItem(draftKey);setDialog(null);setPendingProject(null);return true;}catch(e){if(token===projectOpenSeq.current&&navToken===navigationSeq.current)say(errorText(e),true);return false;}finally{if(token===projectOpenSeq.current&&navToken===navigationSeq.current)setBusy(null);}};
  const openRecordingProject=(next:EditorProject)=>{load(next,null);setSaved('');setTab('transcript');setImportedSource({assetId:next.assets[0]!.id,token:id()});setPendingRecording(null);setPendingProject(null);setDialog(null);const asset=next.assets[0]!;if(!transcription.retarget(asset,next)&&!next.transcripts.some(t=>t.assetId===asset.id)&&asset.hasAudio)transcription.start(asset,transcriptionTarget(next,asset.id));};
  /** Open a take before it is filed: its edit as last kept here, its files played from this computer. */
  const openDraft=async(record:ProvisionalRecord)=>{
    if(manual.openElsewhere.includes(record.projectId)){say('This recording is open in another window. Close it there to open it here.',true);return;}
    // Its files play from this computer, at addresses made from this run's key (never kept).
    const key=await manual.takeKey();if(!key){say('The recording could not be opened from this computer. It opens here once it has been uploaded.',true);return;}
    const hrefs=hrefsFor(record.assets,record.sessionId,key);draftHrefs.current.set(record.projectId,hrefs);for(const [file,href] of Object.entries(hrefs))setLocalAsset(file,href);
    provisionalOpen.current=record.projectId;setProvisionalId(record.projectId);load(record.draft,null);savedRef.current=JSON.stringify(record.draft);setSaved(savedRef.current);setShowAppSettings(false);
    // The words come after Stop: the Words tab once there are some.
    if(record.draft.transcripts.length)setTab('transcript');
    setDialog(null);setPendingProject(null);setManualFollowUp(null);setProjects(items=>[...items.filter(item=>item.id!==record.projectId),{id:record.projectId,title:record.draft.title}]);};
  /**
   * The Studio filed a take opened before it was filed: carry on from its copies. In the open editor (once no gesture,
   * save or operation is under way) every step of the history is rewritten onto the Studio's assets, so undo never brings
   * a provisional one back; not edited, the Studio's own edit is taken as it is; edited, the edit is saved over it with its
   * digest, once (a video changed elsewhere meanwhile refuses that save: the edit stays here, offered back). Not open,
   * the same is done from the edit kept on this computer. A kept file keeps playing from the computer.
   */
  const adoptFiledTake=async(projectId:string):Promise<boolean>=>{
    const records=manual.records(),store=manual.drafts;if(!records||!store)return false;
    const record=await store.get(projectId).catch(()=>null);if(!record||record.state==='adopted'&&!record.saveOwed)return true;
    const stillOpen=()=>currentRef.current?.id===projectId&&provisionalOpen.current===projectId;
    // Not open: carried on from the edit kept on this computer (adoptKept waits for the words itself).
    if(!stillOpen()){
      const result=await adoptKept({store,records,read:id=>withRetries(()=>request<{project:EditorProject;projectDigest:string}>(`/api/account/studio/projects/${encodeURIComponent(id)}`),ms=>new Promise(resolve=>setTimeout(resolve,ms))),save:(id,p,digest)=>saveProject(id,p,digest),release:id=>manual.releaseTake(id),waitWords:()=>manual.wordsSettled(projectId,60_000)},projectId);
      if(result.outcome==='conflict'){const raw=serializeRecoveryDraft(result.recovery.project,result.recovery.digest,result.recovery.base);
        say(result.message,true,{open:()=>navigate(async()=>{if(await openProject(projectId)&&currentRef.current)offerRecovery(parseRecoveryDraft(raw),currentRef.current,projectDigest.current??'');})});return true;}
      if(result.outcome==='network'||result.outcome==='failed'||result.outcome==='unreadable'){say(result.message,true,{retry:()=>void retryAdopt(projectId)});return false;}
      if(result.outcome==='taken'||result.outcome==='saved'){if(result.wordsLater)say(WORDS_LATER);if(result.settled&&!result.settled.safe&&result.settled.note)say(result.settled.note,true);}
      return true;
    }
    // The words the Mac is still reading come first (with a limit): the edit carried on has them. The header says so.
    setWaitingWords(projectId);
    try{await manual.wordsSettled(projectId,60_000);}finally{setWaitingWords(w=>w===projectId?null:w);}
    // Never in the middle of a gesture, an edit group, an operation or a save: the editor goes on as it was until idle.
    const idle=()=>!!(gestureHistory.current||activeGroup.current!==null||busyRef.current||saveInFlight.current);
    if(stillOpen())await whenIdle(idle,stillOpen,ms=>new Promise(resolve=>setTimeout(resolve,ms)));
    let server:{project:EditorProject;projectDigest:string};
    const filedAs=(await store.get(projectId).catch(()=>null))?.filedAs??projectId;
    try{server=await withRetries(()=>request<{project:EditorProject;projectDigest:string}>(`/api/account/studio/projects/${encodeURIComponent(filedAs)}`),ms=>new Promise(resolve=>setTimeout(resolve,ms)));}
    catch(error){say(`The recording is filed, but its video could not be read yet (${errorText(error)}). Your edits are kept on this computer.`,true,{retry:()=>void retryAdopt(projectId)});return false;}
    if(stillOpen())await whenIdle(idle,stillOpen,ms=>new Promise(resolve=>setTimeout(resolve,ms)));
    const editing=stillOpen();
    // The open draft as it is now goes beside the take first (its 750 ms autosave may not have run): what is kept there
    // is never older than what is carried on.
    const shownNow=editing?currentRef.current:null;
    if(shownNow)await records.update(projectId,r=>({...r,draft:shownNow})).catch(()=>undefined);
    const kept=(await store.get(projectId).catch(()=>null))??record;
    const hrefs=draftHrefs.current.get(projectId)??{};
    let adopted:ReturnType<typeof adoptFiled>;
    try{adopted=adoptFiled(kept,editing?currentRef.current!:kept.draft,server.project,hrefs);}
    catch(error){const text=`The recording is filed, but your edits could not be moved onto it (${errorText(error)}). They are kept on this computer.`;void records.update(projectId,r=>({...r,failed:text})).catch(()=>undefined);say(text,true);return true;}
    // Words the Studio has not registered yet: carried on without the transcript made here (the words follow).
    if(adopted.unregistered.length){adopted={...adopted,project:withoutTranscripts(adopted.project,adopted.unregistered)};say(WORDS_LATER);}
    if(adopted.missing.length)say(`The recording is filed without the ${adopted.missing.map(a=>((a.provenance as {role?:string}|undefined)?.role==='systemAudio'?'computer sound':(a.provenance as {role?:string}|undefined)?.role??'track')).join(' and ')}: its files stay on this computer and are sent again.`,true);
    if(editing){
      // Noted beside the take before the editor goes on (with the Studio edit it was carried on from): a later launch
      // never saves the old draft over the video. Not noted: the editor stays as it is, with Try again.
      // A save is owed only when the editor will make one: its edit differs from the Studio's (an edit whose only change
      // was a word correction dropped with its transcript has nothing to save, and nothing would ever clear the flag).
      const owed=saveOwedAfter(adopted.edited,adopted.project,server.project);
      let marked:ProvisionalRecord;
      try{marked=await markEditorAdopted(records,projectId,server.projectDigest,owed,server.project,owed?adopted.project:undefined);}
      catch(error){say(`The recording is filed, but ${errorText(error)}. Your edits are kept here.`,true,{retry:()=>void retryAdopt(projectId)});return false;}
      const swap=(p:EditorProject)=>{try{const moved=adoptFiled(kept,p,server.project,hrefs);return withoutTranscripts(moved.project,moved.unregistered);}catch{return null;}};
      // Every step moved onto the Studio's copies: undo never brings a provisional one back, and never skips a step.
      setHistory(h=>h&&h.current.id===projectId?rewriteHistory(h,swap,adopted.project):h);
      for(const [file,href] of Object.entries(adopted.local))setLocalAsset(file,href);
      // Edited: saved over the Studio's edit as first filed. Changed on the Studio since, that save is refused and the person
      // chooses which version to keep (never the Studio's changes overwritten unseen).
      const digest=carriedDigest(marked,server.projectDigest,owed);
      projectDigest.current=digest;savedRef.current=JSON.stringify(server.project);setSaved(savedRef.current);
      if(digest!==server.projectDigest)say('This video changed somewhere else after the recording was filed, so your edits are not saved over it until you choose which version to keep.',true);
      // Folded in later only over the very copy read here (a video changed since its first filing is the person's choice).
      if(adopted.unregistered.length&&digest===server.projectDigest)lateWords.current.add(adopted.project.id);
      provisionalOpen.current=null;setProvisionalId(null);draftHrefs.current.delete(projectId);
      // Edited: the editor is now ahead of the Studio's copy and saves over it (with its digest) as any edit; until that
      // save succeeds the record and the take stay. Not edited: nothing to save.
      if(owed)serverSaveOwed.current.carriedOn(adopted.project.id,projectId);
      playedLocally.current.set(adopted.project.id,{sessionId:kept.sessionId,draftId:projectId,files:[...Object.keys(adopted.local),...adopted.forget]});
      // The voice has no words yet (the Mac heard none): transcribe it now that the Studio has it.
      const voice=server.project.assets.find(asset=>asset.hasAudio&&!server.project.transcripts.some(t=>t.assetId===asset.id));
      if(voice&&!kept.heard?.length){try{if(!transcription.retarget(voice,server.project))transcription.start(voice,transcriptionTarget(server.project,voice.id));}catch{/* the Words lane offers it again */}}
      say('The recording is filed. Export is ready.');
      return true;
    }
    return true;
  };
  /** Try carrying a filed take on again (the header's and the notice's Try again). */
  const retryAdopt=async(projectId:string)=>{if(adopting.current.has(projectId))return;adopting.current.add(projectId);
    try{const done=await adoptFiledTake(projectId);setAdoptOwed(list=>done?list.filter(id=>id!==projectId):list.includes(projectId)?list:[...list,projectId]);if(done)manual.adopted(projectId);}finally{adopting.current.delete(projectId);}};
  // The Record dialog's rows: Try again on a filed take carries it on here; a take this editor has open is never listed.
  manual.adoptWith.current=retryAdopt;
  manual.inUseWith.current=()=>new Set([...(provisionalOpen.current?[provisionalOpen.current]:[]),...[...playedLocally.current.values()].map(local=>local.draftId)]);
  const newRecordingProject=(asset:EditorAsset)=>{if(busyRef.current)return;try{const current=currentRef.current;if(!current)return;const next=projectFromRecording(current,asset,id(),id());navigate(()=>openRecordingProject(next));}catch(error){say(errorText(error),true);}};
  const navigate=(action:(token:number)=>Promise<void>|void)=>{if(presenter.phase==='ready'||presenter.phase==='requesting')presenter.cancel();if(recordingLock.current){say('Stop the presenter recording before switching videos.',true);return;}if(busyRef.current&&busyRef.current!=='Opening video')return;const token=++navigationSeq.current;projectOpenSeq.current++;if(profileEditor.current?.dirty()){pendingNavigation.current=()=>action(token);setPendingProject('action');setDialog('navigate');return;}if(currentRef.current&&JSON.stringify(currentRef.current)!==savedRef.current){void saveAll().then(ok=>{if(ok&&token===navigationSeq.current)void action(token);});return;}if(token===navigationSeq.current)void action(token);};
  const openRecording=(projectId:string)=>navigate(async()=>{await openProject(projectId);});
  const manualOpenContext=()=>{const current=currentRef.current,signature=current?JSON.stringify(current):null,ui=manualUiRef.current;return {navigationToken:navigationSeq.current,projectId:current?.id??null,projectSignature:signature,workspaceId:null,editDirty:!!current&&signature!==savedRef.current,scriptDirty:false,profileDirty:!!profileEditor.current?.dirty(),busy:!!busyRef.current,gestureEditing:activeGroup.current!==null||!!gestureHistory.current,appSettingsOpen:ui.appSettingsOpen,otherDialogOpen:!!ui.dialog&&ui.dialog!=='record',presenterRecording:ui.presenterRecording};};
  const startManualRecording=async(options:RecordingStart)=>{
    if(manual.active||manual.working||busyRef.current||recordingLock.current||running)return null;
    const before={...manualOpenContext(),sessionId:''};
    if(!await saveAll())return null;
    if(!manualOriginMatches(before,manualOpenContext()))return null;
    const current=currentRef.current,origin={navigationToken:navigationSeq.current,projectId:current?.id??null,projectSignature:current?JSON.stringify(current):null,workspaceId:null};
    pause();
    const session=await manual.start(options);
    if(session){setManualIntent({...origin,sessionId:session.id});setManualFollowUp(null);}
    return session;
  };
  /** Record into storyboard placeholders: the Record dialog opens set up for those beats (their stretch of the timeline,
      their lines on the teleprompter); after a countdown, the take lands in those beats. */
  const recordBeats=async(ids:string[])=>{const p=currentRef.current;if(!p?.storyboard||!ids.length||recordingLock.current||manual.active||manual.working)return;
    try{
      const slot=slotFor(p.storyboard,ids);
      pause();setPunch({projectId:p.id,fromFrame:slot.from,toFrame:slot.to,beatIds:ids,prompter:prompterFor(slot.beats,p.output.fps),
        label:scenesInOneTake(p.storyboard.beats,ids)});
      setSelectedBeatIds([]);setDialog('record');void manual.refreshSessions();
    }catch(error){say(errorText(error),true);}
  };
  const openManualProject=async(session:RecordingSession)=>{
    if(!session.projectId||manualOpenLock.current)return;
    // The Mac app's take, opened at once from the files on the computer while the Studio files it.
    const draft=session.draft&&manual.drafts?await manual.drafts.get(session.projectId).catch(()=>null):null;
    if(draft){manualOpenLock.current=true;try{if(!await saveAll()){setManualFollowUp(session);return;}await openDraft(draft);say('Recording ready. Export is ready once it has finished uploading.');}finally{manualOpenLock.current=false;}return;}
    manualOpenLock.current=true;
    const origin={...manualOpenContext(),sessionId:session.id};
    let openToken:number|undefined;
    try{
      if(!await saveAll()){setManualFollowUp(session);return;}
      if(!manualContextUnchanged(origin,manualOpenContext())){setManualFollowUp(session);return;}
      const token=++navigationSeq.current;openToken=token;projectOpenSeq.current++;
      const ready={...manualOpenContext(),sessionId:session.id};
      setBusy('Opening recording');
      const result=await request<{project:EditorProject;projectDigest:string}>(`/api/account/studio/projects/${encodeURIComponent(session.projectId)}`);
      const latest=manualOpenContext();
      if(token!==navigationSeq.current||!manualContextUnchanged(ready,{...latest,busy:latest.busy&&busyRef.current!=='Opening recording'})){
        setManualFollowUp(session);return;
      }
      // A take recorded into this edit lands as ONE undoable step (⌘Z takes the whole take away); a new recording opens fresh.
      const sameEdit=!!session.punch&&currentRef.current?.id===result.project.id;
      if(sameEdit){projectDigest.current=result.projectDigest;savedRef.current=JSON.stringify(result.project);setSaved(savedRef.current);
        setHistory(h=>h&&h.current.id===result.project.id?{past:[...h.past,h.current].slice(-80),current:result.project,future:[],group:null}:h);}
      else load(result.project,result.projectDigest);
      setShowAppSettings(false);setProjects(items=>[...items.filter(item=>item.id!==result.project.id),{id:result.project.id,title:result.project.title}]);
      setDialog(null);setTab('transcript');setManualFollowUp(null);
      // The voice to transcribe: the take's own microphone when it was recorded as its own file, else the screen take.
      const screenId=session.voiceAssetId??session.screenAssetId??result.project.clips[0]?.assetId,screen=screenId?result.project.assets.find(asset=>asset.id===screenId):undefined;
      if(screen){setImportedSource({assetId:screen.id,token:id()});if(screen.hasAudio&&!result.project.transcripts.some(item=>item.assetId===screen.id)){
        if(!transcription.retarget(screen,result.project))transcription.start(screen,transcriptionTarget(result.project,screen.id));
        say('Recording ready. Transcribing it now.');
      }else if(!screen.hasAudio)say('Recording ready. This take has no audio stream to transcribe.');
      else say(sameEdit?'Take placed · ⌘Z removes the whole take':'Recording ready in editor',false,{undo:sameEdit});}else say(sameEdit?'Take placed · ⌘Z removes the whole take':'Recording ready in editor',false,{undo:sameEdit});
    }catch(error){setManualFollowUp(session);say(`Could not open the recording: ${errorText(error)}`,true);}
    finally{manualOpenLock.current=false;if(openToken===navigationSeq.current)setBusy(null);}
  };
  const openManualPartial=async(session:RecordingSession)=>{
    if(!session.partialAssetId||manual.active||manual.working)return;
    const before={...manualOpenContext(),sessionId:session.id};
    if(!await saveAll())return;
    if(!manualOriginMatches(before,manualOpenContext())){setManualFollowUp(session);return;}
    const ready={...manualOpenContext(),sessionId:session.id};
    const project=await manual.openPartial(session.id);
    if(!project)return;
    const completed={...session,projectId:project.id};
    if(!manualContextUnchanged(ready,manualOpenContext())){setManualFollowUp(completed);return;}
    await openManualProject(completed);
  };
  const manualIntentSession=manualIntent?manual.sessions.find(item=>item.id===manualIntent.sessionId):undefined;
  useEffect(()=>{
    const session=manualIntentSession,intent=manualIntent;
    if(!session||!intent||!['completed','failed','cancelled','interrupted'].includes(session.status))return;
    setManualIntent(null);
    if(claimedManualSessions.current.has(session.id))return;
    claimedManualSessions.current.add(session.id);
    // The sync check after a take (a camera that started late or stopped early) is worth seeing right away.
    if(session.status==='completed'&&session.note)say(session.note,true);
    // A take that stopped before it started (a camera missing, a window closed) says why instead of just ending.
    if(session.status!=='completed'&&session.error)say(`The recording stopped: ${session.error}`,true);
    const safe=canAutoOpenManual(intent,session,manualOpenContext());
    if(safe)void openManualProject(session);else{setManualFollowUp(session);if(session.status==='completed'&&session.projectId)say(session.punch?'Your take is ready.':'Your recording is ready as its own video.',false,{open:()=>void openManualProject(session)});}
  },[manualIntent?.sessionId,manualIntentSession?.status,manualIntentSession?.projectId]);
  // A take this tab did not start from Record (one brought back after its window closed) ends with nobody waiting for
  // it: say it is ready, with Open, and leave the follow-up, unless the Record dialog is showing it.
  useEffect(()=>{for(const session of manual.sessions){if(session.status!=='completed'||!session.projectId||claimedManualSessions.current.has(session.id)||manualIntent?.sessionId===session.id)continue;
    claimedManualSessions.current.add(session.id);if(manualUiRef.current.dialog==='record')continue;setManualFollowUp(session);say('Your recording is ready as its own video.',false,{open:()=>void openManualProject(session)});}
  },[manual.sessions]);// eslint-disable-line react-hooks/exhaustive-deps
  // A take opened before it was filed is filed now: carry on from the Studio's copies.
  // Not done (the video could not be read, or saved onto): it stays in `filed`, offered again with Try again.
  useEffect(()=>{for(const projectId of manual.filed){if(adopting.current.has(projectId))continue;adopting.current.add(projectId);void adoptFiledTake(projectId).then(done=>{setAdoptOwed(list=>done?list.filter(id=>id!==projectId):list.includes(projectId)?list:[...list,projectId]);if(done)manual.adopted(projectId);}).finally(()=>{adopting.current.delete(projectId);});}
  },[manual.filed]);// eslint-disable-line react-hooks/exhaustive-deps
  // The words the Mac heard came after the take opened: into every step of the open draft (undo keeps them).
  useEffect(()=>{for(const [projectId,words] of Object.entries(manual.heard)){manual.wordsTaken(projectId);
    if(provisionalOpen.current!==projectId)continue;
    void manual.drafts?.get(projectId).then(record=>{if(!record||provisionalOpen.current!==projectId)return;
      const add=(p:EditorProject)=>withWords(p,record.assets,record,words);
      setHistory(h=>h&&h.current.id===projectId?historyWithWords(h,add):h);
      // The words are part of the edit as built: kept equal, an untouched draft still counts as not edited.
      savedRef.current=JSON.stringify(add(JSON.parse(savedRef.current) as EditorProject));setSaved(savedRef.current);setTab('transcript');}).catch(()=>undefined);}
  },[manual.heard]);// eslint-disable-line react-hooks/exhaustive-deps
  // The editor left a video: a take not yet filed stays on this computer (its edit kept there); a filed take's files go.
  useEffect(()=>{const open=project?.id;if(provisionalOpen.current&&provisionalOpen.current!==open){provisionalOpen.current=null;setProvisionalId(null);}
    for(const [projectId,local] of playedLocally.current){if(projectId===open)continue;playedLocally.current.delete(projectId);for(const file of local.files)setLocalAsset(file,null);
      // Its files go once its edit is on the Studio and the Studio holds every byte of them; else they stay, and why is said.
      if(!serverSaveOwed.current.has(projectId))void manual.releaseTake(local.draftId).then(settled=>{if(!settled.safe&&settled.note)say(settled.note,true);});}
  },[project?.id]);// eslint-disable-line react-hooks/exhaustive-deps
  // After a restart: a take opened before it was filed is still here, and can be opened now (it files by itself).
  useEffect(()=>{const store=manual.drafts;if(!store)return;void store.list().then(records=>{
    // Edits an earlier page carried on but never saved stay owed: the Record dialog offers them ("Put my edits on it"). A
    // later save of that video from the Studio's copy is not them landing, so nothing here clears them.
    const record=records.find(r=>r.state==='filing'||r.state==='failed');if(!record)return;
    say(record.failed??'A recording is still being filed. You can open it now: Export is ready once it has finished uploading.',!!record.failed,{open:()=>navigate(async()=>{const latest=await store.get(record.projectId).catch(()=>null);if(latest)await openDraft(latest);})});}).catch(()=>undefined);
  },[manual.drafts]);// eslint-disable-line react-hooks/exhaustive-deps
  // Edits saved from outside the window (the agent in the app's chat, the MCP server) show up here within a couple of seconds.
  useEffect(()=>{const timer=setInterval(()=>{const current=currentRef.current;if(!current||gestureHistory.current||activeGroup.current!==null||document.hidden||recordingLock.current)return;
    if(JSON.stringify(current)!==savedRef.current)return;
    void request<{projectDigest:string}>(`/api/account/studio/projects/${encodeURIComponent(current.id)}/digest`).then(remote=>{if(remote.projectDigest&&projectDigest.current&&remote.projectDigest!==projectDigest.current&&currentRef.current?.id===current.id)void adoptAgentEditRef.current?.();}).catch(()=>{});},2000);
    return()=>clearInterval(timer);},[]);
  const adoptAgentEditRef=useRef<(()=>Promise<void>)|null>(null);
  // The agent saves through the server; take its version as one undoable step when this edit has no newer local changes.
  const adoptAgentEdit=useCallback(async()=>{
    const current=currentRef.current;if(!current)return;
    try{const remote=await request<{project:EditorProject;projectDigest:string}>(`/api/account/studio/projects/${encodeURIComponent(current.id)}`);
      if(remote.projectDigest===projectDigest.current||currentRef.current?.id!==remote.project.id)return;
      // Only the Mac's words arrived: folded into every step (undo never takes them away), never a choice to make.
      if(lateWords.current.has(remote.project.id)&&foldLateWordsRef.current(remote.project.id,remote))return;
      if(JSON.stringify(currentRef.current)!==savedRef.current){setAgentUpdate(remote.project.id);return;}
      projectDigest.current=remote.projectDigest;savedRef.current=JSON.stringify(remote.project);setSaved(savedRef.current);
      setHistory(h=>h&&h.current.id===remote.project.id?{past:[...h.past,h.current].slice(-80),current:remote.project,future:[],group:null}:h);
      say('This video was updated. Undo reverts it.',false,{undo:true});
    }catch(error){say(errorText(error),true);}
  },[say]);
  adoptAgentEditRef.current=adoptAgentEdit;
  /**
   * The Studio added the transcript of the Mac's words to the open video (recordings.ts addRecordingWords), and nothing
   * else changed: into every step of the history, the saved copy moved on to the Studio's. Null when anything else changed.
   */
  const foldLateWords=(projectId:string,remote:{project:EditorProject;projectDigest:string}):{add:(p:EditorProject)=>EditorProject;digest:string}|null=>{
    if(currentRef.current?.id!==projectId)return null;
    let added:ReturnType<typeof lateTranscripts>;try{added=lateTranscripts(JSON.parse(savedRef.current) as EditorProject,remote.project);}catch{return null;}
    if(!added)return null;
    const add=(p:EditorProject)=>withTranscripts(p,added!);
    lateWords.current.delete(projectId);
    projectDigest.current=remote.projectDigest;savedRef.current=JSON.stringify(remote.project);setSaved(savedRef.current);
    setHistory(h=>h&&h.current.id===projectId?historyWithWords(h,add):h);
    say(WORDS_ARRIVED);
    return {add,digest:remote.projectDigest};};
  const foldLateWordsRef=useRef(foldLateWords);foldLateWordsRef.current=foldLateWords;
  // The agent in the app's chat is the Studio's agent. When the person messages it with the Studio in front, the card
  // store reads what the editor shows at that moment (chat-note.ts) after saving their edits first (flushForChat), so
  // the agent edits what they see and its edit comes back as one undoable step, not as a conflict.
  const chatNote=useRef<()=>ReturnType<typeof editorChatNote>>(()=>null);
  chatNote.current=()=>editorChatNote({project:currentRef.current,page,frame:playing?liveFrame.get():frame,selectedIds,selectedItems,selectedLayerId,selectedBeatIds,selectedZoom,selectedMotionLayerId,selectedMotionTrackId,dirty:!!currentRef.current&&JSON.stringify(currentRef.current)!==savedRef.current});
  const flushForChat=useCallback(async()=>{
    for(let attempt=0;attempt<3;attempt++){
      const current=currentRef.current;if(!current||JSON.stringify(current)===savedRef.current)return true;
      if(gestureHistory.current||activeGroup.current!==null||recordingLock.current||busyRef.current)return false;
      if(!await save())return false;
    }
    return !currentRef.current||JSON.stringify(currentRef.current)===savedRef.current;
  },[save]);
  const onLiveRef=useRef(onLive);onLiveRef.current=onLive;
  useEffect(()=>{const tell=onLiveRef.current;if(!tell)return;tell({note:()=>chatNote.current(),flush:flushForChat});return()=>tell(null);},[flushForChat]);
  // A video made from a description: once it is open, the description goes to the agent in the app's chat as the person's message.
  useEffect(()=>{const brief=agentBrief;if(!brief||project?.id!==brief.projectId)return;setAgentBrief(null);
    void (async()=>{await saveAll();const result=await askAgentInChat(brief.text);if(!result.ok)say(result.reason,true);})();},[agentBrief,project?.id,saveAll,say]);
  /** "Load its version": the agent's save becomes the current state, one undoable step (⌘Z brings these edits back). */
  const loadAgentVersion=async()=>{const current=currentRef.current;if(!current)return;
    try{const remote=await request<{project:EditorProject;projectDigest:string}>(`/api/account/studio/projects/${encodeURIComponent(current.id)}`);if(currentRef.current?.id!==remote.project.id)return;
      projectDigest.current=remote.projectDigest;savedRef.current=JSON.stringify(remote.project);setSaved(savedRef.current);failedSaveSignature.current='';setSaveError(null);setAgentUpdate(null);
      setHistory(h=>h&&h.current.id===remote.project.id?{past:[...h.past,h.current].slice(-80),current:remote.project,future:[],group:null}:h);
      say('Loaded that version · ⌘Z brings yours back',false,{undo:true});}catch(error){say(errorText(error),true);}};
  /** "Keep mine": save these edits over the other version (it stays in the project's version history). Transcripts that
      version added for a voice this edit has none of (the Mac's late words, a transcription) come along, never dropped. */
  const keepLocalVersion=async()=>{const current=currentRef.current;if(!current)return;
    try{const remote=await request<{project:EditorProject;projectDigest:string}>(`/api/account/studio/projects/${encodeURIComponent(current.id)}`);if(currentRef.current?.id!==current.id)return;
      let saved:EditorProject|null=null;try{saved=savedRef.current?JSON.parse(savedRef.current) as EditorProject:null;}catch{saved=null;}
      const added=remoteAddedTranscripts(saved,remote.project),add=(p:EditorProject)=>withTranscripts(p,added);
      projectDigest.current=remote.projectDigest;failedSaveSignature.current='';setSaveError(null);setAgentUpdate(null);lateWords.current.delete(current.id);
      // With words to carry over, the history takes them (undo keeps them) and the autosave saves it; else saved now.
      if(add(current)!==current){setHistory(h=>h&&h.current.id===current.id?historyWithWords(h,add):h);say('The words added to the other version are kept in yours.');}else void save();}catch(error){say(errorText(error),true);}};
  const closeDialog=useCallback(()=>setDialog(null),[]);
  // Arriving from the desktop app to download a large export here (export-arrival.ts): once the video is open, its
  // finished export is downloaded once through this browser's session and shown in the Export dialog.
  const [exportNotice,setExportNotice]=useState<{tone:'ok'|'warn';text:string}|null>(null);
  // Liam, 11-30: share a recording "like a link", with the same sharing settings as a capture: the app's own Share
  // dialog (share-dialog.tsx), beside Export (docs/plans/studio-share-link.md §5).
  const [shareOpen,setShareOpen]=useState(false),[renameTick,setRenameTick]=useState(0);
  useExportArrival(project?.id??null,{openVideo:id=>new Promise<boolean>(resolve=>navigate(async()=>{resolve(await openProject(id));})),
    getJob:id=>request<{job:EditorJob}>(`/api/account/studio/jobs/${encodeURIComponent(id)}`).then(r=>r.job),
    download:async done=>{await saveExport({url:done.downloadUrl!,fileName:exportFileName(done.downloadUrl!,project?.title||'video')},'downloads');},
    show:shown=>{if('job' in shown&&shown.job)setJob(shown.job);setExportNotice(arrivalNotice(shown));setDialog('export');}});
  useEffect(()=>{if(!job||job.status!=='running')return;let alive=true;let timer:ReturnType<typeof setTimeout>;const poll=async()=>{try{const result=await request<{job:EditorJob}>(`/api/account/studio/jobs/${job.id}`);if(!alive)return;setJob(result.job);if(result.job.status==='failed')say(result.job.error??'The export failed. Try again.',true);if(result.job.status==='completed'&&result.job.kind==='export'){const done=result.job,of=done.videoId??(exportReceiptRef.current?.jobId===done.id?exportReceiptRef.current.projectId:null);
  // Open goes to the video it was made from, whichever is open now.
  const open=()=>{if(!of||currentRef.current?.id===of){setDialog('export');return;}navigate(async()=>{if(await openProject(of))setDialog('export');});};
  // One this device started is saved only once its app says so (local-export.ts whenSavedHere); else the server's word.
  if(done.where!=='computer')say('Your export is ready to save.',false,{open});
  else if(isDesktopApp()&&destinationOf(done.id))void whenSavedHere(done.id,studioLocalExport).then(outcome=>{const words=finishedWords(done,outcome);say(words.text,words.error,{open});});
  else{const words=finishedWords(done,null);say(words.text,words.error,{open});}}if(result.job.status==='running')timer=setTimeout(poll,700);}catch(e){if(alive){say(errorText(e),true);timer=setTimeout(poll,2500);}}};timer=setTimeout(poll,700);return()=>{alive=false;clearTimeout(timer);};},[job?.id,job?.status,append,say]);
  const exportProject=()=>{if(!project)return null;if(exportSize==='native')return project;const targetHeight=Math.min(1080,project.output.height),factor=targetHeight/project.output.height;const p=project.presentation;const clips=project.clips.map(clip=>({...clip,motion:{...clip.motion,layers:clip.motion.layers.map(layer=>layer.kind==='text'?{...layer,fontSizePx:Math.max(.1,layer.fontSizePx*factor)}:layer.kind==='frame'?{...layer,strokeWidthPx:Math.max(.01,layer.strokeWidthPx*factor),radiusPx:layer.radiusPx*factor}:layer.kind==='highlight'?{...layer,radiusPx:layer.radiusPx*factor}:layer)}}));return {...project,clips,captions:{...project.captions,fontSize:project.captions.fontSize*factor},output:{...project.output,width:Math.max(64,Math.round(project.output.width*factor/2)*2),height:targetHeight},presentation:{...p,blur:p.blur*factor,padding:p.padding*factor,inset:p.inset*factor,radius:p.radius*factor,shadow:{...p.shadow,blur:p.shadow.blur*factor,distance:p.shadow.distance*factor}}};};
  const startExport=async(choice:ExportChoice)=>{const snapshot=exportProject();if(!snapshot||provisionalOpen.current===snapshot.id||recordingLock.current||busyRef.current||exportFor(job,exportReceipt,snapshot.id).job?.status==='running')return;pause();setBusy('Starting export');try{
    // On this computer, in the desktop app: the only place an export runs (local-export.ts; never on our server).
    const result:{job:EditorJob;notice?:string}=await startOnComputer(snapshot,choice.destination,{request,bridge:studioLocalExport,pick:name=>studioLocalExport.pickDestination(name)});
    if(result.notice)setExportNotice({tone:'warn',text:result.notice});setExportReceipt({jobId:result.job.id,projectId:snapshot.id,title:snapshot.title,width:snapshot.output.width,height:snapshot.output.height,fps:snapshot.output.fps,durationFrames:projectDuration(snapshot)});setJob(result.job);}catch(e){say(errorText(e),true);}finally{setBusy(null);}};
  const savePreset=async()=>{if(!project||!presetName.trim()||busy)return;setBusy('Saving the look');try{const result=await request<{preset:EditorPreset}>('/api/account/studio/presets',{name:presetName.trim(),presentation:project.presentation,cursor:project.cursor});setPresets(v=>[...v,result.preset]);setPresetName('');say('Look saved');}catch(e){say(errorText(e),true);}finally{setBusy(null);}};
  const aspect=deliveredOutput?deliveredOutput.width/deliveredOutput.height:project?project.output.width/project.output.height:16/10, previewWidth=Math.min(previewBox.width,previewBox.height*aspect);
  // The editor holds one export job whichever video is open: what it shows, and what waits on it, is this video's.
  const exportHere=project?exportFor(job,exportReceipt,project.id):{job:null,other:null};
  const running=exportHere.job?.status==='running',zoomClip=project?.clips.find(c=>c.zooms.some(z=>z.id===selectedZoom))?.id;
  /** Beats picked on the Storyboard track or page; the inspector shows the beat (one) instead of a layer or clip. */
  const selectBeats=(ids:string[])=>{setSelectedBeatIds(ids);if(!ids.length)setPanel(v=>v==='scene'?null:v);else{setPanel('scene');setSelectedLayerId(null);setSelectedItems([]);clearWordSelection();setShowAppSettings(false);}};
  const openBeat=(beatId:string)=>{setPage('storyboard');selectBeats([beatId]);};
  const editAt=(at:number)=>{setPage('edit');seek(at);};
  const scenePanel=project?<ScenePanel project={project} sceneIds={selectedBeatIds} change={change} close={()=>selectBeats([])} say={say} playFrom={at=>{if(page!=='edit')setPage('overview');seek(at);if(!playing)playPause();}} record={ids=>void recordBeats(ids)} recording={!!manual.active||manual.working} removeTake={sessionId=>void (async()=>{const p=currentRef.current;if(!p||!await saveAll())return;try{await request(`/api/account/studio/projects/${encodeURIComponent(p.id)}/takes/${encodeURIComponent(sessionId)}/undo`,{});await adoptAgentEdit();say('That take is out. The video is back to how it was before it');}catch(error){say(errorText(error),true);}})()} beforeServerEdit={saveAll} afterServerEdit={()=>void adoptAgentEdit()} onUseTake={(beatId,sessionId)=>void (async()=>{const p=currentRef.current;if(!p||!await saveAll())return;try{await request(`/api/account/studio/projects/${encodeURIComponent(p.id)}/beats/${encodeURIComponent(beatId)}/take`,{sessionId});await adoptAgentEdit();say('That take is in the video now');}catch(error){say(errorText(error),true);}})()}/>:null;
  // The video's own facts, checks and money: read while something shows them.
  // A scene whose still waits for a yes: the export window says so, since the still is what it would use.
  const stillAt=project?sortBeats(project.storyboard?.beats??[]).findIndex(b=>b.generation?.stage==='still'):-1,exportWaiting=project&&stillAt>=0?{scene:stillAt+1,look:()=>{closeDialog();openBeat(sortBeats(project.storyboard?.beats??[])[stillAt]!.id);}}:null;
  const shownPage=!!project&&!showAppSettings&&!chooserOpen,others=useOtherShapes({projectId:project?.id??'',beforeServerEdit:saveAll,open:videoId=>void openProject(videoId),say});
  const ready=useChecks(project?.id??'',saved,shownPage&&filed&&page==='overview'),costs=useCosts(project?.id??'',shownPage&&(panel==='details'||panel==='cost'));
  const setStatus=(status:AdStatus)=>{const p=currentRef.current;if(!p)return;void request(`/api/account/studio/projects/${encodeURIComponent(p.id)}/status`,{status}).then(()=>setCampaignTick(n=>n+1),error=>say(errorText(error),true));};
  /** Where a check's button goes: its scene, its moment, the sound's settings, or the agent. */
  const fix=(to:Fix)=>{if(to.to==='scene')openBeat(to.id);else if(to.to==='time'){pause();seek(to.frame);}else if(to.to==='sound'){setPage('edit');selectItems([]);showInspector('audio');}else void askAgentInChat(to.ask).then(result=>{if(!result.ok)say(result.reason,true);});};
  const pickClip=(clipId:string)=>{const at=schedule.find(v=>v.clip.id===clipId);if(selectedIds.length===1&&selectedIds[0]===clipId){setSelectedIds([]);setClipTool(null);return;}clearWordSelection();setSelectedIds([clipId]);setSelectedZoom(null);setSelectedMotionLayerId('primary');setSelectedMotionTrackId(null);setClipTool(null);setTab('clip');if(at&&(frame<at.startFrame||frame>=at.startFrame+at.durationFrames)){pause();seek(at.startFrame);}};
  const recordNew=()=>{setDialog('record');void manual.refreshSessions();};
  const duplicateVideo=()=>navigate(async()=>{const p=currentRef.current;if(!p)return;try{const {project:made}=await request<{project:{id:string}}>(`/api/account/studio/projects/${encodeURIComponent(p.id)}/duplicate`,{});if(await openProject(made.id))say('This is the copy');}catch(error){say(errorText(error),true);}});
  /** The open video is gone (deleted here or on the Studio's home): on to the next one, or to an empty Studio. */
  const videoDeleted=(deletedId:string,remaining:{id:string}[])=>{setProjects(list=>list.filter(item=>item.id!==deletedId));if(deletedId!==currentRef.current?.id)return;savedRef.current=JSON.stringify(currentRef.current);setSaved(savedRef.current);try{localStorage.removeItem(draftKey);}catch{}if(remaining[0])void openProject(remaining[0].id);else{pause();setHistory(null);setSaved('');savedRef.current='';}};
  const deleteVideo=async()=>{const p=currentRef.current;if(!p)return;setBusy('Deleting');try{const {projects:left}=await removeRequest<{projects:{id:string}[]}>(`/api/account/studio/projects/${encodeURIComponent(p.id)}`);setDialog(null);setBusy(null);videoDeleted(p.id,left);setChooserOpen(true);say(`“${p.title}” is in the trash`);}catch(error){say(errorText(error),true);}finally{setBusy(null);}};
  const conflict=!!project&&(agentUpdate===project.id||!!saveError&&conflictPattern.test(saveError));
  const timelineMax=typeof window==='undefined'?500:Math.floor(window.innerHeight*.65);
  const motionPreviewHeader=page==='edit'&&panel==='settings'&&tab==='motion'&&!showAppSettings&&!focusMode&&!busy&&!dialog;
  // Inside a chat card: its header holds the Studio's (cardHeader, below).
  const inCard=useCardHeaderSlots()!==null;
  // The server has no Studio yet (its tables are not there): say so plainly; there is nothing to retry.
  if(notSetUp)return <div className="sx-stopped"><h1 className="sx-title">Studio isn’t set up yet</h1><p>Nothing is wrong with your account, and nothing was lost. Whoever runs Native Intelligence for your team can turn it on.</p></div>;
  // The Studio's home is a page over the video (ProjectChooser.tsx): drawn after the editor, which it covers, and the
  // editor (its header too) is inert meanwhile, so neither Tab nor assistive technology walks the covered controls.
  const chooserShown=(chooserOpen||!project&&!busy)&&!dialog&&!showAppSettings;
  // In a card (pages/studio-card.tsx) its header is the Studio's (Liam, 11-22: a page's controls live in its card's
  // header, a place inside it is the header's breadcrumb, and a routine Saved or Saving… is not shown). The breadcrumb
  // names the Studio's three levels (Liam, 12-10): "Studio" (the card's title, back to the Studio's home), the video's
  // Studio project (to its page) and the video, renamed in place; a lone video is "Studio › <video>". The editor's
  // actions stand at the header's right, inside the Studio's own scope (display: contents, no box of its own) so its
  // stylesheet still dresses them. The editor then has no header row of its own. The Studio's home and a Studio
  // project's page draw their own (ProjectChooser.tsx, CampaignPage.tsx).
  const locked=presenter.active,recordTitle=manual.active?'Open recording controls':'Record your screen, camera and microphone';
  const moreItems:MoreItem[]=[{label:manual.active?'Recording…':manualFollowUp?'Recording ready':'Record',disabled:!manual.active&&(locked||!!busy||exportHere.job?.status==='running'),run:recordNew},{label:'Save now',hint:'⌘S',disabled:!project||locked,run:()=>void saveAll()},{label:'Saved looks',disabled:!project||locked,run:()=>setDialog('presets')},{label:'Cursor',disabled:!project||locked,run:showCursor},
    {separator:true},{label:'Rename',disabled:!project||locked,run:()=>setRenameTick(n=>n+1)},{label:'Duplicate',disabled:!project||locked||!!busy||!filed,run:duplicateVideo},
    ...(campaignHere?.single?[{label:'Make it a project',disabled:!project||locked,run:makeStudioProject}]:[]),
    {label:'All videos',hint:'⌘O',disabled:locked,run:()=>setChooserOpen(true)},{separator:true},{label:'Delete',danger:true,disabled:!project||locked||!!busy||!filed,run:()=>setDialog('delete')}];
  // Only a video has pages (AppRail.tsx): its tab row is not drawn on the Studio's home or a Studio project's page.
  const onProjectPage=page==='project'&&!!project&&!showAppSettings&&!chooserShown;
  const videoLevel=!!project&&!showAppSettings&&!chooserShown&&page!=='project';
  // Whether the open video is saved (or filed, for a recording): at the tab row's end, and on its project's page. A
  // routine save says nothing.
  const retry=(text:string,run:()=>void,title?:string)=><button type="button" className="sx-b is-sm is-quiet is-red" title={title} onClick={run}>{text}</button>;
  const saveStatus=project?provisionalId===project.id?manual.filing[project.id]?.failed?retry('Not uploaded, try again',()=>void manual.refile(project.id),manual.filing[project.id]?.failed):<span className="sx-s" role="status">{waitingWords===project.id?'Uploaded. Waiting for the words your Mac heard':adoptOwed.includes(project.id)?'Uploaded':'Saved on this computer until it’s uploaded'}</span>:adoptOwed.includes(project.id)?retry('Your edits aren’t on the video, try again',()=>void retryAdopt(project.id)):saveError&&!conflict?retry('Not saved, try again',()=>void saveAll(),saveError):null:null;
  const headerActions=project?<div className="hdr-right header-actions" data-studio-header-actions=""><IconButton icon="undo" label="Undo (⌘Z)" onClick={undo} disabled={locked||!history?.past.length}/><IconButton icon="redo" label="Redo (⇧⌘Z)" onClick={redo} disabled={locked||!history?.future.length}/><button className="hdr-share" onClick={()=>setShareOpen(true)} disabled={locked||provisionalId===project.id} title={provisionalId===project.id?'Share is ready when the recording has finished uploading':isDesktopApp()?'Share a link to this video':'Share a link to this video. A new link is made in the Mac app'} data-studio-share=""><Icon name="shareLink" size={16}/><span>Share</span></button><button className="primary" data-studio-export="" onClick={()=>setDialog('export')} disabled={locked||!!busy} title={running?'This video is exporting: open it to see its progress':provisionalId===project.id?'Export is ready when the recording has finished uploading':undefined}><Icon name="export" size={16}/><span>{running&&exportHere.job?`Exporting ${Math.round(exportHere.job.progress*100)}%`:'Export'}</span></button><HeaderMenu items={moreItems}/></div>:null;
  const title=project?<TitleField card={inCard} title={project.title} startRename={renameTick} disabled={locked} rename={name=>change(p=>({...p,title:name}))}/>:null;
  const cardHeader=inCard&&!chooserShown&&!onProjectPage?(showAppSettings?<CardHeaderTrail onBack={()=>leaveSettings()} backLabel="Back to the video"><span className="min-w-0 truncate font-medium">Apps setup</span></CardHeaderTrail>:project?<>
    <CardHeaderTrail onBack={()=>leaveSettings(()=>setChooserOpen(true))} backLabel="Studio: all projects and videos">{studioProject?<><CrumbButton crumb="project" label={studioProject.title} title={`${studioProject.title}: the project`} onClick={()=>setPage('project')} disabled={locked}/><Crumb/></>:null}<EntityIcon kind="studio_video" size="sm"/>{title}</CardHeaderTrail>
    <CardHeaderSlot side="right"><StudioHeaderScope>{headerActions}</StudioHeaderScope></CardHeaderSlot>
  </>:null):null;
  // What the open tab offers, at its row's right end.
  const ad=studioProject?videoCampaign?.campaign.ads.find(a=>a.id===project?.id):undefined;
  const toggle=(name:StudioPanel,label:string)=><button type="button" className="sx-b is-sm is-quiet" aria-pressed={panel===name} data-studio-panel={name} onClick={()=>setPanel(v=>v===name?null:name)}>{label}</button>;
  const tabsEnd=!project?null:<>{saveStatus}{page==='overview'?<>{ad?<DropdownMenu><DropdownMenuTrigger asChild><button type="button" className="sx-b is-sm is-quiet" aria-label={`Status: ${statusLabel[ad.status??'draft']}`}>{statusLabel[ad.status??'draft']}<Icon name="chevron"/></button></DropdownMenuTrigger><DropdownMenuContent align="end"><DropdownMenuRadioGroup value={ad.status??'draft'} onValueChange={v=>setStatus(v as AdStatus)}>{(['draft','review','approved'] as const).map(v=><DropdownMenuRadioItem key={v} value={v}>{statusLabel[v]}</DropdownMenuRadioItem>)}</DropdownMenuRadioGroup></DropdownMenuContent></DropdownMenu>:null}{toggle('details','Details')}</>
    :page==='storyboard'?<ScenesActions project={project} view={scenesView} setView={setScenesView} selected={selectedBeatIds} record={ids=>void recordBeats(ids)} recording={!!manual.active||manual.working} disabled={!!busy||!!dialog||locked} openDialog={setScenesDialog} several={severalScenes} setSeveral={setSeveralScenes} fromScript={()=>void startFromScript(project,change,frame,duration)}/>
    :page==='cast'?<button type="button" className="sx-b is-sm is-main" disabled={!!busy||locked} onClick={()=>setAddingCast(true)}>Add to the cast</button>:<>{toggle('media','Your media')}{toggle('settings','Settings')}</>}</>;
  // Studio's side tab: one thing, named for what it shows.
  const scenes=sortBeats(project?.storyboard?.beats??[]),pickedScenes=scenes.filter(b=>selectedBeatIds.includes(b.id)),sceneAt=pickedScenes.length===1?scenes.indexOf(pickedScenes[0]!):-1,castList=(['person','location','prop'] as const).flatMap(kind=>(project?.storyboard?.cast??[]).filter(c=>c.kind===kind)),castAt=castList.findIndex(c=>c.id===pickedCast);
  const savedLooks=project?<SavedLooks looks={presets} name={presetName} setName={setPresetName} busy={!!busy} save={()=>void savePreset()}
    startOver={()=>{change(p=>({...p,presentation:defaultPresentation,cursor:{style:'none',size:24,clickFeedback:false}}));if(dialog==='presets')closeDialog();}}
    apply={look=>{if(!EditorProjectSchema.safeParse({...project,presentation:look.presentation,cursor:look.cursor}).success){say('This look uses a picture this video doesn’t have. Add the picture first.',true);return;}change(v=>({...v,presentation:look.presentation,cursor:look.cursor}));if(dialog==='presets')closeDialog();}}/>:null;
  const castPage=project?<CastPage project={project} picked={pickedCast} pick={memberId=>{const same=pickedCast===memberId&&panel==='cast';setPickedCast(same?null:memberId);setPanel(same?null:'cast');}} add={()=>setAddingCast(true)} disabled={!!busy||locked}/>:null;
  const fps=project?.output.fps??30,shownPanel:StudioPanel|null=!project||showAppSettings||page==='project'&&!(projectTab==='cast'&&panel==='cast')?null:panel==='scene'?pickedScenes.length?'scene':null:panel==='cast'?castAt>=0&&(page==='cast'||page==='project')?'cast':null:panel==='settings'||panel==='media'||panel==='tool'?page==='edit'?panel:null:panel;
  const step=(list:{id:string}[],at:number,go:(id:string)=>void,noun:string)=>at<0?undefined:{noun,previous:at>0?()=>go(list[at-1]!.id):null,next:at<list.length-1?()=>go(list[at+1]!.id):null};
  const heading:{title:string;detail?:string;steps?:ReturnType<typeof step>}=shownPanel==='scene'?pickedScenes.length>1?{title:`${pickedScenes.length} scenes`}:{title:`Scene ${sceneAt+1}`,detail:`${clock(pickedScenes[0]!.startFrame/fps)} to ${clock(beatEnd(pickedScenes[0]!)/fps)}`,steps:step(scenes,sceneAt,id=>selectBeats([id]),'scene')}
    :shownPanel==='cast'?{title:castList[castAt]!.name,steps:step(castList,castAt,setPickedCast,'one in the cast')}:shownPanel==='settings'?{title:selectedLayer?'Picked on the video':panelWords[tab]}:shownPanel==='tool'&&sideTool?{title:sideTool.title,detail:sideTool.detail}:{title:shownPanel==='media'?'Your media':shownPanel==='cost'?'Cost':'Details'};
  const closePanel=()=>{if(panel==='scene')setSelectedBeatIds([]);if(panel==='cast')setPickedCast(null);if(panel==='cost'){setPanel('details');return;}setFocusMode(false);setPanel(null);};
  closeForKeys.current=shownPanel?closePanel:null;
  // Leaving Studio closes the panel and lets go of what it was for; the same chat carries on beside the next page.
  leavePanel.current=()=>{setSelectedBeatIds([]);setPickedCast(null);setFocusMode(false);setPanel(null);};
  const sideTools={openId:shownPanel==='tool'?sideTool?.id??null:null,host:sideHost,open:openSideTool};
  return <SideToolContext.Provider value={sideTools}><main className="app with-tabs" onDragEnter={e=>{if(showAppSettings||!externalDrag(e))return;e.preventDefault();fileDragDepth.current++;setFileDrag(true);}} onDragOver={e=>{if(showAppSettings){if(externalDrag(e))e.preventDefault();e.dataTransfer.dropEffect='none';return;}if(!externalDrag(e))return;e.preventDefault();e.dataTransfer.dropEffect=busy||dialog?'none':'copy';}} onDragLeave={e=>{if(showAppSettings||!externalDrag(e))return;e.preventDefault();fileDragDepth.current=Math.max(0,fileDragDepth.current-1);if(fileDragDepth.current===0)setFileDrag(false);}} onDrop={onFileDrop} onPointerDownCapture={e=>{if((e.target as HTMLElement).matches('input[type="range"]'))activeGroup.current=++groupCounter.current;}} onPointerUpCapture={()=>{if(!gestureHistory.current)activeGroup.current=null;}} onPointerCancelCapture={()=>{if(!gestureHistory.current)activeGroup.current=null;}}>{videoLevel?<AppRail page={page} locked={locked} counts={{storyboard:scenes.length,cast:castList.length}} openPage={id=>leaveSettings(()=>{setChooserOpen(false);setPage(id);})} end={tabsEnd}/>:null}
  <div className="app-main" inert={chooserShown||undefined} aria-hidden={chooserShown||undefined}>{cardHeader}{inCard?null:<header className="topbar app-header"><div className="hdr-left">{showAppSettings?<div className="hdr-static"><strong>Apps setup</strong></div>:project?title:<span className="hdr-save">{busy?'Opening…':'No video open'}</span>}</div>{showAppSettings?<div className="hdr-right header-actions"><button className="primary" onClick={()=>leaveSettings()}>Back to the video</button></div>:headerActions}</header>}
  {recoveryOffer&&!showAppSettings?<div className="sx-notice" role="status"><span className="sx-main">You have changes{recoveryOffer.otherProject?<> to <b>“{recoveryOffer.draft.title}”</b></>:null} from {draftTime(recoveryOffer.savedAt)} that weren’t saved.{recoveryOffer.same?null:' The video has changed since then.'}</span>{recoveryOffer.same?<><button type="button" className="sx-b is-sm is-quiet" onClick={discardRecovery}>Throw away</button><button type="button" className="sx-b is-sm is-main" disabled={!!busy} onClick={()=>restoreRecovery(false)}>{recoveryOffer.otherProject?'Open and bring them back':'Bring them back'}</button></>:<><button type="button" className="sx-b is-sm is-quiet" disabled={!!busy} onClick={()=>restoreRecovery(true)} title="Opens your changes as a video of their own">Open mine as a copy</button><button type="button" className="sx-b is-sm is-main" onClick={discardRecovery}>Keep the saved one</button></>}</div>:null}
  {conflict&&project&&!showAppSettings?<div className="sx-notice" role="status"><span className="sx-main">This video changed somewhere else while you were editing. If you keep yours, the other version is replaced.</span><button type="button" className="sx-b is-sm" onClick={()=>void loadAgentVersion()}>Open the other one</button><button type="button" className="sx-b is-sm is-main" onClick={()=>void keepLocalVersion()}>Keep mine</button></div>:null}
  {project&&!showAppSettings&&manual.filing[project.id]?.unsaved?.length?<UnsavedNotice items={manual.filing[project.id]!.unsaved!} choose={choice=>manual.chooseFiling(project.id,choice)}/>:null}
  {manual.active&&dialog!=='record'?<div className="sx-notice is-live" role="status" aria-live="off"><span className={`sx-dot ${manual.active.status==='recording'?'is-red':''}`}/>
    {manual.active.status==='recording'?<b className="sx-num">{clockLabel(manual.active.elapsedMs??0)}</b>:null}
    <span className="sx-main">{manual.active.status==='preparing'?(manual.active.note??'Getting ready…'):manual.active.status==='countdown'?`Starting in ${manual.active.countdownRemaining??3}…`:manual.active.status==='recording'?droppedLine(manual.active.dropped)??(manual.active.punch?.beatIds?'Recording your scenes':manual.active.punch?'Recording over this part':(manual.active.cameras?.length??0)>1?`Recording, with ${manual.active.cameras!.length} cameras`:'Recording'):manual.active.step==='Uploading'||manual.active.step==='Saving the recording'?(manual.uploads.some(u=>u.failed)?'Part of your recording isn’t saved yet':'Saving your recording…'):`${plainStep(manual.active.step)}, ${Math.round(Math.max(0,Math.min(1,manual.active.progress??0))*100)}%`}</span>
    {manual.active.status==='recording'?<BringBackButtons dropped={manual.active.dropped} can={manual.canBringBack} ask={manual.bringBack}/>:null}{['preparing','countdown','recording'].includes(manual.active.status)?<><button type="button" className="sx-b is-sm is-quiet" disabled={manual.working} onClick={()=>void manual.cancel(manual.active!.id)}>Cancel</button>
    <button type="button" className="sx-b is-sm is-main" disabled={manual.working} onClick={()=>void manual.stop(manual.active!.id)}>Stop</button></>:<button type="button" className="sx-b is-sm is-quiet" onClick={()=>setDialog('record')}>Show</button>}</div>:null}
  {manualFollowUp?<div className="sx-notice" role="status"><span className="sx-main">{manualFollowUp.error??(manualFollowUp.projectId?(manualFollowUp.punch?'Your take is ready.':'Your recording is ready.'):manualFollowUp.partialAssetId?'The recording stopped early. The part before that was saved.':'Something went wrong with your recording.')}</span><button type="button" className="sx-b is-sm is-quiet" onClick={()=>setManualFollowUp(null)}>Not now</button>{manualFollowUp.projectId?<button type="button" className="sx-b is-sm is-main" disabled={!!busy||manual.working} onClick={()=>void openManualProject(manualFollowUp)}>Open it</button>:manualFollowUp.partialAssetId?<button type="button" className="sx-b is-sm is-main" disabled={!!busy||manual.working} onClick={()=>void openManualPartial(manualFollowUp)}>Make it a video</button>:<button type="button" className="sx-b is-sm is-main" onClick={()=>setDialog('record')}>Look at it</button>}</div>:null}
  <section className="app-setup-screen" hidden={!showAppSettings} aria-label="Apps setup"><div className="app-setup-intro"><span className="app-setup-kicker">Workspace setup</span><h1>Apps</h1><p>Connect an app once, then choose it for any video. Setup does not launch or record your app.</p></div><AppsPanel profiles={appProfiles} onChanged={refreshAppProfiles} onDirtyChange={setProfileDirty} registerEditor={registerProfileEditor} notify={say}/></section>
  <div className="sx-body" hidden={!!project&&showAppSettings}>{project?<>{showAppSettings?null:page==='project'?<div className="film-pages"><CampaignPage project={project} openAd={openAd} tab={projectTab} setTab={next=>{setProjectTab(next);setPickedCast(null);setPanel(null);}} cast={castPage} castCount={castList.length} addCast={()=>setAddingCast(true)} renameOpen={title=>change(p=>({...p,title}))} notify={say} refreshKey={`${project.id}:${projects.length}:${chooserOpen}`} openStudio={()=>setChooserOpen(true)} changed={()=>setCampaignTick(n=>n+1)} inFront={!chooserShown} status={saveStatus}/></div>
    :page==='storyboard'?<ScenesPage project={project} change={change} frame={frame} duration={duration} disabled={!!busy||!!dialog||locked} view={scenesView} selected={selectedBeatIds} select={selectBeats} several={severalScenes} editAt={editAt} openDocuments={()=>setScenesDialog('document')} say={say}/>
    :page==='cast'?castPage:null}
    <div className={`edit-body ${page==='edit'?'is-timeline':'is-overview'}`} hidden={showAppSettings||page!=='edit'&&page!=='overview'}><div className="edit-main"><div className="workspace"><section className="preview-region"><div className="preview-toolbar motion-preview-toolbar" hidden={!motionPreviewHeader}><div id="preview-motion-toolbar-slot" className="preview-motion-toolbar-slot"/></div><div className="preview-stage" ref={stage} style={{'--sx-aspect':aspect} as React.CSSProperties}><div className="preview-shell" style={{width:previewWidth,height:previewWidth/aspect}}><Player ref={player} component={EditorComposition} inputProps={playerInputProps} compositionWidth={deliveredOutput!.width} compositionHeight={deliveredOutput!.height} durationInFrames={duration} fps={project.output.fps} playbackRate={shuttleRate} style={{width:'100%',height:'100%'}} renderLoading={()=> <div className="empty-preview">Loading recording…</div>} controls={false} clickToPlay={false} doubleClickToFullscreen={false} spaceKeyToPlayOrPause={false} moveToBeginningWhenEnded={false} numberOfSharedAudioTags={8} acknowledgeRemotionLicense/>{safeZones?<SafeZones project={project}/>:null}{['ready','countdown','recording'].includes(presenter.phase)?(()=>{const side=Math.min(project.output.width*.22,project.output.height*.28)*previewWidth/project.output.width,margin=.04*previewWidth,previewHeight=previewWidth/aspect;
  return <div className="live-presenter-bubble" style={{left:previewWidth-side-margin,top:previewHeight-side-.04*previewHeight,width:side,height:side,borderRadius:presenterRadius(preferredPresenterStyle(),side)}}>
    <video ref={presenter.videoRef} autoPlay muted playsInline aria-label="Live camera"/>{presenter.phase==='countdown'?<span>{presenter.countdown}</span>:presenter.phase==='recording'?<i aria-label="Recording"/>:null}</div>;})():null}<PreviewLayoutControls project={project} frame={frame} previewWidth={previewWidth} enabled={page==='edit'&&tab!=='presenter'&&tab!=='motion'&&!focusMode&&!playing} disabled={!!busy||!!dialog||presenter.active} change={change} beginEdit={beginTimelineEdit} endEdit={endTimelineEdit}/><PreviewLayerControls project={project} frame={frame} previewWidth={previewWidth} enabled={(page==='edit'?tab!=='presenter'&&tab!=='motion':clipTool==='text')&&!focusMode&&!playing} disabled={!!busy||!!dialog||presenter.active} selectedLayerId={page==='edit'?selectedLayer?.id??null:clipText} select={id=>{if(page==='edit')selectItems(id?[{kind:'layer',id}]:[]);else if(id)setClipText(id);}} change={change} beginEdit={beginTimelineEdit} endEdit={endTimelineEdit}/><PreviewPresenterControls project={project} frame={frame} previewWidth={previewWidth} enabled={page==='edit'&&tab==='presenter'&&!focusMode} disabled={!!busy||!!dialog||presenter.active} change={change} beginEdit={beginTimelineEdit} endEdit={endTimelineEdit}/><PreviewMotionControls project={project} frame={frame} previewWidth={previewWidth} selectedLayerId={page==='edit'?selectedMotionLayerId:'primary'} cropOnly={page==='overview'} enabled={page==='edit'?tab==='motion'&&panel==='settings'&&!focusMode:clipTool==='crop'&&!playing} disabled={!!busy||!!dialog} select={(clipId,layerId)=>{if(page==='overview')return;clearWordSelection();setSelectedIds([clipId]);setSelectedZoom(null);setSelectedMotionLayerId(layerId);setSelectedMotionTrackId(null);setFocusMode(false);setTab('motion');}} change={change} beginEdit={beginTimelineEdit} endEdit={endTimelineEdit}/>{page==='overview'&&clipTool==='zoom'&&selectedZoom&&!playing&&zoomClip?<ZoomRing project={project} clipId={zoomClip} zoomId={selectedZoom} frame={frame} previewWidth={previewWidth} change={change} beginEdit={beginTimelineEdit} endEdit={endTimelineEdit}/>:null}{page==='overview'&&!playing&&!clipTool?<button type="button" className="sx-playbtn" tabIndex={-1} aria-label="Play the video" disabled={locked} onClick={playPause}><Icon name="play"/></button>:null}{focusMode&&zoom?<div className="focus-crosshair" role="button" aria-label="Choose zoom focus point" tabIndex={0} onKeyDown={e=>{if(e.key==='Escape')setFocusMode(false);}} onClick={e=>{const box=e.currentTarget.getBoundingClientRect(),a=project.assets.find(v=>v.id===clip?.assetId);if(!a)return;const padding=Math.min(project.presentation.padding+project.presentation.inset,Math.min(project.output.width,project.output.height)*.45),fit=Math.min((project.output.width-padding*2)/a.width!,(project.output.height-padding*2)/a.height!),w=a.width!*fit/project.output.width*box.width,h=a.height!*fit/project.output.height*box.height;changeZoom(z=>({...z,x:Math.max(0,Math.min(1,(e.clientX-box.left-(box.width-w)/2)/w)),y:Math.max(0,Math.min(1,(e.clientY-box.top-(box.height-h)/2)/h))}));setFocusMode(false);}}><span className="focus-hint">Click the point you want to zoom toward · Esc to cancel</span></div>:null}</div></div><PlayBar frame={frame} duration={duration} fps={project.output.fps} playing={playing} playPause={playPause} seek={seek} disabled={locked} shuttle={playing&&shuttleRate!==1?<span className="sx-s sx-num" aria-live="polite">{shuttleRate<0?'Back, ':''}{Math.abs(shuttleRate)}×</span>:null} shape={<ShapeButton project={project} change={change} disabled={!!busy||locked} safeZones={safeZones} setSafeZones={setSafeZones} shapes={others}/>}/></section></div>
      {page==='overview'?<div className="sx-under">{isEmptyVideo(project)?<EmptyVideo watched={front} disabled={!!busy||locked} record={recordNew} add={()=>beginImport('video')} plan={()=>setPage('storyboard')}/>:<><ClipStrip project={project} frame={frame} playing={playing} selected={selectedIds} pick={pickClip} disabled={!!busy||locked}/>
        {selectedIds.length?<ClipCard project={project} selected={selectedIds} frame={frame} tool={clipTool} setTool={setClipTool} change={change} seek={seek} pause={pause} say={say} pick={setSelectedIds} close={()=>{setSelectedIds([]);setClipTool(null);}} openTimeline={()=>{setTab('clip');setPage('edit');setPanel('settings');}} beginEdit={beginTimelineEdit} endEdit={endTimelineEdit} trim={editTimelineClip} textId={clipText} setText={setClipText} zoomId={selectedZoom} setZoom={setSelectedZoom} disabled={!!busy||!!dialog||locked}/>
        :<ReadyCard project={project} checks={ready.checks} error={ready.error} go={fix} watched={front}/>}</>}</div>:null}
      <div className="editor-timeline-shell" hidden={page!=='edit'} style={{'--timeline-height':`${timelineHeight}px`} as React.CSSProperties}><div className="timeline-resize" role="separator" aria-label="Resize timeline" aria-orientation="horizontal" aria-valuenow={timelineHeight} aria-valuemin={150} aria-valuemax={timelineMax} tabIndex={0} onPointerDown={event=>{timelineResize.current={startY:event.clientY,height:timelineHeight};event.currentTarget.setPointerCapture(event.pointerId);event.preventDefault();}} onLostPointerCapture={()=>{timelineResize.current=null;}} onKeyDown={event=>{if(event.key==='ArrowUp'||event.key==='ArrowDown'){event.preventDefault();setTimelineHeight(value=>Math.max(150,Math.min(timelineMax,value+(event.key==='ArrowUp'?12:-12))));}}}/><Timeline selectedBeatIds={selectedBeatIds} selectBeats={selectBeats} recordBeats={ids=>void recordBeats(ids)} recording={!!manual.active||manual.working} beforeServerEdit={saveAll} afterServerEdit={()=>void adoptAgentEdit()} selectedLayerId={selectedLayer?.id??null} selectedItems={selectedItems} selectItems={selectItems} playPause={playPause} selectLayer={id=>selectItems(id?[{kind:'layer',id}]:[])} notify={(text,error)=>say(text,error)} words={words} selectedWordIds={wordSelection.ids} selectWord={selectWord} deleteWords={deleteWords} cleanUp={cleanUp} automationView={automationView} toggleAutomation={()=>setAutomationView(v=>!v)} changeProject={change} punchIn={manual.active?undefined:beginPunch} project={project} frame={frame} selectedIds={selectedIds} selectedZoom={selectedZoom} selectedMotionLayerId={selectedMotionLayerId} selectedMotionTrackId={selectedMotionTrackId} selectMotion={(clipId,layerId,trackId)=>{clearWordSelection();setSelectedIds([clipId]);setSelectedZoom(null);setSelectedMotionLayerId(layerId);setSelectedMotionTrackId(trackId);setFocusMode(false);setTab('motion');setPanel('settings');}} editMotion={editTimelineMotion} editMotionLayer={editTimelineMotionLayer} onTyping={editTyping} setShot={(from,to,patch)=>change(p=>setShotRange(p,from,to,patch))} selectClip={(clipId,multiple)=>{clearWordSelection();setSelectedIds(ids=>multiple?(ids.includes(clipId)?ids.filter(v=>v!==clipId):[...ids,clipId]):[clipId]);setSelectedZoom(null);setSelectedMotionLayerId('primary');setSelectedMotionTrackId(null);setFocusMode(false);setTab('clip');setPanel('settings');}} selectZoom={(clipId,zoomId)=>{clearWordSelection();setSelectedIds([clipId]);setSelectedZoom(zoomId);setSelectedMotionTrackId(null);setTab('zoom');setFocusMode(false);setPanel('settings');}} seek={seek} split={split} selectMixed={selectMixed} shuttle={shuttle} keysAllowed={editPageOwnsKey} remove={()=>{if(!wordSelection.ids.length)removeSelection();}} append={()=>beginImport('video')} reorder={reorder} addZoom={addZoom} openMedia={()=>setPanel('media')} editZoom={editTimelineZoom} editClip={editTimelineClip} beginEdit={beginTimelineEdit} endEdit={endTimelineEdit} showInspector={showInspector} disabled={!!busy||!!dialog||presenter.active}/></div></div></div></>:<div className="empty-preview">{!busy&&!projects.length?null:<><h2>Studio</h2><p>{busy??'The Studio could not open this video.'}</p>{!busy?<button className="subtle-button" onClick={()=>location.reload()}>Try again</button>:null}</>}</div>}
  {project&&shownPanel?<StudioTab front={front&&!chooserShown} pick={`${shownPanel}:${shownPanel==='tool'?sideTool?.id:''}:${asked}`} onClose={closePanel} title={heading.title} detail={heading.detail} steps={heading.steps}>
    {shownPanel==='details'?<DetailsPanel project={project} durationFrames={duration} campaign={videoCampaign?.videoId===project.id?videoCampaign.campaign:null} setStatus={setStatus} openProject={()=>setPage('project')} makeProject={makeStudioProject} openVideo={videoId=>navigate(async()=>{await openProject(videoId);})} shapes={others} costs={costs} seeCharges={()=>setPanel('cost')}/>
    :shownPanel==='cost'?<CostPanel projectId={project.id} costs={costs}/>:shownPanel==='scene'?scenePanel:shownPanel==='cast'?<CastPanel project={project} memberId={pickedCast!} change={change} openScene={openBeat} close={closePanel} say={say}/>
    :shownPanel==='tool'?<div ref={setSideHost} className="sx-toolhost"/>:shownPanel==='media'?<BrowserPanel add={item=>void importFromBrowser(item)} disabled={!!busy||!!dialog||locked} notify={say}/>
    :selectedLayer?<div className="inspector-container"><LayerInspector project={project} layerId={selectedLayer.id} change={change} close={()=>selectItems([])}/></div>
    :<><nav className="sx-chips sx-paneltabs" aria-label="Settings">{panelTabs.map(name=><button type="button" key={name} className="sx-chip" aria-pressed={tab===name} data-studio-settings={name} onClick={()=>{setTab(name);setFocusMode(false);}}>{panelWords[name]}</button>)}</nav><div className="inspector-container"><Inspector savedLooks={savedLooks} tab={tab} project={project} presenter={presenter} retainedPresenterAssets={retainedPresenterAssets} onUseRetainedPresenter={useRetainedPresenter} startPresenterRecording={startPresenterRecording} clip={clip} zoom={zoom} motionSelection={{layerId:selectedMotionLayerId,trackId:selectedMotionTrackId}} selectMotionLayer={id=>{setSelectedMotionLayerId(id);setSelectedMotionTrackId(null);}} selectMotionTrack={setSelectedMotionTrackId} change={change} changeClip={changeClip} changeZoom={changeZoom} importMedia={beginImport} selectZoom={setSelectedZoom} removeZoom={()=>{if(zoom)changeClip(c=>({...c,zooms:c.zooms.filter(z=>z.id!==zoom.id)}));setSelectedZoom(null);}} focus={()=>{if(clip&&zoom){pause();const s=schedule.find(v=>v.clip.id===clip.id)!;seek(s.startFrame);setFocusMode(true);}}} reorder={offset=>{if(!clip)return;const at=project.clips.findIndex(c=>c.id===clip.id),target=project.clips[at+offset];if(target)reorder(clip.id,target.id);}} append={append} busy={!!busy} frame={frame} selectedClipIds={selectedIds} seek={seek} setBusy={setBusy} notify={say} newRecordingProject={newRecordingProject} selectedWordIds={wordSelection.ids} selectWord={selectWord} clearWordSelection={clearWordSelection} deleteWords={deleteWords} transcription={transcription} importedSource={importedSource}/></div></>}</StudioTab>:null}</div>
  {project?<ScenesDialogs dialog={scenesDialog} close={()=>setScenesDialog(null)} project={project} change={change} beforeServerEdit={saveAll} afterServerEdit={()=>void adoptAgentEdit()} say={say}/>:null}
  {project&&addingCast?<AddToCast project={project} change={change} close={()=>setAddingCast(false)} added={memberId=>{setPickedCast(memberId);setPanel('cast');}}/>:null}
  {dialog==='delete'&&project?<Modal title={`Delete “${project.title}”?`} description="It moves to the trash. Links you shared to it stop working." close={closeDialog} className="sx-dialog"><div className="modal-actions"><button type="button" className="sx-b" data-autofocus="" disabled={!!busy} onClick={closeDialog}>Cancel</button><button type="button" className="sx-b is-main is-danger" disabled={!!busy} onClick={()=>void deleteVideo()}>Delete</button></div></Modal>:null}
  {fileDrag&&!showAppSettings?<div className="file-drop-overlay" role="status"><div><strong>{busy||dialog?'Finish what’s open first':'Drop it to add it'}</strong><span>Video goes at the end. Sound gets a row of its own. A picture becomes the background.</span></div></div>:null}
  <input ref={fileInput} className="file-input" type="file" aria-label="Import media" onChange={onImport}/>{busy?<div className="busy-status" role="status">{busy}…</div>:null}
  {dialog==='navigate'?<Modal title="Save your changes first?" description="This video has changes that aren’t saved yet." close={closeDialog} className="sx-dialog"><div className="modal-actions"><button type="button" className="sx-b is-quiet" disabled={!!busy} onClick={closeDialog}>Keep editing</button><button type="button" className="sx-b" disabled={!!busy} onClick={()=>{const destination=pendingProject;profileEditor.current?.discard();if(destination==='action'){const action=pendingNavigation.current;pendingNavigation.current=null;setDialog(null);setPendingProject(null);if(action)void action();}else if(destination==='recording'&&pendingRecording){openRecordingProject(pendingRecording);}else if(destination==='new'&&project){const next={...project,id:id(),title:'Untitled video'};load(next,null);setSaved('');closeDialog();}else if(destination)void openProject(destination);}}>Go without saving</button><button type="button" data-autofocus="" className="sx-b is-main" disabled={!!busy} onClick={async()=>{const destination=pendingProject;if(!await saveAll())return;if(destination==='action'){const action=pendingNavigation.current;pendingNavigation.current=null;setDialog(null);setPendingProject(null);if(action)await action();}else if(destination==='recording'&&pendingRecording){openRecordingProject(pendingRecording);}else if(destination==='new'&&currentRef.current){load({...currentRef.current,id:id(),title:'Untitled video'},null);setSaved('');closeDialog();}else if(destination)await openProject(destination);}}>Save and go</button></div></Modal>:null}
  
  {dialog==='presets'&&project?<Modal title="Saved looks" close={closeDialog} className="sx-dialog">{savedLooks}</Modal>:null}
  {dialog==='new-project'?<Modal title="New video" close={closeDialog} className="sx-dialog is-560"><NewProjectPanel close={closeDialog} created={(id,brief)=>{closeDialog();setProjects(list=>[{id,title:''},...list]);if(brief)setAgentBrief({projectId:id,text:brief});navigate(async()=>{await openProject(id);});}}/></Modal>:null}
  {dialog==='record'?<RecordDialog close={()=>{setPunch(null);if(!manual.active)manual.clearShare();closeDialog();}}
    inputs={project?.storyboard?.inputs??null} setInputs={project?.storyboard?patch=>change(p=>p.storyboard?{...p,storyboard:{...p.storyboard,inputs:{...(p.storyboard.inputs??{}),...patch}}}:p):undefined} punch={punch} recording={manual} start={async options=>{await startManualRecording(options);}} open={session=>void openManualProject(session)}/>:null}
  {project&&provisionalId!==project.id?<ShareDialog shareableType="studio_video" shareableId={project.id} open={shareOpen} onOpenChange={setShareOpen} makeVideoRender={isDesktopApp()?async()=>{if(!await saveAll())return {error:'Save the video first: it could not be saved.'};const p=currentRef.current;if(!p)return null;return startShareRender(p,{request,bridge:studioLocalExport});}:undefined}/>:null}
  {dialog==='export'&&project?<ExportDialog project={project} waiting={exportWaiting} job={exportHere.job} otherExport={exportHere.other} notice={exportNotice} receipt={exportReceipt} size={exportSize} setSize={setExportSize} output={exportProject()?.output??project.output} durationFrames={duration} busy={!!busy||running} filing={provisionalId===project.id?{fraction:manual.filing[project.id]?.fraction??0,...(manual.filing[project.id]?.failed?{failed:manual.filing[project.id]!.failed}:{})}:null} retryFiling={()=>void manual.refile(project.id)} start={choice=>void startExport(choice)} continueHere={async (jobId,suggestedName)=>{try{await continueOnComputer(jobId,suggestedName,{request,bridge:studioLocalExport,pick:name=>studioLocalExport.pickDestination(name)});return null;}catch(e){return studioRefusal(e).message;}}} cancel={async()=>{const current=exportHere.job;if(!current)return false;if(current.where==='computer')void studioLocalExport.cancel(current.id).catch(()=>undefined);try{const v=await request<{job:EditorJob}>(`/api/account/studio/jobs/${current.id}/cancel`,{});setJob(v.job);return true;}catch{return false;}}} close={()=>{setExportNotice(null);closeDialog();}} beforeServerEdit={saveAll} openVideo={id=>{closeDialog();void openProject(id);}} say={say}/>:null}
  </div>
  {chooserShown?<ProjectChooser currentProjectId={project?.id??null} currentTitle={project?.title} refreshKey={`${projects.length}:${project?.id}:${saved.length}`} disabled={!!busy||presenter.active} canClose={!!project} close={()=>setChooserOpen(false)}
    onProject={(projectId,to)=>navigate(async()=>{if(to==='project'&&projectId!==currentRef.current?.id)pendingProjectPage.current=projectId;if(await openProject(projectId))setChooserOpen(false);else pendingProjectPage.current=null;})} onRecord={()=>{setChooserOpen(false);setPunch(null);setDialog('record');void manual.refreshSessions();}} onNew={()=>{setChooserOpen(false);setDialog('new-project');}} onStudioProject={showStudioProject} onRenameCurrent={title=>change(p=>({...p,title}))}
    onDeleted={videoDeleted}/>:null}
  </main></SideToolContext.Provider>;
}

/**
 * The film's name in the header: click to rename, Enter saves, Esc cancels. `card`: in a card header's breadcrumb,
 * in the header's own type (it is outside the Studio's stylesheet there).
 */
function TitleField({ title, rename, disabled, card = false, startRename = 0 }: { title: string; rename: (title: string) => void; disabled?: boolean; card?: boolean; /** A new number starts renaming (More › Rename). */ startRename?: number }) {
  const [draft, setDraft] = useState<string | null>(null), asked = useRef(startRename);
  // After the menu that asked has closed and given the focus back.
  useEffect(() => { if (asked.current === startRename) return; asked.current = startRename; const timer = setTimeout(() => setDraft(title), 60); return () => clearTimeout(timer); }, [startRename]); // eslint-disable-line react-hooks/exhaustive-deps
  const commit = () => { const next = draft?.trim(); setDraft(null); if (next && next !== title) rename(next); };
  if (draft !== null) return <input className={card ? 'h-6 w-[min(340px,40vw)] min-w-0 rounded bg-foreground/[0.06] px-1 font-medium text-foreground outline-none' : 'hdr-title-input'} aria-label="Video name" autoFocus value={draft} maxLength={250} onFocus={e => e.currentTarget.select()} onChange={e => setDraft(e.target.value)} onBlur={commit}
    onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); commit(); } else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setDraft(null); } }} />;
  return <button className={card ? 'hdr-title h-6 min-w-0 rounded px-1 text-left font-medium leading-6 text-foreground hover:bg-foreground/[0.06] disabled:opacity-100' : 'hdr-title'} title={`${title} · click to rename`} aria-label={`Video name: ${title}. Rename`} disabled={disabled} onClick={() => setDraft(title)}><span className={card ? 'block truncate' : undefined}>{title}</span></button>;
}

type MoreItem = { separator: true } | { separator?: undefined; label: string; hint?: string; disabled?: boolean; danger?: boolean; run: () => void };
/** What else can be done with the video, in the app's own menu. */
function HeaderMenu({ items }: { items: MoreItem[] }) {
  return <DropdownMenu><DropdownMenuTrigger asChild><button type="button" className="hdr-more" aria-label="More" title="More" data-studio-more=""><Icon name="more"/></button></DropdownMenuTrigger>
    <DropdownMenuContent align="end" className="min-w-52">{items.map((item, i) => item.separator ? <DropdownMenuSeparator key={i}/> : <DropdownMenuItem key={item.label} disabled={item.disabled} className={item.danger ? 'text-destructive focus:text-destructive' : undefined} onSelect={item.run}>{item.label}{item.hint ? <DropdownMenuShortcut>{item.hint}</DropdownMenuShortcut> : null}</DropdownMenuItem>)}</DropdownMenuContent></DropdownMenu>;
}
