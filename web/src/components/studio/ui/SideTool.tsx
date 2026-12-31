import React, { createContext, useContext, useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';

/**
 * A panel the Timeline fills in the app's right column: a check's results, the product's screens. The column holds one
 * thing at a time, so the Studio's App owns which one is open (its id, its heading and the element to draw in); the
 * tool draws itself there, and hears it when something else takes the column or the person closes it.
 */
export type SideToolHost = {
  /** The tool in the column now. */
  openId: string | null;
  host: HTMLElement | null;
  open: (tool: { id: string; title: string; detail?: string }) => void;
};
export const SideToolContext = createContext<SideToolHost>({ openId: null, host: null, open: () => undefined });

/** Mounted: asks for the column. `onClosed`: the column went to something else, or was closed. */
export function SideTool({ id, title, detail, onClosed, children }: { id: string; title: string; detail?: string; onClosed: () => void; children: React.ReactNode }) {
  const { openId, host, open } = useContext(SideToolContext), was = useRef(false), closed = useRef(onClosed);
  useEffect(() => { closed.current = onClosed; });
  useEffect(() => { open({ id, title, ...(detail ? { detail } : {}) }); }, [id, title, detail, open]);
  useEffect(() => { if (openId === id) was.current = true; else if (was.current) { was.current = false; closed.current(); } }, [openId, id]);
  return openId === id && host ? createPortal(<div className="sx-tool">{children}</div>, host) : null;
}
