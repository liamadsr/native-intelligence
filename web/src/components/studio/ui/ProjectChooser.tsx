import { studioKeys } from '../studio-env';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { AdStatus, CampaignSummary, ProjectSummary } from '@/lib/studio/engine/api';
import { otherShapes, statusLabel, videoShapes } from './project-shapes';
import { VideoTile } from './VideoTile';
import { AgentOrb } from '@/components/agent-orb/agent-orb';
import { request, remove } from './client';
import { useAsk, useContextMenu, type MenuItem } from './ContextMenu';
import { Icon } from './icons';
import { CardHeaderSlot, useCardHeaderSlots } from '@/components/chat-cards/card-header-slot';
import { StudioHeaderActions, under } from './studio-header';

type Props = {
  currentProjectId: string | null; currentTitle?: string; refreshKey: string; disabled: boolean;
  /** Esc goes back to the video only when there is one to go back to. */
  canClose: boolean; close: () => void;
  /** Open a video; `'project'`: on its Studio project's page (a new Studio project, named there). */
  onProject: (id: string, page?: 'project') => void; onRecord: () => void; onNew: () => void; onRenameCurrent: (title: string) => void; onDeleted: (id: string, remaining: ProjectSummary[]) => void;
  /** Open a Studio project's own page (its name on this page, its menu's Open). */
  onStudioProject: (campaign: CampaignSummary) => void;
};
const message = (error: unknown) => error instanceof Error ? error.message : String(error);
/** The Studio's home, its top level (Liam, 12-10: "Studio › Project › Video"): every Studio project (a campaign: videos
 *  with the same people and brand) as a group of its videos, then the videos not in a project. A page of the Studio over
 *  the editor, not a dialog, with no title row of its own: the card's title is its name, and its header holds Search
 *  and New (a recording, a blank video, a project). A project's name opens the project's page. A video's picture opens
 *  it, its name renames it, the arrow keys go from one to the next; More or right-click has Open, Rename, Duplicate,
 *  status, another shape, Move to a project and Delete (to the trash). Drag a video onto a project to file it there, or onto another lone video to make a
 *  project of the two. Esc (or ⌘O again) goes back to the video open behind it. Outside a card (tests) Search and New
 *  stand at the top of the page. */
