import React, { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import type { EditorJob } from '@/lib/studio/engine/api';
import type { EditorProject } from '@/lib/studio/engine/contracts';
import { isDesktopApp } from '@/lib/platform';
import { hasDownload } from '@/lib/app-download';
import { studioLocalExport, studioRefusal, type StudioExportDestination } from '@/lib/tauri-bridge';
import { Icon } from './icons';
import {
  LOCAL_WORDS, capabilityFor, destinationOf, emptyRunner, foldEvents, localView, readLocalCapability, revealLabel, sizeWords,
  type LocalCapability, type LocalView, type RunnerState,
} from './local-export';

/*
 * The Export dialog's parts for an export on the person's own computer (./local-export.ts): where it will run and be
 * saved, the first-time download, the export while it runs (or waits for this computer), and where it was saved. The
 * Export dialog (./ExportDialog.tsx) places them; styles are its section of studio.css (`xd-local`).
 */

/** What this computer can do, asked of the desktop app once per page and read again after a first-time download. */
let probe: Promise<LocalCapability> | null = null;
export function forgetLocalCapability(): void { probe = null; }
function askCapability(): Promise<LocalCapability> {
  probe ??= readLocalCapability(isDesktopApp() ? studioLocalExport : null);
  return probe;
}

/** The capability for this video (null while the app is asked). */
export function useLocalCapability(project: EditorProject, again = 0, server = true): LocalCapability | null {
  const [capability, setCapability] = useState<LocalCapability | null>(null);
  useEffect(() => {
    let alive = true;
    void askCapability().then(found => { if (alive) setCapability(found); });
    return () => { alive = false; };
  }, [again]);
  return capability ? capabilityFor(capability, project, server) : null;
}

/** The app's events for one export: caught up from what it already said, then live. */
export function useRunner(jobId: string | null): { runner: RunnerState; openedAt: number; now: number } {
  const [runner, setRunner] = useState<RunnerState>(emptyRunner);
  const [openedAt] = useState(() => Date.now());
  const [now, setNow] = useState(openedAt);
  const seq = useRef(-1);
  useEffect(() => {
    if (!jobId || !isDesktopApp()) return;
    let alive = true;
    const take = (events: Parameters<typeof foldEvents>[1]) => { if (!alive) return; setRunner(state => { const next = foldEvents(state, events.filter(e => e.jobId === jobId), Date.now()); seq.current = next.seq; return next; }); };
    const stop = studioLocalExport.onProgress(event => take([event]));
    // Once the app has answered what it knows (nothing, from an app that cannot say), silence means it knows nothing.
    const replayed = () => { if (alive) setRunner(state => ({ ...state, replayed: true })); };
    void studioLocalExport.events(jobId, 0).then(events => { take(events); replayed(); }, replayed);
    const tick = setInterval(() => setNow(Date.now()), 5000);
    return () => { alive = false; stop(); clearInterval(tick); };
  }, [jobId]);
  return { runner, openedAt, now };
}

/**
 * Before Export: where it runs and where it is saved. This computer is the default whenever it can (the recording is
 * already here: no upload, the computer's own encoder). On this computer: the file it saves to, Change (the save
 * panel), and Export on our server instead. Not here: why, in one sentence (the export then runs on our server). A
 * first-time download: its size, and the choice of downloading or exporting on our server instead. Chosen the server
 * this time (`serverOnly`): said, with the way back. A browser: nothing (the dialog's own note says where).
 */
export function LocalWhere({ capability, destination, choose, downloading, received, useServer, serverOnly = false, useComputer }: {
  capability: LocalCapability | null; destination: StudioExportDestination | null; choose: () => void;
  downloading: boolean; received: { bytes: number; total: number } | null;
  /** Export on our server instead; absent when exports on our server are off (the server's STUDIO_SERVER_EXPORT). */
  useServer?: () => void;
  serverOnly?: boolean; useComputer?: () => void;
}) {
  if (!capability) return null;
  // A browser: where exports are made, and the app's download when this deployment offers one. With exports on our
  // server on, nothing (the dialog's own note says the server makes it).
  if (capability.kind === 'browser') return useServer ? null : <p className="xd-local xd-local-server" role="status"><Icon name="warning" size={16} />
    <span>{LOCAL_WORDS.browserOnly}</span>
    {hasDownload('mac') ? <a className="st-app-button xd-local-link" href="/api/download?platform=mac">Download the app</a> : null}</p>;
  if (serverOnly && (capability.kind === 'ready' || capability.kind === 'prepare')) return <p className="xd-local xd-local-server" role="status"><Icon name="export" size={16} />
    <span>Exports on our server this time.</span>
    {useComputer ? <Button variant="ghost" size="sm" className="st-app-button" onClick={useComputer}>Export on this computer</Button> : null}</p>;
  if (capability.kind === 'unavailable') return <p className="xd-local xd-local-server" role="status"><Icon name="warning" size={16} /><span>{capability.reason}</span></p>;
  if (capability.kind === 'prepare') {
    const percent = received && received.total > 0 ? Math.round(Math.min(1, received.bytes / received.total) * 100) : 0;
    return <div className="xd-local xd-local-prepare" role="group" aria-label="Exporting on this computer">
      <div className="xd-local-text"><strong>Export on this computer</strong>
        <span>{downloading ? 'Downloading what this computer needs to make videos. This happens once.' : `This computer needs a one-time download of ${sizeWords(capability.bytes)} to make videos. After that, exports run here and save where you choose.`}</span></div>
      {downloading ? <><div className="xd-progress" role="progressbar" aria-label="One-time download" aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent}><span style={{ width: `${Math.max(2, percent)}%` }} /></div>
        <span className="xd-local-meta">{received ? `${sizeWords(received.bytes)} of ${sizeWords(received.total)}` : 'Starting the download…'}</span></> : null}
      {useServer ? <Button variant="ghost" size="sm" className="st-app-button xd-local-instead" onClick={useServer}>Export on our server instead</Button> : null}
    </div>;
  }
  return <p className="xd-local xd-local-here"><Icon name="saveTo" size={16} />
    <span>Exports on this computer. {destination ? <>Saves to <strong className="xd-file">{destination.name}</strong>.</> : 'You choose where to save it.'}</span>
    <Button variant="ghost" size="sm" className="st-app-button" onClick={choose}>{destination ? 'Change…' : 'Choose…'}</Button>
    {useServer ? <Button variant="ghost" size="sm" className="st-app-button" onClick={useServer}>Export on our server instead</Button> : null}</p>;
}

