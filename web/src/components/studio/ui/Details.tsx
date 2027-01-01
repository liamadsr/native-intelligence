// A video's facts in Studio's side panel: where it stands, its size and length, what it is made of, its other shapes and
// what it has cost. What the Script page's header, the format buttons and the header's cost chip said.
import React, { useCallback, useEffect, useState } from 'react';
import type { EditorProject } from '@/lib/studio/engine/contracts';
import type { AdStatus, CampaignSummary } from '@/lib/studio/engine/api';
import type { CostEntry, CostSummary } from '@/lib/studio/engine/server-types';
import { isPlaceholder, wordCount } from '@/lib/studio/engine/storyboard';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { studioCan } from '../studio-env';
import { request } from './client';
import { clock } from './clip-edits';
import { StudioSelect } from './controls';
import type { OtherShapes } from './FormatPicker';
import { Icon } from './icons';
import { ratio, statusLabel } from './project-shapes';

const money = (v: number) => v >= 100 ? `$${Math.round(v)}` : `$${v.toFixed(2)}`;
const signed = (v: number) => v < 0 ? `−${money(-v)}` : money(v);
const SERVICE: Record<string, string> = { higgsfield: 'Shots', elevenlabs: 'Voices and sounds', claude: 'Your agent' };
const when = (at: string) => new Date(at).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
const credits = (e: Pick<CostEntry, 'provider' | 'credits'>) => e.provider === 'claude' ? '' : `${Math.round(e.credits * 100) / 100} credits`;

/** What the video has cost through the Studio (the server's ledger, costs.ts), read again every five minutes while it shows. */
export function useCosts(projectId: string, on: boolean) {
  const [data, setData] = useState<CostSummary | null>(null), [busy, setBusy] = useState(false), [error, setError] = useState<string | null>(null);
  const load = useCallback(async (sync = false) => { setBusy(true); setError(null);
    try { setData(await request<CostSummary>(`/api/account/studio/projects/${encodeURIComponent(projectId)}/costs${sync ? '?sync=1' : ''}`)); } catch (e) { setError((e as Error).message); } finally { setBusy(false); } }, [projectId]);
  useEffect(() => { setData(null); }, [projectId]);
  useEffect(() => { if (!on || !studioCan('costs')) return; void load(); const timer = setInterval(() => void load(), 5 * 60_000); return () => clearInterval(timer); }, [load, on]);
  return { data, busy, error, load, setError, setBusy };
}
export type Costs = ReturnType<typeof useCosts>;

