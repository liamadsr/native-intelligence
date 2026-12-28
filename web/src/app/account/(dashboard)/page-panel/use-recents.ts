'use client'

/**
 * The home page's recents, read (recents-model.ts says what they are): the
 * palette's two feed lists (chat/use-palette-feed.ts, the same reader),
 * longer, and Recent's direct reads (GET /api/account/recents: what the log
 * doesn't hold), merged into one.
 *
 * Flat cost: read when the panel comes on screen (`active` turning on), on
 * window focus while it shows, and when a card in front of it closes or
 * another takes its place (Liam, 11-11: the panel persists when you open
 * something), so what the person just touched moves up; no timer. Three small
 * reads at a time, never two at once (one asked meanwhile runs right after).
 * With nothing to show yet, each list shows as it is answered (the slowest
 * holds no other back); a list already on screen is replaced once, when all
 * three are in, so its rows move once at most, and not while the pointer is
 * on them (`hold`): the new order waits until it leaves.
 * The last lists are kept in memory (`remembered`, this page load only): a
 * panel mounted again shows them at once and reads quietly behind. With
 * `preload` (the wide layout, where Recent is a tab on every page) the first
 * read runs shortly after the app starts, once, so the tab opens with rows.
 * In the window's workspace: another workspace's list never shows.
 * Fail-soft: a failed read keeps the last list; `failed` says it, for the
 * panel with nothing to show (its error and "Try again").
 *
 * What the person opened here is remembered per device (SEEN_KEY), so a dot
 * stays gone across reloads and comes back only with something new.
 */
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import type { FeedEntry } from '@/lib/entities/feed-model'
import { FEED_MAX_LIMIT } from '@/lib/entities/feed-model'
import { getClientWorkspaceId } from '@/lib/workspace-fetch'
import { RECENTS_URL, type RecentSourceEntry } from '@/lib/entities/recents-model'
import { paletteInboxUrl, paletteRecentUrl, readFeedEntries } from '../chat/use-palette-feed'
import { codeChatsVersion, subscribeCodeChats } from './code-chats-store'
import { RECENTS_PAGE, markSeen, mergeRecents, parseSeen, type RecentItem, type SeenMap } from './recents-model'

/** Remembered per device: what the person opened from the panel, `{"type:id": iso}`. */
export const SEEN_KEY = 'ni:page-panel:seen'

/** How many of the inbox one read asks for. */
export const RECENTS_INBOX_LIMIT = RECENTS_PAGE
/** How many of the person's own records one read asks for (the feed's most). */
export const RECENTS_MINE_LIMIT = FEED_MAX_LIMIT

/** With `preload`: how long after the start the first read runs, so it never competes with the page's own. */
export const RECENTS_PRELOAD_MS = 1_500

interface Lists {
  workspaceId: string | null
  inbox: FeedEntry[] | null
  recent: FeedEntry[] | null
  /** What they did to records the log doesn't hold (GET /api/account/recents). */
  sources: RecentSourceEntry[] | null
  /** When the lists were last answered: the clock the rows' times and groups read against. */
  readAt: Date | null
  /** The last read left something out: with nothing to show, the panel says so. */
  failed: boolean
  /** All three were answered at least once (well or not): what is here is the list, not a part of it. */
  settled: boolean
}

const nothingOf = (workspaceId: string | null): Lists => ({ workspaceId, inbox: null, recent: null, sources: null, readAt: null, failed: false, settled: false })

/** The last lists read in this page load, for a panel mounted again. Never stored: a reload or a sign-out starts afresh. */
let remembered: Lists | null = null

/** Tests: as after a reload. */
export function forgetRecents(): void {
  remembered = null
}

/** The direct reads: their entries, or null when the read failed. */
export async function readRecentSources(): Promise<RecentSourceEntry[] | null> {
  try {
    const res = await fetch(RECENTS_URL, { cache: 'no-store' })
    if (!res.ok) return null
    const data = (await res.json()) as { entries?: RecentSourceEntry[] }
    return Array.isArray(data.entries) ? data.entries : null
  } catch {
    return null
  }
}

function readSeen(): SeenMap {
  try {
    return typeof window === 'undefined' ? {} : parseSeen(window.localStorage.getItem(SEEN_KEY))
  } catch {
    return {}
  }
}

function writeSeen(seen: SeenMap): void {
  try {
    window.localStorage.setItem(SEEN_KEY, JSON.stringify(seen))
  } catch {
    // Storage blocked or full: it holds in memory for this session.
  }
}

export interface Recents {
  /** Newest first, each record once (empty before the first answer, or with nothing). */
  items: RecentItem[]
  /** When they were read (null before the first answer): the clock their times read against. */
  readAt: Date | null
  /** The first read is still on its way: `items` may be only a part of the list. */
  loading: boolean
  /** The last read failed, whole or in part. */
  failed: boolean
  /** The pointer is on the rows (true) or left them (false): a new order waits until it leaves. */
  hold: (on: boolean) => void
  /** Read again now (the panel's "Try again"). */
  retry: () => void
  /** The person opened `item`: its dot goes, remembered. */
  markOpened: (item: RecentItem) => void
}

