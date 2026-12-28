/**
 * Incoming's "For you" filter in the wide layout: only what the agent brought.
 * Over the list's own filter (components/inbox/inbox-store.ts), which it
 * leaves as it was, so taking it off gives that one back. For this session
 * only: the app starts on the whole list.
 *
 * On its own, so the side panel's store and the inbox's both reach it.
 */
import { useSyncExternalStore } from 'react'

let on = false
const listeners = new Set<() => void>()

export const inboxForYou = (): boolean => on

export function setInboxForYou(next: boolean): void {
  if (on === next) return
  on = next
  for (const listener of [...listeners]) listener()
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function useInboxForYou(): boolean {
  return useSyncExternalStore(subscribe, inboxForYou, () => false)
}
