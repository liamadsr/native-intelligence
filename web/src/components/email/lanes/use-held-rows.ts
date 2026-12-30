'use client'

/**
 * Rows the lanes don't hold (a saved view's, a folder's, a search's): an email
 * the lanes hold too is the lanes' own row, and what is done to any other shows
 * here at once, on top of the server's copy until a later one comes. Client only.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { fillHeaders } from '@/lib/email/header-cache'
import { labelsOf } from '@/lib/email/mail-labels'
import { VIEWED } from '@/lib/email/lane-words'
import type { LaneThread } from './use-lanes'

/** A change this fresh may not be in the answer to a read that began after it. */
const SETTLES_MS = 5_000

export type RowChange = (next: (rows: LaneThread[]) => LaneThread[]) => void
type Edit = { at: number; data: Partial<LaneThread> | null }

export function useHeldRows({ on, data, known }: { on: boolean; data: readonly Record<string, unknown>[]; known: readonly LaneThread[] }) {
  // Null: it is gone.
  const [edits, setEdits] = useState<ReadonlyMap<string, Edit>>(new Map())
  const askedAt = useRef(0)
  useEffect(() => {
    setEdits((prev) => {
      const kept = [...prev].filter(([, e]) => e.at > askedAt.current - SETTLES_MS)
      return kept.length === prev.size ? prev : new Map(kept)
    })
  }, [data])

  /** All of them, the ones moved out of the list included: Undo finds them here. */
  const all = useMemo(() => {
    if (!on) return []
    const mine = new Map(known.map((t) => [t.id, t]))
    return data.flatMap((r): LaneThread[] => {
      const own = mine.get(r.id as string)
      // A search comes with its words: the lanes' row may still be without.
      if (own) return [own.subject === undefined && typeof r.subject === 'string' ? ({ ...own, subject: r.subject, snippet: r.snippet, from_name: own.from_name ?? r.from_name } as LaneThread) : own]
      const edit = edits.get(r.provider_thread_id as string)
      if (edit?.data === null) return []
      return [{ ...r, labels: labelsOf(r.labels), lane: VIEWED, group: null, ask: null, ...edit?.data } as unknown as LaneThread]
    })
  }, [on, data, known, edits])
  const rowsRef = useRef(all)
  rowsRef.current = all
  const change = useCallback<RowChange>((next) => {
    const before = rowsRef.current
    if (!before.length) return
    const after = new Map(next(before).map((t) => [t.provider_thread_id, t]))
    const at = Date.now()
    const made = before.flatMap((t): Array<[string, Partial<LaneThread> | null]> => {
      const now = after.get(t.provider_thread_id)
      if (now === t) return []
      if (!now) return [[t.provider_thread_id, null]]
      const was = t as unknown as Record<string, unknown>
      return [[t.provider_thread_id, Object.fromEntries(Object.entries(now).filter(([k, v]) => k !== 'lane' && was[k] !== v)) as Partial<LaneThread>]]
    })
    if (made.length) setEdits((prev) => {
      const next = new Map(prev)
      for (const [id, data] of made) next.set(id, { at, data: data && { ...next.get(id)?.data, ...data } })
      return next
    })
  }, [])

  /** Goes up when live subjects have come into the cache. */
  const [filled, setFilled] = useState(0)
  const alive = useRef(true)
  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
    }
  }, [])
  const fill = useCallback((shown: readonly LaneThread[]) => {
    const missing = shown.filter((t) => t.subject === undefined && !t.header_unavailable)
    if (missing.length) void fillHeaders(missing).then(() => alive.current && setFilled((n) => n + 1))
  }, [])
  /** Whether it was moved here since the server's copy was read. */
  const movedTo = useCallback((t: LaneThread) => edits.get(t.provider_thread_id)?.data?.folder ?? null, [edits])
  /** A read begins: edits made well before it give way to its answer. */
  const asking = useCallback(() => {
    askedAt.current = Date.now()
  }, [])
  /** What was done to it here did not happen: the server's copy shows again. */
  const forget = useCallback((threadId: string) => {
    setEdits((prev) => {
      if (!prev.has(threadId)) return prev
      const next = new Map(prev)
      next.delete(threadId)
      return next
    })
  }, [])
  return { all, change, forget, fill, filled, movedTo, asking }
}