/** The export while it runs on this computer, or waits for it. */
export function LocalRunning({ view, job, actions, platform }: {
  view: Extract<LocalView, { kind: 'rendering' | 'stalled' | 'elsewhere' | 'uploading' | 'failed' | 'stopping' }>; job: EditorJob; platform: 'macos' | 'windows' | 'other';
  /** finishOnServer, exportOnServer: absent when exports on our server are off (the server's STUDIO_SERVER_EXPORT). */
  actions: { cancel: () => void; stopping: boolean; close: () => void; continueHere: () => void; finishOnServer?: () => void; exportOnServer?: () => void; working: boolean; error: string | null };
}) {
  const destination = destinationOf(job.id);
  const percent = 'progress' in view ? Math.round(Math.max(0, Math.min(1, view.progress)) * 100) : 100;
  const error = actions.error ? <p className="xd-error" role="alert"><Icon name="warning" size={14} /><span>{actions.error}</span></p> : null;
  if (view.kind === 'failed') return <div className="xd-running">
    <div className="xd-banner xd-banner-warn" role="alert"><Icon name="warning" /><div><strong>The export did not finish on this computer</strong><span>{view.message}</span></div></div>
    {error}
    <div className="xd-foot xd-foot-split"><Button variant={actions.exportOnServer ? 'ghost' : 'secondary'} className="st-app-button" data-autofocus={actions.exportOnServer ? undefined : ''} onClick={actions.close}>Close</Button>{actions.exportOnServer ? <Button className="st-app-button" data-autofocus="" disabled={actions.working} onClick={actions.exportOnServer}>Export on our server instead</Button> : null}</div>
  </div>;
  // Stopped by the app; the server says so in a moment. Never nothing in between.
  if (view.kind === 'stopping') return <div className="xd-running">
    <div className="xd-progress-head"><span className="xd-progress-label" role="status">Stopping the export…</span><span className="xd-progress-value">{percent}%</span></div>
    <div className="xd-progress xd-progress-stopping" role="progressbar" aria-label="Export progress" aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent}><span style={{ width: `${Math.max(2, percent)}%` }} /></div>
    <p className="xd-note">Nothing new is saved. Your finished exports are still here.</p>
    <div className="xd-foot"><Button variant="secondary" className="st-app-button" data-autofocus="" onClick={actions.close}>Keep editing</Button></div>
  </div>;
  if (view.kind === 'uploading') return <div className="xd-running">
    <SavedHere name={view.savedName ?? destination?.name ?? null} destinationId={destination?.destinationId ?? null} platform={platform} />
    <div className="xd-progress-head"><span className="xd-progress-label" role="status">Uploading for sharing…</span></div>
    <p className="xd-note">You can close this. It is also kept in the Studio for 30 days when the upload is done.</p>
    <div className="xd-foot"><Button variant="secondary" className="st-app-button" data-autofocus="" onClick={actions.close}>Keep editing</Button></div>
  </div>;
  if (view.kind === 'elsewhere') return <div className="xd-running">
    <div className="xd-progress-head"><span className="xd-progress-label" role="status">{actions.stopping ? 'Stopping the export…' : 'Exporting on another computer'}</span><span className="xd-progress-value">{percent}%</span></div>
    <div className={cn('xd-progress', actions.stopping && 'xd-progress-stopping')} role="progressbar" aria-label="Export progress" aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent}><span style={{ width: `${Math.max(2, percent)}%` }} /></div>
    <p className="xd-note">{LOCAL_WORDS.elsewhere}</p>
    {error}
    <div className="xd-foot xd-foot-split">
      <Button variant="ghost" className="st-app-button" disabled={actions.stopping || actions.working} onClick={actions.cancel}>Cancel export</Button>
      {actions.finishOnServer ? <Button variant="ghost" className="st-app-button" disabled={actions.stopping || actions.working} onClick={actions.finishOnServer}>Finish on the server</Button> : null}
      <Button variant="secondary" className="st-app-button" data-autofocus="" onClick={actions.close}>Keep editing</Button>
    </div>
  </div>;
  if (view.kind === 'stalled') return <div className="xd-running">
    <div className="xd-banner xd-banner-warn" role="alert"><Icon name="warning" /><div><strong>The export is waiting for this computer</strong><span>{LOCAL_WORDS.stalled} {actions.finishOnServer ? 'Carry on here, or let our server finish it.' : 'Carry on here.'}</span></div></div>
    {error}
    <div className="xd-foot xd-foot-split">{actions.finishOnServer ? <Button variant="ghost" className="st-app-button" disabled={actions.working} onClick={actions.finishOnServer}>Finish on the server</Button> : null}<Button className="st-app-button" data-autofocus="" disabled={actions.working} onClick={actions.continueHere}>Continue on this computer</Button></div>
  </div>;
  return <div className="xd-running">
    <div className="xd-progress-head"><span className="xd-progress-label" role="status">{actions.stopping ? 'Stopping the export…' : view.waiting ? 'Starting on this computer' : 'Exporting on this computer'}</span><span className="xd-progress-value">{percent}%</span></div>
    <div className={cn('xd-progress', actions.stopping && 'xd-progress-stopping')} role="progressbar" aria-label="Export progress" aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent}><span style={{ width: `${Math.max(2, percent)}%` }} /></div>
    {destination ? <p className="xd-running-what">Saves to <strong className="xd-file">{destination.name}</strong></p> : null}
    {error}
    <p className="xd-note">You can keep editing. Keep the app open until it is done: if the computer sleeps, the export waits for it.</p>
    <div className="xd-foot xd-foot-split">
      <Button variant="ghost" className="st-app-button" disabled={actions.stopping} onClick={actions.cancel}>Cancel export</Button>
      <Button variant="secondary" className="st-app-button" data-autofocus="" onClick={actions.close}>Keep editing</Button>
    </div>
  </div>;
}