/** `frontId`: the card full screen beside the panel, or null; its closing reads again. `preload`: read once before it is first shown. */
export function useRecents(active: boolean, frontId: string | null = null, codeReview?: ReadonlySet<string>, preload = false): Recents {
  // The window's workspace, as its requests name it (lib/workspace-fetch.ts).
  const workspaceId = getClientWorkspaceId()
  const [lists, setLists] = useState<Lists>(() => (remembered?.workspaceId === workspaceId ? remembered : nothingOf(workspaceId)))
  // The newest lists (`lists` is behind them only while the pointer holds the rows still).
  const newest = useRef(lists)
  const holding = useRef(false)
  const show = useCallback((next: Lists) => {
    newest.current = next
    remembered = next
    setLists((was) => (holding.current && was.workspaceId === next.workspaceId && (was.inbox?.length || was.recent?.length || was.sources?.length) ? was : next))
  }, [])
  const hold = useCallback((on: boolean) => {
    holding.current = on
    if (!on) setLists(newest.current)
  }, [])
  const [seen, setSeen] = useState<SeenMap | null>(null)
  const inFlight = useRef(false)
  // A read asked for while one runs: it runs once that one is answered.
  const again = useRef(false)

  // A coding chat started or was messaged here (code-chats-store.ts): its row moves up, read again.
  const codeTick = useSyncExternalStore(subscribeCodeChats, codeChatsVersion, codeChatsVersion)

  const read = useCallback(async (): Promise<void> => {
    if (inFlight.current) {
      again.current = true
      return
    }
    inFlight.current = true
    const forWorkspace = getClientWorkspaceId()
    // Nothing whole to show yet: each list shows as it comes. A list on screen is replaced once, below.
    const before = newest.current.workspaceId === forWorkspace ? newest.current : nothingOf(forWorkspace)
    const early = <T,>(key: 'inbox' | 'recent' | 'sources', answer: T): T => {
      if (!before.settled && answer && getClientWorkspaceId() === forWorkspace) {
        const was = newest.current.workspaceId === forWorkspace ? newest.current : before
        show({ ...was, [key]: answer, readAt: was.readAt ?? new Date() })
      }
      return answer
    }
    try {
      const [inbox, recent, sources] = await Promise.all([
        readFeedEntries(paletteInboxUrl(new Date(), RECENTS_INBOX_LIMIT)).then((r) => early('inbox', r)),
        readFeedEntries(paletteRecentUrl(RECENTS_MINE_LIMIT)).then((r) => early('recent', r)),
        readRecentSources().then((r) => early('sources', r)),
      ])
      // The window moved to another workspace meanwhile (or learned its own,
      // on a first load): this answer is not its. Read again for the one it
      // is in now, rather than wait for a focus or a card to close.
      if (getClientWorkspaceId() !== forWorkspace) {
        again.current = true
        return
      }
      // A failed read keeps what was there (this workspace's).
      if (!inbox && !recent && !sources) show({ ...before, failed: true, settled: true })
      else
        show({
          workspaceId: forWorkspace,
          inbox: inbox ?? before.inbox,
          recent: recent ?? before.recent,
          sources: sources ?? before.sources,
          readAt: new Date(),
          failed: !inbox || !recent || !sources,
          settled: true,
        })
    } finally {
      inFlight.current = false
      if (again.current) {
        again.current = false
        void read()
      }
    }
  }, [show])

  // Before the panel is first shown: one read, a moment after the start.
  useEffect(() => {
    if (!preload || active) return
    if (newest.current.settled && newest.current.workspaceId === workspaceId) return
    const timer = setTimeout(() => {
      setSeen((was) => was ?? readSeen())
      void read()
    }, RECENTS_PRELOAD_MS)
    return () => clearTimeout(timer)
  }, [preload, active, workspaceId, read])

  useEffect(() => {
    if (!active) {
      // Off screen the pointer is on none of its rows (it may leave with no event).
      hold(false)
      return
    }
    // What was opened here, read once the panel first shows.
    setSeen((was) => was ?? readSeen())
    void read()
    const onFocus = () => void read()
    window.addEventListener('focus', onFocus)
    return () => window.removeEventListener('focus', onFocus)
  }, [active, workspaceId, read, hold, codeTick])

  // The card in front closing (put back, or another opened in its place):
  // read again, so what it touched moves up. Not when one opens over none.
  const lastFront = useRef(frontId)
  useEffect(() => {
    const was = lastFront.current
    lastFront.current = frontId
    if (active && was !== null && was !== frontId) void read()
  }, [active, frontId, read])

  const ofWorkspace = lists.workspaceId === workspaceId
  const inbox = ofWorkspace ? lists.inbox : null
  const recent = ofWorkspace ? lists.recent : null
  const sources = ofWorkspace ? lists.sources : null
  const items = useMemo(() => mergeRecents({ inbox, recent, sources, seen: seen ?? {}, ...(codeReview ? { codeReview } : {}) }), [inbox, recent, sources, seen, codeReview])

  const retry = useCallback(() => {
    show({ ...newest.current, failed: false, settled: newest.current.readAt !== null })
    void read()
  }, [read, show])

  const markOpened = useCallback((item: RecentItem) => {
    if (!item.inboxAt) return
    const inboxAt = item.inboxAt
    setSeen((was) => {
      const next = markSeen(was ?? readSeen(), item.key, inboxAt)
      if (next !== was) writeSeen(next)
      return next
    })
  }, [])

  const loading = !ofWorkspace || !lists.settled
  // A first list with nothing in it says nothing yet: the others are on their way.
  const readAt = ofWorkspace && (lists.settled || items.length > 0) ? lists.readAt : null
  return { items, readAt, loading, failed: ofWorkspace && lists.failed, hold, retry, markOpened }
}
