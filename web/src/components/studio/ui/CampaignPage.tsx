// A project's page (in the data, a campaign: videos with the same people, brand and media), the Studio's middle level
// (Liam, 12-10: "Studio › Project › Video"), in the app's own tabs (the Studio's design, 12-30): its Videos, its Ads
// (none: no tab), the Cast and Brand its videos share, and Notes (the brief, the client's feedback), which the agent
// reads. Opened from the project's name on the Studio's home, the project's place in a video's breadcrumb, or a link.
// The card header names the project (renamed in place there) and holds New video and More.
import React, { useCallback, useEffect, useState } from 'react';
import { CardHeaderSlot, CardHeaderTrail } from '@/components/chat-cards/card-header-slot';
import { DetailTabs } from '@/components/views/page-tabs';
import { EntityIcon } from '@/components/entities/entity-icon';
import { HeaderName, StudioHeaderActions, under } from './studio-header';
import type { AdStatus, CampaignSummary } from '@/lib/studio/engine/api';
import type { EditorProject } from '@/lib/studio/engine/contracts';
import { remove, request } from './client';
import { useContextMenu } from './ContextMenu';
import { Icon } from './icons';
import { otherShapes, statusLabel, videoShapes } from './project-shapes';
import { VideoTile } from './VideoTile';
import { BrandKitPanel } from './BrandKitPanel';
import { AdsPage, useAds } from './StaticAdsSection';

type Ad = CampaignSummary['ads'][number];
export type ProjectTab = 'videos' | 'ads' | 'cast' | 'brand' | 'notes';

