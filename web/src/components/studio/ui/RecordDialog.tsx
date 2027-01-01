import { sizeWords, type LocalTakeRow } from '../record/local-takes';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Switch } from '@/components/ui/switch';
import { cn } from '@/lib/utils';
import { Icon, type IconName } from './icons';
import { clockLabel, recentRecordings, type DesktopApp, type LiveTrackStatus, type RecordingView, type DesktopDisplay, type DeviceOption, type RecorderPermissionName, type ScreenChoice, type TakePlacement } from '../record';
import { importSlides, request } from './client';
import type { EditorAsset } from '@/lib/studio/engine/contracts';
import { libraryDeck, type PresentedDeck } from '../record/slides';
import { localDeckRefusal, readLocalDeck } from '../record/local-deck';
import { SlidesPresenter } from '../prompter/SlidesPresenter';
import { Modal, StudioSelect } from './controls';
import type { TrackInputs } from '@/lib/studio/engine/storyboard';
import type { TakeRole } from '../record/types';
import { camerasNow, COUNTDOWN_SECONDS, countdownLine, microphoneNow, missingLine, readyLine, startCameras, startWord } from '../record/inputs';
import { MORE_CAMERAS_NEED_UPDATE } from '../record/desktop';
import { CameraPictures } from './CameraPictures';
import { InputsForm, INPUTS_LINE } from './InputsForm';
import type { ManualRecording, RecordingSession, RecordingStart } from './useManualRecording';
import { plainStep } from './record-steps';
import { studioRecorder } from '@/lib/tauri-bridge';
import { Bar } from './ExportLocal';
import type { PrompterHandoff } from '@/lib/studio/prompter/channel';
import { recordingController } from '../record/controller';
import { linesOf, type ScriptLine } from '@/lib/studio/prompter/follow';
import { NOTHING_HEARD } from '@/lib/studio/prompter/live-words';
import { PrompterPanel } from '../prompter/PrompterPanel';
import { PrompterSetup } from '../prompter/PrompterSetup';
import { usePrompterContent, type PrompterStore } from '../prompter/usePrompterContent';

/*
 * The Record window: what to record, then the take while it records, then the take while it is saved.
 *
 * Setting up is one short list: what to record first (a share, a window or a display), then the other sources, each
 * with its switch, its device behind Change; what the person will say has a step of its own (Your script). Under it,
 * where the take goes, and Start with what still stands in its way said beside it. Recording shows the time, the
 * microphone's level and Stop. Saving shows each file's progress. Styles: studio-next.css (`sx-` and `rd-`). The recorder itself is ../record and ./useManualRecording.
 */

/** A take for the open edit: replaces fromFrame..toFrame (equal = inserted there), or goes into storyboard beats. */
export type PunchTarget = { projectId: string; fromFrame: number; toFrame: number; label: string; deckId?: string;
  /** Recording into storyboard beats: their ids, and their lines for the teleprompter. */
  beatIds?: string[]; prompter?: { text: string; seconds?: number; label?: string }[] };
/** What the dialog adds for its two steps: the prompter's content, and whether the floating control can show it. */
type Extra = { store: PrompterStore; panel: boolean | null };
/** Whether this desktop build shows the script and checklist in the floating control (null while asking). */
function useControlPanel(desktop: boolean): boolean | null {
  const [has, setHas] = useState<boolean | null>(null);
  useEffect(() => { if (!desktop) return; let alive = true; void studioRecorder.hasControlPanel().then(v => { if (alive) setHas(v); }); return () => { alive = false; }; }, [desktop]);
  return desktop ? has : false;
}

type Props = {
  /** The open video's "Cameras and mic": this window uses and changes the same ones. Without them, this computer's own. */
  inputs?: TrackInputs | null;
  setInputs?: (patch: Partial<TrackInputs>) => void;
  recording: ManualRecording;
  /** Set when recording a punch-in (or storyboard beats) for the open edit. */
  punch?: PunchTarget | null;
  start: (options: RecordingStart) => Promise<void>;
  open: (session: RecordingSession) => void;
};

const prefsKey = 'ni:studio:record-prefs-v1';
type Prefs = { microphone: boolean; microphoneId: string; camera: boolean; cameraId: string; scriptId: string; screenKey: string; systemAudio: boolean; shareSound: boolean; slides: boolean; deckId: string; /** Cameras, microphone and count with no video open. */ inputs?: TrackInputs; /** Show the script and the points while recording (they are kept either way). */ script: boolean };
const defaults: Prefs = { microphone: true, microphoneId: '', camera: true, cameraId: '', scriptId: '', screenKey: '', systemAudio: false, shareSound: true, slides: false, deckId: '', script: true };
type ScriptSummary = { id: string; title: string; beats: { text: string; seconds?: number; label?: string }[]; updatedAt: string };
/** Cameras chosen in "Cameras and mic" are on in this window (and off when none is). */
export function rememberCamera(camera: boolean) {
  try { localStorage.setItem(prefsKey, JSON.stringify({ ...readPrefs(), camera })); } catch { /* preference only */ }
}
/** This computer's own choices: kept as the video's are, or the one camera and microphone kept before there were more
 *  (only while they are connected: they were kept without a name to say is missing). */
function ownInputs(prefs: Prefs, cameras: DeviceOption[], microphones: DeviceOption[]): TrackInputs {
  if (prefs.inputs) return prefs.inputs;
  const camera = cameras.find(c => c.id === prefs.cameraId), microphone = microphones.find(m => m.id === prefs.microphoneId);
  return { ...(camera ? { cameras: { A: { deviceId: camera.id, name: camera.name } } } : {}), ...(microphone ? { microphone: { deviceId: microphone.id, name: microphone.name } } : {}) };
}
function readPrefs(): Prefs { try { return { ...defaults, ...JSON.parse(localStorage.getItem(prefsKey) ?? '{}') as Partial<Prefs> }; } catch { return defaults; } }
const terminal = (session: RecordingSession) => ['completed', 'failed', 'cancelled', 'interrupted'].includes(session.status);
/** The app's own windows: recording them would put this dialog (and a teleprompter) in the picture. */
const ownApp = (app: { bundleId: string; appName: string }) => /dial8|nativeintelligence|native-intelligence/i.test(app.bundleId) || /^Native Intelligence/i.test(app.appName);

type ScreenOption = { key: string; group: string; label: string; detail: string; choice: ScreenChoice; ownApp: boolean };
/** The desktop picker's rows: each display, then every app's windows (by app name). */
export function screenOptions(displays: DesktopDisplay[], apps: DesktopApp[]): ScreenOption[] {
  const rows: ScreenOption[] = displays.map(display => ({ key: `display:${display.displayId}`, group: 'Displays', label: display.name || 'Display', detail: display.width && display.height ? `Whole display · ${display.width} × ${display.height}` : 'Whole display', choice: { kind: 'display', displayId: display.displayId }, ownApp: false }));
  for (const app of apps) for (const window of app.windows) rows.push({ key: `window:${window.windowId}`, group: app.appName, label: !window.title || window.title === app.appName ? app.appName : window.title, detail: `${app.appName} window`, choice: { kind: 'window', windowId: window.windowId }, ownApp: ownApp(app) });
  return rows;
}
/** The remembered choice: the same display, or a window of the same app (window ids change between launches). */
function rememberedKey(options: ScreenOption[], apps: DesktopApp[], saved: string): string {
  if (options.some(option => option.key === saved)) return saved;
  const bundle = saved.startsWith('app:') ? saved.slice(4) : '';
  const app = bundle ? apps.find(item => item.bundleId === bundle && item.windows.length) : undefined;
  if (app) return `window:${app.windows[0]!.windowId}`;
  return options.find(option => option.choice.kind === 'display')?.key ?? options[0]?.key ?? '';
}