/**
 * Show in Finder or Explorer for a file the app saved. An app that no longer knows the place (`unknown-destination`:
 * it was reinstalled, or forgot it) says so once, in plain words, and the button goes; any other failure says the file
 * could not be shown.
 */
export function RevealButton({ destinationId, platform, variant = 'ghost' }: { destinationId: string; platform: 'macos' | 'windows' | 'other'; variant?: 'ghost' | 'outline' }) {
  const [said, setSaid] = useState<{ gone: boolean; text: string } | null>(null);
  if (said?.gone) return <span className="xd-local-note">{said.text}</span>;
  return <>
    <Button size="sm" variant={variant} className={cn('st-app-button', variant === 'outline' && 'xd-row-save')} onClick={() => {
      setSaid(null);
      void studioLocalExport.reveal(destinationId).catch(error => setSaid(studioRefusal(error).code === 'unknown-destination'
        ? { gone: true, text: LOCAL_WORDS.unknownPlace } : { gone: false, text: 'The file could not be shown. It may have been moved.' }));
    }}>{revealLabel(platform)}</Button>
    {said ? <span className="xd-saved-error">{said.text}</span> : null}
  </>;
}

/** "Saved to <name>", with the button that shows the file in Finder or Explorer. */
export function SavedHere({ name, destinationId, platform }: { name: string | null; destinationId: string | null; platform: 'macos' | 'windows' | 'other' }) {
  if (!name) return null;
  return <p className="xd-saved xd-saved-here" role="status"><Icon name="check" size={14} /><span>Saved to <strong className="xd-file">{name}</strong></span>
    {destinationId ? <RevealButton destinationId={destinationId} platform={platform} /> : null}</p>;
}

