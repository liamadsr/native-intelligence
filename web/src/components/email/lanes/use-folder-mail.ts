'use client'

/**
 * What Mail lists outside the lanes: a folder, a tag, or what a search found,
 * 50 at a time from the list's own route. A folder is read again when the
 * mailbox changes, as much of it as is on screen; a search asks the mailbox
 * itself, so it is asked once for its words. Client only.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { standsIn, type FolderPlace } from '@/lib/email/folder-view'
import { withCachedHeaders } from '@/lib/email/header-cache'
import { getJsonOnce } from '@/lib/email/inflight-get'
import { useHeldRows, type RowChange } from './use-held-rows'
import type { LaneThread } from './use-lanes'
import type { MailView } from './use-mail-view'

const PAGE = 50
/** The most one read brings back when the mailbox changed. */
const KEPT = 200
const TYPING_MS = 300

interface Listed {
  url: string
  place: FolderPlace
  rows: Record<string, unknown>[]
  total: number | null
  more: boolean
  cursor: string | null
}
type Answer = { threads?: Record<string, unknown>[]; total?: number; has_more?: boolean; cursor?: string | null }
const NONE: Record<string, unknown>[] = []
const keyOf = (r: Record<string, unknown>) => r.provider_thread_id as string
/** An email is indexed once per workspace its mailbox is in, and may come twice. */
const once = (rows: Record<string, unknown>[], had: Record<string, unknown>[] = []) => {
  const seen = new Set(had.map(keyOf))
  return rows.filter((r) => !seen.has(keyOf(r)) && !!seen.add(keyOf(r)))
}

export interface FolderMail extends MailView {
  /** What the rows are of: the words last answered, while more are typed. */
  place: FolderPlace | null
  /** How many there are in all; null: more than were found so far. */
  total: number | null
  fill: (rows: readonly LaneThread[]) => void
  change: RowChange
  forget: (threadId: string) => void
}

export function useFolderMail({ place, accountIds, unreadOnly, version, known }: {
  /** Null: the lanes are on screen, or a list that isn't emails. */
  place: FolderPlace | null
  accountIds: string[] | null
  unreadOnly: boolean
  version: number
  known: readonly LaneThread[]
}): FolderMail {
  const url = useMemo(() => {
    if (!place) return null
    const q = new URLSearchParams({ readable: '1', who: '1', folder: place.kind === 'folder' ? place.id : place.kind === 'tag' ? 'all' : (place.within ?? 'all') })
    if (place.kind === 'tag') q.set('label_id', place.id)
    if (place.kind === 'search') q.set('search', place.id)
    if (accountIds?.length) q.set('accountIds', accountIds.join(','))
    if (unreadOnly) q.set('unread_only', 'true')
    return `/api/account/email/threads?${q}`
  }, [place, accountIds, unreadOnly])
  const [listed, setListed] = useState<Listed | null>(null)
  const [failed, setFailed] = useState(false)
  const [fetching, setFetching] = useState(false)
  const latest = useRef<{ url: string | null; place: FolderPlace | null; listed: Listed | null }>({ url, place, listed })
  latest.current = { url, place, listed }
  const turn = useRef(0)
  const { all, change, forget, fill, filled, asking } = useHeldRows({ on: !!place, data: place ? (listed?.rows ?? NONE) : NONE, known })

  const read = useCallback(async (how: 'first' | 'again' | 'more') => {
    const { url: asked, place: of, listed: had } = latest.current
    if (!asked || !of) return
    const mine = ++turn.current
    const here = had?.url === asked ? had : null
    const size = how === 'again' ? Math.min(KEPT, Math.max(PAGE, Math.ceil((here?.rows.length ?? 0) / PAGE) * PAGE)) : PAGE
    const page = how === 'more' ? Math.floor((here?.rows.length ?? 0) / PAGE) + 1 : 1
    // More of it leaves the rows already here as they were read.
    if (how !== 'more') asking()
    setFetching(true)
    setFailed(false)
    const cursor = how === 'more' && here?.cursor ? `&cursor=${encodeURIComponent(here.cursor)}` : ''
    const answer = await getJsonOnce<Answer>(`${asked}&page=${page}&per_page=${size}${cursor}${how === 'again' ? `&turn=${mine}` : ''}`).catch(() => null)
    if (mine !== turn.current) return
    setFetching(false)
    // What was there stays, when only a later read of it failed.
    if (!answer?.threads) return setFailed(!here)
    const read = once(answer.threads, how === 'more' ? here?.rows : undefined)
    // Past what one read brings back, the rows that were here stay.
    const tail = how === 'again' && answer.has_more && here && here.rows.length > size ? here : null
    const rows = how === 'more' && here ? [...here.rows, ...read] : tail ? [...read, ...once(tail.rows.slice(size), read)] : read
    const more = tail ? tail.more : !!answer.has_more
    setListed({ url: asked, place: of, rows, total: of.kind === 'search' ? (more ? null : rows.length) : (answer.total ?? null), more, cursor: tail ? tail.cursor : (answer.cursor ?? null) })
  }, [asking])

  const searching = place?.kind === 'search'
  useEffect(() => {
    // An answer on its way is for the list that was here.
    turn.current += 1
    setFailed(false)
    setFetching(false)
    if (!url) return
    // Back in a list that was left: it is there at once, and read again.
    if (!searching) return void read(latest.current.listed?.url === url ? 'again' : 'first')
    const timer = setTimeout(() => void read('first'), TYPING_MS)
    return () => clearTimeout(timer)
  }, [url, searching, read])

  const seen = useRef(version)
  useEffect(() => {
    if (seen.current === version) return
    seen.current = version
    if (latest.current.place && latest.current.place.kind !== 'search' && latest.current.listed?.url === latest.current.url) void read('again')
  }, [version, read])

  // Another word typed: what the last one found stays until the new answer. Any other list starts empty.
  const shown = place && listed && (listed.url === url || (searching && listed.place.kind === 'search')) ? listed : null
  const rows = useMemo(() => {
    if (!shown) return []
    return withCachedHeaders(all.filter((t) => standsIn(shown.place, t)))
    // `filled`: the live subjects are in the cache now.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shown, all, filled])
  const gone = shown ? shown.rows.length - rows.length : 0
  return {
    on: !!place,
    id: place ? `${place.kind}:${place.kind === 'search' ? '' : place.id}` : null,
    place: shown?.place ?? place,
    rows,
    total: shown?.total == null ? null : Math.max(rows.length, shown.total - gone),
    loading: !shown,
    failed: failed && !shown,
    retry: () => void read('first'),
    capped: false,
    more: shown?.more && shown.url === url && !fetching ? () => void read('more') : null,
    fill,
    change,
    forget,
  }
}