/** One source in the list: icon, name and state, Change (its device, under it) and its switch. */
function SourceRow({ icon, name, state, control, children, change, onChange, disabled }: { icon: IconName; name: string; state: React.ReactNode; control?: React.ReactNode; children?: React.ReactNode; change?: string; /** Change opens something else. */ onChange?: () => void; disabled?: boolean }) {
  const [open, setOpen] = useState(false);
  return <li className="sx-li rd-row">
    <Icon name={icon} />
    <div className="sx-main"><p className="sx-t">{name}</p><p className="sx-s">{state}</p></div>
    {change && onChange ? <button type="button" className="sx-b is-sm is-quiet" aria-label={`${change}: ${name}`} disabled={disabled} onClick={onChange}>{change}</button>
      : change && children ? <button type="button" className="sx-b is-sm is-quiet" aria-expanded={open} aria-label={`${change}: ${name}`} disabled={disabled} onClick={() => setOpen(!open)}>{change}</button> : null}
    {control}
    {children && (open || !change) ? <div className="rd-detail">{children}</div> : null}
  </li>;
}
/** The app's switch, labelled for a screen reader by the row it sits in. */
function RowSwitch({ checked, label, disabled, onChange }: { checked: boolean; label: string; disabled?: boolean; onChange: (value: boolean) => void }) {
  return <Switch className="st-app-switch" aria-label={label} checked={checked} disabled={disabled} onCheckedChange={onChange} />;
}
function Meter({ level }: { level: number | null | undefined }) {
  return <span className="rd-meter" role="meter" aria-label="Microphone level" aria-valuemin={0} aria-valuemax={1} aria-valuenow={level ?? 0}><span style={{ width: `${Math.round(Math.max(0, Math.min(1, level ?? 0)) * 100)}%` }} /></span>;
}
/** The teleprompter while recording: one line at a time, Next and Retake marking the take. */
function Prompter({ lines, recording, mark }: { lines: { text: string; label?: string }[]; recording: boolean; mark: (value: { beat?: number; retake?: number }) => void }) {
  const [index, setIndex] = useState(0), line = lines[Math.min(index, lines.length - 1)];
  if (!line) return null;
  const next = () => { if (index >= lines.length - 1) return; mark({ beat: index + 1 }); setIndex(index + 1); };
  return <div className="rec-prompter" aria-live="polite">
    <span className="rec-prompter-count">{line.label ? `${line.label} · ` : ''}{index + 1} / {lines.length}</span>
    <p>{line.text}</p>
    {lines[index + 1] ? <small>Next: {lines[index + 1]!.text.slice(0, 90)}{lines[index + 1]!.text.length > 90 ? '…' : ''}</small> : null}
    <div className="rec-prompter-actions"><button type="button" className="sx-b is-sm" disabled={!recording || index === 0} onClick={() => setIndex(index - 1)}>Back</button><button type="button" className="sx-b is-sm" disabled={!recording} onClick={() => mark({ retake: index })}>Retake line</button><button type="button" className="sx-b is-sm is-main" disabled={!recording || index >= lines.length - 1} onClick={next}>Next line</button></div>
  </div>;
}

/** Each uploading file's icon. */
const ROLE_ICONS: Record<string, IconName> = { screen: 'screen', camera: 'camera', 'camera-1': 'camera', 'camera-2': 'camera', 'camera-3': 'camera', microphone: 'mic', 'system-audio': 'audio' };
/**
 * Each file of the take on its way up: name, bar, how far. Read loosely (the recorder may add fields, and may report
 * while the take still records), so an item needs only a role or a label and a fraction.
 */
function Uploads({ items, again }: { items: ReadonlyArray<Upload>; again: (role: Upload['role']) => void }) {
  const several = items.some(item => item.role?.startsWith('camera-'));
  return <ul className="sx-card rd-list" aria-label="Files being saved">{items.map((item, index) => {
    const fraction = Math.max(0, Math.min(1, Number(item.fraction) || 0)), done = !item.failed && (!!item.done || fraction >= 1), name = fileWords(item, several), percent = Math.round(fraction * 100);
    return <li key={item.role ?? index} className="sx-li">
      <Icon name={ROLE_ICONS[item.role ?? ''] ?? 'file'} /><div className="sx-main"><p className="sx-t">{name}</p></div>
      {done || item.failed ? null : <Bar label={`${name} saved`} percent={percent} />}<span className={item.failed ? 'sx-s is-amber' : 'sx-s'} title={item.failed}>{item.failed ? 'Not saved yet' : !done ? `${percent}%` : item.upTo === undefined ? 'Saved' : `Saved, up to ${clockLabel(item.upTo * 1000)}`}</span>
      {item.failed ? <button type="button" className="sx-b is-sm" onClick={() => again(item.role)}>Try again</button> : null}
    </li>;
  })}</ul>;
}
const FILE_WORDS: Record<string, string> = { screen: 'Your screen', camera: 'Camera', microphone: 'Your voice', 'system-audio': 'Sound' };
type Upload = { role?: string; label?: string; device?: string; fraction?: number; done?: boolean; failed?: string; upTo?: number };
/** "Your screen", "Camera B, Desk camera" (one camera alone is just "Camera"). */
function fileWords(item: Upload, several: boolean): string {
  if (several && item.role?.startsWith('camera')) return [item.role === 'camera' ? 'Camera A' : item.label, item.device].filter(Boolean).join(', ');
  return FILE_WORDS[item.role ?? ''] ?? item.label ?? item.role ?? 'File';
}

const shortName = (item: Upload) => item.role?.startsWith('camera-') ? item.label ?? 'Camera' : item.role === 'camera' ? 'Camera A' : item.role === 'microphone' ? 'your voice' : 'the sound';
const shortNames = (items: ReadonlyArray<Upload>) => items.map(shortName).join(' and ');
/** What happens to files that were not saved: kept on a Mac, only in the open tab of a browser. */
function unsavedLine(items: ReadonlyArray<Upload>, mac: boolean): string {
  const names = shortNames(items), one = items.length === 1, it = one ? 'it' : 'them', start = `${names.charAt(0).toUpperCase()}${names.slice(1)} ${one ? 'is' : 'are'} still`;
  return mac ? `${start} on this Mac, so nothing is lost. The video can be put together without ${it}, and you can add ${it} later.`
    : `${start} in this tab. The video can be put together without ${it}, but ${one ? 'it' : 'they'} can’t be added later.`;
}

/** The window. `close` is the window's; the rest is the recorder's. */
export function RecordDialog({ close, ...outer }: Props & { close: () => void }) {
  // The script and checklist, shared by the setup and the take (kept on the Studio for the next take).
  const store = usePrompterContent(outer.punch?.projectId);
  const panel = useControlPanel(outer.recording.recorderState.state === 'desktop');
  const [script, setScript] = useState(false), [choosing, setChoosing] = useState(false);
  const props: Props & Extra = { ...outer, store, panel };
  const rec = props.recording, session = rec.active ?? rec.selected;
  const live = !!session && !terminal(session);
  const title = live ? (session.status === 'finalizing' ? 'Saving your recording' : 'Recording') : script ? 'Your script' : choosing ? 'Cameras and mic' : 'Record';
  // Escape during the count is its Cancel: back to what was chosen, with nothing recorded.
  const counting = live && session.status === 'countdown' ? session.id : null, leave = counting ? () => void rec.cancel(counting) : close;
  return <Modal title={title} close={leave} className="sx-dialog rd-dialog">{live && session ? <LiveTake session={session} close={close} {...props} /> : <Setup {...props} script={script} setScript={setScript} choosing={choosing} setChoosing={setChoosing} />}</Modal>;
}

/**
 * While a take records, one calm line about where it is: saved as it records, or, only when something is wrong, which
 * track and what happens to it. The person is recording; this is not a dashboard. Null when the recorder does not
 * upload as it records (the Mac app's recorder, an older server).
 */
