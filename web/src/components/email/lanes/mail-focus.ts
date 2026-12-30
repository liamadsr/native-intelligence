'use client'

/**
 * Mail with the window to itself (side-panel-store.ts holdPageFocus): the menu
 * down to its icons, the chat closed, unless the person keeps both open
 * (Mail settings). Their answer is kept on this device too, so Mail opens the
 * right way before the settings are read. The wide layout, from `md` up.
 */
import { useEffect, useSyncExternalStore } from 'react'
import { holdPageFocus } from '@/app/account/(dashboard)/side-panels/side-panel-store'
import { useNavColumn } from '@/app/account/(dashboard)/page-panel/nav-slots'

export const KEEP_OPEN_KEY = 'ni:mail-keep-open'
const listeners = new Set<() => void>()

const read = () => {
  try {
    return window.localStorage.getItem(KEEP_OPEN_KEY) === '1'
  } catch {
    return false
  }
}

export function keepMailOpen(on: boolean): void {
  if (read() === on) return
  try {
    if (on) window.localStorage.setItem(KEEP_OPEN_KEY, '1')
    else window.localStorage.removeItem(KEEP_OPEN_KEY)
  } catch {
    // This visit only.
  }
  listeners.forEach((l) => l())
}

const subscribe = (l: () => void) => {
  listeners.add(l)
  return () => {
    listeners.delete(l)
  }
}

/** True while Mail has the window. */
export function useMailFocus(on: boolean): boolean {
  const column = useNavColumn()
  const keep = useSyncExternalStore(subscribe, read, () => false)
  const held = on && column && !keep
  useEffect(() => (held ? holdPageFocus() : undefined), [held])
  return held
}