export function DetailsPanel({ project, durationFrames, campaign, setStatus, openProject, makeProject, openVideo, shapes, costs, seeCharges }: {
  project: EditorProject; durationFrames: number; campaign: CampaignSummary | null; setStatus: (status: AdStatus) => void; openProject: () => void; makeProject: () => void; openVideo: (id: string) => void; shapes: OtherShapes; costs: Costs; seeCharges: () => void }) {
  const { output } = project, beats = project.storyboard?.beats ?? [], words = beats.reduce((n, b) => n + wordCount(b.words), 0), toRecord = beats.filter(isPlaceholder).length, made = beats.filter(b => b.generation?.clipAssetId).length, cast = project.storyboard?.cast?.length ?? 0;
  const mine = campaign?.ads.find(a => a.id === project.id), origin = mine?.variantOf ?? project.id;
  const others = (campaign?.ads ?? []).filter(a => a.id !== project.id && (a.id === origin || a.variantOf === origin));
  const row = (label: string, value: React.ReactNode) => <div className="sx-f"><span>{label}</span><span className="sx-v">{value}</span></div>;
  return <div className="sx-props">
    <section className="sx-sec">
      {campaign && !campaign.single && mine ? row('Status', <StudioSelect aria-label="Status" value={mine.status ?? 'draft'} onChange={v => setStatus(v as AdStatus)}>{(['draft', 'review', 'approved'] as const).map(s => <option key={s} value={s}>{statusLabel[s]}</option>)}</StudioSelect>) : null}
      {campaign ? row('Project', campaign.single ? <button type="button" className="sx-b is-sm" onClick={makeProject}>Make it a project</button> : <button type="button" className="sx-b is-sm is-quiet" onClick={openProject}><Icon name="folder" /><span className="sx-cut">{campaign.title}</span></button>) : null}
      {row('Length', <span className="sx-num">{clock(durationFrames / output.fps)}</span>)}
      {row('Size', <span className="sx-num">{output.width} × {output.height}, {ratio(output.width, output.height)}</span>)}
      {row('Frame rate', `${output.fps} a second`)}
      {project.storyboard?.stylePack ? row('Style', project.storyboard.stylePack) : null}
      {beats.length ? row('Scenes', `${beats.length}, with ${words} ${words === 1 ? 'word' : 'words'}`) : null}
      {toRecord ? row('To record', `${toRecord} ${toRecord === 1 ? 'scene' : 'scenes'}`) : null}
      {made ? row('Shots made', String(made)) : null}
      {cast ? row('Cast', String(cast)) : null}
    </section>
    <section className="sx-sec"><h3 className="sx-h">Other shapes</h3>
      {others.length ? others.map(a => <button type="button" key={a.id} className="sx-line" onClick={() => openVideo(a.id)}><Icon name="shape" /><span className="sx-main sx-cut">{a.title}</span><span className="sx-s sx-num">{ratio(a.width, a.height)}</span></button>) : <p className="sx-s">Each is a video of its own, reframed from this one.</p>}
      {shapes.presets.length ? <DropdownMenu><DropdownMenuTrigger asChild><button type="button" className="sx-b is-sm" disabled={!!shapes.making}><Icon name="plus" />{shapes.making ? 'Making it…' : 'Make another shape'}</button></DropdownMenuTrigger>
        <DropdownMenuContent align="start">{shapes.presets.map(p => <DropdownMenuItem key={p.id} onSelect={() => void shapes.make(p.id)}>{p.label}</DropdownMenuItem>)}</DropdownMenuContent></DropdownMenu> : null}
    </section>
    {studioCan('costs') ? <section className="sx-sec"><h3 className="sx-h">Cost</h3>{costs.error ? <p className="sx-s is-red">{costs.error}</p> : null}
      <div className="sx-row"><span className="sx-t">{costs.data ? `${money(costs.data.usd)} so far` : 'Reading it…'}</span><button type="button" className="sx-b is-sm is-quiet sx-push" onClick={seeCharges}>See the charges</button></div></section> : null}
  </div>;
}