export function savedLine(tracks: ReadonlyArray<LiveTrackStatus>): { tone: 'ok' | 'quiet' | 'warn'; text: string } | null {
  if (!tracks.length) return null;
  const named = (list: ReadonlyArray<LiveTrackStatus>) => list.map(track => track.label.toLowerCase()).join(' and ');
  const failed = tracks.filter(track => track.state === 'failed'), retrying = tracks.filter(track => track.state === 'retrying');
  const why = failed[0]?.error?.trim().replace(/\.$/, '');
  if (failed.length) return { tone: 'warn', text: `It stopped saving the ${named(failed)}${why ? `: ${why.charAt(0).toLowerCase()}${why.slice(1)}` : ''}. What was saved so far is kept.` };
  if (retrying.length) { const waiting = Math.round(Math.max(...retrying.map(track => track.unsavedSeconds || 0)));
    return { tone: 'warn', text: `Connection dropped. Kept here${waiting >= 2 ? ` (${waiting} s so far)` : ''}, and it goes up when the connection is back.` }; }
  if (tracks.some(track => track.state === 'local')) return { tone: 'quiet', text: 'Kept on this computer. It uploads after Stop.' };
  if (tracks.some(track => track.state === 'connecting')) return { tone: 'quiet', text: 'Connecting…' };
  // Going up, but not every recorder hands its pieces over as often as asked (WebKit can hold them): "saved" only
  // when little is still on this computer.
  const unsent = Math.round(Math.max(0, ...tracks.filter(track => track.state === 'live').map(track => track.unsavedSeconds || 0)));
  if (unsent > UNSENT_OK_SECONDS) return { tone: 'quiet', text: `Saving as you record. ${unsent} s not sent yet.` };
  return { tone: 'ok', text: 'Saved as you record' };
}

/** Seconds recorded but not yet sent that still count as "saved as you record" (a piece or two on its way). */
export const UNSENT_OK_SECONDS = 5;

/** Prepared on the Studio after the upload: the files are up (or there were none to send from here). */
const uploadsDone = (uploads: ReadonlyArray<{ done?: boolean; fraction?: number }>) => uploads.every(item => item.done || (item.fraction ?? 0) >= 1);

/** Whether a teleprompter can show in this window without being in the picture, and its lines. */
function usePrompter(props: Props & Extra, option: ScreenOption | undefined, shown: boolean) {
  const rec = props.recording, kind = rec.recorderState.state;
  const [scripts, setScripts] = useState<ScriptSummary[]>([]);
  useEffect(() => { void request<{ scripts: ScriptSummary[] }>('/api/account/studio/scripts').then(result => setScripts(result.scripts ?? [])).catch(() => {}); }, []);
  const [appTitle] = useState(() => typeof document === 'undefined' ? '' : document.title);
  const allowed = kind === 'desktop' ? !!option && option.choice.kind === 'window' && !option.ownApp
    : kind === 'browser' && !!rec.share && (rec.share.surface === 'browser' || rec.share.surface === 'window' && (!appTitle || !rec.share.label.includes(appTitle)));
  const content = props.store.content;
  const beats = !!props.punch?.prompter?.length;
  // Switched off, the script and the points are kept and not shown. A scene's own lines always show: Next marks them.
  const lines: ScriptLine[] = useMemo(() => beats ? props.punch!.prompter! : shown ? linesOf(content.script) : [], [beats, props.punch, content.script, shown]);
  const items = useMemo(() => shown ? content.items : [], [shown, content.items]);
  return { scripts, lines, items, allowed, beats, has: beats || !!content.script.trim() || content.items.length > 0 };
}

function LiveTake({ session, close, ...props }: Props & Extra & { session: RecordingSession; close: () => void }) {
  const rec = props.recording, kind = rec.recorderState.state;
  // The teleprompter's script is the one chosen while setting up (remembered with the other choices).
  const [prefs] = useState(readPrefs);
  const options = useMemo(() => rec.targets ? screenOptions(rec.targets.displays, rec.targets.apps) : [], [rec.targets]);
  const option = rec.targets ? options.find(item => item.key === rememberedKey(options, rec.targets!.apps, prefs.screenKey)) : undefined;
  const prompter = usePrompter(props, option, prefs.script);
  const recording = session.status === 'recording', finishing = session.status === 'finalizing';
  useHandoff(recording ? rec.takeLive : null, prompter.lines, prompter.items);
  // Shown in this window (it is not in the picture): a browser's tab or window share, or a desktop window take on a
  // build whose floating control can't show it. A beats take keeps its one-line prompter, whose Next marks the beats.
  const following = kind === 'browser' ? 'browser' as const : rec.takeLive?.following === 'old-app' || props.panel === false ? 'old-app' as const : null;
  const inPage = prompter.allowed && !prompter.beats && following !== null && (prompter.lines.length > 0 || prompter.items.length > 0);
  // The deck of a browser take is presented here (the Mac's is presented in the floating control).
  const presenting = kind === 'browser' && (recording || session.status === 'countdown') ? rec.presenting : null;
  // Recording: the dialog gets out of the way, so the whole app can be used (and shown) while the take records. Stop
  // is the floating control's (or the browser's own bar, or the Studio's recording bar); "Show" brings this back. A
  // browser take that shows its script or its slides here keeps them: the browser has no floating control.
  const keepOpen = kind === 'browser' && (inPage || !!rec.presenting);
  // Leaving this page for what is shared (another window, another tab) puts it on screen in the video: from the
  // countdown on (it says to switch then), and at once when the page has already been left as recording starts.
  const slide = rec.slide;
  useEffect(() => {
    if (!presenting) return;
    const away = () => slide({ kind: 'hide' });
    const hidden = () => { if (document.visibilityState === 'hidden') away(); };
    if (document.visibilityState === 'hidden' || !document.hasFocus()) away();
    window.addEventListener('blur', away);
    document.addEventListener('visibilitychange', hidden);
    return () => { window.removeEventListener('blur', away); document.removeEventListener('visibilitychange', hidden); };
  }, [!!presenting, recording, slide]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (recording && !keepOpen && !closedOnRecord.has(session.id)) { closedOnRecord.add(session.id); close(); } }, [recording, keepOpen, session.id, close]);
  const uploads = rec.uploads as ReadonlyArray<Upload>;
  const unsaved = uploads.every(item => item.done || item.failed) ? uploads.filter(item => item.failed) : [];
  const counting = session.status === 'countdown', cameras = session.cameras ?? [], streams = counting ? rec.cameraStreams?.() ?? [] : [];
  // Finishing has two parts: the last of the files go up (short when they went up while recording), then the Studio
  // makes them a video, which it finishes on its own whether or not anyone watches.
  const uploading = finishing && (session.step === 'Uploading' || session.step === 'Saving the recording' || (uploads.length > 0 && !uploadsDone(uploads)));
  const preparing = finishing && !uploading, progress = Math.round(Math.max(0, Math.min(1, session.progress ?? 0)) * 100);
  const saved = recording ? savedLine(rec.liveTracks ?? []) : null;
  const says = session.status === 'preparing' ? (kind === 'browser' ? 'If the browser asks for the camera or microphone, allow it.' : 'Getting the screen, camera and microphone ready.')
    : session.status === 'countdown' ? 'Switch to what you’re recording.'
    : recording && rec.presenting ? (kind === 'desktop' ? 'Present from the floating control: Back and Next, or press the slide to show it. Clicking or typing in your app shows your app.' : 'Present here: Back and Next, or press the slide to show it. Going to what you shared shows it in the video.')
    : recording ? (kind === 'desktop' ? 'Use your app as usual. Your clicks and typing guide the zooms.' : 'Use what you’re sharing. Come back here to stop, or stop sharing in the browser.')
    : uploading ? 'You can close this, but leave the app open until everything says Saved. The video is then put together on its own and shows up with your others.'
    : 'You can close this. The video is put together on its own and shows up with your others.';
  // What a screen reader is told: the state in a few words, not the clock (it changes four times a second).
  const state = session.status === 'countdown' ? `Starting in ${Math.max(1, session.countdownRemaining ?? 1)}` : recording ? 'Recording' : uploading ? 'Uploading the last of the recording' : preparing ? `Making it a video: ${plainStep(session.step)}` : 'Getting ready';
  return <div className="xd-body">
    <span className="sr-only" role="status">{state}</span>
    {finishing ? null : <div className="rd-now" aria-hidden={session.status === 'countdown' ? true : undefined}>
      {session.status === 'countdown' ? <><span className="sx-s">Starting in</span><span className="rd-big">{Math.max(1, session.countdownRemaining ?? 1)}</span></>
        : recording ? <><span className="rd-big">{clockLabel(session.elapsedMs)}</span>{session.microphone ? <Meter level={session.level} /> : null}</>
        : <span className="sx-h">Getting ready</span>}
    </div>}
    {counting && cameras.length ? <CameraPictures cameras={cameras} streamOf={slot => streams.find(s => s.slot === slot)?.stream ?? null} /> : null}
    {counting && readyLine(cameras.length, session.microphone) ? <p className="sx-s rd-center">{readyLine(cameras.length, session.microphone)}</p> : null}
    {finishing && uploads.length ? <Uploads items={uploads} again={role => rec.retryFile(role as TakeRole)} /> : null}
    {finishing && unsaved.length ? <div className="sx-group"><p className="sx-s">{unsavedLine(unsaved, kind === 'desktop')}</p><div><button type="button" className="sx-b is-sm" onClick={rec.makeWithout}>Make it without {shortNames(unsaved)}</button></div></div> : null}
    {preparing ? <div className="sx-group"><p className="sx-s">{plainStep(session.step)}, {progress}%</p><Bar label="Preparing the video" percent={progress} /></div> : null}
    {saved ? <p className={cn(saved.tone === 'warn' ? 'sx-note is-warn' : 'sx-s rd-center')}>{saved.tone === 'warn' ? <Icon name="warning" /> : null}<span>{saved.text}</span></p> : null}
    <p className={cn('xd-say', !finishing && 'rd-center')}>{says}</p>
    {finishing && session.note ? <p className="sx-note is-warn"><Icon name="warning" /><span>{session.note}</span></p> : null}
    {prompter.allowed && prompter.beats && prompter.lines.length && (recording || session.status === 'countdown') ? <Prompter lines={prompter.lines} recording={recording} mark={rec.mark} /> : null}
    {presenting ? <div className="rec-prompter rd-prompter-live"><SlidesPresenter name={presenting.name} pages={presenting.pages} page={presenting.page}
      go={page => slide({ kind: 'go', page })} show={() => slide({ kind: 'show' })} /></div> : null}
    {inPage && following && (recording || session.status === 'countdown') ? <div className="rec-prompter rd-prompter-live"><PrompterPanel lines={prompter.lines} items={prompter.items} heard={NOTHING_HEARD} following={following} /></div> : null}
    <div className="sx-foot xd-foot"><span className="sx-push" />
      {session.status === 'preparing' || session.status === 'countdown' ? <button type="button" className="sx-b" onClick={() => void rec.cancel(session.id)}>Cancel</button> : null}
      {counting ? <button type="button" className="sx-b is-main" data-autofocus="" onClick={() => rec.startNow(session.id)}>Start now</button> : null}
      {recording ? <><button type="button" className="sx-b" title="Stops and throws this recording away" disabled={rec.working} onClick={() => void rec.cancel(session.id)}>Cancel</button>
        <button type="button" className="sx-b is-main" data-autofocus="" disabled={rec.working} onClick={() => void rec.stop(session.id)}>Stop</button></> : null}
      {finishing ? <button type="button" className="sx-b is-main" data-autofocus="" onClick={close}>Keep working</button> : null}
    </div>
  </div>;
}

