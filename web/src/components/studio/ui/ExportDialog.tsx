import React, { useEffect, useRef, useState } from 'react';
import { cn } from '@/lib/utils';
import type { EditorJob } from '@/lib/studio/engine/api';
import type { EditorProject } from '@/lib/studio/engine/contracts';
import { exportPresets } from '@/lib/studio/engine/formats';
import { request } from './client';
import { useOtherShapes } from './FormatPicker';
import { hasDownload } from '@/lib/app-download';
import { Modal, Segments } from './controls';
import { Icon } from './icons';
import { studioWorkspaceId } from '../studio-env';
import { exportFileName, saveExport, saveWay, type SaveResult, type SaveWay } from './save-export';
import { studioLocalExport, studioRefusal, type StudioExportDestination } from '@/lib/tauri-bridge';
import { LocalDone, LocalRunning, LocalWhere, Bar, Progress, RevealButton, SavingHere, forgetLocalCapability, platformOf, useLocalCapability, useRunner } from './ExportLocal';
import { LOCAL_WORDS, asSavedAgain, canSaveAgain, destinationOf, isMissingCommand, localView, markSavedAgain, rememberDestination, savesParts, sizeWords, type LocalCapability, type LocalView, type RunnerState } from './local-export';

/*
 * The Export dialog: what will be made and how big, then the render's progress, then the finished video and a way to
 * put it on the computer.
 *
 * Setting up leads with what the export makes (an MP4: its length, shape and frame rate), then the one choice that
 * changes it (the size), where the video goes, and the exports made before. "Another shape" is its own step: each
 * shape makes a new video, reframed, which opens when it is made. The video is made on the person's
 * own computer, in the desktop app, never on our server (./local-export.ts), and saved where they chose; uploaded for
 * sharing, it is also kept in the Studio for 30 days, and a copy can be saved from there (./save-export.ts). Styles:
 * studio-next.css (`sx-` and `xd-`).
 */

/** What the editor knows about the export it started (the job alone does not carry the title or size). */
export type ExportReceipt = { jobId: string; projectId: string; title: string; width: number; height: number; fps: number; durationFrames: number };

/**
 * Which of the editor's export job is this video's. The editor keeps one export job whichever video is open; the
 * dialog shows its progress or its result only on the video it was made from (the job names it; an unsaved draft's
 * export is known by the receipt the editor took when it started it). Another video's export still rendering is
 * said in one line instead.
 */
export function exportFor(job: EditorJob | null, receipt: ExportReceipt | null, projectId: string): { job: EditorJob | null; other: { title: string | null; progress: number } | null } {
  if (!job || job.kind !== 'export') return { job: null, other: null };
  const videoId = job.videoId ?? (receipt?.jobId === job.id ? receipt.projectId : null);
  if (videoId === projectId) return { job, other: null };
  return { job: null, other: job.status === 'running' ? { title: receipt?.jobId === job.id ? receipt.title : null, progress: job.progress } : null };
}
/** Where an export runs: this computer, and the file it saves to (never our server). */
export type ExportChoice = { where: 'computer'; destination: StudioExportDestination };

/** What the dialog knows of exporting on this computer (./ExportLocal.tsx), handed to its views. */
type Local = {
  capability: LocalCapability | null;
  destination: StudioExportDestination | null;
  choose: () => Promise<StudioExportDestination | null>;
  /** An export started with the chosen place: the app takes a place once, so the next export asks again. */
  used: () => void;
  prepare: () => Promise<boolean>;
  downloading: boolean;
  received: { bytes: number; total: number } | null;
  error: string | null;
  platform: 'macos' | 'windows' | 'other';
};
/** Does this export run on this computer, as things stand? */
const runsHere = (local: Local) => local.capability?.kind === 'ready' || local.capability?.kind === 'prepare';

type Props = {
  project: EditorProject;
  /** This video's export job (exportFor), or null. */
  job: EditorJob | null;
  /** What arriving to download this export said (./export-arrival.ts): shown at the top. */
  notice?: { tone: 'ok' | 'warn'; text: string } | null;
  /** Another video's export still rendering (exportFor). */
  otherExport?: { title: string | null; progress: number } | null;
  receipt: ExportReceipt | null;
  /** 'native' or '1080'. */
  size: string;
  setSize: (size: string) => void;
  /** The size the export will have with the chosen resolution. */
  output: { width: number; height: number };
  /** The edit's length, in frames at its fps. */
  durationFrames: number;
  /** Something else is going on in the editor (saving, opening): Export waits. */
  busy: boolean;
  /**
   * The Mac app's take opened before the Studio filed it (record/provisional.ts): Export waits for it, says so with how
   * far it is; Export can be started once filed. `failed`: why it could not be filed (with Try again).
   */
  filing?: { fraction: number; failed?: string } | null;
  retryFiling?: () => void;
  /** Export on this computer, saved at `destination`. */
  start: (choice: ExportChoice) => void;
  /**
   * "Continue on this computer": a new token handed to the app, with where to save (the save panel opens, suggesting
   * `suggestedName`, when the app no longer knows the place). Null when done or the panel was closed, else why not.
   */
  continueHere?: (jobId: string, suggestedName: string) => Promise<string | null>;
  /** Ask the running export to stop; false when the request failed (the dialog says so). */
  cancel: () => Promise<boolean>;
  close: () => void;
  /** Save the edit before the server makes a format from it; false when the save failed. */
  beforeServerEdit: () => Promise<boolean>;
  /** Open a video the dialog made (another format). */
  openVideo: (projectId: string) => void;
  /** A scene whose still waits for the person's yes: said here, since the export uses the still. */
  waiting?: { scene: number; look: () => void } | null;
  say: (text: string, error?: boolean) => void;
};

