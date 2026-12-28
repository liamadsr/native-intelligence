'use client'

/**
 * For you's entries as cards: an attention card and a draft as they are, a
 * review once its whole row is read (lib/work/full-rows.ts: once per row,
 * shared with the bots' bubbles). Used by the For you panel
 * (for-you-column-panel.tsx) and the group on top of Incoming
 * (for-you-group.tsx).
 */
import { useEffect, useMemo } from 'react'
import type { AgentWorkShared } from '@/components/work/agent-work-provider'
import type { ColumnEntry } from '@/lib/bots/for-you-column'
import { fullRowFailed, pruneFullRows, useFullRows } from '@/lib/work/full-rows'
import type { WorkItem } from '@/lib/work/types'
import { reviewCardOf } from './rail-cards'
import type { ColumnShown } from './column-compact-card'

type ReviewEntry = Extract<ColumnEntry, { kind: 'review' }>

/** A review whose row is still being read, where the list holds its place. */
export interface PendingReview {
  kind: 'pending'
  id: string
  entry: ReviewEntry
}

const reviewShown = (e: ReviewEntry, row: WorkItem): ColumnShown => ({
  kind: 'review',
  id: e.id,
  at: e.at,
  card: reviewCardOf(row, { seen: e.seen }),
  source: e.source,
  ...(e.area ? { area: e.area } : {}),
})

/** What the light row says, for a review whose whole row could not be read: it still opens. */
const fromLight = (row: ReviewEntry['row']): WorkItem => ({ result_summary: null, deliverables: [], ...row, title: row.title ?? '' }) as unknown as WorkItem

/**
 * `windowed`: the entries on show. `hold`: every one of them has a place at
 * once, a review being read as `pending`, one that failed to read by its
 * light row; else a review shows when its read lands.
 */
export function useColumnShown(windowed: readonly ColumnEntry[], shared: AgentWorkShared, opts: { hold: true }): Array<ColumnShown | PendingReview>
export function useColumnShown(windowed: readonly ColumnEntry[], shared: AgentWorkShared): ColumnShown[]
export function useColumnShown(windowed: readonly ColumnEntry[], shared: AgentWorkShared, { hold = false }: { hold?: boolean } = {}): Array<ColumnShown | PendingReview> {
  const reviewRows = useMemo(() => windowed.flatMap((e) => (e.kind === 'review' ? [e.row] : [])), [windowed])
  const whole = useFullRows(reviewRows)
  // What no longer waits (in the shell's open rows) goes from the shared cache.
  const openRows = shared.work.rows
  useEffect(() => pruneFullRows(openRows), [openRows])
  return useMemo(() => {
    const out: Array<ColumnShown | PendingReview> = []
    for (const e of windowed) {
      if (e.kind !== 'review') {
        out.push(e)
        continue
      }
      const row = whole.get(e.id)
      if (row) {
        if (row.status === 'needs_review') out.push(reviewShown(e, row))
      } else if (hold) {
        out.push(fullRowFailed(e.row) ? reviewShown(e, fromLight(e.row)) : { kind: 'pending', id: e.id, entry: e })
      }
    }
    return out
  }, [windowed, whole, hold])
}