/** When a saved take was cut off, in a few words: "9:32 AM" today, "Nov 12, 9:32 AM" before. */
const takeTime = (iso: string) => { const at = new Date(iso); if (Number.isNaN(at.getTime())) return 'earlier'; const today = new Date().toDateString() === at.toDateString();
  return at.toLocaleString(undefined, today ? { hour: 'numeric', minute: '2-digit' } : { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }); };
/** "42 seconds", "3 minutes and 12 seconds". */
export const lengthWords = (seconds: number) => { const s = Math.max(0, Math.round(seconds)), m = Math.floor(s / 60), r = s % 60;
  const part = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;
  return m ? (r ? `${part(m, 'minute')} and ${part(r, 'second')}` : part(m, 'minute')) : part(r, 'second'); };

/**
 * A take whose window closed before it was finished, kept on the Studio: make it a video, or throw it away. Throwing it
 * away is for good, so it asks once more first.
 */
function SavedTakeBanner({ take, recording: rec }: { take: { id: string; createdAt: string; seconds: number }; recording: ManualRecording }) {
  const [confirming, setConfirming] = useState(false);
  return <div className="sx-note is-warn is-ask" role="group" aria-label="A recording that stopped before it was finished">
    <Icon name="warning" />
    <span>{confirming ? <><b>Discard this recording?</b> The {lengthWords(take.seconds)} are deleted. You can’t undo this.</>
      : <>A recording from {takeTime(take.createdAt)} stopped before it was finished. {lengthWords(take.seconds)} {Math.round(take.seconds) === 1 ? 'was' : 'were'} saved.</>}</span>
    <div className="rd-ask">{confirming
      ? <><button type="button" className="sx-b is-sm" onClick={() => setConfirming(false)}>Keep it</button><button type="button" className="sx-b is-sm is-main" disabled={rec.working} onClick={() => void rec.discardSaved(take.id)}>Discard for good</button></>
      : <><button type="button" className="sx-b is-sm" disabled={rec.working} onClick={() => setConfirming(true)}>Discard</button><button type="button" className="sx-b is-sm is-main" disabled={rec.working || !!rec.active} onClick={() => void rec.recoverSaved(take.id)}>Make it a video</button></>}</div>
  </div>;
}

/**
 * A take kept on this computer that is not settled (record/local-takes.ts): its size, what is wrong in plain words,
 * Try again and Discard (for good, so it asks once more first).
 */
export function LocalTakeBanner({ row, retry, discard, busy }: { row: LocalTakeRow; retry: (row: LocalTakeRow, alt?: boolean) => void; discard: (sessionId: string) => void; busy?: boolean }) {
  // What is being asked once more: Discard, or the row's second action (letting go of the files deletes them too).
  const [confirming, setConfirming] = useState<null | 'discard' | 'alt'>(null);
  return <div className="sx-note is-warn is-ask" role="group" aria-label="A recording kept on this computer">
    <Icon name="warning" />
    <span>{confirming === 'discard'
      ? <><b>Discard this recording?</b> {row.edits ? `Its ${sizeWords(row.bytes)} on this computer and the edits made to it are deleted.` : `Its ${sizeWords(row.bytes)} on this computer are deleted.`} You can’t undo this.</>
      : confirming === 'alt'
        ? <><b>Let go of this recording?</b> {row.edits ? `Its ${sizeWords(row.bytes)} on this computer and the edits made to it are deleted` : `Its ${sizeWords(row.bytes)} on this computer are deleted`} once Studio holds every byte of it. Until then they are kept. You can’t undo this.</>
        : <>A recording{row.at ? ` from ${takeTime(row.at)}` : ''} is only on this computer ({sizeWords(row.bytes)}). {row.problem}</>}</span>
    <div className="rd-ask">{confirming
      ? <><button type="button" className="sx-b is-sm" onClick={() => setConfirming(null)}>Keep it</button>{confirming === 'discard'
          ? <button type="button" className="sx-b is-sm is-main" disabled={busy} onClick={() => discard(row.sessionId)}>Discard for good</button>
          : <button type="button" className="sx-b is-sm is-main" disabled={busy} onClick={() => { setConfirming(null); retry(row, true); }}>Let go for good</button>}</>
      : <><button type="button" className="sx-b is-sm" disabled={busy} onClick={() => setConfirming('discard')}>Discard</button>{row.alt ? <button type="button" className="sx-b is-sm" disabled={busy} onClick={() => setConfirming('alt')}>{row.alt.label}</button> : null}{row.action.kind !== 'none' ? <button type="button" className="sx-b is-sm is-main" disabled={busy} onClick={() => retry(row)}>{row.label ?? 'Try again'}</button> : null}</>}</div>
  </div>;
}

