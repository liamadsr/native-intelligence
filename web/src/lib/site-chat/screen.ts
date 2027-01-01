/**
 * Which website chat is on screen in this window, and when the lists of them
 * should be read again: for the notifications (a chat being looked at raises
 * no message), the Team chat section (its lit row) and the lists. In memory,
 * this window only. Client-safe.
 */
import { useSyncExternalStore } from 'react'

const shown = new Map<symbol, { id: string; cardId: string }>()
const listeners = new Set<() => void>()
const tell = () => {
  for (const l of [...listeners]) l()
}
const subscribe = (l: () => void) => {
  listeners.add(l)
  return () => void listeners.delete(l)
}

/** One view shows this chat now (`all`: the list of them); null as it goes. */
export function setSiteChatOnScreen(view: symbol, at: { id: string; cardId: string } | null): void {
  if (at) shown.set(view, at)
  else shown.delete(view)
  tell()
}
export function isSiteChatOnScreen(id: string | null | undefined): boolean {
  if (!id || (typeof document !== 'undefined' && document.visibilityState !== 'visible')) return false
  return [...shown.values()].some((s) => s.id === id)
}
/** What the card in front shows of them: a chat's id, `all`, or null. */
export function useSiteChatShown(cardId: string | null): string | null {
  const read = () => (cardId ? ([...shown.values()].find((s) => s.cardId === cardId)?.id ?? null) : null)
  return useSyncExternalStore(subscribe, read, () => null)
}

export const isSiteChatNotice = (n: { type?: string | null }): boolean => n.type === 'site_chat_waiting' || n.type === 'site_chat_reminder'

const CHANGED = 'ni:site-chats-changed'
/** Something happened in one of them: every list reads again. */
export function siteChatsChanged(): void {
  if (typeof window !== 'undefined') window.dispatchEvent(new Event(CHANGED))
}
export function onSiteChatsChanged(run: () => void): () => void {
  window.addEventListener(CHANGED, run)
  return () => window.removeEventListener(CHANGED, run)
}
