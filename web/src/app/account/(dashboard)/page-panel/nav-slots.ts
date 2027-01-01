'use client'

/**
 * Where each section's own list stands in the wide layout (lib/app-layout.ts):
 * unfolded in the left column, under the section's row; Home's Recent and
 * Incoming in the right side panel. The column (rail/app-rail.tsx) and that
 * panel (side-panels/side-panels.tsx) say where, by section; a section's
 * panel (page-panel-frame.tsx) draws itself there instead of in its card, so
 * everything it does (keys, menus, filters, drags) is the same code.
 */
import { useCallback, useSyncExternalStore } from 'react'
import { useAppLayout } from '@/components/use-app-layout'
import { useRailShown } from '../rail/rail-media'

const slots = new Map<string, HTMLElement>()
const listeners = new Set<() => void>()

/** A section's place in the column, or null as it goes. */
export function setNavSlot(section: string, el: HTMLElement | null): void {
  if ((slots.get(section) ?? null) === el) return
  if (el) slots.set(section, el)
  else slots.delete(section)
  for (const listener of [...listeners]) listener()
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => void listeners.delete(listener)
}

export function useNavSlot(section: string): HTMLElement | null {
  return useSyncExternalStore(subscribe, useCallback(() => slots.get(section) ?? null, [section]), () => null)
}

/** What the lit row of a page's list says it is: the page itself in the column, where its section's row no longer does. */
export function useLitRow(): 'page' | 'true' {
  return useNavColumn() ? 'page' : 'true'
}

/** The left column is the wide layout's: one list of names, each open section's list under its own. */
export function useNavColumn(): boolean {
  const wide = useAppLayout() === 'wide'
  const rail = useRailShown()
  return wide && rail
}