/** Recordings the Studio is still making into videos (this tab's, an earlier tab's, before a reload), and their progress. */
function PreparingElsewhere({ open }: { open: (session: RecordingSession) => void }) {
  const [items, setItems] = useState<RecordingView[]>([]), seen = useRef(new Set<string>());
  useEffect(() => {
    let alive = true, timer: ReturnType<typeof setTimeout> | undefined;
    const read = async () => {
      try {
        const all = await recentRecordings();
        if (!alive) return;
        for (const item of all) if (item.status === 'processing') seen.current.add(item.id);
        // Still being made, or made while this dialog was watching it.
        const shown = all.filter(item => item.status === 'processing' || seen.current.has(item.id) && item.status === 'done' && !!item.projectId);
        setItems(shown);
        if (shown.some(item => item.status === 'processing')) timer = setTimeout(() => void read(), 3000);
      } catch { /* an older server: nothing to show */ }
    };
    void read();
    return () => { alive = false; if (timer) clearTimeout(timer); };
  }, []);
  if (!items.length) return null;
  return <ul className="sx-card rd-list" aria-label="Recordings being made into videos">{items.map(item => <li key={item.id} className="sx-li">
    <Icon name={item.status === 'done' ? 'done' : 'clip'} />
    <div className="sx-main"><p className="sx-t">{item.status === 'done' ? 'Your recording is ready' : 'Putting a recording together'}</p><p className="sx-s">{item.status === 'done' ? 'It’s a video of its own.' : `${plainStep(item.step)}, ${Math.round(Math.max(0, Math.min(1, item.progress)) * 100)}%`}</p></div>
    {item.status === 'done' && item.projectId ? <button type="button" className="sx-b is-sm" onClick={() => open({ id: item.id, status: 'completed', createdAt: '', camera: false, microphone: false, elapsedMs: 0, projectId: item.projectId!, ...(item.screenAssetId ? { screenAssetId: item.screenAssetId } : {}), ...(item.voiceAssetId ? { voiceAssetId: item.voiceAssetId } : {}) })}>Open it</button> : null}
  </li>)}</ul>;
}

/** A slide deck in the workspace's library, as GET /slides lists it. */
type DeckSummary = { id: string; name: string; pageAssetIds: string[]; createdAt: string };
const STUDIO = '/api/account/studio';
/** What the deck importer takes; a Keynote file is turned away before it is uploaded. */
const DECK_TYPES = '.pdf,.pptx,.ppt,.odp,.key,application/pdf';
const KEYNOTE = 'Keynote decks can’t be read here. Export it as PDF from Keynote (File › Export To › PDF) and add that.';
/** What the picker for a deck on this computer offers. */
const LOCAL_DECK_TYPES = '.pdf,application/pdf';

/**
 * A deck opened from this computer (record/local-deck.ts): presented from the pictures drawn here, and saved to the
 * library behind it for the take's video (`saved`: its pages there, or null when it could not be saved).
 */
type LocalDeck = { deckId: string; name: string; pictures: string[]; saved: Promise<EditorAsset[] | null>; state: 'saving' | 'saved' | 'failed'; error?: string };

/** A deck in the library, with its pages. */
const libraryPages = (deckId: string) => request<{ deck: DeckSummary; pages: EditorAsset[] }>(`${STUDIO}/slides/${encodeURIComponent(deckId)}`);

/**
 * The workspace's slide decks, and the chosen one with its pages (read when it is chosen, so Start is instant).
 * `importDeck` adds one (a PDF, PowerPoint or OpenDocument file) and answers its id. `openLocal` opens a PDF from this
 * computer: read and drawn here, it is presented at once, and saved to the library behind it (nothing waits for that).
 */
export function useDecks(on: boolean, deckId: string) {
  const [decks, setDecks] = useState<DeckSummary[] | null>(null);
  const [chosen, setChosen] = useState<PresentedDeck | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [importing, setImporting] = useState(false);
  const [local, setLocal] = useState<LocalDeck | null>(null);
  const [reading, setReading] = useState<{ done: number; total: number } | null>(null);
  const refresh = useCallback(async () => { try { const r = await request<{ decks: DeckSummary[] }>(`${STUDIO}/slides`); setDecks(r.decks ?? []); } catch { setDecks([]); } }, []);
  useEffect(() => { if (on && decks === null) void refresh(); }, [on, decks, refresh]);
  useEffect(() => {
    // The same deck stays up while its library copy is read (a deck from this computer, once saved there).
    setChosen(previous => previous?.deckId === deckId ? previous : null);
    if (!on || !deckId) return;
    if (local && local.deckId === deckId && local.state !== 'saved') {
      setError(null);
      setChosen({ deckId, name: local.name, pictures: local.pictures, saved: local.saved });
      return;
    }
    let alive = true;
    void libraryPages(deckId)
      .then(r => { if (alive) { setError(null); setChosen(libraryDeck(r.deck.id, r.deck.name, r.pages)); } })
      .catch(cause => { if (alive) setError(cause instanceof Error ? cause.message : 'That deck could not be read.'); });
    return () => { alive = false; };
  }, [on, deckId, local]);
  /** The deck from this computer saved to the library: its pages there, or null (and why, for the row). */
  const save = (file: File, id: string): Promise<EditorAsset[] | null> => importSlides<{ deck?: DeckSummary }>(file)
    .then(async () => { const found = await libraryPages(id); void refresh(); return found.pages; })
    .then(pages => { setLocal(l => l?.deckId === id ? { ...l, state: 'saved' } : l); return pages; },
      cause => { setLocal(l => l?.deckId === id ? { ...l, state: 'failed', error: cause instanceof Error ? cause.message : 'It could not be saved.' } : l); return null; });
  const openLocal = async (file: File): Promise<string | null> => {
    setError(null);
    const refusal = localDeckRefusal(file.name, file.size);
    if (refusal) { setError(refusal); return null; }
    setReading({ done: 0, total: 0 });
    try {
      const read = await readLocalDeck(file, { onProgress: (done, total) => setReading({ done, total }) });
      // The same file is in the library already: that deck.
      if (decks?.some(deck => deck.id === read.deckId)) return read.deckId;
      setLocal({ ...read, saved: save(file, read.deckId), state: 'saving' });
      return read.deckId;
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'That deck could not be read.'); return null; }
    finally { setReading(null); }
  };
  const importDeck = async (file: File): Promise<string | null> => {
    setError(null);
    if (/\.key$/i.test(file.name)) { setError(KEYNOTE); return null; }
    setImporting(true);
    try {
      const answer = await importSlides<{ deck?: DeckSummary }>(file);
      await refresh();
      return answer.deck?.id ?? null;
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Those slides couldn’t be added.'); return null; }
    finally { setImporting(false); }
  };
  return { decks, chosen, error, importing, importDeck, local, reading, openLocal };
}

/**
 * What the Slides row says (one short line), by where the deck is presented and what is shared: `inShare` is a
 * browser share this page is in (the whole screen, or this window), so the slides shown here would be recorded.
 */
