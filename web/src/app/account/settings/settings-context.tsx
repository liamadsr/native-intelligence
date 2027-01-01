'use client'

/**
 * What a settings page needs from the shell around it (./settings-shell.tsx):
 * how to go to another page, close Settings, and which page this is. In its
 * own file so the pages don't import the shell.
 */
import { createContext, useCallback, useContext } from 'react'
import { useRouter } from 'next/navigation'
import type { SettingsArea, SettingsPlace } from './settings-areas'

export interface SettingsShellValue {
  isOverlay: boolean
  closeOverlay: () => void
  onNavigate: ((href: string) => void) | null
  areas: SettingsArea[]
  place: SettingsPlace | null
  /** The group last open: where Feedback, which is in none, goes back to. */
  lastArea: SettingsArea | null
  /** Each row's value as last read, kept while Settings is open so going back shows it at once. */
  values: Map<string, unknown>
}

export const SettingsShellContext = createContext<SettingsShellValue | null>(null)

/** Hook for settings views that need to navigate to deep sub-pages.
 *  In overlay mode, navigates within the overlay (no route change).
 *  In standalone mode, uses router.push as normal. */
export function useSettingsNavigate() {
  const ctx = useContext(SettingsShellContext)
  const router = useRouter()

  return useCallback((href: string) => {
    if (ctx?.isOverlay && ctx.onNavigate) {
      ctx.onNavigate(href)
    } else {
      router.push(href)
    }
  }, [ctx, router])
}

/** Close the settings overlay from within a settings view. No-op in standalone
 *  (full-page) mode, where there's no overlay to close. */
export function useSettingsClose() {
  const ctx = useContext(SettingsShellContext)
  return useCallback(() => {
    ctx?.closeOverlay()
  }, [ctx])
}
