// A recording's files that were not saved yet: what they are, where they still are, and the two ways on (record/finish.ts).
import React from 'react';
import type { SavingChoice } from '../record/finish';
import type { TakeRole } from '../record/types';

export type Unsaved = { role?: string; label?: string };
const shortName = (item: Unsaved) => item.role?.startsWith('camera-') ? item.label ?? 'Camera' : item.role === 'camera' ? 'Camera A' : item.role === 'microphone' ? 'your voice' : 'the sound';
export const shortNames = (items: ReadonlyArray<Unsaved>) => items.map(shortName).join(' and ');
/** Kept on a Mac; in a browser only in the open tab. */
export function unsavedLine(items: ReadonlyArray<Unsaved>, mac: boolean): string {
  const names = shortNames(items), one = items.length === 1, it = one ? 'it' : 'them', start = `${names.charAt(0).toUpperCase()}${names.slice(1)} ${one ? 'is' : 'are'} still`;
  return mac ? `${start} on this Mac, so nothing is lost. The video can be put together without ${it}, and you can add ${it} later.`
    : `${start} in this tab. The video can be put together without ${it}, but ${one ? 'it' : 'they'} can’t be added later.`;
}

/** Over the editor: a new video on the Mac opens while its recording is still being saved. */
export function UnsavedNotice({ items, choose }: { items: ReadonlyArray<Unsaved>; choose: (choice: SavingChoice) => void }) {
  return <div className="sx-notice is-wrap" role="status"><span className="sx-main">{unsavedLine(items, true)}</span>
    <button type="button" className="sx-b is-sm" onClick={() => choose({ retry: items[0]!.role as TakeRole })}>Try again</button>
    <button type="button" className="sx-b is-sm" onClick={() => choose('without')}>Make it without {shortNames(items)}</button></div>;
}
