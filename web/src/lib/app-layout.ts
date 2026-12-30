/**
 * The app's layout (Preferences → Layout), a choice kept on this device:
 *
 *   wide      the default: a traditional app window: the rail, its list panel and the page
 *             fill the window edge to edge, a hairline between them, and the
 *             chat is a column beside the page, the whole window, or hidden (ChatSize).
 *             Each column is as wide as the person drags it (lib/wide-columns.ts).
 *   floating  the rail, the panels and the pages are glass cards floating over
 *             the background.
 *
 * Only a pick is stored, either one, so nothing stored is nobody's choice.
 *
 * Both are attributes on <html>, set before first paint (theme-script.tsx),
 * and what `wide` looks like is CSS (styles/app-layout-wide.css, from `md` up
 * only: a phone is the same in both). The components read them here only
 * where the behaviour differs.
 *
 * No React here: the root layout's theme script reads the names. The hooks are
 * components/use-app-layout.ts.
 */
export type AppLayout = 'floating' | 'wide'

export const DEFAULT_APP_LAYOUT: AppLayout = 'wide'

/** The chat while a page is open, in `wide`: a column beside it, the whole window, or put away. */
export type ChatSize = 'side' | 'full' | 'hidden'

export const APP_LAYOUT_STORAGE_KEY = 'ni-app-layout'
export const APP_LAYOUT_ATTR = 'data-app-layout'
export const CHAT_SIZE_ATTR = 'data-chat-size'
/** '1' while the person keeps the right column hidden, on every page. Absent: shown. */
export const CHAT_HIDDEN_STORAGE_KEY = 'ni-wide-chat-hidden'

export function columnKeptHidden(): boolean {
  try {
    return window.localStorage.getItem(CHAT_HIDDEN_STORAGE_KEY) === '1'
  } catch {
    return false
  }
}

/** The layout on screen: what the theme script put there, from the person's pick or the default. */
export function getAppLayout(): AppLayout {
  if (typeof document === 'undefined') return 'floating'
  return document.documentElement.getAttribute(APP_LAYOUT_ATTR) === 'wide' ? 'wide' : 'floating'
}

export function applyAppLayout(layout: AppLayout): void {
  const html = document.documentElement
  if (layout === 'wide') {
    html.setAttribute(APP_LAYOUT_ATTR, 'wide')
    html.setAttribute(CHAT_SIZE_ATTR, columnKeptHidden() ? 'hidden' : 'side')
  } else {
    html.removeAttribute(APP_LAYOUT_ATTR)
    html.removeAttribute(CHAT_SIZE_ATTR)
  }
  try {
    window.localStorage.setItem(APP_LAYOUT_STORAGE_KEY, layout)
  } catch {
    // Storage refused: the choice lasts until the window closes.
  }
}

export function getChatSize(): ChatSize {
  if (typeof document === 'undefined') return 'side'
  const size = document.documentElement.getAttribute(CHAT_SIZE_ATTR)
  return size === 'full' || size === 'hidden' ? size : 'side'
}

/** Hidden or beside the page is kept on this device. Full is a visit, never remembered: a page opened next is always on screen. */
export function setChatSize(size: ChatSize): void {
  document.documentElement.setAttribute(CHAT_SIZE_ATTR, size)
  if (size !== 'full') keepColumnHidden(size === 'hidden')
}

/** A page has the window to itself (side-panel-store.ts holdPageFocus): what shows meanwhile is its own, and nothing of it is kept. */
let focused = false

export function setPageFocused(on: boolean): void {
  focused = on
  if (getAppLayout() !== 'wide' || getChatSize() === 'full') return
  document.documentElement.setAttribute(CHAT_SIZE_ATTR, on || columnKeptHidden() ? 'hidden' : 'side')
}

/** The column at the right put away or not, kept on this device: beside a page and on Home alike (side-panel-store.ts columnHidden). */
export function keepColumnHidden(hidden: boolean): void {
  if (focused) return
  try {
    if (hidden) window.localStorage.setItem(CHAT_HIDDEN_STORAGE_KEY, '1')
    else window.localStorage.removeItem(CHAT_HIDDEN_STORAGE_KEY)
  } catch {
    // Storage refused: it lasts until the window closes.
  }
}

/** The chat has the whole window, over any page in front. */
export function isFullChat(): boolean {
  return getAppLayout() === 'wide' && getChatSize() === 'full'
}

/** The page in front on screen again, when the chat had the whole window. */
export function leaveFullChat(): void {
  if (isFullChat()) setChatSize(focused || columnKeptHidden() ? 'hidden' : 'side')
}