/** "24 seconds", "1 minute 5 seconds": how long the video is. */
const lengthOf = (seconds: number) => { const s = Math.max(0, Math.round(seconds)), m = Math.floor(s / 60), r = s % 60, part = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`; return m ? (r ? `${part(m, 'minute')} ${part(r, 'second')}` : part(m, 'minute')) : part(r, 'second'); };
const clock = (seconds: number) => { const s = Math.max(0, Math.round(seconds)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
const megabytes = (bytes: unknown) => { const n = Number(bytes); return Number.isFinite(n) && n > 0 ? `${n >= 1e9 ? (n / 1e9).toFixed(1) + ' GB' : Math.max(0.1, Math.round(n / 1e5) / 10) + ' MB'}` : null; };
const ratio = (w: number, h: number) => { const g = (a: number, b: number): number => b ? g(b, a % b) : a, d = g(w, h); const r = `${w / d}:${h / d}`; return ['16:9', '9:16', '4:5', '1:1', '4:3', '3:4'].includes(r) ? r : (w / h).toFixed(2).replace(/\.?0+$/, '') + ':1'; };
/** An outline of a shape, `w` by `h`, fitted in a `box` px square. */
const Shape = ({ w, h, box = 16 }: { w: number; h: number; box?: number }) => { const s = box / Math.max(w, h); return <span className="xd-shape-box" style={{ width: box, height: box }} aria-hidden="true"><span className="xd-shape" style={{ width: Math.max(4, Math.round(w * s)), height: Math.max(4, Math.round(h * s)) }} /></span>; };

/** Where the video goes, in words, for this page's way of saving (the desktop app's depends on the size, not known yet). */
function whereItGoes(): string {
  const way = saveWay();
  return way === 'downloads' ? 'When it’s ready, you can download it here. It’s kept for 30 days.'
    : way === 'picker' ? 'When it’s ready, you choose where to save it. It’s kept for 30 days.'
    : 'When it’s ready, you can save it from here. It’s kept for 30 days.';
}
/** What saving does, said before the person presses Save, for the way this file goes. */
function howItSaves(way: SaveWay): string {
  return way === 'downloads' ? 'Your browser saves it to its downloads folder, unless you set it to ask where.'
    : way === 'desktop' ? 'You pick the folder and the name.'
    : way === 'desktop-browser' ? 'It is too large to save from the app. Your browser opens the Studio and downloads it; you may need to sign in there once.'
    : 'You pick the folder and the name.';
}

/** A finished export, as `GET projects/:id/exports` lists them (lib/studio/server/jobs.ts videoExports). */
type FinishedExport = EditorJob & { title: string; finishedAt: string; /** Its file is still within the 30 days it is kept (worked out as it is read). */ stillKept?: boolean };

export function ExportDialog(props: Props) {
  const job = props.job?.kind === 'export' ? props.job : null;
  // "Export again" from the finished state shows the setup until the next export starts.
  const [again, setAgain] = useState(false);
  useEffect(() => setAgain(false), [job?.id]);
  // This video's finished exports, from the server: they stay reachable after the dialog closes, another export
  // starts, fails or is cancelled, and after a reload. Read again whenever an export ends.
  const [finished, setFinished] = useState<FinishedExport[] | null>(null), [listError, setListError] = useState(false), [reads, setReads] = useState(0);
  useEffect(() => {
    let alive = true;
    void request<{ exports: FinishedExport[] }>(`/api/account/studio/projects/${encodeURIComponent(props.project.id)}/exports`)
      .then(answer => { if (!alive) return; const now = Date.now(); setFinished((answer.exports ?? []).map(item => ({ ...item, stillKept: Date.parse(item.finishedAt) > now - KEPT_MS }))); setListError(false); })
      .catch(() => { if (alive) setListError(true); });
    return () => { alive = false; };
  }, [props.project.id, job?.id, job?.status, reads]);
  // Exporting on this computer: what it can do, where the file goes, the first-time download.
  const [capabilityAgain, setCapabilityAgain] = useState(0);
  const capability = useLocalCapability(props.project, capabilityAgain);
  const [destination, setDestination] = useState<StudioExportDestination | null>(null);
  // An export on this computer: what its app has said, which decides whether it is saved (./local-export.ts localView).
  const here = job?.where === 'computer' ? job : null, { runner, openedAt, now } = useRunner(here?.id ?? null);
  // A video saved again after the app could not save it (save-failed) reads as saved (local-export.ts asSavedAgain).
  const [, setSavedAgain] = useState(0);
  const place = here ? destinationOf(here.id) : null;
  const localNow = here ? localView(here, asSavedAgain(here.id, runner), openedAt, now, place?.name ?? null, !!place) : null;
  const made = localNow?.kind === 'done' || localNow?.kind === 'save-failed' || localNow?.kind === 'saving' || localNow?.kind === 'lost' ? localNow : null;
  const [downloading, setDownloading] = useState(false), [received, setReceived] = useState<{ bytes: number; total: number } | null>(null), [localError, setLocalError] = useState<string | null>(null);
  const local: Local = {
    capability, destination, downloading, received, error: localError, platform: platformOf(capability),
    choose: async () => {
      setLocalError(null);
      try { const picked = await studioLocalExport.pickDestination(exportFileName('', props.project.title || 'video')); if (picked) setDestination(picked); return picked ?? destination; }
      catch (error) { setLocalError(studioRefusal(error).message); return null; }
    },
    used: () => setDestination(null),
    prepare: async () => {
      setDownloading(true); setLocalError(null);
      const sizes = new Map<string, { bytes: number; total: number }>();
      const stop = studioLocalExport.onPrepare(event => { sizes.set(event.component, { bytes: event.receivedBytes, total: event.totalBytes });
        setReceived([...sizes.values()].reduce((sum, item) => ({ bytes: sum.bytes + item.bytes, total: sum.total + item.total }), { bytes: 0, total: 0 })); });
      try { await studioLocalExport.prepare(); forgetLocalCapability(); setCapabilityAgain(n => n + 1); return true; }
      catch (error) { setLocalError(`The download did not finish. ${studioRefusal(error).message}`); return false; }
      finally { stop(); setDownloading(false); }
    },
  };
  // Saved on this computer is done, whatever became of its upload (never failed or cancelled).
  const view = made ? (again ? 'setup' : 'done') : job?.status === 'running' ? 'running' : job?.status === 'completed' && !again ? 'done' : 'setup';
  // The finished export the dialog is showing is not listed again under it.
  const others = (finished ?? []).filter(item => view !== 'done' || item.id !== job?.id);
  const list = listError ? <p className="sx-note is-warn" role="alert"><Icon name="warning" /><span>Your earlier exports didn’t load.</span><button type="button" className="sx-b is-sm" onClick={() => setReads(n => n + 1)}>Try again</button></p>
    : others.length ? <FinishedList items={others} projectId={props.project.id} platform={local.platform} parts={capability ? savesParts(capability) : false} /> : null;
  const ended = !again && !made && (job?.status === 'failed' || job?.status === 'cancelled') ? job : null;
  // Another shape is a step of its own in this window, and Back returns to the export.
  const [shapes, setShapes] = useState(false);
  // An app too old to save it again somewhere else shows it as an export that stopped.
  const [cannotSave, setCannotSave] = useState(false);
  const failed = ended?.status === 'failed', picking = shapes && view === 'setup';
  const title = picking ? 'Make it in another shape' : view === 'running' ? (localNow?.kind === 'failed' ? 'The export stopped' : 'Exporting') : view === 'done' ? (made?.kind === 'save-failed' ? (cannotSave ? 'The export stopped' : 'Pick another place') : made?.kind === 'saving' || made?.kind === 'lost' ? 'Your video is made' : 'It’s ready') : failed ? 'The export stopped' : 'Export';
  return <Modal title={title} close={props.close} className="sx-dialog xd-dialog">
    {props.notice && !picking ? <p className={cn('sx-note', props.notice.tone === 'warn' && 'is-warn')} role="status"><Icon name={props.notice.tone === 'ok' ? 'check' : 'warning'} /><span>{props.notice.text}</span></p> : null}
    {view === 'running' && job ? (job.where === 'computer' && localNow ? <RunningHere {...props} job={job} local={local} view={localNow} /> : <Running {...props} job={job} list={list} />)
      : view === 'done' && job ? <Done {...props} job={job} list={list} local={local} localDone={made} again={() => setAgain(true)} savedAgain={() => setSavedAgain(n => n + 1)} cannotSave={() => setCannotSave(true)} />
      : picking ? <OtherShapes {...props} back={() => setShapes(false)} /> : <Setup {...props} ended={ended} list={list} local={local} shapes={() => setShapes(true)} />}
  </Modal>;
}

/** A save through the app (desktop-parts): how much of the file has arrived, while it runs. */
type SaveProgress = { received: number; total: number };
/**
 * The app's save events for the place picked (studio-local://save), while `destinationId` is set. Cancel shows once
 * the app has said something of the save (an app that says so has studio_export_save_cancel).
 */
function useSaveProgress(destinationId: string | null): SaveProgress | null {
  const [progress, setProgress] = useState<SaveProgress | null>(null);
  useEffect(() => {
    setProgress(null);
    if (!destinationId) return;
    return studioLocalExport.onSave(event => { if (event.destinationId === destinationId) setProgress({ received: Math.max(0, event.receivedBytes), total: Math.max(0, event.totalBytes) }); });
  }, [destinationId]);
  return progress;
}

/** Saving one finished export onto the computer: the button, then where it went (or why it did not). */
function SaveExport({ job, title, projectId, big, parts = false }: { job: EditorJob; title: string; projectId: string; big?: boolean; parts?: boolean }) {
  const url = job.downloadUrl!, bytes = Number((job.result as { bytes?: unknown } | undefined)?.bytes) || null, way = saveWay(bytes, parts);
  const [saving, setSaving] = useState(false), [saved, setSaved] = useState<SaveResult | null>(null), [error, setError] = useState<string | null>(null);
  // Through the app: the place it saves to (its events name it), and whether Cancel works in this app.
  const [savingTo, setSavingTo] = useState<string | null>(null), [canCancel, setCanCancel] = useState(true), [cancelling, setCancelling] = useState(false);
  const progress = useSaveProgress(savingTo), alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const save = () => {
    if (saving) return;
    setSaving(true); setError(null); setCancelling(false);
    // Straight from the click: the browser's save picker opens only from one.
    void saveExport({ url, fileName: exportFileName(url, title), bytes, arrival: { videoId: job.videoId ?? projectId, jobId: job.id, workspaceId: studioWorkspaceId() } }, way === 'desktop-parts' ? way : undefined, { onPicked: id => { if (alive.current) setSavingTo(id); } })
      // A cancelled save (the panel closed, or Cancel) leaves the row as it was.
      .then(answer => { if (alive.current && answer.kind !== 'cancelled') setSaved(answer); })
      .catch(cause => { if (alive.current) setError(cause instanceof Error ? cause.message : String(cause)); })
      .finally(() => { if (alive.current) { setSaving(false); setSavingTo(null); } });
  };
  const cancel = () => {
    if (!savingTo) return;
    setCancelling(true);
    void studioLocalExport.saveCancel(savingTo).catch(cause => { if (!alive.current) return; setCancelling(false); if (isMissingCommand(cause)) setCanCancel(false); else setError(studioRefusal(cause).message); });
  };
  const label = saving ? (way === 'desktop' || way === 'desktop-parts' ? 'Getting the video…' : way === 'desktop-browser' ? 'Opening your browser…' : 'Saving…')
    : way === 'downloads' ? ('Download') : way === 'desktop-browser' ? (big ? 'Open in your browser to download' : 'Open in browser')
    : big ? (saved ? 'Save another copy' : 'Save to your computer') : 'Save';
  const said = saved ? <p className="sx-s xd-ok" role="status"><Icon name="check" size={14} /><span>{saved.kind === 'saved' ? (way === 'desktop' || way === 'desktop-parts' ? <>Saved to <strong className="xd-file">{saved.where}</strong></> : <>Saved as <strong className="xd-file">{saved.where}</strong> in the folder you chose.</>)
    : saved.kind === 'downloads' ? <>Sent to your browser’s downloads folder as <strong className="xd-file">{saved.name}</strong>.</>
    : saved.kind === 'browser' ? <>Opened in your browser. The download starts there, in its downloads folder, once you are signed in.</> : null}</span></p> : null;
  const failed = error ? <Failed text={error} /> : null;
  const icon = way === 'downloads' || way === 'desktop-browser' ? 'download' : 'saveTo';
  const percent = progress && progress.total > 0 ? Math.round(Math.min(1, progress.received / progress.total) * 100) : 0;
  const saveBar = saving && progress ? <div className="xd-save-progress">
    <Bar label="Saving the video" percent={percent} />
    <span className="sx-s">{cancelling ? 'Stopping…' : `${sizeWords(progress.received)} of ${sizeWords(progress.total)}`}</span>
    {canCancel ? <button type="button" className="sx-b is-sm is-quiet" disabled={cancelling} onClick={cancel}>Cancel</button> : null}
  </div> : null;
  return big
    ? <div className="sx-group"><button type="button" className="sx-b is-main xd-save" data-autofocus="" disabled={saving} onClick={save}><Icon name={icon} />{progress && saving ? 'Saving…' : label}</button>{saveBar}{said}{failed}<p className="sx-s">{howItSaves(way)} There’s a copy here for 30 days, so you can save it again until then.</p></div>
    : <><button type="button" className="sx-b is-sm" disabled={saving} onClick={save} title={howItSaves(way)}>{progress && saving ? 'Saving…' : label}</button>{saveBar}{said || failed ? <div className="xd-row-said">{said}{failed}</div> : null}</>;
}

/** What went wrong, in one line. */
const Failed = ({ text }: { text: string }) => <p className="sx-note is-warn" role="alert"><Icon name="warning" /><span>{text}</span></p>;

/** What a finished export is: size, length, file size. */
function exportFacts(job: EditorJob, receipt?: ExportReceipt | null): string[] {
  const result = (job.result ?? {}) as Record<string, unknown>;
  const width = receipt?.width ?? Number(result.width), height = receipt?.height ?? Number(result.height);
  const seconds = receipt ? receipt.durationFrames / receipt.fps : Number(result.durationSeconds);
  return [width > 0 && height > 0 ? `${width} × ${height}` : null, Number.isFinite(seconds) && seconds > 0 ? clock(seconds) : null, megabytes(result.bytes)].filter(Boolean) as string[];
}
/** How long an export's file is kept (lib/studio/server/sweep.ts). */
const KEPT_MS = 30 * 24 * 3600 * 1000;
const when = (iso: string) => { const at = new Date(iso); if (Number.isNaN(at.getTime())) return ''; const time = at.toLocaleString(undefined, { hour: 'numeric', minute: '2-digit' });
  return at.toDateString() === new Date().toDateString() ? `Today, ${time}` : `${at.toLocaleString(undefined, { month: 'short', day: 'numeric' })}, ${time}`; };

/**
 * An export kept only on the computer that made it: its file's name and Show in Finder or Explorer when this device
 * saved it (it knows the place), else where it is.
 */
function KeptRow({ jobId, platform }: { jobId: string; platform: 'macos' | 'windows' | 'other' }) {
  const destination = destinationOf(jobId), { runner } = useRunner(destination ? jobId : null);
  if (!destination) return <span className="sx-s">Kept there</span>;
  // This device started it: saved only once its app says so (`done`), with the name the app gave it.
  const said = asSavedAgain(jobId, runner);
  const words = said.done ? null
    : said.saveFailed !== null ? 'Made here, but it couldn’t be saved where you chose'
    : !said.replayed ? 'Kept on this computer'
    : said.lastAt !== null ? <>Saving to <strong className="xd-file">{destination.name}</strong>…</>
    : 'Made here. The app no longer knows where it is';
  if (words) return <span className="sx-s xd-kept">{words}</span>;
  const name = said.savedName ?? destination.name;
  return <><span className="sx-s xd-kept" title={name}>Saved as <strong className="xd-file">{name}</strong></span>
    <RevealButton destinationId={destination.destinationId} platform={platform} /></>;
}

/** This video's finished exports, newest first, each with Save. */
function FinishedList({ items, projectId, parts, platform }: { items: FinishedExport[]; projectId: string; parts: boolean; platform: 'macos' | 'windows' | 'other' }) {
  const onServer = items.some(item => item.kept !== 'computer');
  return <section className="sx-lab xd-finished" aria-label="Earlier exports">Earlier exports
    <ul className="sx-card">{items.map(item => <li key={item.id} className="sx-li">
      <Icon name="clip" />
      <div className="sx-main"><p className="sx-t">{item.title}</p><p className="sx-s">{[when(item.finishedAt), megabytes((item.result as { bytes?: unknown } | undefined)?.bytes), item.kept === 'computer' && !destinationOf(item.id) ? 'on another computer' : null].filter(Boolean).join(', ')}</p></div>
      {item.kept === 'computer' ? <KeptRow jobId={item.id} platform={platform} />
        : item.downloadUrl && item.stillKept !== false ? <SaveExport job={item} title={item.title} projectId={projectId} parts={parts} /> : <span className="sx-s">No longer kept</span>}
    </li>)}</ul>
    {onServer ? <span className="sx-s">Kept for 30 days.</span> : null}
  </section>;
}

function Setup(props: Props & { ended: EditorJob | null; list: React.ReactNode; local: Local; shapes: () => void }) {
  const { project, output, local, ended } = props, fps = project.output.fps, seconds = props.durationFrames / fps;
  const here = runsHere(local), preparing = here && local.capability?.kind === 'prepare';
  const [picture, setPicture] = useState(true);
  // On this computer: the file it saves to first (the save panel), the one-time download if it is needed, then export.
  // Nowhere else: where this computer can't, Export is off and LocalWhere says why.
  const exportNow = async () => {
    if (!here) return;
    const destination = local.destination ?? await local.choose();
    if (!destination) return;
    if (preparing && !await local.prepare()) return;
    props.start({ where: 'computer', destination });
    local.used();
  };
  const failed = ended?.status === 'failed', browser = local.capability?.kind === 'browser', getApp = browser && hasDownload('mac');
  const exportLabel = local.downloading ? 'Downloading…' : preparing ? 'Download and export' : failed ? 'Try again' : 'Export';
  // Only when it changes the file: a video that is 1080 high already has one size.
  const small = { width: Math.max(64, Math.round(project.output.width * Math.min(1080, project.output.height) / project.output.height / 2) * 2), height: Math.min(1080, project.output.height) };
  return <div className="xd-body">
    {props.filing ? <FilingNotice filing={props.filing} retry={props.retryFiling} /> : null}
    {failed ? <p className="xd-say" role="alert">{sentence(ended!.error ?? 'Something went wrong while it was being made.')} Nothing new was saved, and your video is fine.</p> : null}
    {ended?.status === 'cancelled' ? <p className="sx-note" role="status"><Icon name="info" /><span>You stopped the export. Nothing new was saved.</span></p> : null}
    {props.otherExport ? <p className="sx-note" role="status"><Icon name="export" /><span>{props.otherExport.title ? `“${props.otherExport.title}”` : 'Another video'} is exporting ({Math.round(Math.max(0, Math.min(1, props.otherExport.progress)) * 100)}%). You can export this one too.</span></p> : null}
    <div className="xd-what" aria-label="What the export makes">
      {picture ? <img alt="" src={`/api/account/studio/projects/${encodeURIComponent(project.id)}/thumbnail.jpg`} onError={() => setPicture(false)} /> : null}
      <div><p className="sx-h">{project.title || 'Untitled video'}</p><p className="sx-s">MP4, {lengthOf(seconds)}, {ratio(output.width, output.height)}, {fps} frames a second</p></div>
    </div>
    {browser ? null : project.output.height > 1080
      ? <div className="sx-lab">Size<Segments label="Size" value={props.size === '1080' ? '1080' : 'native'} options={[['native', `${project.output.width} × ${project.output.height}`], ['1080', `Smaller file, ${small.width} × ${small.height}`]]} onChange={size => props.setSize(size)} /></div>
      : <div className="sx-f"><span>Size</span><span className="sx-v">{output.width} × {output.height}</span></div>}
    {props.waiting ? <div className="sx-note is-warn"><Icon name="warning" /><span>Scene {props.waiting.scene} still needs your yes. It exports with the still.</span><button type="button" className="sx-b is-sm is-quiet" onClick={props.waiting.look}>Look at it</button></div> : null}
    <LocalWhere capability={local.capability} platform={local.platform} destination={local.destination} choose={() => void local.choose()} downloading={local.downloading} received={local.received} />
    {local.error ? <Failed text={local.error} /> : null}
    {props.list}
    <div className="sx-foot xd-foot">
      <button type="button" className="sx-b is-quiet" onClick={props.shapes}><Icon name="shape" />Another shape</button><span className="sx-push" />
      <button type="button" className="sx-b" onClick={props.close}>{browser && !getApp ? 'Close' : 'Cancel'}</button>
      {browser ? (getApp ? <a className="sx-b is-main" href="/api/download?platform=mac">Get the app</a> : null)
        : <button type="button" className="sx-b is-main" data-autofocus="" disabled={props.busy || local.downloading || !!props.filing || !here} title={props.filing ? 'Export is ready when the recording has finished uploading' : undefined} onClick={() => void exportNow()}>{exportLabel}</button>}
    </div>
  </div>;
}
/** A reason as a sentence of its own. */
const sentence = (text: string) => { const t = text.trim(); return /[.!?]$/.test(t) ? t : `${t}.`; };

/** Why Export waits for a take opened before it was filed, how far the filing is, and Try again when it failed. */
function FilingNotice({ filing, retry }: { filing: { fraction: number; failed?: string }; retry?: () => void }) {
  const percent = Math.max(0, Math.min(100, Math.round(filing.fraction * 100)));
  return filing.failed
    ? <div className="sx-note is-warn" role="alert"><Icon name="warning" /><span>Export waits for the recording. {filing.failed}</span>
        {retry ? <button type="button" className="sx-b is-sm" onClick={retry}>Try again</button> : null}</div>
    : <div className="sx-note is-stack" role="status"><span>Your recording is still uploading, {percent}% so far. You can export it when it’s done, and keep editing until then.</span>
        <Bar label="Recording filed" percent={percent} /></div>;
}

/** The other shapes: each one is made into a new video of its own, reframed for that app, and opened. */
function OtherShapes({ project, beforeServerEdit, openVideo, say, back }: Props & { back: () => void }) {
  const { presets, making, make } = useOtherShapes({ projectId: project.id, beforeServerEdit, open: openVideo, say });
  const [picked, setPicked] = useState<string | null>(null);
  return <div className="xd-body">
    <p className="xd-say">You get a second video, reframed for that app. This one stays as it is.</p>
    <div className="xd-shapes" role="group" aria-label="Shape">{presets.map(preset => {
      const known = exportPresets.find(p => p.id === preset.id), shape = known ? ratio(known.width, known.height) : (/\(([^)]+)\)/.exec(preset.label)?.[1] ?? '');
      return <button type="button" key={preset.id} className="sx-shape" aria-pressed={picked === preset.id} disabled={!!making} onClick={() => setPicked(preset.id)}>
        {known ? <Shape w={known.width} h={known.height} box={22} /> : null}<span className="sx-t">{preset.label.replace(/\s*\(.*\)$/, '')}</span><span className="sx-s">{shape}</span>
      </button>; })}</div>
    <div className="sx-foot xd-foot"><span className="sx-push" /><button type="button" className="sx-b" disabled={!!making} onClick={back}>Back</button>
      <button type="button" className="sx-b is-main" disabled={!picked || !!making} onClick={() => { if (picked) void make(picked); }}>{making ? 'Making it…' : 'Make it'}</button></div>
  </div>;
}

/** An export on our server still running from before exports left it (lib/studio/server/server-export.ts): how far it is. */
function Running({ job, receipt, cancel, close, list }: Props & { job: EditorJob; list: React.ReactNode }) {
  const percent = Math.round(Math.max(0, Math.min(1, job.progress)) * 100), mine = receipt?.jobId === job.id ? receipt : null;
  // Asked to stop: the worker stops at its next step, which takes a moment; until then it says so.
  const [stopping, setStopping] = useState(false), [stopFailed, setStopFailed] = useState(false);
  const stop = () => { setStopping(true); setStopFailed(false); void cancel().then(asked => { if (!asked) { setStopping(false); setStopFailed(true); } }); };
  return <div className="xd-body">
    <Progress percent={percent} says={stopping ? 'Stopping…' : percent ? 'Making your video' : 'Starting'} stopping={stopping} />
    {stopFailed ? <Failed text="It couldn’t be stopped, so it’s still exporting. Try again." /> : null}
    <p className="sx-s">{mine ? <>MP4, {mine.width} × {mine.height}, {lengthOf(mine.durationFrames / mine.fps)}. </> : null}You can close this and keep editing. {whereItGoes()}</p>
    {list}
    <div className="sx-foot xd-foot"><span className="sx-push" />
      <button type="button" className="sx-b" disabled={stopping} onClick={stop}>Stop</button>
      <button type="button" className="sx-b is-main" data-autofocus="" onClick={close}>Keep editing</button>
    </div>
  </div>;
}

/** An export running on this computer, or waiting for it: from the job and the app's own events. */
function RunningHere(props: Props & { job: EditorJob; local: Local; view: LocalView }) {
  const { job, view } = props;
  const [stopping, setStopping] = useState(false), [working, setWorking] = useState(false), [error, setError] = useState<string | null>(null);
  const act = async (run: () => Promise<string | null> | undefined) => { setWorking(true); setError(null); const why = await run(); setWorking(false); if (why) setError(why); };
  // Ended (cancelled, done, made): the dialog shows that, not this; in between, the last thing said.
  if (view.kind === 'done' || view.kind === 'cancelled' || view.kind === 'save-failed' || view.kind === 'saving' || view.kind === 'lost') return null;
  return <LocalRunning view={view} job={job} platform={props.local.platform} actions={{
    stopping, working, error, close: props.close,
    cancel: () => { setStopping(true); setError(null); void props.cancel().then(asked => { if (!asked) { setStopping(false); setError('It couldn’t be stopped, so it’s still exporting. Try again.'); } }); },
    continueHere: () => void act(() => props.continueHere?.(job.id, exportFileName('', props.project.title || 'video'))),
  }} />;
}

/** What a finished export made on this computer shows when its app said nothing more (the file saved, the upload done or not). */
const SAVED: RunnerState = { seq: -1, lastAt: null, progress: null, savedName: null, failed: null, cancelled: false, done: true, uploaded: false, uploadFailed: null, saveFailed: null, replayed: true };

function Done(props: Props & { job: EditorJob; again: () => void; list: React.ReactNode; local: Local; localDone: Extract<LocalView, { kind: 'done' | 'save-failed' | 'saving' | 'lost' }> | null; savedAgain: () => void; cannotSave: () => void }) {
  const { job, receipt, close, again, list } = props;
  if (props.localDone?.kind === 'save-failed') return <SaveFailedHere {...props} view={props.localDone} />;
  const localDone = props.localDone?.kind === 'done' ? props.localDone : null;
  // Made on this computer, not (known to be) saved: the app is putting it in place, or knows nothing of it any more.
  const pending = props.localDone?.kind === 'saving' || props.localDone?.kind === 'lost' ? props.localDone : null;
  const mine = receipt?.jobId === job.id ? receipt : null, result = (job.result ?? {}) as Record<string, unknown>;
  const facts = exportFacts(job, mine), title = mine?.title ?? (typeof result.title === 'string' ? result.title : 'video');
  return <div className="xd-body">
    {mine ? null : <p className="sx-s">This is your last export of this video.</p>}
    {pending ? (pending.kind === 'saving' ? <SavingHere name={pending.name} /> : <p className="xd-say">{LOCAL_WORDS.lost}</p>)
      : job.where === 'computer' && !localDone?.notHere ? <LocalDone view={localDone ?? localView(job, SAVED, 0, 0) as Extract<LocalView, { kind: 'done' }>} job={job} platform={props.local.platform} size={megabytes(result.bytes)} />
      : job.downloadUrl ? <SaveExport job={job} title={title} projectId={props.project.id} parts={props.local.capability ? savesParts(props.local.capability) : false} big /> : <p className="xd-say">This file is no longer kept. Exports stay here for 30 days. Export the video again.</p>}
    {facts.length ? <p className="sx-s">{facts.join(', ')}</p> : null}
    {localDone?.notHere && localDone.note ? <p className="sx-s xd-local-note">{localDone.note}</p> : null}
    {list}
    <div className="sx-foot xd-foot">
      <button type="button" className="sx-b is-quiet" onClick={again}>Export again</button><span className="sx-push" />
      <button type="button" className="sx-b" onClick={close}>Done</button>
    </div>
  </div>;
}

/**
 * Made on this computer but not saved where the person chose (`save-failed`): the app's sentence and Save it again…
 * (the save panel with the same name, then studio_local_export_save_again; the dialog then shows it saved). Once the
 * app no longer keeps it (`gone`), its sentence alone. An app without the command shows it as an export that did not
 * finish.
 */
function SaveFailedHere(props: Props & { job: EditorJob; view: Extract<LocalView, { kind: 'save-failed' }>; list: React.ReactNode; local: Local; savedAgain: () => void; cannotSave: () => void }) {
  const { job, view } = props;
  const [support, setSupport] = useState<boolean | null>(null), [working, setWorking] = useState(false);
  const [gone, setGone] = useState<string | null>(null), [error, setError] = useState<string | null>(null);
  useEffect(() => { let alive = true; void canSaveAgain(studioLocalExport).then(found => { if (!alive) return; setSupport(found); if (!found) props.cannotSave(); }); return () => { alive = false; }; }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const saveAgain = async () => {
    setWorking(true); setError(null);
    try {
      const picked = await studioLocalExport.pickDestination(destinationOf(job.id)?.name ?? exportFileName('', props.project.title || 'video'));
      if (!picked) return;
      const saved = await studioLocalExport.saveAgain({ jobId: job.id, destinationId: picked.destinationId });
      const name = saved.name || picked.name;
      rememberDestination(job.id, { destinationId: picked.destinationId, name });
      markSavedAgain(job.id, name);
      props.savedAgain();
    } catch (cause) {
      const said = studioRefusal(cause);
      if (isMissingCommand(cause)) { setSupport(false); props.cannotSave(); }
      else if (said.code === 'gone') setGone(said.message);
      else setError(said.message);
    } finally { setWorking(false); }
  };
  if (support === false) return <LocalRunning view={{ kind: 'failed', message: view.message }} job={job} platform={props.local.platform} actions={{
    stopping: false, working, error, close: props.close, cancel: () => undefined, continueHere: () => undefined,
  }} />;
  return <div className="xd-body">
    <p className="xd-say" role="alert">The video was made, but it couldn’t be saved there. {gone ?? view.message}{gone ? '' : ' The app keeps it for 3 days.'}</p>
    {error ? <Failed text={error} /> : null}
    {props.list}
    <div className="sx-foot xd-foot"><span className="sx-push" />
      <button type="button" className="sx-b" {...(gone ? { 'data-autofocus': '' } : {})} onClick={props.close}>Close</button>
      {gone ? null : <button type="button" className="sx-b is-main" data-autofocus="" disabled={working || support === null} onClick={() => void saveAgain()}>{working ? 'Saving…' : 'Save it somewhere else'}</button>}
    </div>
  </div>;
}
