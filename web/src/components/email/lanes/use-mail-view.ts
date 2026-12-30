'use client'

/**
 * What a saved view shows, or a filter that names a folder: the person's mail
 * in every folder but Spam and Trash, asked of the shared view query, with the
 * subjects filled in live as in the lanes. An email the lanes hold too is the
 * lanes' own row, so what is done to it shows here at once. Client only.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useViewResults, type ViewConfig } from '@/components/views/hooks/use-view'
import { fillHeaders, withCachedHeaders } from '@/lib/email/header-cache'
import { VIEWED } from '@/lib/email/lane-words'
import { labelsOf } from '@/lib/email/mail-labels'
import { looksInJunk, serverFilters, unasked, viewMail } from '@/lib/email/lane-view'
import type { GroupedResults, ViewFilter } from '@/lib/views/types'
import type { LaneThread } from './use-lanes'

const flat = (data: Record<string, unknown>[] | GroupedResults[]): Record<string, unknown>[] =>
  (data as Array<Record<string, unknown> & Partial<GroupedResults>>).flatMap((d) => (Array.isArray(d.items) && typeof d.label === 'string' ? [...d.items, ...flat(d.subGroups ?? [])] : [d]))

/** The most rows the server groups (app/api/account/views/query/route.ts). */
const GROUPED_ROWS = 500
/** A change this fresh may not be in the answer to a read that began after it. */
const SETTLES_MS = 5_000

export interface MailView {
  /** On: these rows stand in the lanes' place. */
  on: boolean
  rows: LaneThread[]
  loading: boolean
  /** The view, for what starts over with another one. */
  id: string | null
  /** Groups are made of the first 500 emails, and there may be more. */
  capped: boolean
  more: (() => void) | null
}

export function useMailView({ on, config, activeViewId, accountIds, version, known, unreadOnly }: {
  on: boolean
  config: ViewConfig
  activeViewId: string | null
  accountIds: string[] | null
  /** Goes up when the lanes read the mailbox again: so does this. */
  version: number
  known: readonly LaneThread[]
  unreadOnly: boolean
}): MailView & { fill: (rows: readonly LaneThread[]) => void; change: (next: (rows: LaneThread[]) => LaneThread[]) => void } {
  const scope = useMemo<ViewFilter[]>(() => [
    ...(accountIds?.length ? [{ id: '__accounts', field: 'account_id', operator: 'is_any_of' as const, value: accountIds }] : []),
    ...(unreadOnly ? [{ id: '__unread', field: 'is_unread', operator: 'is' as const, value: true }] : []),
    ...(looksInJunk(config.filters) ? [] : [{ id: '__folders', field: 'folder', operator: 'is_none_of' as const, value: ['spam', 'trash'] }]),
  ], [accountIds, config.filters, unreadOnly])
  // A board always has columns, so all of its rows are asked for at once.
  const asked = useMemo<ViewConfig>(() => ({
    ...config,
    filters: serverFilters(config.filters),
    grouping: config.grouping ?? (config.layout === 'board' ? { field: config.board_group_by ?? 'folder', direction: 'asc' } : null),
    sub_grouping: null,
  }), [config])
  const { data, loading, hasMore, loadMore, refetch } = useViewResults(activeViewId, asked, 'email_thread', undefined, scope, undefined, on)

  // What was done to a row the lanes don't hold, on top of the server's copy until a later one comes. Null: it is gone.
  const [edits, setEdits] = useState<ReadonlyMap<string, { at: number; data: Partial<LaneThread> | null }>>(new Map())
  const askedAt = useRef(0)
  useEffect(() => {
    setEdits((prev) => {
      const kept = [...prev].filter(([, e]) => e.at > askedAt.current - SETTLES_MS)
      return kept.length === prev.size ? prev : new Map(kept)
    })
  }, [data])

  const seen = useRef(version)
  useEffect(() => {
    if (seen.current === version) return
    seen.current = version
    askedAt.current = Date.now()
    // As much of it as is on screen, not back to the first page.
    if (on) refetch({ coalesce: true, keepPages: true })
  }, [on, version, refetch])

  const [filled, setFilled] = useState(0)
  const alive = useRef(true)
  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
    }
  }, [])
  /** All of them, the ones moved out of the view included: Undo finds them here. */
  const all = useMemo(() => {
    if (!on) return []
    const mine = new Map(known.map((t) => [t.id, t]))
    return flat(data).flatMap((r): LaneThread[] => {
      const own = mine.get(r.id as string)
      if (own) return [own]
      const edit = edits.get(r.provider_thread_id as string)
      if (edit?.data === null) return []
      return [{ ...r, labels: labelsOf(r.labels), lane: VIEWED, group: null, ask: null, ...edit?.data } as unknown as LaneThread]
    })
  }, [on, data, known, edits])
  const rows = useMemo(() => {
    const mine = new Set(known.map((t) => t.id))
    // Not one moved to a folder the view doesn't look in.
    const here = all.filter((t) => mine.has(t.id) || !edits.get(t.provider_thread_id)?.data?.folder || viewMail([t], { filters: config.filters, ordering: [] }).length > 0)
    const left = unasked(config.filters)
    return withCachedHeaders(left.length ? viewMail(here, { filters: left, ordering: config.ordering }) : here)
    // `filled`: the live subjects are in the cache now.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [all, known, filled, edits, config.filters, config.ordering])
  const rowsRef = useRef(all)
  rowsRef.current = all
  const change = useCallback((next: (rows: LaneThread[]) => LaneThread[]) => {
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
      const all = new Map(prev)
      for (const [id, data] of made) all.set(id, { at, data: data && { ...all.get(id)?.data, ...data } })
      return all
    })
  }, [])
  const fill = useCallback((shown: readonly LaneThread[]) => {
    const missing = shown.filter((t) => t.subject === undefined && !t.header_unavailable)
    if (missing.length) void fillHeaders(missing).then(() => alive.current && setFilled((n) => n + 1))
  }, [])
  return { on, id: activeViewId, rows, loading, capped: !!asked.grouping && flat(data).length >= GROUPED_ROWS, more: hasMore ? loadMore : null, fill, change }
}
