// What the Studio's three levels put in their card's header (Liam, 12-10: "Studio › Project › Video", a page's
// controls in its card's header, never in the page): the right side's pills in the Studio's own look, a chevron
// between two places of the breadcrumb, and a header menu opened under its button.
//
//   Studio home      the card's title alone; Search and New at the right (ProjectChooser.tsx).
//   Studio project   "Studio › <project>", the project's name renamed in place; New video at the right (CampaignPage.tsx).
//   Video            "Studio › <project> › <video>" (a lone video: "Studio › <video>"); the editor's actions (App.tsx).
//
// The card header is outside the Studio's element, so its stylesheet reaches these only inside StudioHeaderScope.
import React from 'react';
import { ChevronRight } from 'lucide-react';

/** The Studio's stylesheet reaches what it scopes (`.ni-studio .with-tabs .app-header …`) in a card's header: three layers with no box. */
export function StudioHeaderScope({ children }: { children: React.ReactNode }) {
  return <div className="ni-studio" style={{ display: 'contents' }}><div className="with-tabs" style={{ display: 'contents' }}><div className="app-header" style={{ display: 'contents' }}>{children}</div></div></div>;
}

/** The header's right side: the Studio's 24px pills (studio.css, `[data-studio-header-actions]`). */
export function StudioHeaderActions({ children }: { children: React.ReactNode }) {
  return <StudioHeaderScope><div className="hdr-right header-actions" data-studio-header-actions="">{children}</div></StudioHeaderScope>;
}

/** The chevron between two places of the breadcrumb, as the card header draws its own. */
export function Crumb() {
  return <ChevronRight aria-hidden className="size-3.5 shrink-0 text-muted-foreground/60" strokeWidth={1.75} />;
}

/** A place of the breadcrumb before the last: a quiet button back to it (as the card's own title is). */
export function CrumbButton({ label, title, onClick, crumb, disabled }: { label: string; title: string; onClick: () => void; crumb: string; disabled?: boolean }) {
  return <button type="button" onClick={onClick} title={title} data-studio-crumb={crumb} disabled={disabled}
    className="block h-6 max-w-[14rem] shrink-0 truncate rounded px-1 leading-6 text-muted-foreground transition-colors hover:text-foreground disabled:pointer-events-none disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none">{label}</button>;
}

/** Where a header button's menu opens (ContextMenu.tsx): under the button, not at the pointer. */
export function under(event: React.MouseEvent<HTMLElement>) {
  const box = event.currentTarget.getBoundingClientRect();
  return { clientX: box.left, clientY: box.bottom + 4, currentTarget: event.currentTarget };
}

/** The last place of the breadcrumb, named in the header's own type: click to rename, Enter saves, Esc cancels. */
export function HeaderName({ name, label, rename, disabled, start = 0 }: { name: string; label: string; rename: (name: string) => void; disabled?: boolean; /** Counts up each time a menu's Rename asks for the field. */ start?: number }) {
  const [draft, setDraft] = React.useState<string | null>(null), [seen, setSeen] = React.useState(start);
  if (seen !== start) { setSeen(start); setDraft(name); }
  const commit = () => { const next = draft?.trim(); setDraft(null); if (next && next !== name) rename(next); };
  if (draft !== null) return <input className="h-6 w-[min(340px,40vw)] min-w-0 rounded bg-foreground/[0.06] px-1 font-medium text-foreground outline-none" aria-label={label} autoFocus value={draft} maxLength={160}
    onFocus={e => e.currentTarget.select()} onChange={e => setDraft(e.target.value)} onBlur={commit}
    onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); commit(); } else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setDraft(null); } }} />;
  return <button type="button" className="h-6 min-w-0 rounded px-1 text-left font-medium leading-6 text-foreground hover:bg-foreground/[0.06] disabled:opacity-100" title={`${name} · click to rename`}
    aria-label={`${label}: ${name}. Rename`} disabled={disabled} onClick={() => setDraft(name)}><span className="block truncate">{name}</span></button>;
}
