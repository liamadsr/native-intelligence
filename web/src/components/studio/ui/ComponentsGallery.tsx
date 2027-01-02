import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Icon } from './icons';
import { request } from './client';
import { SideTool } from './SideTool';

/** A product the agent set up from a folder the desktop app shares (src/lib/studio/server/products.ts). */
type Product = { name: string; title: string; repo: string; captures: number; listedAt: string | null };
/** A component as the product's last listing on the Mac reported it. */
type Entry = { id: string; name: string; group: string; help: string; curated: boolean; file: string; width: number; height: number; status: string };
/** A capture in the library: its asset, and whether the product's code still matches it. */
type Capture = { assetId: string; component: string; name: string; kind: 'video' | 'still'; seconds: number; width: number; height: number; capturedAt: string; current: boolean };
type Catalog = { components: Entry[]; captures: Capture[]; listedAt: string | null; source: { folder: string; mac: string; commit: string | null } };

/** "Dec 28", and the year when it is another one. */
const day = (iso?: string | null) => { if (!iso) return ''; const d = new Date(iso); return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', ...(d.getFullYear() === new Date().getFullYear() ? {} : { year: 'numeric' }) }); };

/**
 * Components: the person's own product, filmed from its code on their Mac. The agent sets a product up and films its
 * components there (a local agent job in the folder the desktop app shares); this panel shows what came back and
 * places a capture on the video at the playhead as a layer that remembers what it shows. Nothing here runs the
 * product or asks for a path on the Mac: what needs the Mac is a sentence to say to the agent.
 */
/**
 * `open` / `onOpenChange`: opened from elsewhere (the timeline's Add menu, Liam, 11-24: "lets
 * have clear dropdown with clean groupings"), with no button of its own; `onStale` hears how many filmed layers the
 * product has moved on from, for that menu's line.
 */
export function ComponentsGallery({ projectId, at, disabled, notify, beforeEdit, afterEdit, open: openProp, onOpenChange, onStale }: { projectId: string; at: number; disabled: boolean;
  notify?: (text: string, error?: boolean) => void; beforeEdit?: () => Promise<boolean>; afterEdit?: () => void;
  open?: boolean; onOpenChange?: (open: boolean) => void; onStale?: (count: number) => void }) {
  const [openOwn, setOpenOwn] = useState(false), [products, setProducts] = useState<Product[] | null>(null), [kit, setKit] = useState<string | null>(null);
  const open = openProp ?? openOwn
  const setOpen = useCallback((next: boolean) => { if (openProp === undefined) setOpenOwn(next); onOpenChange?.(next) }, [openProp, onOpenChange])
  const [catalog, setCatalog] = useState<Catalog | null>(null), [query, setQuery] = useState(''), [group, setGroup] = useState<string | null>(null);
  const [busy, setBusy] = useState(false), [error, setError] = useState<string | null>(null), [stale, setStale] = useState(0);
  const alive = useRef(true); useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const fail = (e: unknown) => setError(e instanceof Error ? e.message : String(e));
  const loadProducts = useCallback(async () => { try { const { kits } = await request<{ kits: Product[] }>('/api/account/studio/kits'); setProducts(kits); setKit(k => k ?? kits[0]?.name ?? null); } catch (e) { fail(e); } }, []);
  const loadCatalog = useCallback(async (name: string) => { try { const r = await request<Catalog>(`/api/account/studio/kits/${encodeURIComponent(name)}/catalog`); if (!alive.current) return; setCatalog(r); } catch (e) { fail(e); } }, []);
  useEffect(() => { if (open) void loadProducts(); }, [open, loadProducts]);
  useEffect(() => { if (open && kit) void loadCatalog(kit); }, [open, kit, loadCatalog]);
  useEffect(() => { void request<{ stale: unknown[] }>(`/api/account/studio/projects/${encodeURIComponent(projectId)}/components/status`).then(r => setStale(r.stale.length)).catch(() => setStale(0)); }, [projectId, open]);
  useEffect(() => { onStale?.(stale) }, [stale, onStale]);
  const place = async (capture: Capture, name: string) => {
    if (!kit) return;
    if (beforeEdit && !await beforeEdit()) { setError('Your edit couldn’t be saved, so nothing was added. Try again.'); return; }
    setBusy(true); setError(null);
    try {
      await request(`/api/account/studio/projects/${encodeURIComponent(projectId)}/components`, { kit, assetId: capture.assetId, at });
      afterEdit?.(); notify?.(`${name} added at ${at.toFixed(1)} seconds`);
    } catch (e) { fail(e); } finally { setBusy(false); }
  };
  const shown = useMemo(() => { const q = query.trim().toLowerCase(); return (catalog?.components ?? []).filter(e => !q || `${e.name} ${e.group} ${e.help}`.toLowerCase().includes(q)); }, [catalog, query]);
  const groups = useMemo(() => [...new Set((catalog?.components ?? []).map(e => e.group).filter(Boolean))], [catalog]);
  const listed = group ? shown.filter(e => e.group === group) : shown, product = products?.find(p => p.name === kit) ?? null;
  if (!open) return null;
  return <SideTool id="product" title="Your product’s screens" detail={product?.title} onClosed={() => setOpen(false)}>
    {products && products.length > 1 ? <div className="sx-chips" role="group" aria-label="Product">{products.map(p => <button type="button" className="sx-chip" key={p.name} aria-pressed={p.name === kit} onClick={() => { setKit(p.name); setGroup(null); }}>{p.title}</button>)}</div> : null}
    {products && !products.length ? <p className="sx-t">Share your product’s folder in the Native Intelligence app on your Mac, then ask your agent to set it up for Studio. Its screens show here, filmed from your code.</p> : null}
    {stale ? <p className="sx-note">Your product changed since {stale === 1 ? 'one screen in this video was' : `${stale} screens in this video were`} filmed. Ask your agent to film {stale === 1 ? 'it' : 'them'} again.</p> : null}
    {error ? <p className="sx-note" role="alert">{error}</p> : null}
    {kit && catalog ? <>
      <label className="sx-search"><Icon name="search"/><input className="sx-in" type="search" aria-label="Search your product’s screens" placeholder={`Search ${catalog.components.length} parts`} value={query} onChange={e => setQuery(e.target.value)} /></label>
      {groups.length > 1 ? <div className="sx-chips" role="group" aria-label="Part of the product">{groups.map(g => <button type="button" className="sx-chip" key={g} aria-pressed={g === group} onClick={() => setGroup(v => v === g ? null : g)}>{g}</button>)}</div> : null}
      {listed.length ? <ul className="sx-card">{listed.flatMap<React.ReactNode>(e => { const takes = catalog.captures.filter(c => c.component === e.id);
        if (!takes.length) return [<li key={e.id} className="sx-li" title={e.help || undefined}><Icon name="components"/><span className="sx-main"><span className="sx-t">{e.name}</span><span className="sx-s">Not filmed yet</span></span></li>];
        return takes.map(c => <li key={c.assetId} className="sx-li" title={e.help || undefined}><Icon name="components"/><span className="sx-main"><span className="sx-t">{e.name}</span><span className={`sx-s${c.current ? '' : ' is-amber'}`}>{c.current ? `${c.kind === 'video' ? `${c.seconds.toFixed(1)} s` : 'A still'}, filmed ${day(c.capturedAt)}` : 'Changed since it was filmed'}</span></span>
          <button type="button" className="sx-b is-sm" disabled={busy || disabled} aria-label={`Add ${e.name}`} onClick={() => void place(c, e.name)}>Add</button></li>); })}</ul> : <p className="sx-s">Nothing by that name.</p>}
      <p className="sx-s">Filmed from your code on {catalog.source.mac}. It only reads the folder. Ask your agent to film another part, or to film a changed one again.</p>
    </> : null}
  </SideTool>;
}
