// A video as a tile, on the Studio's home and on a project's page (the Studio's design, 12-30): its picture in its real
// shape, its name (press it to rename), its other shapes, its status, and a visible More button beside the right-click
// menu. Press the picture to open it.
import React, { useEffect, useState } from 'react';
import type { AdStatus, ProjectSummary } from '@/lib/studio/engine/api';
import { isMenuKey } from './ContextMenu';
import { Icon } from './icons';
import { clock, day, ratio, statusLabel } from './project-shapes';

type At = { clientX: number; clientY: number; currentTarget?: EventTarget | null; preventDefault?: () => void };
type Props = { video: ProjectSummary; shapes: ProjectSummary[]; status?: AdStatus; openNow?: boolean; disabled?: boolean; tabbable?: boolean; dropping?: boolean;
  open: (id: string) => void; menu: (event: At, video: ProjectSummary) => void; focused?: () => void;
  /** Null: the name is not being changed. */ draft: string | null; setDraft: (title: string | null) => void; rename: () => void };

export function VideoTile({ video, shapes, status, openNow, disabled, tabbable = true, dropping, open, menu, focused, draft, setDraft, rename, ...drag }: Props & Pick<React.HTMLAttributes<HTMLDivElement>, 'onDragStart' | 'onDragOver' | 'onDragLeave' | 'onDrop'> & { draggable?: boolean }) {
  const [failed, setFailed] = useState(false), tab = tabbable ? 0 : -1, wide = video.width / video.height >= 1.7;
  useEffect(() => setFailed(false), [video.updatedAt]);
  const picture = failed ? <span className="sx-blank"><Icon name="clip" size={22} /></span> : <img alt="" loading="lazy" draggable={false} src={`/api/account/studio/projects/${encodeURIComponent(video.id)}/thumbnail.jpg?v=${encodeURIComponent(video.updatedAt)}`} onError={() => setFailed(true)} />;
  return <div className={`sx-tile sx-video${dropping ? ' is-drop' : ''}`} role="group" aria-label={video.title} data-video={video.id} {...drag}
    onContextMenu={e => { if (!(e.target as HTMLElement).closest('input')) menu(e, video); }}
    onKeyDown={e => { if (isMenuKey(e)) { e.preventDefault(); e.stopPropagation(); menu({ clientX: 0, clientY: 0, currentTarget: e.currentTarget }, video); } }}>
    <button type="button" className="sx-open" data-video-open="" tabIndex={tab} disabled={disabled} aria-label={`Open ${video.title}`} onFocus={focused} onClick={() => open(video.id)}>
      {wide ? <span className="sx-pic">{picture}</span> : <span className="sx-pic sx-letter"><span className="sx-pic" style={{ aspectRatio: `${video.width} / ${video.height}` }}>{picture}</span></span>}</button>
    {status && status !== 'draft' ? <span className="sx-tag">{statusLabel[status]}</span> : openNow ? <span className="sx-tag">Open now</span> : null}
    <button type="button" className="sx-more" tabIndex={tab} aria-haspopup="menu" aria-label={`More for ${video.title}`} title="More" onClick={e => { const box = e.currentTarget.getBoundingClientRect(); menu({ clientX: box.left, clientY: box.bottom + 2, currentTarget: e.currentTarget }, video); }}><Icon name="more" /></button>
    {draft === null ? <button type="button" className="sx-meta" data-video-name="" tabIndex={-1} title={`${video.title} · press to rename`} disabled={disabled} onClick={() => setDraft(video.title)}><span className="sx-cut">{video.title}</span></button>
      : <input className="sx-in sx-rename" autoFocus aria-label="Video name" value={draft} maxLength={250} onFocus={e => e.currentTarget.select()} onChange={e => setDraft(e.target.value)} onBlur={rename}
          onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); rename(); } if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setDraft(null); } }} />}
    <p className="sx-s">{ratio(video.width, video.height)} · {clock(video.durationSeconds)} · {day(video.updatedAt)}{video.hasSlides ? ' · slides' : ''}</p>
    {shapes.length ? <div className="sx-row is-shapes">{shapes.map(s => <button type="button" key={s.id} className="sx-chip" tabIndex={tab} disabled={disabled} aria-label={`Open the ${ratio(s.width, s.height)} version`} onClick={() => open(s.id)} onContextMenu={e => { e.stopPropagation(); menu(e, s); }}>{ratio(s.width, s.height)}</button>)}</div> : null}
  </div>;
}