/** `openStudio`: back to the Studio's home (the breadcrumb's "Studio"); `changed`: the project's name or videos changed (the video's breadcrumb reads it again). */
/** `inFront`: the page is the level on screen (not under the Studio's home): only then is the card header its. `status`: whether the open video is saved. */
export function CampaignPage({ project, openAd, tab, setTab, cast, castCount, addCast, renameOpen, notify, refreshKey, openStudio, changed, inFront, status }: { project: EditorProject; openAd: (id: string) => void; tab: ProjectTab; setTab: (tab: ProjectTab) => void; /** The Cast tab's page: the open video's cast, which the project shares. */ cast: React.ReactNode; castCount: number; addCast: () => void; renameOpen: (title: string) => void; notify: (text: string, error?: boolean) => void; refreshKey: string; openStudio: () => void; changed: () => void; inFront: boolean; status?: React.ReactNode }) {
  const [campaign, setCampaign] = useState<CampaignSummary | null>(null), [busy, setBusy] = useState(false);
  const [notes, setNotes] = useState<string | null>(null), [renaming, setRenaming] = useState<{ id: string; title: string } | null>(null), [nameTick, setNameTick] = useState(0);
  const ads = useAds(campaign && !campaign.single ? campaign.id : null, `${refreshKey}|${campaign?.updatedAt}`);
  const openMenu = useContextMenu();
  const load = useCallback(async () => { try { setCampaign((await request<{ campaign: CampaignSummary }>(`/api/account/studio/campaigns/for/${encodeURIComponent(project.id)}`)).campaign); } catch (e) { notify((e as Error).message, true); } }, [project.id, notify]);
  useEffect(() => { void load(); }, [load, refreshKey]);
  // Ads move on the Projects screen and the agent makes new ones: catch up when the window comes back.
  useEffect(() => { const again = () => void load(); window.addEventListener('focus', again); return () => window.removeEventListener('focus', again); }, [load]);
  const act = async (fn: () => Promise<void>) => { if (busy) return; setBusy(true); try { await fn(); await load(); changed(); } catch (e) { notify((e as Error).message, true); } finally { setBusy(false); } };
  const update = (patch: Record<string, unknown>) => campaign && act(async () => { await request(`/api/account/studio/campaigns/${encodeURIComponent(campaign.id)}`, patch); });
  const header = !inFront ? null : <CardHeaderTrail onBack={openStudio} backLabel="Studio: all projects and videos"><EntityIcon kind="studio_project" size="sm" />
    {campaign ? <HeaderName name={campaign.title} label="Project name" start={nameTick} disabled={busy} rename={title => void update({ title })} /> : <span className="min-w-0 truncate text-muted-foreground">Project</span>}</CardHeaderTrail>;
  if (!campaign) return <div className="project-page">{header}<div className="sx-wrap"><p className="sx-s" role="status">Opening the project…</p></div></div>;

  const roots = campaign.ads.filter(a => !a.variantOf), outputs = (ad: Ad) => campaign.ads.filter(a => a.variantOf === ad.id), shown: ProjectTab = tab === 'ads' && !ads.count ? 'videos' : tab;
  const copyOf = roots.find(a => a.id === project.id) ?? roots[0];
  const make = (body: Record<string, unknown>) => void act(async () => { const { project: made } = await request<{ project: { id: string } }>(`/api/account/studio/campaigns/${encodeURIComponent(campaign.id)}/new-ad`, body); openAd(made.id); });
  const newAd = (event: React.MouseEvent<HTMLElement>) => openMenu(under(event), [{ heading: 'Blank video' },
    ...videoShapes.map(shape => ({ label: shape.long, run: () => make({ width: shape.width, height: shape.height, title: `${campaign.title} · new video` }) })),
    ...(copyOf ? [{ separator: true } as const, { label: `A copy of ${copyOf.title}`, run: () => make({ from: copyOf.id }) }] : [])]);
  const more = (event: React.MouseEvent<HTMLElement>) => openMenu(under(event), [{ label: 'Rename', run: () => setNameTick(n => n + 1) }, { separator: true },
    { label: 'Ungroup', danger: true, run: () => void act(async () => { await request(`/api/account/studio/campaigns/${encodeURIComponent(campaign.id)}/dissolve`, {}); openStudio(); }), confirm: { title: `Ungroup “${campaign.title}”?`, text: 'Its videos stay, each on its own. The project’s notes and brand are removed.', action: 'Ungroup' } }]);
  const videoMenu = (event: { clientX: number; clientY: number; currentTarget?: EventTarget | null; preventDefault?: () => void }, video: { id: string }) => {
    const ad = campaign.ads.find(a => a.id === video.id); if (!ad) return;
    const post = (path: string, body: unknown = {}) => act(async () => { await request(`/api/account/studio/projects/${encodeURIComponent(ad.id)}/${path}`, body); });
    openMenu(event, [
      { label: ad.id === project.id ? 'Edit' : 'Open', run: () => openAd(ad.id), hint: '↵' },
      { label: 'Rename', run: () => setRenaming({ id: ad.id, title: ad.title }) },
      { label: 'Duplicate', run: () => void act(async () => { await request(`/api/account/studio/campaigns/${encodeURIComponent(campaign.id)}/new-ad`, { from: ad.id }); }) },
      ...(campaign.single ? [] : [{ label: 'Status', items: (['draft', 'review', 'approved'] as AdStatus[]).map(status => ({ label: statusLabel[status], disabled: ad.status === status, run: () => void post('status', { status }) })) }]),
      { label: 'Make another shape', items: otherShapes(ad.width, ad.height).map(p => ({ label: p.label, run: () => void act(async () => { const r = await request<{ warnings: string[] }>(`/api/account/studio/projects/${encodeURIComponent(ad.variantOf ?? ad.id)}/formats`, { preset: p.id }); notify(r.warnings.length ? `${p.label} made: ${r.warnings[0]}` : `${p.label} is made`); }) })) },
      { separator: true },
      ...(!campaign.single && ad.id !== project.id ? [{ label: 'Take out of this project', run: () => void post('unfile') }] : []),
      ...(ad.id !== project.id ? [{ label: 'Delete', danger: true, run: () => void act(async () => { await remove(`/api/account/studio/projects/${encodeURIComponent(ad.id)}`); }), confirm: { title: `Delete “${ad.title}”?`, text: 'It moves to the trash. Links you shared to it stop working.', action: 'Delete' } }] : []),
    ]);
  };
  const rename = () => { const r = renaming; setRenaming(null); const title = r?.title.trim(); if (!r || !title || title === campaign.ads.find(a => a.id === r.id)?.title) return;
    if (r.id === project.id) { renameOpen(title); return; } void act(async () => { await request(`/api/account/studio/projects/${encodeURIComponent(r.id)}/rename`, { title }); }); };
  const tabs = ([['videos', 'Videos', roots.length], ['ads', 'Ads', ads.count], ['cast', 'Cast', castCount], ['brand', 'Brand', null], ['notes', 'Notes', null]] as const).filter(([id, , count]) => id !== 'ads' || !!count);

  return <div className="project-page" data-project-tab={shown}>{header}
    {inFront ? <><CardHeaderSlot side="right"><StudioHeaderActions>{status}<button type="button" className="primary hdr-new" data-studio-new="video" disabled={busy} aria-haspopup="menu" onClick={newAd}><Icon name="plus" size={14} /><span>New video</span><Icon name="chevron" size={12} /></button>
      {campaign.single ? null : <button type="button" className="hdr-more" aria-haspopup="menu" aria-label="More for this project" title="More" disabled={busy} onClick={more}><Icon name="more" /></button>}</StudioHeaderActions></CardHeaderSlot>
      <DetailTabs label="Project" value={shown} onChange={setTab} tabs={tabs.map(([id, label, count]) => ({ id, label, count }))}
        after={<div className="ni-studio sx-tabs-end">{shown === 'cast' ? <button type="button" className="sx-b is-sm is-main" onClick={addCast}>Add to the cast</button> : null}<div id="studio-project-end" className="sx-row" /></div>} /></> : null}
    {shown === 'videos' ? <div className="sx-wrap"><div className="sx-grid">{roots.map(ad => <VideoTile key={ad.id} video={ad.id === project.id ? { ...ad, title: project.title } : ad} shapes={outputs(ad)} status={campaign.single ? undefined : ad.status} openNow={ad.id === project.id} open={openAd} menu={videoMenu}
        draft={renaming?.id === ad.id ? renaming.title : null} setDraft={title => setRenaming(title === null ? null : { id: ad.id, title })} rename={rename} />)}</div></div>
      : shown === 'ads' ? <AdsPage {...ads} />
      : shown === 'cast' ? cast
      : shown === 'brand' ? <BrandKitPanel campaign={campaign} notify={notify} onChanged={() => void load()} />
      : <div className="sx-wrap sx-narrow"><textarea className="sx-notes" aria-label="Notes" value={notes ?? campaign.notes ?? ''} placeholder="The brief, the client’s feedback, what’s approved" onChange={e => setNotes(e.target.value)}
          onBlur={() => { if (notes !== null && notes !== (campaign.notes ?? '')) void update({ notes }); setNotes(null); }} /><p className="sx-s">Your agent reads these before it changes a video here.</p></div>}
  </div>;
}
