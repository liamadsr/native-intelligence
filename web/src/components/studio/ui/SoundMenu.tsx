import React, { useEffect, useRef, useState } from 'react';
import { Icon } from './icons';
import { request } from './client';
import { SideTool } from './SideTool';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';

/** Sound kinds a person can drop at the playhead (earshot kit roles of the launch preset). */
const kinds: { id: string; label: string; help: string }[] = [
  { id: 'pop', label: 'Pop', help: 'Soft rounded pop: chips, cards, rows arriving' },
  { id: 'whoosh.short', label: 'Whoosh', help: 'Fast air whoosh: whips, slides, titles flying in' },
  { id: 'whoosh.long', label: 'Big whoosh', help: 'Low whoosh landing with a thump, for reveals' },
  { id: 'hit', label: 'Hit', help: 'Short punchy cut hit' },
  { id: 'land', label: 'Land', help: 'Round low thump: something lands' },
  { id: 'click', label: 'Click', help: 'A real-sounding mouse/trackpad click' },
  { id: 'click.confirm', label: 'Ding', help: 'Notification ding' },
  { id: 'tick', label: 'Tick', help: 'Airy tiny tick' },
  { id: 'riser', label: 'Riser', help: 'Short dark riser leading up to here' },
  { id: 'swell', label: 'Reverse swell', help: 'Swells up to here' },
  { id: 'bell', label: 'Bell', help: 'Glockenspiel note: logo, success' },
  { id: 'snap', label: 'Shutter', help: 'Camera shutter: snap zooms, screenshots' },
];

type Job = { id: string; status: string; progress: number; logs: string[]; error?: string; result?: Record<string, any> };
/** The check's verdict, in plain words. */
const SOUNDS: Record<string, string> = { 'launch-grade': 'Ready to publish', close: 'Nearly there', 'needs-work': 'Needs work' };
export type ListenReport = { critique?: { verdict?: string; score?: number; text?: string }; timeline?: { summary?: string; text?: string }; sheet?: { png?: string }; folder?: string };

/** Sound — the automatic sound pass, single sounds at the playhead, and earshot listening to the mix. */
export function SoundMenu({ projectId, at, disabled, notify, listenAsk = 0 }: { projectId: string; at: number; disabled: boolean; notify?: (text: string, error?: boolean) => void; /** Count up to listen to the mix (Check › How it sounds). */ listenAsk?: number }) {
  const [busy, setBusy] = useState<{ label: string; progress: number; note: string } | null>(null), [report, setReport] = useState<ListenReport | null>(null), alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const run = async (label: string, path: string, body: unknown) => {
    setBusy({ label, progress: 0, note: 'Starting…' });
    try {
      const { job } = await request<{ job: Job }>(`/api/account/studio/projects/${encodeURIComponent(projectId)}/${path}`, body);
      for (;;) { await new Promise(done => setTimeout(done, 900)); if (!alive.current) return null;
        const { job: now } = await request<{ job: Job }>(`/api/account/studio/jobs/${job.id}`);
        if (now.status === 'completed') { setBusy(null); return now; }
        if (now.status !== 'running') throw new Error(now.error ?? now.status);
        setBusy({ label, progress: now.progress, note: now.logs.at(-1) ?? '' }); }
    } catch (error) { setBusy(null); notify?.(error instanceof Error ? error.message : String(error), true); return null; }
  };
  const pass = async () => { const done = await run('Adding sounds', 'sound-pass', {}); if (done) { const n = done.result?.placed?.length ?? 0; notify?.(`${n} sound${n === 1 ? '' : 's'} added on the Sounds row. Double-click one to take it out`); } };
  const one = async (kind: string, label: string) => { const done = await run(label, 'sounds', { sounds: [{ at, kind, label }] }); if (done) notify?.(`${label} added at ${at.toFixed(2)} s`); };
  const listen = async () => { const done = await run('Listening', 'listen', {}); if (done) setReport(done.result as ListenReport); };
  const asked = useRef(listenAsk);
  useEffect(() => { if (asked.current === listenAsk) return; asked.current = listenAsk; void listen(); }); // eslint-disable-line react-hooks/exhaustive-deps
  return <div className="tl-menu sound-menu">
    <DropdownMenu><DropdownMenuTrigger asChild><button type="button" className="sx-b is-sm is-quiet" disabled={disabled || !!busy}><Icon name="sound"/>{busy ? `${busy.label} ${Math.round(busy.progress * 100)}%` : 'Sounds'}</button></DropdownMenuTrigger>
      <DropdownMenuContent align="start" side="top" className="w-72"><DropdownMenuItem title="A sound for every entrance, transition and click. Replaces the ones added this way before" onSelect={() => void pass()}>Add sounds to the whole video</DropdownMenuItem><DropdownMenuItem onSelect={() => void listen()}>Listen and check</DropdownMenuItem>
        <DropdownMenuSeparator /><DropdownMenuLabel>One sound, here</DropdownMenuLabel><div className="flex flex-wrap gap-1 px-1.5 pb-1.5">{kinds.map(kind => <DropdownMenuItem key={kind.id} title={kind.help} className="h-7 rounded-full border border-border px-2.5 text-[12.5px]" onSelect={() => void one(kind.id, kind.label)}>{kind.label}</DropdownMenuItem>)}</div></DropdownMenuContent></DropdownMenu>
    {busy ? <span className="sound-busy" title={busy.note}>{busy.note}</span> : null}
    {report ? <SideTool id="sound" title="How it sounds" detail={report.critique?.verdict ? SOUNDS[report.critique.verdict.replace(/\W+/g, '-')] ?? report.critique.verdict : undefined} onClosed={() => setReport(null)}>
      {report.critique?.text ? <p className="sx-t sx-say">{report.critique.text}</p> : <p className="sx-s">It found nothing to say about the sound.</p>}
      {report.sheet?.png && report.folder ? <img src={`/api/account/studio/listen/${encodeURIComponent(report.folder.split('/').pop()!)}/sheet.png`} alt="The sound over time: what is heard, and how loud it is" /> : null}
      {report.timeline?.text ? <details className="sx-fold"><summary>Everything it heard</summary><pre>{report.timeline.text}</pre></details> : null}
    </SideTool> : null}
  </div>;
}
