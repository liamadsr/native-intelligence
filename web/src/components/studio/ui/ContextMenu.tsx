import { studioKeys } from '../studio-env';
// The Studio's right-click menus, drawn by the app's own menu (src/components/ui/dropdown-menu). Anything can offer one:
// call useContextMenu() and pass its event and items. The menu opens at the pointer (or at the element, from the
// keyboard's menu key or Shift+F10, or under a button: studio-header.tsx `under`), stays on screen, and works from the
// keyboard. An item with `confirm` asks first, in a dialog, instead of a browser dialog. Outside text fields the
// browser's own menu (Reload, Inspect…) never shows.
import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuShortcut, DropdownMenuSub, DropdownMenuSubContent, DropdownMenuSubTrigger, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Modal } from './controls';
import { Icon, type IconName } from './icons';

export type MenuItem =
  | { label: string; hint?: string; icon?: IconName; /** a second, quieter line under the label */ detail?: string; run: () => void; disabled?: boolean; danger?: boolean; confirm?: { title: string; text: string; action?: string } }
  | { label: string; icon?: IconName; items: MenuItem[]; disabled?: boolean }
  | { heading: string }
  | { separator: true };
type Action = Extract<MenuItem, { run: () => void }>;
type Opening = { x: number; y: number; items: MenuItem[]; returnFocus: HTMLElement | null };
type OpenMenu = (event: { clientX: number; clientY: number; currentTarget?: EventTarget | null; target?: EventTarget | null; preventDefault?: () => void; stopPropagation?: () => void }, items: MenuItem[]) => void;
type Ask = (question: { title: string; text: string; action: string; danger?: boolean; run: () => void }) => void;

const Context = createContext<{ open: OpenMenu; ask: Ask }>({ open: () => {}, ask: question => question.run() });
/** Open a menu: `openMenu(event, items)`, usually from onContextMenu. Empty item lists do nothing. */
export const useContextMenu = () => useContext(Context).open;
/** Ask before doing: the app's dialog with the question, Cancel and the action. */
export const useAsk = () => useContext(Context).ask;
/** The keyboard way in (the menu key, or Shift+F10) for an element that has a right-click menu. */
export const isMenuKey = (event: React.KeyboardEvent) => event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10');

export function ContextMenuProvider({ children }: { children: React.ReactNode }) {
  const [menu, setMenu] = useState<Opening | null>(null), [question, ask] = useState<Parameters<Ask>[0] | null>(null);
  const open = useCallback<OpenMenu>((event, items) => {
    const visible = items.filter((item, i, all) => !('separator' in item) || (i > 0 && i < all.length - 1 && !('separator' in all[i - 1]!)));
    if (!visible.some(item => 'label' in item)) return;
    event.preventDefault?.(); event.stopPropagation?.();
    const el = (event.currentTarget ?? event.target) as HTMLElement | null;
    // From the keyboard there is no pointer position: open at the element instead.
    let { clientX: x, clientY: y } = event;
    if (!x && !y && el?.getBoundingClientRect) { const r = el.getBoundingClientRect(); x = r.left + Math.min(24, r.width / 2); y = r.top + Math.min(24, r.height / 2); }
    setMenu({ x, y, items: visible, returnFocus: document.activeElement as HTMLElement | null });
  }, []);
  // The browser's own menu stays for text fields (copy, paste, spelling) and nowhere else.
  useEffect(() => {
    const native = (event: MouseEvent) => { if (event.defaultPrevented) return; const t = event.target as HTMLElement | null;
      if (!t?.closest('input, textarea, [contenteditable=""], [contenteditable="true"], [contenteditable="plaintext-only"]')) event.preventDefault(); };
    studioKeys.addEventListener('contextmenu', native); return () => studioKeys.removeEventListener('contextmenu', native);
  }, []);
  const value = React.useMemo(() => ({ open, ask }), [open]);
  return <Context.Provider value={value}>{children}{menu ? <Menu key={`${menu.x}:${menu.y}`} menu={menu} close={() => setMenu(null)} ask={ask} /> : null}
    {question ? <Modal title={question.title} description={question.text} close={() => ask(null)} className="sx-dialog"><div className="modal-actions">
      <button type="button" className="sx-b" data-autofocus="" onClick={() => ask(null)}>Cancel</button>
      <button type="button" className={`sx-b is-main${question.danger ? ' is-danger' : ''}`} onClick={() => { ask(null); question.run(); }}>{question.action}</button></div></Modal> : null}
  </Context.Provider>;
}

function Menu({ menu, close, ask }: { menu: Opening; close: () => void; ask: (question: Parameters<Ask>[0]) => void }) {
  // What was chosen runs once the menu is gone, so what it opens (a dialog, a rename field) keeps the focus it takes.
  const chosen = useRef<Action | null>(null), picked = (item: Action) => { chosen.current = item; };
  const draw = (items: MenuItem[]): React.ReactNode => items.map((item, i) => 'separator' in item ? <DropdownMenuSeparator key={i} /> : 'heading' in item ? <DropdownMenuLabel key={i} className="text-xs font-normal text-muted-foreground">{item.heading}</DropdownMenuLabel>
    : 'items' in item ? <DropdownMenuSub key={i}><DropdownMenuSubTrigger disabled={item.disabled}>{item.icon ? <Icon name={item.icon} /> : null}{item.label}</DropdownMenuSubTrigger><DropdownMenuSubContent>{draw(item.items)}</DropdownMenuSubContent></DropdownMenuSub>
    : <DropdownMenuItem key={i} disabled={item.disabled} className={item.danger ? 'text-destructive focus:text-destructive' : undefined} onSelect={() => picked(item)}>{item.icon ? <Icon name={item.icon} /> : null}
        {item.detail ? <span className="flex min-w-0 flex-col"><span>{item.label}</span><span className="text-xs leading-4 text-muted-foreground">{item.detail}</span></span> : item.label}{item.hint ? <DropdownMenuShortcut>{item.hint}</DropdownMenuShortcut> : null}</DropdownMenuItem>);
  const finish = () => { const item = chosen.current; close(); if (!item) return; if (item.confirm) ask({ ...item.confirm, action: item.confirm.action ?? item.label, danger: item.danger, run: item.run }); else item.run(); };
  return <DropdownMenu open onOpenChange={next => { if (!next) finish(); }}>
    {/* On the page itself: inside the Studio, `fixed` can be measured from one of its own boxes, not from the window. */}
    {createPortal(<DropdownMenuTrigger asChild><span aria-hidden="true" style={{ position: 'fixed', left: menu.x, top: menu.y, width: 0, height: 0 }} /></DropdownMenuTrigger>, document.body)}
    <DropdownMenuContent align="start" sideOffset={2} className="min-w-48" data-studio-menu="" onContextMenu={event => event.preventDefault()}
      onCloseAutoFocus={event => { event.preventDefault(); const had = document.activeElement; if (!had || had === document.body) menu.returnFocus?.focus?.({ preventScroll: true }); }}>{draw(menu.items)}</DropdownMenuContent>
  </DropdownMenu>;
}