/** Made, and the app is putting it in place: its name, no Show in Finder until the app says it is there. */
export function SavingHere({ name }: { name: string | null }) {
  return <p className="xd-local-note xd-saving-here" role="status"><span className="xd-spinner" aria-hidden="true" /><span>{name ? <>Saving to <strong className="xd-file">{name}</strong>…</> : 'Saving it where you chose…'}</span></p>;
}

/** A finished export made on this computer: where it was saved, and whether it is also in the Studio. */
export function LocalDone({ view, job, platform }: { view: Extract<LocalView, { kind: 'done' }>; job: EditorJob; platform: 'macos' | 'windows' | 'other' }) {
  const destination = destinationOf(job.id);
  return <>
    <SavedHere name={view.savedName ?? destination?.name ?? null} destinationId={destination?.destinationId ?? null} platform={platform} />
    <p className="xd-note">{view.uploaded ? 'Also in the Studio, kept for 30 days, to share or save again.' : view.note ? 'Kept on this computer only.' : 'Kept on this computer only: nothing was uploaded.'}</p>
    {view.note && !view.uploaded ? <p className="xd-local-note">{view.note}</p> : null}
  </>;
}

/** The platform for "Show in Finder" and "Show in Explorer". */
export const platformOf = (capability: LocalCapability | null): 'macos' | 'windows' | 'other' => capability?.kind === 'ready' ? capability.platform : /Windows/i.test(typeof navigator === 'undefined' ? '' : navigator.userAgent) ? 'windows' : /Mac/i.test(typeof navigator === 'undefined' ? '' : navigator.userAgent) ? 'macos' : 'other';
export { localView };
