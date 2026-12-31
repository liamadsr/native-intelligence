'use client'

/**
 * What is being looked for on one list: its newest press, or a run started by
 * itself (Score again, Find people), whichever is newer. One banner, one Stop.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { ProspectListActivity } from '@/lib/prospecting/list-activity'
import type { ProspectingReady } from '@/lib/prospecting/ready'
import type { ProspectingRunRow } from '@/lib/prospecting/types'
import { cancelRun, fetchReady, stopPress, type RunPayload } from './api'
import type { PastSearch } from './run-history'
import { useActiveRuns } from './use-active-runs'
import { usePressPoll } from './use-press-poll'
import { useRunPoll } from './use-run-poll'

const DAY_MS = 24 * 60 * 60_000
const closedKey = (listId: string) => `ni:prospecting-closed:${listId}`

function readClosed(listId: string): string | null {
  try {
    return window.localStorage.getItem(closedKey(listId))
  } catch {
    return null
  }
}

export function useListSearch({ listId, onTick, onGone }: { listId: string; onTick: () => void; onGone: () => void }) {
  const pressPoll = usePressPoll({ listId, onTick, onGone })
  const runPoll = useRunPoll({ listId, onTick })
  // When the page opened: an older search that went well has nothing left to say.
  const [openedAt] = useState(() => Date.now())
  const [ready, setReady] = useState<ProspectingReady | null>(null)
  const [closed, setClosed] = useState<string | null>(null)
  /** One the person opened from Past searches: shown however old it is. */
  const [picked, setPicked] = useState<string | null>(null)
  const [stopping, setStopping] = useState(false)

  useEffect(() => {
    setClosed(readClosed(listId))
    setPicked(null)
  }, [listId])

  const { press, runs, next, refresh: refreshPress, open: openPress } = pressPoll
  const own = runPoll.run
  const ownIsShown = own !== null && (picked === own.id || (picked === null && !pressPoll.live && (own.is_live || !press || own.created_at > press.created_at)))
  const shown = ownIsShown ? ('run' as const) : press ? ('press' as const) : null
  const id = ownIsShown ? own.id : (press?.id ?? null)
  const live = pressPoll.live || runPoll.isLive

  // A search started somewhere else: the chat, another tab, a teammate.
  const elsewhere = useActiveRuns({ enabled: true }).byListId.get(listId) ?? null
  const { track, adopt } = runPoll
  const pressId = press?.id ?? null
  useEffect(() => {
    if (!elsewhere || picked) return
    if (!elsewhere.press_id) track(elsewhere)
    else if (elsewhere.press_id !== pressId) void refreshPress().catch(() => null)
  }, [elsewhere, picked, pressId, track, refreshPress])

  const loadReady = useCallback(() => {
    fetchReady()
      .then(setReady)
      .catch(() => null)
  }, [])
  // What the month has left changes when a search ends.
  const [ended, setEnded] = useState(0)
  const wasLive = useRef(false)
  useEffect(() => {
    if (wasLive.current && !live) {
      setEnded((n) => n + 1)
      setStopping(false)
    }
    wasLive.current = live
  }, [live])
  useEffect(loadReady, [loadReady, ended])

  const current: ProspectingRunRow | null = pressPoll.live ? (runs[runs.length - 1] ?? null) : own
  const activity = useMemo<ProspectListActivity>(
    () => ({
      runLive: live,
      profiling: live && current?.kind === 'account_card',
      findingPeople: live && current?.kind === 'people' ? { ids: new Set(current.target_entry_ids ?? []), since: current.started_at ?? current.created_at } : null,
    }),
    [live, current?.kind, current?.target_entry_ids, current?.started_at, current?.created_at],
  )

  const stop = useCallback(async () => {
    setStopping(true)
    try {
      if (pressPoll.live && press) {
        await stopPress(press.id)
        // It stopped; the next look says so when this one doesn't.
        await refreshPress(false).catch(() => null)
      } else if (own?.is_live) adopt(await cancelRun(own.id))
    } catch (err) {
      setStopping(false)
      throw err
    }
  }, [pressPoll.live, press, own, refreshPress, adopt])

  const close = useCallback(() => {
    if (!id) return
    setClosed(id)
    setPicked(null)
    try {
      window.localStorage.setItem(closedKey(listId), id)
    } catch {
      // Closed for this visit.
    }
  }, [id, listId])

  const openPast = useCallback(
    async (search: PastSearch) => {
      if (search.pressId) await openPress(search.pressId)
      else adopt(search.runs[0])
      setPicked(search.id)
    },
    [openPress, adopt],
  )

  /** A run this page started. */
  const follow = useCallback(
    (run: RunPayload) => {
      setPicked(null)
      if (!run.press_id) adopt(run)
      else void refreshPress().catch(() => null)
    },
    [adopt, refreshPress],
  )
  const { refresh: refreshRun } = runPoll
  /** Something is running that this page didn't start. */
  const refresh = useCallback(async () => {
    setPicked(null)
    await Promise.all([refreshPress().catch(() => null), refreshRun()])
  }, [refreshPress, refreshRun])

  // A good result is news for a day. One with something left to do stays.
  const endedAt = shown === 'run' ? (own?.finished_at ?? own?.created_at) : (press?.settled_at ?? press?.created_at)
  const good = shown === 'run' ? own?.status === 'completed' : press?.status === 'done' || press?.status === 'nothing_new'
  const visible = id !== null && (live || picked === id || (closed !== id && !(good && openedAt - Date.parse(endedAt ?? '') > DAY_MS)))

  return {
    press,
    runs,
    next,
    run: own,
    shown,
    visible,
    live,
    activity,
    /** Known to have never been searched. */
    never: pressPoll.loaded && !runPoll.loading && !press && !own,
    stopping,
    stop,
    close,
    openPast,
    follow,
    refresh,
    ready,
    loadReady,
    ended,
  }
}

export type ListSearch = ReturnType<typeof useListSearch>