export function ProjectChooser({ currentProjectId, currentTitle, refreshKey, disabled, canClose, close, onProject, onRecord, onNew, onRenameCurrent, onDeleted, onStudioProject }: Props) {
  const [projects, setProjects] = useState<ProjectSummary[] | null>(null);
  const [campaigns, setCampaigns] = useState<CampaignSummary[]>([]), [renamingGroup, setRenamingGroup] = useState<{ id: string; title: string } | null>(null), [dropOn, setDropOn] = useState<string | null>(null);
  const [query, setQuery] = useState(''), [error, setError] = useState<string | null>(null), [selected, setSelected] = useState<string | null>(currentProjectId);
  const [renaming, setRenaming] = useState<{ id: string; title: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const openMenu = useContextMenu(), ask = useAsk();
  const epoch = useRef(0), searchFocused = useRef(false), grid = useRef<HTMLDivElement>(null);
  const inCard = useCardHeaderSlots() !== null;
  const refresh = useCallback(async () => {
    const mine = ++epoch.current;
    try { const [result, grouped] = await Promise.all([request<{ projects: ProjectSummary[] }>('/api/account/studio/projects'), request<{ campaigns: CampaignSummary[] }>('/api/account/studio/campaigns')]);
      if (mine === epoch.current) { setProjects(result.projects); setCampaigns(grouped.campaigns); setError(null); } }
    catch (cause) { if (mine === epoch.current) setError(message(cause)); }
  }, []);
  useEffect(() => { void refresh(); }, [refresh, refreshKey]);
  useEffect(() => { const previous = document.activeElement as HTMLElement | null; return () => { previous?.focus?.(); }; }, []);
  // The search takes the focus as the page opens (once: the header's slot may come a moment after the page).
  const searchRef = useCallback((input: HTMLInputElement | null) => { if (input && !searchFocused.current) { searchFocused.current = true; input.focus(); } }, []);
  const titled = <T extends ProjectSummary>(p: T): T => p.id === currentProjectId && currentTitle ? { ...p, title: currentTitle } : p;
  const { groups, singles, rows } = useMemo(() => {
    const q = query.trim().toLowerCase(), hit = (title: string, group?: string) => !q || title.toLowerCase().includes(q) || !!group?.toLowerCase().includes(q);
    const groups = campaigns.filter(c => !c.single).map(c => ({ ...c, ads: c.ads.filter(a => !a.variantOf).map(titled).filter(a => hit(a.title, c.title)), outputs: c.ads.filter(a => a.variantOf) }))
      .filter(c => c.ads.length || (!q && !c.ads.length));
    const singles = campaigns.filter(c => c.single).map(c => titled(c.ads[0]!)).filter(a => hit(a.title));
    return { groups, singles, rows: [...groups.flatMap(g => g.ads), ...singles] };
  }, [campaigns, query, currentProjectId, currentTitle]);
  const groupOf = (adId: string) => campaigns.find(c => !c.single && c.ads.some(a => a.id === adId)) ?? null;
  const act = async (fn: () => Promise<void>) => { if (busy) return; setBusy(true); setError(null); try { await fn(); } catch (cause) { setError(message(cause)); } finally { setBusy(false); } };
  const commitRename = () => {
    const target = renaming; setRenaming(null);
    if (!target || !target.title.trim()) return;
    if (target.id === currentProjectId) { onRenameCurrent(target.title.trim()); return; }
    void act(async () => { await request(`/api/account/studio/projects/${encodeURIComponent(target.id)}/rename`, { title: target.title.trim() }); await refresh(); });
  };
  const open = (id: string) => { if (disabled) return; if (id === currentProjectId) { if (canClose) close(); return; } onProject(id); };
  const duplicate = (id: string) => void act(async () => { const { project } = await request<{ project: { id: string } }>(`/api/account/studio/projects/${encodeURIComponent(id)}/duplicate`, {}); await refresh(); setSelected(project.id); onProject(project.id); });
  const destroy = (id: string) => void act(async () => { const { projects: remaining } = await remove<{ projects: ProjectSummary[] }>(`/api/account/studio/projects/${encodeURIComponent(id)}`); setProjects(remaining); onDeleted(id, remaining); });
  const cardMenu = (event: { clientX: number; clientY: number; currentTarget?: EventTarget | null; preventDefault?: () => void }, p: ProjectSummary) => {
    setSelected(p.id); const home = groupOf(p.id);
    const post = (path: string, body: unknown = {}) => void act(async () => { await request(`/api/account/studio/projects/${encodeURIComponent(p.id)}/${path}`, body); await refresh(); });
    const others = campaigns.filter(c => !c.single && c.id !== home?.id);
    const newProject: MenuItem = { label: 'New project with this video', icon: 'plus', run: () => void act(async () => { const { campaign } = await request<{ campaign: CampaignSummary }>('/api/account/studio/campaigns', { title: p.title, projectIds: [p.id] }); await refresh(); setRenamingGroup({ id: campaign.id, title: campaign.title }); }) };
    openMenu(event, [
      { label: p.id === currentProjectId ? 'Back to this video' : 'Open', run: () => open(p.id), disabled, hint: '↵' },
      { label: 'Rename', run: () => setRenaming({ id: p.id, title: p.title }) },
      { label: 'Duplicate', run: () => duplicate(p.id), disabled: disabled || busy },
      ...(home ? [{ label: 'Status', items: (['draft', 'review', 'approved'] as const).map(status => ({ label: statusLabel[status], run: () => post('status', { status }), disabled: home.ads.find(a => a.id === p.id)?.status === status })) }] : []),
      { label: 'Make another shape', disabled: busy, items: otherShapes(p.width, p.height).map(shape => ({ label: shape.label, run: () => post('formats', { preset: shape.id }) })) },
      { separator: true },
      { label: 'Move to a project', items: [...others.map(c => ({ label: c.title, run: () => moveTo(c.id, p.id) })), { separator: true }, newProject] },
      ...(home ? [{ label: 'Take out of this project', run: () => post('unfile') }] : []),
      { separator: true },
      { label: 'Delete', danger: true, run: () => destroy(p.id), disabled: busy, confirm: { title: `Delete “${p.title}”?`, text: 'It moves to the trash. Links you shared to it stop working.', action: 'Delete' } },
    ]);
  };
  const moveTo = (campaignId: string, adId: string) => {
    const go = () => void act(async () => { await request(`/api/account/studio/campaigns/${encodeURIComponent(campaignId)}/ads`, { projectId: adId }); await refresh(); });
    const ad = (projects ?? []).find(p => p.id === adId), target = campaigns.find(c => c.id === campaignId);
    const name = target ? (target.single ? `a new project with “${target.ads[0]?.title}”` : `“${target.title}”`) : 'that project';
    if (!ad?.castCount) { go(); return; }
    // The project's videos share one cast, so this video's people join every video there: say so before it happens.
    ask({ title: `Move “${ad.title}”?`, text: `Its cast of ${ad.castCount} is shared with every video in ${name}.`, action: 'Move', run: go });
  };
  const commitGroupRename = () => { const r = renamingGroup; setRenamingGroup(null); if (r?.title.trim()) void act(async () => { await request(`/api/account/studio/campaigns/${encodeURIComponent(r.id)}`, { title: r.title.trim() }); await refresh(); }); };
  const newVideoItems = (c: CampaignSummary): MenuItem[] => [
    { heading: 'Blank video' },
    ...videoShapes.map(shape => ({ label: shape.long, run: () => void act(async () => { const { project } = await request<{ project: { id: string } }>(`/api/account/studio/campaigns/${encodeURIComponent(c.id)}/new-ad`, { width: shape.width, height: shape.height, title: `${c.title} · new video` }); await refresh(); onProject(project.id); }), disabled })),
    ...(c.ads[0] ? [{ separator: true } as const, { label: `A copy of ${c.ads[0].title}`, run: () => void act(async () => { const { project } = await request<{ project: { id: string } }>(`/api/account/studio/campaigns/${encodeURIComponent(c.id)}/new-ad`, { from: c.ads[0]!.id }); await refresh(); onProject(project.id); }), disabled }] : []),
  ];
  /** A new project with its first video, in the shape picked, opened on the project's page (where it is named). */
  const firstShape = (): MenuItem[] => [{ heading: 'Shape of the first video' }, ...videoShapes.map(shape => ({ label: shape.long, disabled, run: () => void act(async () => {
    const { campaign } = await request<{ campaign: { id: string } }>('/api/account/studio/campaigns', { title: 'Untitled project', projectIds: [] });
    const { project } = await request<{ project: { id: string } }>(`/api/account/studio/campaigns/${encodeURIComponent(campaign.id)}/new-ad`, { width: shape.width, height: shape.height, title: 'Untitled video' });
    await refresh(); onProject(project.id, 'project');
  }) }))];
  const groupMenu = (event: React.MouseEvent<HTMLElement>, c: CampaignSummary, below = false) => openMenu(below ? under(event) : event, [
    // The whole project, not the videos a search left in its group.
    { label: 'Open', run: () => onStudioProject(campaigns.find(x => x.id === c.id) ?? c), disabled: disabled || !(campaigns.find(x => x.id === c.id) ?? c).ads.some(a => !a.variantOf) },
    { label: 'Rename', run: () => setRenamingGroup({ id: c.id, title: c.title }) },
    { label: 'New video', items: newVideoItems(c) },
    { separator: true },
    { label: 'Ungroup', danger: true, run: () => void act(async () => { await request(`/api/account/studio/campaigns/${encodeURIComponent(c.id)}/dissolve`, {}); await refresh(); }), confirm: { title: `Ungroup “${c.title}”?`, text: 'Its videos stay, each on its own. The project’s notes and brand are removed.', action: 'Ungroup' } },
  ]);
  // Drag a video onto a project, or onto another single video to make a project of the two.
  const AD_DRAG = 'application/x-ni-studio-ad';
  const dropProps = (target: string) => ({
    onDragOver: (e: React.DragEvent) => { if (e.dataTransfer.types.includes(AD_DRAG)) { e.preventDefault(); e.stopPropagation(); e.dataTransfer.dropEffect = 'move'; setDropOn(target); } },
    onDragLeave: (e: React.DragEvent) => { if (!(e.currentTarget as HTMLElement).contains(e.relatedTarget as Node)) setDropOn(d => d === target ? null : d); },
    onDrop: (e: React.DragEvent) => { const ad = e.dataTransfer.getData(AD_DRAG); setDropOn(null); if (!ad) return; e.preventDefault(); e.stopPropagation();
      const single = target.startsWith('single-') ? target.slice('single-'.length) : null; if (ad === single || groupOf(ad)?.id === target) return; moveTo(target, ad); },
  });
  // Esc steps back one level: rename, then the Studio's home itself (when a video is open behind it).
  // Tab is not held inside: the home is a page of the Studio, and the card header (its Search and New) stays usable.
  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { event.preventDefault(); if (renaming) setRenaming(null); else if (renamingGroup) setRenamingGroup(null); else if (canClose) close(); return; }
    };
    studioKeys.addEventListener('keydown', key); return () => studioKeys.removeEventListener('keydown', key);
  }, [renaming, renamingGroup, canClose, close]);
  const chosen = rows.find(p => p.id === selected) ?? null;
  const gridKey = (event: React.KeyboardEvent) => {
    if ((event.target as HTMLElement).closest('input') || event.metaKey || event.ctrlKey || event.altKey) return;
    // Up and down go to the video above or below in the grid as it is laid out, over a project's heading too.
    const tiles = [...(event.currentTarget as HTMLElement).querySelectorAll<HTMLElement>('[data-video-open]')], from = tiles.findIndex(t => t.closest('[data-video]')?.contains(event.target as Node));
    if (!tiles.length || !['ArrowRight', 'ArrowLeft', 'ArrowDown', 'ArrowUp'].includes(event.key)) return;
    event.preventDefault();
    let to = event.key === 'ArrowRight' ? from + 1 : event.key === 'ArrowLeft' ? from - 1 : from;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') { const down = event.key === 'ArrowDown', here = tiles[Math.max(0, from)]!.getBoundingClientRect(), rowsAway = tiles.map((t, i) => ({ i, r: t.getBoundingClientRect() })).filter(({ r }) => down ? r.top > here.top + 4 : r.top < here.top - 4);
      const line = rowsAway.length ? (down ? Math.min : Math.max)(...rowsAway.map(({ r }) => r.top)) : null; if (line !== null) to = rowsAway.filter(({ r }) => Math.abs(r.top - line) < 4).sort((x, y) => Math.abs(x.r.left - here.left) - Math.abs(y.r.left - here.left))[0]!.i; }
    tiles[Math.max(0, Math.min(tiles.length - 1, to))]!.focus();
  };

  const tile = (p: ProjectSummary, shapes: ProjectSummary[], status?: AdStatus) => <VideoTile key={p.id} video={p} shapes={shapes} status={status} openNow={p.id === currentProjectId} disabled={disabled} tabbable={p.id === selected || (!chosen && p === rows[0])} dropping={dropOn === `single-${p.id}`}
    open={open} menu={cardMenu} focused={() => setSelected(p.id)} draft={renaming?.id === p.id ? renaming.title : null} setDraft={title => setRenaming(title === null ? null : { id: p.id, title })} rename={commitRename} draggable={!renaming}
    onDragStart={e => { e.dataTransfer.setData(AD_DRAG, p.id); e.dataTransfer.effectAllowed = 'move'; }} {...(groupOf(p.id) ? {} : dropProps(`single-${p.id}`))} />;

  // New: the three ways to start, opened under the header's button.
  const newMenu = (event: React.MouseEvent<HTMLElement>) => openMenu(under(event), [
    { label: 'Recording', icon: 'record', detail: 'Your screen, camera and voice in one take', run: onRecord, disabled },
    { label: 'Blank video', icon: 'clip', detail: 'Any shape. Describe it and your agent builds it', run: onNew, disabled },
    { label: 'Project', icon: 'stack', disabled: disabled || busy, items: [{ heading: 'Videos that share their cast, brand and files' }, ...firstShape().slice(1)] },
  ]);
  const searchKey = (event: React.KeyboardEvent<HTMLInputElement>) => {
    // The header is outside the Studio, so its keys reach the Studio only from here: Esc clears, then goes back.
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); if (query) setQuery(''); else if (canClose) close(); }
    // ⌘O toggles the home (App.tsx); from here the browser would open a file instead.
    else if ((event.metaKey || event.ctrlKey) && !event.altKey && !event.shiftKey && event.key.toLowerCase() === 'o') { event.preventDefault(); event.stopPropagation(); if (canClose) close(); }
    else if (event.key === 'ArrowDown') { event.preventDefault(); grid.current?.querySelector<HTMLElement>('[data-video-open][tabindex="0"]')?.focus(); }
  };
  // An empty Studio has nothing to search, and its three starts are in the page.
  const emptyStudio = projects !== null && !projects.length && !campaigns.length;
  const controls = <>
    <label className="hdr-search"><Icon name="search" size={14} /><input ref={searchRef} className="chooser-search" type="search" placeholder="Search videos" aria-label="Search videos" value={query} onChange={e => setQuery(e.target.value)} onKeyDown={searchKey} /></label>
    <button className="primary hdr-new" data-studio-new="studio" disabled={disabled} aria-haspopup="menu" onClick={newMenu}><Icon name="plus" size={14} /><span>New</span><Icon name="chevron" size={12} /></button>
  </>;

  return <div className="chooser-backdrop">
    <section className="chooser" aria-label="Studio: all projects and videos" data-studio-chooser="">
      {inCard && !emptyStudio ? <CardHeaderSlot side="right"><StudioHeaderActions>{controls}</StudioHeaderActions></CardHeaderSlot> : null}
      {inCard || emptyStudio ? null : <div className="chooser-toolbar">{controls}</div>}
      <div ref={grid} className="sx-wrap sx-home" onKeyDown={gridKey}>
        {error ? <p className="sx-s is-red" role="alert">{error}</p> : null}
        {groups.map(c => { const full = campaigns.find(x => x.id === c.id) ?? c, openable = full.ads.some(a => !a.variantOf);
          return <section key={c.id} className={`sx-group${dropOn === c.id ? ' is-drop' : ''}`} aria-label={c.title} data-studio-group={c.id} {...dropProps(c.id)}>
            <div className="sx-head" onContextMenu={e => groupMenu(e, c)}>
              {renamingGroup?.id === c.id ? <input className="sx-in sx-rename" autoFocus aria-label="Project name" value={renamingGroup.title} maxLength={160}
                onFocus={e => e.currentTarget.select()} onChange={e => setRenamingGroup({ id: c.id, title: e.target.value })} onBlur={commitGroupRename}
                onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); commitGroupRename(); } if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setRenamingGroup(null); } }} />
                : <h2 className="sx-h">{openable ? <button type="button" className="sx-row" data-studio-project-open={c.id} disabled={disabled} title={`Open ${c.title}: its videos, cast, brand and notes`} onClick={() => onStudioProject(full)}>{c.title}<Icon name="chevronRight" size={14} /></button> : c.title}</h2>}
              <span className="sx-s">{c.ads.length} video{c.ads.length === 1 ? '' : 's'}{c.outputs.length ? `, ${c.outputs.length} other shape${c.outputs.length === 1 ? '' : 's'}` : ''}</span>
              <span className="sx-push sx-row"><button type="button" className="sx-b is-sm is-quiet" aria-haspopup="menu" disabled={disabled || busy} onClick={e => openMenu(under(e), newVideoItems(c))}><Icon name="plus" />New video</button>
                <button type="button" className="sx-ib" aria-haspopup="menu" aria-label={`More for ${c.title}`} title="More" onClick={e => groupMenu(e, c, true)}><Icon name="more" /></button></span>
            </div>
            {c.ads.length ? <div className="sx-grid">{c.ads.map(p => tile(p, c.outputs.filter(o => o.variantOf === p.id), p.status))}</div> : <p className="sx-note">No videos yet. Drag one here, or make a new one.</p>}
          </section>; })}
        {singles.length ? <section className="sx-group" aria-label="Not in a project">
          {groups.length ? <div className="sx-head"><h2 className="sx-h">Not in a project</h2><span className="sx-s">Drag one onto a project to file it</span></div> : null}
          <div className="sx-grid">{singles.map(p => tile(p, []))}</div>
        </section> : null}
        {projects && !rows.length && !groups.length ? query ? <div className="sx-empty"><AgentOrb size={56} state="resting" /><h2 className="sx-title is-small">No videos match “{query}”</h2><p className="sx-t sx-soft">Try another word from the title.</p></div>
          : <div className="sx-empty"><AgentOrb size={56} state="resting" /><h1 className="sx-title">Make your first video</h1><p className="sx-t sx-soft">Describe it in the chat and your agent writes the scenes, makes the shots and cuts it together. You can also record yourself or start blank.</p>
            <div className="sx-start">
              <button type="button" data-studio-start="record" disabled={disabled} onClick={onRecord}><Icon name="camera" /><b className="sx-h">Record</b><span className="sx-s">Your screen, camera and voice in one take</span></button>
              <button type="button" data-studio-start="blank" disabled={disabled} onClick={onNew}><Icon name="clip" /><b className="sx-h">Blank video</b><span className="sx-s">Pick a shape and say what it should be</span></button>
              <button type="button" data-studio-start="project" aria-haspopup="menu" disabled={disabled || busy} onClick={e => openMenu(under(e), firstShape())}><Icon name="stack" /><b className="sx-h">New project</b><span className="sx-s">For videos that share a cast, a brand and files</span></button>
            </div></div> : null}
      </div>
    </section>
  </div>;
}