export function slidesWhere(kind: string, on: boolean, chosen: boolean, inShare: boolean): { text: string; warn?: boolean } {
  if (!on) return { text: 'To present while you record' };
  if (!chosen) return { text: 'Choose a deck, or add one' };
  if (kind === 'browser' && inShare) return { text: 'Your share includes this page, so these slides show in it.', warn: true };
  return { text: kind === 'desktop' ? 'In the floating control, never in the picture.' : 'Shown here while you record, never in the picture.' };
}

function Setup(props: Props & Extra & { script: boolean; setScript: (on: boolean) => void; choosing: boolean; setChoosing: (on: boolean) => void }) {
  const rec = props.recording, kind = rec.recorderState.state;
  const [prefs, setPrefsState] = useState<Prefs>(defaults);
  useEffect(() => { const saved = readPrefs();
    // A take into a video that presents a deck presents the same one (its slides then follow on in the same lane).
    const deck = props.punch?.deckId ? { slides: true, deckId: props.punch.deckId } : {};
    setPrefsState({ ...saved, ...deck }); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const cameras: DeviceOption[] = (kind === 'desktop' ? rec.targets?.cameras : rec.browserDevices?.cameras) ?? [];
  const microphones: DeviceOption[] = (kind === 'desktop' ? rec.targets?.microphones : rec.browserDevices?.microphones) ?? [];
  const setPrefs = (patch: Partial<Prefs>) => setPrefsState(current => { const next = { ...current, ...patch }; try { localStorage.setItem(prefsKey, JSON.stringify(next)); } catch { /* preference only */ }
    return next; });
  // The video's own "Cameras and mic", else this computer's.
  const inputs: TrackInputs = props.setInputs ? props.inputs ?? {} : ownInputs(prefs, cameras, microphones);
  const setInputs = (patch: Partial<TrackInputs>) => {
    const on = 'cameras' in patch ? { camera: !patch.cameras || Object.keys(patch.cameras).length > 0 } : {};
    if (props.setInputs) { props.setInputs(patch); setPrefs(on); } else setPrefs({ ...on, inputs: { ...inputs, ...patch } });
  };
  const noneChosen = !!inputs.cameras && !Object.keys(inputs.cameras).length, cameraOn = prefs.camera && !noneChosen;
  const chosen = camerasNow(inputs, cameras), mic = microphoneNow(inputs, microphones);
  // An app from before the extra cameras can't send their files: the first one records, and it is said before Start.
  const oneOnly = kind === 'desktop' && !rec.targets?.extraCameras && chosen.ready.length > 1;
  const now = oneOnly ? { ...chosen, ready: [{ ...chosen.ready[0]!, slot: 'A' as const }] } : chosen;
  const missingCameras = cameraOn && !oneOnly ? missingLine(now) : null;
  const session = rec.active ?? rec.selected;
  const locked = rec.working || !!rec.active;
  // What to record (desktop): displays and windows from the native list.
  const options = useMemo(() => rec.targets ? screenOptions(rec.targets.displays, rec.targets.apps) : [], [rec.targets]);
  const optionKey = rec.targets ? rememberedKey(options, rec.targets.apps, prefs.screenKey) : '';
  const option = options.find(item => item.key === optionKey);
  const chooseScreen = (key: string) => { const picked = options.find(item => item.key === key); const app = picked?.choice.kind === 'window' ? rec.targets?.apps.find(item => item.windows.some(w => w.windowId === (picked.choice as { windowId: number }).windowId)) : undefined;
    setPrefs({ screenKey: app ? `app:${app.bundleId}` : key }); };
  const groups = useMemo(() => [...new Set(options.map(item => item.group))], [options]);
  const prompter = usePrompter(props, option, prefs.script);
  // Permissions (desktop): the screen always; Accessibility and Input Monitoring for the input trace; camera and mic when on.
  const allowed = rec.permissions;
  // Accessibility or Input Monitoring makes the trace precise (either one is enough); a take never needs them.
  const missing = (allowed ? (['screenRecording', ...(allowed.traceFull ? [] : ['accessibility', 'inputMonitoring'] as const), ...(cameraOn ? ['camera' as const] : []), ...(prefs.microphone ? ['microphone' as const] : [])] as RecorderPermissionName[]).filter(name => allowed[name] !== 'granted') : []);
  const blocking = missing.includes('screenRecording') || cameraOn && missing.includes('camera') || prefs.microphone && missing.includes('microphone');
  const unnamed = kind === 'browser' && [...cameras, ...microphones].some(item => /^(Camera|Microphone) \d+$/.test(item.name));
  // Slides: presented in the floating control (a desktop build that can grow it) or in this dialog (a browser take).
  const slidesOffered = kind === 'browser' || (kind === 'desktop' && props.panel !== false);
  const slidesOn = slidesOffered && prefs.slides;
  const decks = useDecks(slidesOn, prefs.deckId);
  const deckFile = useRef<HTMLInputElement>(null);
  const localDeckFile = useRef<HTMLInputElement>(null);
  const deckWaiting = slidesOn && !decks.chosen;
  const ready = (kind === 'desktop' ? !!option && !blocking : kind === 'browser' ? !!rec.share : false) && !deckWaiting;
  const begin = () => {
    if (!ready || locked) return;
    const screen: ScreenChoice = kind === 'desktop' ? option!.choice : { kind: 'shared' };
    const punch = props.punch, from = cameraOn ? startCameras(now) : { cameraId: false as const, extraCameras: [] };
    const placement: TakePlacement = !punch ? { kind: 'new' } : punch.beatIds?.length ? { kind: 'beats', projectId: punch.projectId, beatIds: punch.beatIds, marks: [], extraCameraSlots: from.extraCameras.map(c => c.slot) } : { kind: 'punch', projectId: punch.projectId, fromFrame: punch.fromFrame, toFrame: punch.toFrame };
    void props.start({ screen, ...from, microphoneId: prefs.microphone ? mic.deviceId : false,
      systemAudio: kind === 'desktop' ? prefs.systemAudio : !!rec.share?.hasAudio && prefs.shareSound, countdownSeconds: inputs.countdown ?? COUNTDOWN_SECONDS, placement,
      slides: slidesOn ? decks.chosen : null });
  };
  // What still stands between the person and Start, said beside it.
  const hint = kind === 'browser' ? (!rec.share ? 'Choose what to share first.' : deckWaiting ? 'Choose a slide deck first.' : countdownLine(inputs.countdown))
    : kind === 'desktop' ? (!option ? 'Choose a window or display first.' : blocking ? 'Allow recording first.' : deckWaiting ? 'Choose a slide deck first.' : countdownLine(inputs.countdown))
    : kind === 'checking' ? 'Getting the recorder ready.' : 'You can’t record here.';
  const hintId = React.useId();
  const shared = rec.share, sharedName = shared ? (shared.surface === 'monitor' ? 'Your whole screen' : shared.label || 'Shared') : '';
  const sharedKind = shared ? (shared.surface === 'browser' ? 'Only this tab' : shared.surface === 'window' ? 'Only this window' : shared.surface === 'monitor' ? 'Everything on it is recorded' : 'What you chose') : '';

  if (props.script) return <div className="xd-body">
    <PrompterSetup store={props.store} scripts={prompter.scripts} beatLines={prompter.beats ? prompter.lines : null} disabled={locked} />
    <div className="sx-foot xd-foot"><span className="sx-push" /><button type="button" className="sx-b is-main" onClick={() => props.setScript(false)}>Done</button></div>
  </div>;
  const named = !unnamed && cameras.length > 0 && (kind === 'browser' || allowed?.camera === 'granted');
  const lookAgain = () => { if (unnamed || (kind === 'browser' && !cameras.length)) void rec.unlockDevices(true, prefs.microphone); else void rec.refreshTargets(); };
  if (props.choosing) return <div className="xd-body">
    <p className="sx-s">{INPUTS_LINE}{props.setInputs ? ' Kept with this video.' : ' Kept on this computer.'}</p>
    <InputsForm inputs={inputs} set={setInputs} lists={{ cameras, microphones }} pictures={named && !locked} />
    {rec.error ? <p className="sx-note is-warn" role="alert"><Icon name="warning" /><span>{rec.error}</span></p> : null}
    <div className="sx-foot xd-foot"><button type="button" className="sx-b is-quiet" disabled={rec.loadingTargets} onClick={lookAgain}><Icon name="refresh" />{unnamed ? 'Show the names' : 'Look again'}</button><span className="sx-push" /><button type="button" className="sx-b is-main" data-autofocus="" onClick={() => props.setChoosing(false)}>Done</button></div>
  </div>;
  const allow = (names: RecorderPermissionName[]) => names.some(name => allowed?.[name] === 'granted') ? <span className="sx-s">Allowed</span>
    : <button type="button" className="sx-b is-sm" disabled={rec.working} onClick={() => void rec.requestPermissions(names)}>Allow</button>;
  const trace = missing.some(name => name === 'accessibility' || name === 'inputMonitoring');
  return <div className="xd-body">
    {(rec.savedTakes ?? []).map(take => <SavedTakeBanner key={take.id} take={take} recording={rec} />)}
    {(rec.localTakes ?? []).map(row => <LocalTakeBanner key={row.sessionId} row={row} retry={(row, alt) => void rec.retryLocal(row, alt)} discard={id => void rec.discardLocal(id)} busy={rec.working || (rec.localBusy ?? []).includes(row.sessionId)} />)}
    <PreparingElsewhere open={props.open} />
    {props.punch ? <p className="sx-note" role="status"><Icon name="record" /><span>{props.punch.label}</span></p> : null}
    {session && terminal(session) && session.status !== 'cancelled' && (!props.punch || session.punch) ? <div className={cn('sx-note is-ask', session.status !== 'completed' && 'is-warn')} role="status">
      <Icon name={session.status === 'completed' ? 'done' : 'warning'} />
      <span><b>{session.status === 'completed' ? (session.punch ? 'Your take is in the video.' : 'Your recording is ready.') : 'The recording wasn’t saved.'}</b> {session.error ?? session.note ?? (session.status === 'completed' ? (session.punch ? '' : 'It’s a video of its own.') : 'Try again.')}</span>
      {session.status === 'completed' && session.projectId || session.retry ? <div className="rd-ask">
        {session.status === 'completed' && session.projectId ? <button type="button" className="sx-b is-sm is-main" disabled={rec.working} onClick={() => props.open(session)}>Open it</button> : null}
        {session.retry ? <><button type="button" className="sx-b is-sm" disabled={rec.working} onClick={() => void rec.cancel(session.id)}>Discard</button><button type="button" className="sx-b is-sm is-main" disabled={rec.working} onClick={() => void rec.retry(session.id)}>Try again</button></> : null}
      </div> : null}
    </div> : null}

    {kind === 'checking' ? <p className="sx-s">Getting the recorder ready…</p> : null}
    {kind === 'unavailable' ? <p className="sx-note is-warn" role="alert"><Icon name="warning" /><span>{rec.recorderState.state === 'unavailable' ? rec.recorderState.reason : 'You can’t record here.'}</span></p> : null}
    {kind === 'desktop' && missing.length ? <div className="sx-group" role={blocking ? 'alert' : undefined}>
      {blocking ? <p className="xd-say">{rec.recorderState.state === 'desktop' && navigator.userAgent.includes('Windows') ? 'Windows' : 'macOS'} asks before an app can record. Allow Native Intelligence{missing.includes('screenRecording') ? ', then quit it and open it again' : ''}.</p> : null}
      <ul className="sx-card rd-list" aria-label="What to allow">
        {blocking ? <>
          <li className="sx-li"><Icon name="screen" /><div className="sx-main"><p className="sx-t">Screen recording</p></div>{allow(['screenRecording'])}</li>
          {prefs.microphone ? <li className="sx-li"><Icon name="mic" /><div className="sx-main"><p className="sx-t">Microphone</p></div>{allow(['microphone'])}</li> : null}
          {cameraOn ? <li className="sx-li"><Icon name="camera" /><div className="sx-main"><p className="sx-t">Camera</p></div>{allow(['camera'])}</li> : null}</> : null}
        {trace || blocking ? <li className="sx-li"><Icon name="cursor" /><div className="sx-main"><p className="sx-t">Clicks and typing</p><p className="sx-s">Optional. Without it, zooms don’t follow your clicks.</p></div>{trace ? allow(['accessibility', 'inputMonitoring']) : <span className="sx-s">Allowed</span>}</li> : null}
      </ul>
      <button type="button" className="sx-b is-sm" onClick={() => void rec.checkPermissions()}>Check again</button>
    </div> : null}

    {kind === 'desktop' || kind === 'browser' ? <>
      {/* Step one: what goes in the picture. */}
      {kind === 'browser' ? (shared
        ? <div className="sx-note is-ask"><Icon name="screen" /><span title={shared.label}><b>{sharedName}</b> {sharedKind}</span>
            <div className="rd-ask"><button type="button" className="sx-b is-sm is-quiet" disabled={locked} onClick={() => rec.clearShare()}>Stop sharing</button><button type="button" className="sx-b is-sm" disabled={locked} onClick={() => void rec.chooseShare(prefs.shareSound)}>Change</button></div></div>
        : <button type="button" className="sx-shape rd-pick" data-autofocus="" disabled={locked} onClick={() => void rec.chooseShare(prefs.shareSound)}>
            <Icon name="share" size={20} /><b>Choose what to share</b><span className="sx-s">A tab, a window or your whole screen. Nothing records until you press Start.</span></button>)
        : <div className="sx-lab"><span className="rd-lab">What to record<button type="button" className="sx-ib" aria-label="Look for windows again" title="Look for windows again" disabled={locked || rec.loadingTargets} onClick={() => void rec.refreshTargets()}><Icon name="refresh" /></button></span>
            <StudioSelect size="normal" aria-label="What to record" value={option?.key ?? ''} disabled={locked || rec.loadingTargets} onChange={v => chooseScreen(v)}>
              {options.length ? <>{!option ? <option value="">Choose a window or display…</option> : null}
                {groups.map(group => <optgroup key={group} label={group}>{options.filter(item => item.group === group).map(item => <option key={item.key} value={item.key}>{item.label}</option>)}</optgroup>)}</>
                : <option value="">{rec.loadingTargets ? 'Finding windows…' : 'No windows found'}</option>}
            </StudioSelect>
            <span className="sx-s">{option?.ownApp ? 'This is Native Intelligence itself, so this window shows in the picture until you switch away.' : option?.choice.kind === 'display' ? 'Everything on this display is recorded.' : option ? 'Only this window. Your clicks and typing guide the zooms.' : 'A window or a whole display.'}</span>
          </div>}

      {/* The other sources, one row each. */}
      <ul className="sx-card rd-list" aria-label="Also record">
        <SourceRow icon="mic" name="Your voice" state={!prefs.microphone ? 'Off' : mic.missing ? <span className="rd-warn">{mic.missing} isn’t connected. {mic.name ?? 'The one your computer uses'} records instead.</span> : mic.name ?? 'The one your computer uses'} change={prefs.microphone ? 'Change' : undefined} onChange={() => props.setChoosing(true)} disabled={locked}
          control={<RowSwitch label="Record your voice" checked={prefs.microphone} disabled={locked} onChange={microphone => setPrefs({ microphone })} />} />
        <SourceRow icon="camera" name="Your cameras" state={!cameraOn ? 'Off' : now.ready.length > 1 ? `${now.ready.length} cameras, all at once` : now.ready[0]?.name ?? (now.missing.length ? 'Not connected' : now.own ?? 'The one your computer uses')} change="Change" onChange={() => props.setChoosing(true)} disabled={locked}
          control={<RowSwitch label="Record your camera" checked={cameraOn} disabled={locked} onChange={camera => { if (camera && noneChosen) setInputs({ cameras: undefined }); else setPrefs({ camera }); }} />}>
          {null}
        </SourceRow>
        {cameraOn && now.ready.length > 1 ? <li className="sx-li rd-pics"><CameraPictures cameras={now.ready} open={named && !locked} /></li> : null}
        {kind === 'browser'
          ? <SourceRow icon="audio" name="Sound from what you share" state={!prefs.shareSound ? 'Off' : shared ? (shared.hasAudio ? 'On' : 'This share has no sound') : 'When there is any'}
              control={<RowSwitch label="Sound from what you share" checked={prefs.shareSound} disabled={locked} onChange={shareSound => setPrefs({ shareSound })} />} />
          : <SourceRow icon="audio" name={/Windows/.test(navigator.userAgent) ? 'Sound from your computer' : 'Sound from your Mac'} state={prefs.systemAudio ? 'On' : 'Off'}
              control={<RowSwitch label="Record your computer’s sound" checked={prefs.systemAudio} disabled={locked} onChange={systemAudio => setPrefs({ systemAudio })} />} />}
        {slidesOffered ? (() => {
          // The same test as the script's: a tab, or a window other than this one, leaves this page out of the share.
          const where = slidesWhere(kind, prefs.slides, !!decks.chosen, kind === 'browser' && !!rec.share && !prompter.allowed);
          const listed = decks.decks ?? [];
          // A deck opened from this computer, listed until the library has it.
          const local = decks.local && !listed.some(deck => deck.id === decks.local?.deckId) ? decks.local : null;
          const value = listed.some(deck => deck.id === prefs.deckId) || local?.deckId === prefs.deckId ? prefs.deckId : '';
          const busy = locked || decks.importing || !!decks.reading;
          const slidesWord = (n: number) => `${n} ${n === 1 ? 'slide' : 'slides'}`;
          return <SourceRow icon="slides" name="Slides" state={<span className={where.warn ? 'rd-warn' : undefined}>{where.text}</span>}
            control={<RowSwitch label="Present slides while you record" checked={prefs.slides} disabled={locked} onChange={slides => setPrefs({ slides })} />}>
            {prefs.slides ? <>
              <StudioSelect size="normal" aria-label="Slide deck" value={value} disabled={busy || decks.decks === null} onChange={v => setPrefs({ deckId: v })}>
                {!value ? <option value="">{decks.decks === null ? 'Finding your decks…' : listed.length || local ? 'Choose a deck…' : 'No decks yet'}</option> : null}
                {local ? <option value={local.deckId}>{local.name}, {slidesWord(local.pictures.length)}, from this computer</option> : null}
                {listed.map(deck => <option key={deck.id} value={deck.id}>{deck.name}, {slidesWord(deck.pageAssetIds.length)}</option>)}
              </StudioSelect>
              <div className="rd-ask"><button type="button" className="sx-b is-sm" disabled={busy} onClick={() => localDeckFile.current?.click()}>
                {decks.reading ? (decks.reading.total ? `Reading the deck… ${decks.reading.done} of ${decks.reading.total}` : 'Reading the deck…') : 'Open a PDF from this computer'}</button>
              <button type="button" className="sx-b is-sm" disabled={busy} onClick={() => deckFile.current?.click()}>{decks.importing ? 'Adding the slides…' : 'Add slides (PDF or PowerPoint)'}</button></div>
              <input ref={localDeckFile} type="file" hidden accept={LOCAL_DECK_TYPES} aria-label="Slide deck on this computer" onChange={event => { const file = event.target.files?.[0]; event.target.value = '';
                if (file) void decks.openLocal(file).then(id => { if (id) setPrefs({ deckId: id }); }); }} />
              <input ref={deckFile} type="file" hidden accept={DECK_TYPES} aria-label="Slide deck file" onChange={event => { const file = event.target.files?.[0]; event.target.value = '';
                if (file) void decks.importDeck(file).then(id => { if (id) setPrefs({ deckId: id }); }); }} />
              {decks.error ? <p className="sx-s rd-warn" role="alert">{decks.error}</p> : null}
              {local?.state === 'failed' && local.deckId === prefs.deckId ? <p className="sx-s rd-warn" role="alert">These slides couldn’t be saved ({local.error}), so they show while you record but won’t be in the video.</p> : null}
            </> : null}
          </SourceRow>;
        })() : null}
        <li className="sx-li rd-row"><Icon name="prompter" />
          <div className="sx-main"><p className="sx-t">Your script</p><p className="sx-s">{!prefs.script && !prompter.beats ? 'Off' : prompterWhere(kind, props.panel, prompter.allowed, prompter.has)}</p></div>
          <button type="button" className="sx-b is-sm is-quiet" aria-label="Edit your script" disabled={locked} onClick={() => props.setScript(true)}>Edit</button>
          {prompter.beats ? null : <RowSwitch label="Show your script while you record" checked={prefs.script} disabled={locked} onChange={script => setPrefs({ script })} />}
        </li>
      </ul>
      {props.punch ? null : <p className="sx-s">It becomes its own video when you stop.</p>}
    </> : null}

    {cameraOn && oneOnly ? <p className="sx-note is-warn" role="status"><Icon name="warning" /><span>{MORE_CAMERAS_NEED_UPDATE} This one records Camera {chosen.ready[0]!.slot}.</span></p> : null}
    {missingCameras ? <div className="sx-note is-warn is-ask" role="status"><Icon name="warning" /><span><b>{missingCameras.title}</b> {missingCameras.text}</span>
      <div className="rd-ask"><button type="button" className="sx-b is-sm" disabled={locked || rec.loadingTargets} onClick={lookAgain}>Look again</button></div></div> : null}
    {rec.error ? <p className="sx-note is-warn" role="alert"><Icon name="warning" /><span>{rec.error}</span></p> : null}
    <div className="sx-foot xd-foot">
      <span className="sx-s rd-hint" id={hintId}>{hint}</span>
      <button type="button" className="sx-b is-main" data-autofocus="" disabled={!ready || locked} aria-describedby={hintId} onClick={begin}><Icon name="record" />{missingCameras ? startWord(now) : 'Start recording'}</button>
    </div>
  </div>;
}

/** Where the script and checklist will show while recording, said in the setup row. */
export function prompterWhere(kind: string, panel: boolean | null, allowedHere: boolean, has: boolean): string {
  if (!has) return 'Only you see it';
  if (kind === 'desktop') {
    if (panel === true) return 'Only you see it, in the floating control';
    if (panel === null) return 'Shown while you record.';
    return allowedHere ? 'Shown here while you record.' : 'Update the app to see it while you record a display or this app.';
  }
  if (kind === 'browser') return allowedHere ? 'Shown here while you record.' : 'Shown here when you share a tab or a window, not your whole screen.';
  return 'Shown while you record.';
}

/** Takes whose dialog closed itself as they started recording (so "Show" opens it again for good). */
const closedOnRecord = new Set<string>();

/** While a desktop take records: hand its script and checklist to the floating control (the page's recording
 *  controller keeps answering for it after this dialog closes, and removes the copy left for it when the take ends). */
function useHandoff(live: { sessionId: string; following: PrompterHandoff['following'] } | null, lines: ScriptLine[], items: PrompterHandoff['items']) {
  const sessionId = live?.sessionId ?? null, following = live?.following ?? null;
  useEffect(() => {
    if (!sessionId || !following || (!lines.length && !items.length)) return;
    recordingController().handOff({ sessionId, following, lines, items });
  }, [sessionId, following, lines, items]);
}
