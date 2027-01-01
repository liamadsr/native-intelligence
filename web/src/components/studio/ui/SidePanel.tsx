// Studio's own side panel (the design's StudioPanel; Liam, 2027-01-01: "it should have its own studio side panel. It
// shouldn't just hover over the chat"). It is part of Studio's page, at its right edge, and holds one thing at a time:
// a scene, someone in the cast, the Timeline's settings, Details, Cost or your media (inspector-panel.ts). The app's
// own right column is never touched: the chat keeps its width, its conversation and what is being typed.
//
// Where it stands follows the width of Studio's page, not of the window, so a hidden chat or menu counts too:
//   beside   300 wide at the page's right; on the Timeline it ends where the timeline starts
//   under    at the page's foot, up to half its height; on the Timeline it takes the place of the rows until closed
//   over     a phone: over the page, Close brings it back
import React, { useCallback, useLayoutEffect, useState } from 'react';
import { Icon } from './icons';

export type PanelPlace = 'beside' | 'under' | 'over';
/** The panel's 300 and the narrowest page still worth using beside it (420, as views/use-properties-visible.ts). */
const BESIDE_MIN = 300 + 420, UNDER_MIN = 480;
export const panelPlace = (width: number): PanelPlace => width >= BESIDE_MIN ? 'beside' : width >= UNDER_MIN ? 'under' : 'over';

/** Put the ref on the page the panel is part of. The panel never changes that page's width, so this cannot flicker. */
export function usePanelPlace(): [(element: HTMLElement | null) => void, PanelPlace] {
  const [page, setPage] = useState<HTMLElement | null>(null), [place, setPlace] = useState<PanelPlace>('beside');
  useLayoutEffect(() => {
    if (!page) return;
    // Width 0 is a page not laid out (behind another one): not an answer.
    const measure = () => { const width = page.getBoundingClientRect().width; if (width > 0) setPlace(panelPlace(width)); };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const watch = new ResizeObserver(measure); watch.observe(page);
    return () => watch.disconnect();
  }, [page]);
  return [useCallback((element: HTMLElement | null) => setPage(element), []), place];
}

export interface SidePanelProps {
  title: string;
  /** A quiet line under the title ("0:14 to 0:17"). */
  detail?: string;
  /** Step to the one before and after, where what is picked is one of a row. Null: at that end. */
  steps?: { noun: string; previous: (() => void) | null; next: (() => void) | null };
  onClose: () => void;
  children: React.ReactNode;
}

export function SidePanel({ title, detail, steps, onClose, children }: SidePanelProps) {
  const step = (word: 'Previous' | 'Next', go: (() => void) | null) => <button type="button" className="sx-ib" aria-label={`${word} ${steps!.noun}`} title={`${word} ${steps!.noun}`} disabled={!go} onClick={() => go?.()}><Icon name={word === 'Previous' ? 'chevronUp' : 'chevron'} /></button>;
  return <aside className="sx-side" aria-label={title} data-studio-side-panel="" onKeyDown={e => {
    if (e.key !== 'Escape' || e.defaultPrevented || e.nativeEvent.isComposing) return;
    e.preventDefault(); e.stopPropagation(); onClose();
  }}>
    <header className="sx-sidehead">
      <div className="sx-main"><h2>{title}</h2>{detail ? <p className="sx-s sx-num">{detail}</p> : null}</div>
      {steps ? <>{step('Previous', steps.previous)}{step('Next', steps.next)}</> : null}
      <button type="button" className="sx-ib" aria-label="Close" title="Close (Esc)" onClick={onClose}><Icon name="close" /></button>
    </header>
    {children}
  </aside>;
}
