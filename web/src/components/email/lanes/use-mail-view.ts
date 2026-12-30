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
import { looksPastInbox, serverFilters } from '@/lib/email/lane-view'
import type { GroupedResults, ViewFilter } from '@/lib/views/types'
import type { LaneThread } from './use-lanes'

const flat = (data: Record<string, unknown>[] | GroupedResults[]): Record<string, unknown>[] =>
  (data as Array<Record<string, unknown> & Partial<GroupedResults>>).flatMap((d) => (Array.isArray(d.items) && typeof d.label === 'string' ? [...d.items, ...flat(d.subGroups ?? [])] : [d]))

export interface MailView {
  /** On: these rows stand in the lanes' place. */
  on: boolean
  rows: LaneThread[]
  loading: boolean
  more: (() => void) | null
}

export function useMailView({ on, config, activeViewId, accountIds, version, known }: {
  on: boolean
  config: ViewConfig
  activeViewId: string | null
  accountIds: string[] | null
  /** Goes up when the lanes read the mailbox again: so does this. */
  version: number
  known: readonly LaneThread[]
}): MailView & { fill: (rows: readonly LaneThread[]) => void } {
  const scope = useMemo<ViewFilter[]>(() => [
    ...(accountIds?.length ? [{ id: '__accounts', field: 'account_id', operator: 'is_any_of' as const, value: accountIds }] : []),
    ...(looksPastInbox(config.filters) ? [] : [{ id: '__folders', field: 'folder', operator: 'is_none_of' as const, value: ['spam', 'trash'] }]),
  ], [accountIds, config.filters])
  // A board always has columns, so all of its rows are asked for at once.
  const asked = useMemo<ViewConfig>(() => ({
    ...config,
    filters: serverFilters(config.filters),
    grouping: config.grouping ?? (config.layout === 'board' ? { field: config.board_group_by ?? 'folder', direction: 'asc' } : null),
    sub_grouping: null,
  }), [config])
  const { data, loading, hasMore, loadMore, refetch } = useViewResults(activeViewId, asked, 'email_thread', undefined, scope, undefined, on)

  const seen = useRef(version)
  useEffect(() => {
    if (seen.current === version) return
    seen.current = version
    if (on) refetch({ coalesce: true })
  }, [on, version, refetch])

  const [filled, setFilled] = useState(0)
  const alive = useRef(true)
  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
    }
  }, [])
  const rows = useMemo(() => {
    if (!on) return []
    const mine = new Map(known.map((t) => [t.id, t]))
    return withCachedHeaders(flat(data).map((r) => {
      const own = mine.get(r.id as string)
      return own ?? ({ ...r, labels: labelsOf(r.labels), lane: VIEWED, group: null, ask: null } as unknown as LaneThread)
    }))
    // `filled`: the live subjects are in the cache now.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [on, data, known, filled])
  const fill = useCallback((shown: readonly LaneThread[]) => {
    const missing = shown.filter((t) => t.subject === undefined && !t.header_unavailable)
    if (missing.length) void fillHeaders(missing).then(() => alive.current && setFilled((n) => n + 1))
  }, [])
  return { on, rows, loading, more: hasMore ? loadMore : null, fill }
}
