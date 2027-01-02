import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Icon } from './icons';
import { request } from './client';
import { DEFAULT_FAMILIES, familyOf } from '@/lib/studio/engine/font-faces';

type Result = { family: string; source: 'fontshare' | 'fontsource'; category: string; mood: string; variable?: boolean };
type Installed = { family: string; weights: [number, number]; italic: boolean; variable: boolean };
const GENERIC: [string, string][] = [['sans', 'Sans'], ['display', 'Display'], ['heavy', 'Heavy'], ['serif', 'Serif'], ['mono', 'Mono']];
const GROUPS: Record<string, string> = { sans: 'Clean', display: 'Headlines', impact: 'Impact', serif: 'Serif', funky: 'Funky', mono: 'Mono', hand: 'Handwritten' };

/** Pick a typeface: the five generic choices, a shelf of video-grade type, and every family on Fontshare and Google Fonts.
 *  Picking one downloads it (once) so the preview and renders draw the real font. */
export function FontPicker({ value, onPick, onInfo }: { value?: string; onPick: (font: string) => void; onInfo?: (info: Installed | null) => void }) {
  const [open, setOpen] = useState(false), [query, setQuery] = useState(''), [results, setResults] = useState<Result[]>([]), [installed, setInstalled] = useState<Installed[]>([]);
  const [busy, setBusy] = useState<string | null>(null), [error, setError] = useState<string | null>(null), box = useRef<HTMLDivElement>(null);
  const family = familyOf(value);
  useEffect(() => { void request<{ installed: Installed[] }>('/api/account/studio/fonts').then(r => setInstalled(r.installed ?? [])).catch(() => {}); }, [busy]);
  useEffect(() => { onInfo?.(installed.find(f => f.family.toLowerCase() === family.toLowerCase()) ?? null); }, [installed, family]);
  useEffect(() => { if (!open) return; const t = setTimeout(() => { void request<{ results: Result[] }>(`/api/account/studio/fonts?q=${encodeURIComponent(query)}`).then(r => setResults(r.results ?? [])).catch(() => setResults([])); }, 180); return () => clearTimeout(t); }, [query, open]);
  useEffect(() => { if (!open) return; const close = (e: MouseEvent) => { if (box.current && !box.current.contains(e.target as Node)) setOpen(false); }; document.addEventListener('mousedown', close); return () => document.removeEventListener('mousedown', close); }, [open]);
  const pick = async (font: string, download: boolean) => {
    setError(null);
    if (download) { setBusy(font); try { await request('/api/account/studio/fonts/install', { family: font }); } catch (e) { setError(e instanceof Error ? e.message : String(e)); setBusy(null); return; } setBusy(null); }
    onPick(font); setOpen(false); setQuery('');
  };
  const groups = useMemo(() => { const m = new Map<string, Result[]>(); for (const r of results) { const g = query ? (r.mood === 'Fontshare' || r.mood === 'Google Fonts' ? r.mood : GROUPS[r.category] ?? r.category) : GROUPS[r.category] ?? r.category; m.set(g, [...(m.get(g) ?? []), r]); } return [...m]; }, [results, query]);
  const have = (f: string) => installed.some(i => i.family.toLowerCase() === f.toLowerCase());
  const face = (f: string) => have(f) ? { fontFamily: `"${f}", Inter, sans-serif` } : undefined;
  return <div className="sx-fontpick" ref={box}>
    <button type="button" className="sx-in" aria-label={`Font: ${family}`} aria-expanded={open} onClick={() => setOpen(o => !o)}><span className="sx-cut" style={face(family)}>{family}</span><Icon name="chevron" size={14}/></button>
    {open ? <div className="sx-fontlist">
      <input className="sx-in" autoFocus aria-label="Search fonts" placeholder="Search Fontshare and Google Fonts" value={query} onChange={e => setQuery(e.target.value)} onKeyDown={e => { if (e.key === 'Escape') { e.stopPropagation(); setOpen(false); } }} />
      {!query ? <div className="sx-chips">{GENERIC.map(([id, label]) => <button type="button" key={id} className="sx-chip" title={DEFAULT_FAMILIES[id as keyof typeof DEFAULT_FAMILIES]} aria-pressed={value === id} onClick={() => void pick(id, false)}>{label}</button>)}</div> : null}
      {error ? <p className="sx-s is-red" role="alert">{error}</p> : null}
      <div className="sx-fontrows">{groups.map(([g, list]) => <section key={g} aria-label={g}><p className="sx-s">{g}</p>{list.map(r => <button type="button" key={r.family} className="sx-line" aria-pressed={r.family === family} disabled={!!busy} onClick={() => void pick(r.family, !have(r.family))}>
        <span className="sx-cut sx-main" style={face(r.family)}>{busy === r.family ? 'Getting it…' : r.family}</span>{have(r.family) ? null : <Icon name="download" size={14}/>}</button>)}</section>)}
        {!groups.length ? <p className="sx-s">{query ? 'No font by that name.' : 'Finding fonts…'}</p> : null}</div>
      <p className="sx-s">Fontshare and Google Fonts are free to use in ads.</p>
    </div> : null}
  </div>;
}
