import React, { useEffect, useRef, useState } from 'react';
import { cn } from '@/lib/utils';
import type { EditorJob } from '@/lib/studio/engine/api';
import type { EditorProject } from '@/lib/studio/engine/contracts';
import { isDesktopApp } from '@/lib/platform';
import { studioLocalExport, studioRefusal, type StudioExportDestination } from '@/lib/tauri-bridge';
import { Icon } from './icons';
import {
  LOCAL_WORDS, capabilityFor, destinationOf, emptyRunner, foldEvents, localView, readLocalCapability, revealLabel, sizeWords,
  type LocalCapability, type LocalView, type RunnerState,
} from './local-export';

/*
 * The Export dialog's parts for an export on the person's own computer (./local-export.ts): where it will run and be
 * saved, the first-time download, the export while it runs (or waits for this computer), and where it was saved. The
 * Export dialog (./ExportDialog.tsx) places them; styles are in studio-next.css (`xd-`).
 */

/** What this computer can do, asked of the desktop app once per page and read again after a first-time download. */
let probe: Promise<LocalCapability> | null = null;
export function forgetLocalCapability(): void { probe = null; }
function askCapability(): Promise<LocalCapability> {
  probe ??= readLocalCapability(isDesktopApp() ? studioLocalExport : null);
  return probe;
}

/** The capability for this video (null while the app is asked). */
export function useLocalCapability(project: EditorProject, again = 0): LocalCapability | null {
  const [capability, setCapability] = useState<LocalCapability | null>(null);
  useEffect(() => {
    let alive = true;
    void askCapability().then(found => { if (alive) setCapability(found); });
    return () => { alive = false; };
  }, [again]);
  return capability ? capabilityFor(capability, project) : null;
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
 * Before Export: where it runs and where it is saved. An export runs on this computer, in the desktop app, and nowhere
 * else (never on our server). On this computer: the file it saves to, and Change (the save panel). Not here: why, in
 * one sentence, saying what fixes it. A first-time download: its size. A browser: exports are made in the Mac app,
 * with its download.
 */
export function LocalWhere({ capability, destination, choose, downloading, received, platform }: {
  capability: LocalCapability | null; destination: StudioExportDestination | null; choose: () => void; platform: 'macos' | 'windows' | 'other';
  downloading: boolean; received: { bytes: number; total: number } | null;
}) {
  if (!capability) return null;
  // A browser: where exports are made (the window's button gets the app, when this deployment offers one).
  if (capability.kind === 'browser') return <p className="xd-say" role="status">{LOCAL_WORDS.browserOnly}</p>;
  if (capability.kind === 'unavailable') return <p className="sx-note is-warn" role="status"><Icon name="warning" /><span>{capability.reason}</span></p>;
  const place = <div className="sx-f"><span>Save it to</span><span className="sx-v"><span className="sx-cut">{destination ? destination.name : 'You choose when you press Export'}</span><span className="sx-push" /><button type="button" className="sx-b is-sm" onClick={choose}>{destination ? 'Change' : 'Choose'}</button></span></div>;
  if (capability.kind === 'prepare') {
    const percent = received && received.total > 0 ? Math.round(Math.min(1, received.bytes / received.total) * 100) : 0;
    return <><div className="sx-note is-stack" role="group" aria-label="The first export">
      <span>{machine(platform)} needs one download of {sizeWords(capability.bytes)} before it can make videos. It’s only the first time.</span>
      {downloading ? <><Bar label="One-time download" percent={percent} /><span className="sx-s">{received ? `${sizeWords(received.bytes)} of ${sizeWords(received.total)}` : 'Starting the download…'}</span></> : null}
    </div>{place}</>;
  }
  return place;
}
const machine = (platform: 'macos' | 'windows' | 'other') => platform === 'macos' ? 'Your Mac' : 'Your computer';

/** A thin bar, and how full it is. */
export function Bar({ label, percent, stopping }: { label: string; percent: number; stopping?: boolean }) {
  return <span className={cn('xd-bar', stopping && 'is-stopping')} role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent}><i style={{ width: `${Math.max(2, percent)}%` }} /></span>;
}

/** How far an export is: the number, large, and what is going on. */
export function Progress({ percent, says, stopping }: { percent: number; says: React.ReactNode; stopping?: boolean }) {
  return <div className="xd-progress-now"><span className="xd-big">{percent}%</span><span className="sx-s" role="status">{says}</span><Bar label="Export progress" percent={percent} stopping={stopping} /></div>;
}

