import React, { useEffect, useRef, useState } from 'react';
import { AgentOrb } from '@/components/agent-orb/agent-orb';
import { SideTool } from './SideTool';
import { request } from './client';

/** "0:07" on the video. */
const moment = (seconds: number) => `${Math.floor(Math.max(0, seconds) / 60)}:${String(Math.floor(Math.max(0, seconds) % 60)).padStart(2, '0')}`;
const NUMBERS = ['No', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine'];
/** The agent, and what its check came to in a line. */
export function CheckLine({ problems, fine }: { problems: number; fine: string }) {
  return <div className="sx-agent"><AgentOrb size={28} watched state={problems ? 'needs' : 'done'} /><p className="sx-t">{problems ? `${NUMBERS[problems] ?? problems} ${problems === 1 ? 'moment' : 'moments'} to look at` : fine}</p></div>;
}

type Job = { id: string; status: string; progress: number; logs: string[]; error?: string; result?: MotionReport };
export type MotionReport = { text?: string; name?: string; offsetSeconds?: number; summary?: Record<string, unknown>;
  pictures?: Record<string, string>; handoffs?: { start: number; end: number; kind: string; picture?: string }[];
  compare?: { score: number; text: string; issues: { label: string; ours: number; refs: number[]; fix: string }[] } | null };

/** Motion check — the Studio worker renders the picture and watches it: how alive it is, how moves start and settle, how beats hand
 *  off, against reference launch films. Shows the timeline strip, what to fix first, and filmstrips of the handoffs. */
export function MotionCheck({ projectId, ask, notify, seek }: { seek?: (seconds: number) => void; projectId: string; /** Count up to run it (Check). */ ask: number; notify?: (text: string, error?: boolean) => void }) {
  const [busy, setBusy] = useState<{ progress: number; note: string } | null>(null), [report, setReport] = useState<MotionReport | null>(null), alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const check = async () => {
    setBusy({ progress: 0, note: 'Starting…' });
    try {
      const { job } = await request<{ job: Job }>(`/api/account/studio/projects/${encodeURIComponent(projectId)}/motion`, {});
      for (;;) { await new Promise(done => setTimeout(done, 1000)); if (!alive.current) return;
        const { job: now } = await request<{ job: Job }>(`/api/account/studio/jobs/${job.id}`);
        if (now.status === 'completed') { setBusy(null); setReport(now.result ?? null); return; }
        if (now.status !== 'running') throw new Error(now.error ?? now.status);
        setBusy({ progress: now.progress, note: now.logs.at(-1) ?? '' }); }
    } catch (error) { setBusy(null); notify?.(error instanceof Error ? error.message : String(error), true); }
  };
  const asked = useRef(ask);
  useEffect(() => { if (asked.current === ask || busy) return; asked.current = ask; void check(); }); // eslint-disable-line react-hooks/exhaustive-deps
  const img = (file: string) => `/api/account/studio/motion/${encodeURIComponent(report!.name!)}/${encodeURIComponent(file)}`;
  const rework = report?.handoffs?.filter(h => h.kind !== 'transform' && h.picture) ?? [];
  const score = report?.compare ? Math.round(report.compare.score * 100) : null;
  return <div className="tl-menu motion-check">
    {busy ? <span className="sx-s sx-num" role="status">Watching {Math.round(busy.progress * 100)}%</span> : null}
    {busy ? <span className="sound-busy" title={busy.note}>{busy.note}</span> : null}
    {report ? <SideTool id="motion" title="How it moves" onClosed={() => setReport(null)}>
      <CheckLine problems={(report.compare?.issues.length ?? 0) + rework.length} fine="Nothing jumps or fights" />
      {report.compare?.issues.length ? <ul className="sx-card">{report.compare.issues.map(i => <li key={i.label} className="sx-li"><span className="sx-main"><span className="sx-t">{i.label}</span><span className="sx-s">{i.fix}</span></span></li>)}</ul> : null}
      {rework.length ? <ul className="sx-card">{rework.map(h => { const at = h.start + (report.offsetSeconds ?? 0); return <li key={h.start} className="sx-li is-tall"><span className="sx-s sx-num">{moment(at)}</span><span className="sx-main"><span className="sx-t">From one scene to the next: {h.kind}</span><img src={img(h.picture!)} alt={`The pictures around ${moment(at)}`} /></span>{seek ? <button type="button" className="sx-b is-sm" onClick={() => seek(at)}>Go there</button> : null}</li>; })}</ul> : null}
      {report.pictures?.timeline && report.name ? <img src={img('timeline.png')} alt="The video as small pictures, over a line of how much it moves" /> : null}
      {score !== null ? <p className="sx-s">{score}% of it moves the way good launch films do.</p> : null}
      {report.compare?.text || report.text ? <details className="sx-fold"><summary>Everything it found</summary><pre>{[report.compare?.text, report.text].filter(Boolean).join('\n\n')}</pre></details> : null}
    </SideTool> : null}
  </div>;
}

type ReviewReport = { text?: string; name?: string; issues?: { at: number; end: number; kind: string; text: string; severity: number }[]; scenes?: number;
  against?: { in_range: number; of: number; references: string[] } };

/** Review — the whole video as a viewer sees it: scenes with what's on screen, what's said, motion and sound, and where
 *  someone would get lost or bored. Click an issue to jump there. */
export function ReviewVideo({ projectId, ask, notify, seek }: { projectId: string; /** Count up to run it (Check). */ ask: number; notify?: (text: string, error?: boolean) => void; seek?: (seconds: number) => void }) {
  const [busy, setBusy] = useState<{ progress: number; note: string } | null>(null), [report, setReport] = useState<ReviewReport | null>(null), alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const go = async () => {
    setBusy({ progress: 0, note: 'Starting…' });
    try {
      const { job } = await request<{ job: Job }>(`/api/account/studio/projects/${encodeURIComponent(projectId)}/review`, {});
      for (;;) { await new Promise(done => setTimeout(done, 1000)); if (!alive.current) return;
        const { job: now } = await request<{ job: Job & { result?: ReviewReport } }>(`/api/account/studio/jobs/${job.id}`);
        if (now.status === 'completed') { setBusy(null); setReport((now.result ?? null) as ReviewReport | null); return; }
        if (now.status !== 'running') throw new Error(now.error ?? now.status);
        setBusy({ progress: now.progress, note: now.logs.at(-1) ?? '' }); }
    } catch (error) { setBusy(null); notify?.(error instanceof Error ? error.message : String(error), true); }
  };
  const asked = useRef(ask);
  useEffect(() => { if (asked.current === ask || busy) return; asked.current = ask; void go(); }); // eslint-disable-line react-hooks/exhaustive-deps
  const img = (file: string) => `/api/account/studio/review/${encodeURIComponent(report!.name!)}/${file}`;
  const n = report?.issues?.length ?? 0;
  return <div className="tl-menu motion-check">
    {busy ? <span className="sx-s sx-num" role="status">Reviewing {Math.round(busy.progress * 100)}%</span> : null}
    {busy ? <span className="sound-busy" title={busy.note}>{busy.note}</span> : null}
    {report ? <SideTool id="review" title="The whole video" onClosed={() => setReport(null)}>
      <CheckLine problems={n} fine="Nothing to look at" />
      {report.issues?.length ? <ul className="sx-card">{report.issues.map((i, k) => <li key={k} className="sx-li"><span className="sx-s sx-num">{moment(i.at)}</span><span className="sx-main"><span className="sx-t">{i.text}</span></span><button type="button" className="sx-b is-sm" onClick={() => seek?.(i.at)}>Go there</button></li>)}</ul> : null}
      {report.name || report.text ? <section className="sx-group"><h3 className="sx-h">Scene by scene</h3>
        {report.name ? <img src={img('scenes.png')} alt="Every scene: its pictures, how long it is, how it starts and what was found in it" /> : null}
        {report.text ? <details className="sx-fold"><summary>Everything it found</summary><pre>{report.text}</pre></details> : null}</section> : null}
    </SideTool> : null}
  </div>;
}
