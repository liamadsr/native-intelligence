'use client'

/**
 * What a saved view shows, or a filter that names a folder: the person's mail
 * in every folder but Spam and Trash, asked of the shared view query, with the
 * subjects filled in live as in the lanes. An email the lanes hold too is the
 * lanes' own row, so what is done to it shows here at once. Client only.
 */
import { useEffect, useMemo, useRef } from 'react'
import { useViewResults, type ViewConfig } from '@/components/views/hooks/use-view'
import { withCachedHeaders } from '@/lib/email/header-cache'
import { looksInJunk, serverFilters, unasked, viewMail } from '@/lib/email/lane-view'
import type { GroupedResults, ViewFilter } from '@/lib/views/types'
import { useHeldRows, type RowChange } from './use-held-rows'
import type { LaneThread } from './use-lanes'

const flat = (data: Record<string, unknown>[] | GroupedResults[]): Record<string, unknown>[] =>
  (data as Array<Record<string, unknown> & Partial<GroupedResults>>).flatMap((d) => (Array.isArray(d.items) && typeof d.label === 'string' ? [...d.items, ...flat(d.subGroups ?? [])] : [d]))

/** The most rows the server groups (app/api/account/views/query/route.ts). */
const GROUPED_ROWS = 500

export interface MailView {
  /** On: these rows stand in the lanes' place. */
  on: boolean
  rows: LaneThread[]
  loading: boolean
  failed?: boolean
  retry?: () => void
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
}): MailView & { fill: (rows: readonly LaneThread[]) => void; change: RowChange; forget: (threadId: string) => void } {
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

  const flatData = useMemo(() => flat(data), [data])
  const { all, change, forget, fill, filled, movedTo, asking } = useHeldRows({ on, data: flatData, known })

  const seen = useRef(version)
  useEffect(() => {
    if (seen.current === version) return
    seen.current = version
    asking()
    // As much of it as is on screen, not back to the first page.
    if (on) refetch({ coalesce: true, keepPages: true })
  }, [on, version, refetch, asking])

  const rows = useMemo(() => {
    const mine = new Set(known.map((t) => t.id))
    // Not one moved to a folder the view doesn't look in.
    const here = all.filter((t) => mine.has(t.id) || !movedTo(t) || viewMail([t], { filters: config.filters, ordering: [] }).length > 0)
    const left = unasked(config.filters)
    return withCachedHeaders(left.length ? viewMail(here, { filters: left, ordering: config.ordering }) : here)
    // `filled`: the live subjects are in the cache now.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [all, known, filled, movedTo, config.filters, config.ordering])
  return { on, id: activeViewId, rows, loading, capped: !!asked.grouping && flatData.length >= GROUPED_ROWS, more: hasMore ? loadMore : null, fill, change, forget }
}
