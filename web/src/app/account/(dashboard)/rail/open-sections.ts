'use client'

/**
 * Which sections of the wide layout's column are open (./app-rail.tsx): a set,
 * changed only by the person on a section's own row (a press, or the arrow
 * keys). No page, link, search, Home or Back opens or closes one.
 *
 * Kept on this device under the rail bar's own key prefix, beside the page
 * last used in each group (./page-groups.ts), so sign-out wipes both
 * (main-chat/state-wipe.ts `ni:rail-pages`). First time: all closed.
 *
 * Read and written in try/catch (a private window, blocked storage), with the
 * set in memory: a second tab keeps its own until it loads again.
 */
import { useCallback, useSyncExternalStore } from 'react'
import { isTabStateWipeActive, onTabStateWipe } from '../main-chat/state-wipe'
import type { OfferedRailPage } from './rail-pages'

export const OPEN_SECTIONS_KEY = 'ni:rail-pages:open-sections'

let open: ReadonlySet<string> | null = null
const listeners = new Set<() => void>()

function read(): ReadonlySet<string> {
  if (open) return open
  let saved: unknown = null
  try {
    if (typeof window !== 'undefined') saved = JSON.parse(window.localStorage.getItem(OPEN_SECTIONS_KEY) ?? 'null')
  } catch {
    // Nothing readable: all closed.
  }
  open = new Set(Array.isArray(saved) ? saved.filter((id): id is string => typeof id === 'string') : [])
  return open
}

function take(next: ReadonlySet<string>): void {
  open = next
  for (const listener of [...listeners]) listener()
}

export const isSectionOpen = (section: string): boolean => read().has(section)

export function setSectionOpen(section: string, on: boolean): void {
  if (isSectionOpen(section) === on) return
  const next = new Set(read())
  if (on) next.add(section)
  else next.delete(section)
  take(next)
  if (isTabStateWipeActive()) return
  try {
    window.localStorage.setItem(OPEN_SECTIONS_KEY, JSON.stringify([...next]))
  } catch {
    // Kept in memory for this tab.
  }
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => void listeners.delete(listener)
}

export function useSectionOpen(section: string): boolean {
  return useSyncExternalStore(subscribe, useCallback(() => isSectionOpen(section), [section]), () => false)
}

onTabStateWipe(() => take(new Set()))

/** The pages that aren't a group and have a list of their own (page-panel/page-panel.tsx PAGE_PANELS). */
const LISTED_PAGES: readonly string[] = ['mail', 'team-chat', 'actions']

/** Whether a section has a list to open: a group with one page on is just that page. */
export const sectionHasList = ({ def, members }: Pick<OfferedRailPage, 'def' | 'members'>): boolean =>
  LISTED_PAGES.includes(def.id) || (members?.length ?? 0) > 1

/** The id of a section's list: what its row controls. */
export const sectionListId = (section: string): string => `ni-section-${section}`

/** Tests: read from storage again. */
export function __resetOpenSectionsForTests(): void {
  open = null
}
