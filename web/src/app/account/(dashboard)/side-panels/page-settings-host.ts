/**
 * The element of the right column a page draws its settings in (side-panels.tsx
 * PageSettingsSlot): there once the column has been mounted. A small store, so
 * a page draws into it the moment it appears and never holds one that went.
 */
let host: HTMLElement | null = null
const listeners = new Set<() => void>()

export function setPageSettingsHost(element: HTMLElement | null): void {
  if (host === element) return
  host = element
  for (const listener of listeners) listener()
}
export const pageSettingsHost = (): HTMLElement | null => host
export function subscribePageSettingsHost(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}
