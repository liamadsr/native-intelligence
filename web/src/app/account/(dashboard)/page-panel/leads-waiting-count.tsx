'use client'

/** How many people wait for an answer, beside Leads in its group's list. Nothing at none. */
import { useCallback, useEffect, useRef, useState } from 'react'
import { useEntityListSync } from '@/hooks/use-entity-sync'

export function LeadsWaitingCount() {
  const [waiting, setWaiting] = useState(0)
  const shown = useRef(0)
  const read = useCallback(async () => {
    try {
      const res = await fetch('/api/account/leads/count')
      if (!res.ok) return
      const next = Number(((await res.json()) as { waiting?: number }).waiting) || 0
      // The same number draws nothing again: this row is in the page change's own commits.
      if (next === shown.current) return
      shown.current = next
      setWaiting(next)
    } catch {
      /* Keeps the last count. */
    }
  }, [])
  useEffect(() => void read(), [read])
  useEntityListSync(['contact', 'data_row'], () => void read(), { debounceMs: 1500 })
  if (!waiting) return null
  return (
    <span data-leads-waiting="" aria-label={`${waiting} waiting`} className="shrink-0 text-[11px] tabular-nums text-muted-foreground">
      {waiting}
    </span>
  )
}