export function CostPanel({ projectId, costs }: { projectId: string; costs: Costs }) {
  const { data, busy, error, load, setError, setBusy } = costs, [tab, setTab] = useState<'charges' | 'unfiled' | 'rates'>('charges');
  const move = async (ids: string[], to: string | null) => { setBusy(true); try { await request('/api/account/studio/costs/assign', { ids, projectId: to }); await load(); } catch (e) { setError((e as Error).message); setBusy(false); } };
  const saveRate = async (service: 'higgsfield' | 'elevenlabs', value: string) => { const v = Number(value); if (!value.trim() || !Number.isFinite(v) || v < 0) return;
    try { await request('/api/account/studio/costs/rates', { [service]: { usdPerCredit: v } }); await load(); } catch (e) { setError((e as Error).message); } };
  const rows = (list: CostEntry[], none: string, action: (e: CostEntry) => React.ReactNode) => list.length ? <ul className="sx-charges">{list.map(e => <li key={e.id} title={e.detail ?? undefined}>
    <span className="sx-main"><span className="sx-t sx-cut">{e.model}</span><span className="sx-s sx-cut">{[e.kind === 'refund' ? 'Refund' : e.detail ?? e.kind, when(e.at), credits(e)].filter(Boolean).join(', ')}</span></span><b className="sx-t sx-num">{signed(e.usd)}</b>{action(e)}</li>)}</ul> : <p className="sx-s">{none}</p>;
  if (!data) return <div className="sx-props"><p className={`sx-s${error ? ' is-red' : ''}`}>{error ?? 'Reading the charges…'}</p></div>;
  const strays = data.unassigned.reduce((sum, e) => sum + e.usd, 0);
  return <div className="sx-props">
    <section className="sx-sec"><div className="sx-row"><b className="sx-big">{money(data.usd)}</b><button type="button" className="sx-b is-sm is-quiet sx-push" disabled={busy} onClick={() => void load(true)}><Icon name="refresh" />{busy ? 'Reading…' : 'Refresh'}</button></div>
      {data.providers.length ? data.providers.map(p => <div className="sx-f" key={p.provider}><span>{SERVICE[p.provider] ?? p.provider}</span><span className="sx-v"><b className="sx-num">{money(p.usd)}</b><span className="sx-s">{p.provider === 'claude' ? `${p.count} ${p.count === 1 ? 'session' : 'sessions'}` : `${Math.round(p.credits * 100) / 100} credits, ${p.count} ${p.count === 1 ? 'charge' : 'charges'}`}</span></span></div>) : <p className="sx-s">Nothing has been charged for this video yet.</p>}
      {data.models.slice(0, 8).map(m => <div className="sx-f" key={`${m.provider}${m.model}${m.kind}`}><span className="sx-cut" title={m.model}>{m.model}</span><span className="sx-v"><span className="sx-s sx-cut">{m.kind}, {m.count} {m.count === 1 ? 'time' : 'times'}</span><b className="sx-num sx-push">{money(m.usd)}</b></span></div>)}</section>
    <section className="sx-sec"><div className="sx-seg" role="group" aria-label="What the charges show">{([['charges', `Charges ${data.entries.length}`], ['unfiled', `Not filed ${data.unassigned.length}`], ['rates', 'Rates']] as const).map(([id, label]) => <button type="button" key={id} aria-pressed={tab === id} onClick={() => setTab(id)}>{label}</button>)}</div>
      {tab === 'charges' ? rows(data.entries, 'Nothing here.', e => e.provider === 'claude' ? null : <button type="button" className="sx-b is-sm is-quiet" title="Not part of this video" disabled={busy} onClick={() => void move([e.id], null)}>Remove</button>)
        : tab === 'unfiled' ? <>{data.unassigned.length ? <button type="button" className="sx-b is-sm" disabled={busy} onClick={() => void move(data.unassigned.map(e => e.id), projectId)}>Add {data.unassigned.length === 1 ? 'it' : `all ${data.unassigned.length}`} to this video, {signed(strays)}</button> : null}{rows(data.unassigned, 'Every charge belongs to a video.', e => <button type="button" className="sx-b is-sm is-quiet" disabled={busy} onClick={() => void move([e.id], projectId)}>Add</button>)}</>
        : <>{(['higgsfield', 'elevenlabs'] as const).map(p => <label className="sx-lab" key={p}><span>{SERVICE[p]}, dollars a credit</span><input className="sx-in" type="number" step="0.0001" min="0" defaultValue={data.rates[p].usdPerCredit.toFixed(5)} onBlur={e => void saveRate(p, e.target.value)} /><span className="sx-s">{data.rates[p].plan}</span></label>)}
          <p className="sx-s">Dollars are credits times what your plan charges for one. For voices, a character is a credit. Only what Studio spent is counted.</p></>}
      {data.syncedAt ? <p className="sx-s">Read {when(data.syncedAt)}</p> : null}{data.warnings.map(w => <p key={w} className="sx-s is-amber">{w}</p>)}{error ? <p className="sx-s is-red">{error}</p> : null}</section>
  </div>;
}
