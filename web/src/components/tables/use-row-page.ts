'use client'

/** What a row's page reads beside the row itself: its own history, and the tasks about it. */
import { useCallback, useEffect, useRef, useState } from 'react'
import { useEntityListSync } from '@/hooks/use-entity-sync'
import type { DataChange } from '@/lib/tables/types'
import { defaultCompletedFilterFor } from '@/lib/views/completed-window'
import type { ViewFilter } from '@/lib/views/types'

/** The actions about one row: a fixed scope the query engine reads off the tasks' own links. */
export const aboutRowFilter = (rowId: string): ViewFilter[] => [{ id: '__scope_row', field: 'about_row_id', operator: 'is', value: rowId }]

/** The row's changes, newest first; read again whenever the table's history moves (`stamp`). */
export function useRowChanges(tableId: string, rowId: string, stamp: unknown): DataChange[] {
  const [state, setState] = useState<{ rowId: string; changes: DataChange[] }>({ rowId, changes: [] })
  useEffect(() => {
    let live = true
    void fetch(`/api/account/tables/${encodeURIComponent(tableId)}/changes?row_id=${encodeURIComponent(rowId)}&limit=50`)
      .then((r) => (r.ok ? (r.json() as Promise<{ changes?: DataChange[] }>) : null))
      .then((j) => live && j && setState({ rowId, changes: j.changes ?? [] }))
      // A failed read leaves the last one: the rest of the page still stands.
      .catch(() => {})
    return () => {
      live = false
    }
  }, [tableId, rowId, stamp])
  return state.rowId === rowId ? state.changes : []
}

/** The tasks about the row, as their tab opens (long-finished ones left out): how many, and the first ones (a phone's section). */
export function useRowActions(rowId: string): { items: Record<string, unknown>[]; total: number | null } {
  const [state, setState] = useState<{ rowId: string; items: Record<string, unknown>[]; total: number | null }>({ rowId, items: [], total: null })
  const seq = useRef(0)
  const load = useCallback(async () => {
    const mine = ++seq.current
    try {
      const res = await fetch('/api/account/views/query', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ entity_type: 'action', filters: aboutRowFilter(rowId), completed_filter: defaultCompletedFilterFor('action'), per_page: 50 }),
      })
      if (!res.ok || mine !== seq.current) return
      const j = (await res.json()) as { data?: Record<string, unknown>[]; total?: number }
      if (mine === seq.current) setState({ rowId, items: j.data ?? [], total: j.total ?? 0 })
    } catch {
      // The count is a hint: without it the tab is just its name.
    }
  }, [rowId])
  useEffect(() => {
    void load()
  }, [load])
  useEntityListSync(['action', 'entity_link'], () => void load())
  return state.rowId === rowId ? state : { items: [], total: null }
}
