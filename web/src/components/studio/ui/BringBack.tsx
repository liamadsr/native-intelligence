// What the recording bar offers when a camera or the microphone drops out on the Mac: look for it again, or go on with
// the Mac's own microphone. It joins the same file either way. (The floating control has the same: hud/studio-recorder.)
import React from 'react';
import type { BringBack, Dropped } from '../record/types';

export function BringBackButtons({ dropped, can, ask }: { dropped: readonly Dropped[] | undefined; can: boolean; ask: (role: Dropped['role'], action: BringBack) => Promise<void> }) {
  if (!can || !dropped?.length) return null;
  return <>{dropped.some(d => d.role === 'microphone') ? <button type="button" className="sx-b is-sm" onClick={() => void ask('microphone', 'own-microphone')}>Use the Mac’s mic</button> : null}
    <button type="button" className="sx-b is-sm" onClick={() => { for (const d of dropped) void ask(d.role, 'retry'); }}>Try again</button></>;
}
