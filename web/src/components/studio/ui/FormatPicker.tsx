import React from 'react';
import type { EditorProject } from '@/lib/studio/engine/contracts';
import { exportPresets, formatPreset } from '@/lib/studio/engine/formats';
import { DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuSeparator, DropdownMenuSub, DropdownMenuSubContent, DropdownMenuSubTrigger, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Icon } from './icons';
import { request } from './client';

// The video's shape, on the play bar. "See it as" is a view: the edit's own shape, or a platform (YouTube, Shorts, TikTok,
// Reels, Stories, feed, LinkedIn, X, square); it never rewrites the edit, and the preview, stills and export all use it
// (deliveredProject). "Make a new video in another shape" makes one of its own, reframed (POST …/formats). A narrower view
// measures where the person's face is once, so crops follow it; that is stored with the format (undoable).

const ratio = (w: number, h: number) => { const g = (a: number, b: number): number => b ? g(b, a % b) : a, d = g(w, h); const r = `${w / d}:${h / d}`; return r === '16:9' || r === '9:16' || r === '4:5' || r === '1:1' ? r : (w / h).toFixed(2); };
const plain = (label: string) => label.replace(/ \(.*\)$/, '');
type Preset = { id: string; label: string };

/** Make this video again in another shape: a new video, reframed, opened when it is made (Details offers it too). */
export function useOtherShapes({ projectId, beforeServerEdit, open, say }: { projectId: string; beforeServerEdit: () => Promise<boolean>; open: (id: string) => void; say: (text: string, error?: boolean) => void }) {
  const [presets, setPresets] = React.useState<Preset[]>([]), [making, setMaking] = React.useState<string | null>(null);
  React.useEffect(() => { let alive = true; void request<{ presets: Preset[] }>('/api/account/studio/formats').then(r => { if (alive) setPresets(r.presets ?? []); }).catch(() => undefined); return () => { alive = false; }; }, []);
  const make = async (preset: string) => { if (making || !await beforeServerEdit()) return; setMaking(preset);
    try { const out = await request<{ projectId: string; warnings: string[] }>(`/api/account/studio/projects/${encodeURIComponent(projectId)}/formats`, { preset }), notes = out.warnings.filter(w => !/check the length/.test(w));
      say(notes.length ? `Made it. Before you post it: ${notes.join('. ')}` : 'Made it as a new video. It opens now', notes.length > 0); open(out.projectId); }
    catch (error) { say(error instanceof Error ? error.message : String(error), true); } finally { setMaking(null); } };
  return { presets, making, make };
}
export type OtherShapes = ReturnType<typeof useOtherShapes>;

export function ShapeButton({ project, change, disabled, safeZones, setSafeZones, shapes }: { project: EditorProject; change: (fn: (p: EditorProject) => EditorProject) => void; disabled?: boolean; safeZones: boolean; setSafeZones: (on: boolean) => void; shapes: OtherShapes }) {
  const [measuring, setMeasuring] = React.useState(false), [error, setError] = React.useState<string | null>(null);
  const current = formatPreset(project.delivery?.format), w = current?.width ?? project.output.width, h = current?.height ?? project.output.height, own = ratio(project.output.width, project.output.height);
  const choose = async (format: string) => {
    setError(null);
    change(p => ({ ...p, delivery: { format, ...(p.delivery?.focus ? { focus: p.delivery.focus } : {}) } }));
    const preset = formatPreset(format);
    if (!preset || Object.keys(project.delivery?.focus ?? {}).length || preset.width / preset.height >= project.output.width / project.output.height - 0.01) return;
    setMeasuring(true);
    try { const { focus } = await request<{ focus: Record<string, { x: number; y: number }> }>(`/api/account/studio/projects/${encodeURIComponent(project.id)}/delivery/focus`, {});
      change(p => p.delivery?.format === format ? { ...p, delivery: { format, focus } } : p); }
    catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); }
    finally { setMeasuring(false); }
  };
  const row = (label: string, pw: number, ph: number) => <><span>{label}</span><span className="ml-auto pl-6 text-xs tabular-nums text-muted-foreground">{ratio(pw, ph)}, {pw} × {ph}</span></>;
  return <span className="sx-shapes">
    {measuring ? <span className="sx-s" role="status">Finding faces…</span> : error ? <span className="sx-s" title={error}>No faces found, so it stays centered</span> : null}
    {current ? <button type="button" className="sx-b is-sm is-quiet" disabled={disabled} onClick={() => void choose('original')}>Back to {own}</button> : null}
    <DropdownMenu><DropdownMenuTrigger asChild><button type="button" className="sx-b is-sm is-quiet" disabled={disabled} aria-label={`Shape: ${current ? `${plain(current.label)}, ` : ''}${ratio(w, h)}`} data-studio-shape=""><Icon name="shape" />{current ? plain(current.label) : ratio(w, h)}<Icon name="chevron" /></button></DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-72">
        <DropdownMenuLabel>See it as</DropdownMenuLabel>
        <DropdownMenuRadioGroup value={current?.id ?? 'original'} onValueChange={v => void choose(v)}>
          <DropdownMenuRadioItem value="original">{row('As it is', project.output.width, project.output.height)}</DropdownMenuRadioItem>
          {exportPresets.map(p => <DropdownMenuRadioItem key={p.id} value={p.id}>{row(plain(p.label), p.width, p.height)}</DropdownMenuRadioItem>)}
        </DropdownMenuRadioGroup>
        {current ? <><DropdownMenuSeparator /><DropdownMenuCheckboxItem checked={safeZones} onCheckedChange={on => setSafeZones(on === true)}>Shade where {plain(current.label)} puts its buttons</DropdownMenuCheckboxItem></> : null}
        {shapes.presets.length ? <><DropdownMenuSeparator /><DropdownMenuSub><DropdownMenuSubTrigger disabled={!!shapes.making}>{shapes.making ? 'Making it…' : 'Make a new video in another shape'}</DropdownMenuSubTrigger>
          <DropdownMenuSubContent>{shapes.presets.map(p => <DropdownMenuItem key={p.id} onSelect={() => void shapes.make(p.id)}>{p.label}</DropdownMenuItem>)}</DropdownMenuSubContent></DropdownMenuSub></> : null}
      </DropdownMenuContent></DropdownMenu>
  </span>;
}

/** Where the platform draws its own buttons and captions, shaded over the preview (toggle). */
export function SafeZones({ project }: { project: EditorProject }) {
  const p = formatPreset(project.delivery?.format); if (!p) return null; const s = p.safe;
  const band = (style: React.CSSProperties) => <div className="safe-band" style={style} />;
  return <div className="safe-zones" aria-hidden="true">
    {s.top ? band({ left: 0, right: 0, top: 0, height: `${s.top * 100}%` }) : null}{s.bottom ? band({ left: 0, right: 0, bottom: 0, height: `${s.bottom * 100}%` }) : null}
    {s.left ? band({ left: 0, top: `${s.top * 100}%`, bottom: `${s.bottom * 100}%`, width: `${s.left * 100}%` }) : null}{s.right ? band({ right: 0, top: `${s.top * 100}%`, bottom: `${s.bottom * 100}%`, width: `${s.right * 100}%` }) : null}
    <span className="safe-label">{p.label.replace(/ \(.*\)$/, '')} UI</span></div>;
}