/** The export while it runs on this computer, or waits for it. */
export function LocalRunning({ view, job, actions, platform }: {
  view: Extract<LocalView, { kind: 'rendering' | 'stalled' | 'elsewhere' | 'uploading' | 'failed' | 'stopping' }>; job: EditorJob; platform: 'macos' | 'windows' | 'other';
  actions: { cancel: () => void; stopping: boolean; close: () => void; continueHere: () => void; working: boolean; error: string | null };
}) {
  const destination = destinationOf(job.id);
  const percent = 'progress' in view ? Math.round(Math.max(0, Math.min(1, view.progress)) * 100) : 100;
  const error = actions.error ? <p className="sx-note is-warn" role="alert"><Icon name="warning" /><span>{actions.error}</span></p> : null;
  const keep = <button type="button" className="sx-b is-main" data-autofocus="" onClick={actions.close}>Keep editing</button>;
  const stop = <button type="button" className="sx-b" disabled={actions.stopping || actions.working} onClick={actions.cancel}>Stop</button>;
  const foot = (...buttons: React.ReactNode[]) => <div className="sx-foot xd-foot"><span className="sx-push" />{buttons.map((b, i) => <React.Fragment key={i}>{b}</React.Fragment>)}</div>;
  if (view.kind === 'failed') return <div className="xd-body">
    <p className="xd-say" role="alert">{view.message} Your video is fine.</p>
    {error}
    {foot(<button type="button" className="sx-b" data-autofocus="" onClick={actions.close}>Close</button>)}
  </div>;
  // Stopped by the app; the server says so in a moment. Never nothing in between.
  if (view.kind === 'stopping') return <div className="xd-body">
    <Progress percent={percent} says="Stopping…" stopping />
    <p className="sx-s">Nothing new is saved. Your earlier exports are still here.</p>
    {foot(keep)}
  </div>;
  if (view.kind === 'uploading') return <div className="xd-body">
    <SavedHere name={view.savedName ?? destination?.name ?? null} destinationId={destination?.destinationId ?? null} platform={platform} />
    <p className="sx-s" role="status">Uploading a copy so you can share it. You can close this. The copy stays here for 30 days.</p>
    {foot(keep)}
  </div>;
  if (view.kind === 'elsewhere') return <div className="xd-body">
    <Progress percent={percent} says={actions.stopping ? 'Stopping…' : 'Exporting on another computer'} stopping={actions.stopping} />
    <p className="sx-s">{LOCAL_WORDS.elsewhere}</p>
    {error}
    {foot(stop, keep)}
  </div>;
  if (view.kind === 'stalled') return <div className="xd-body">
    <p className="xd-say" role="alert">The export is waiting for this computer. {LOCAL_WORDS.stalled} Carry on here.</p>
    {error}
    {foot(<button type="button" className="sx-b is-main" data-autofocus="" disabled={actions.working} onClick={actions.continueHere}>Carry on here</button>)}
  </div>;
  return <div className="xd-body">
    <Progress percent={percent} says={actions.stopping ? 'Stopping…' : view.waiting ? 'Starting' : destination ? <>Saving to <strong className="xd-file">{destination.name}</strong></> : 'Making your video'} stopping={actions.stopping} />
    {error}
    <p className="sx-s">You can close this and keep editing. Leave the app open until it’s done.</p>
    {foot(stop, keep)}
  </div>;
}

/**
 * Show in Finder or Explorer for a file the app saved. An app that no longer knows the place (`unknown-destination`:
 * it was reinstalled, or forgot it) says so once, in plain words, and the button goes; any other failure says the file
 * could not be shown.
 */
export function RevealButton({ destinationId, platform }: { destinationId: string; platform: 'macos' | 'windows' | 'other' }) {
  const [said, setSaid] = useState<{ gone: boolean; text: string } | null>(null);
  if (said?.gone) return <span className="sx-s xd-local-note">{said.text}</span>;
  return <>
    <button type="button" className="sx-b is-sm" onClick={() => {
      setSaid(null);
      void studioLocalExport.reveal(destinationId).catch(error => setSaid(studioRefusal(error).code === 'unknown-destination'
        ? { gone: true, text: LOCAL_WORDS.unknownPlace } : { gone: false, text: 'The file couldn’t be shown. It may have been moved.' }));
    }}>{revealLabel(platform)}</button>
    {said ? <span className="sx-s">{said.text}</span> : null}
  </>;
}

/** "Saved to <name>", with the button that shows the file in Finder or Explorer. */
export function SavedHere({ name, destinationId, platform, more }: { name: string | null; destinationId: string | null; platform: 'macos' | 'windows' | 'other'; more?: React.ReactNode }) {
  if (!name) return null;
  return <div className="sx-group" role="status"><p className="xd-say">Saved as <strong className="xd-file">{name}</strong>{more}</p>
    {destinationId ? <RevealButton destinationId={destinationId} platform={platform} /> : null}</div>;
}

/** Made, and the app is putting it in place: its name, no Show in Finder until the app says it is there. */
export function SavingHere({ name }: { name: string | null }) {
  return <p className="xd-say" role="status">{name ? <>Saving to <strong className="xd-file">{name}</strong>…</> : 'Saving it where you chose…'}</p>;
}

/** A finished export made on this computer: where it was saved, and whether it is also in the Studio. */
export function LocalDone({ view, job, platform, size }: { view: Extract<LocalView, { kind: 'done' }>; job: EditorJob; platform: 'macos' | 'windows' | 'other'; size?: string | null }) {
  const destination = destinationOf(job.id);
  const copy = view.uploaded ? 'There’s a copy here for 30 days, so you can share it or save it again.' : 'It’s only on this computer. Nothing was uploaded.', name = view.savedName ?? destination?.name ?? null;
  return <>
    <SavedHere name={name} destinationId={destination?.destinationId ?? null} platform={platform} more={size ? `, ${size}. ${copy}` : `. ${copy}`} />
    {name ? null : <p className="xd-say">{copy}</p>}
    {view.note && !view.uploaded ? <p className="sx-s xd-local-note">{view.note}</p> : null}
  </>;
}

/** The platform for "Show in Finder" and "Show in Explorer". */
export const platformOf = (capability: LocalCapability | null): 'macos' | 'windows' | 'other' => capability?.kind === 'ready' ? capability.platform : /Windows/i.test(typeof navigator === 'undefined' ? '' : navigator.userAgent) ? 'windows' : /Mac/i.test(typeof navigator === 'undefined' ? '' : navigator.userAgent) ? 'macos' : 'other';
export { localView };
