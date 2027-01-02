// What is picked in Studio (the design's StudioPanel; Liam, 2027-01-01): one more tab of the app's right column, after
// Chat, Recent and Incoming, on the chat's own ground. It holds one thing at a time: a scene, someone in the cast, the
// Timeline's settings, Details, Cost or your media (inspector-panel.ts).
//
//   A pick        adds the tab and goes to it; another swaps it in place. Nothing in Studio's page moves.
//   Close, Esc    takes the tab away, and the column is back on the tab the person was on, or hidden as it was.
//   Chat pressed  the tab waits with what was picked; both stay mounted, so nothing typed in either is lost.
//   No column     a phone and the Floating layout have none: until closed it stands over the page on a phone, and at
//                 the page's right edge in Floating.
//
// The column's side of it is side-panels/side-panel-store.ts (openStudioTab, closeStudioTab).
import React, { useEffect, useLayoutEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { useNavColumn, useNavSlot } from '@/app/account/(dashboard)/page-panel/nav-slots';
import { closeStudioTab, openStudioTab } from '@/app/account/(dashboard)/side-panels/side-panel-store';
import { Icon } from './icons';

export interface StudioTabProps {
  /** Studio is the page in front. */
  front: boolean;
  /** Which pick this is: a new one goes to the tab. A change to the same one never does. */
  pick: string;
  title: string;
  /** A quiet line under the title ("0:14 to 0:17"). */
  detail?: string;
  /** Step to the one before and after, where what is picked is one of a row. Null: at that end. */
  steps?: { noun: string; previous: (() => void) | null; next: (() => void) | null };
  onClose: () => void;
  children: React.ReactNode;
}

export function StudioTab({ front, pick, title, detail, steps, onClose, children }: StudioTabProps) {
  const column = useNavColumn(), slot = useNavSlot('studio'), last = useRef(pick);
  useLayoutEffect(() => { if (!front) return; openStudioTab(); return closeStudioTab; }, [front]);
  useEffect(() => { if (last.current === pick) return; last.current = pick; if (front) openStudioTab(); }, [pick, front]);
  if (!front || column && !slot) return null;
  const step = (word: 'Previous' | 'Next', go: (() => void) | null) => <button type="button" className="sx-ib" aria-label={`${word} ${steps!.noun}`} title={`${word} ${steps!.noun}`} disabled={!go} onClick={() => go?.()}><Icon name={word === 'Previous' ? 'chevronUp' : 'chevron'} /></button>;
  const body = <section className={column ? 'ni-studio sx-side' : 'sx-side is-over'} aria-label={title} data-studio-tab={column ? 'column' : 'over'} onKeyDown={e => {
    if (e.key !== 'Escape' || e.defaultPrevented || e.nativeEvent.isComposing) return;
    e.preventDefault(); e.stopPropagation(); onClose();
  }}>
    <header className="sx-sidehead">
      <div className="sx-main"><h2>{title}</h2>{detail ? <p className="sx-s sx-num">{detail}</p> : null}</div>
      {steps ? <>{step('Previous', steps.previous)}{step('Next', steps.next)}</> : null}
      <button type="button" className="sx-ib" aria-label="Close" title="Close (Esc)" onClick={onClose}><Icon name="close" /></button>
    </header>
    {children}
  </section>;
  return column ? createPortal(body, slot!) : body;
}
