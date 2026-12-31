'use client'

/** The newest press of a list, asked for every three seconds while it runs. */
import { useCallback, useEffect, useRef, useState } from 'react'
import type { ProspectingPressRow } from '@/lib/prospecting/types'
import { fetchPress, type PressPayload } from './api'

export const PRESS_POLL_INTERVAL_MS = 3000

const NOTHING: PressPayload = { press: null, runs: [], next: null }

/** It was turned away before it found anything, and took its new list with it. */
export const tookItsListAlong = (press: ProspectingPressRow | null): boolean =>
  press !== null && press.list_id === null && press.status !== 'live'

export function usePressPoll({ listId, onTick, onGone }: { listId: string; onTick: () => void; onGone: () => void }) {
  const [payload, setPayload] = useState<PressPayload>(NOTHING)
  const [loaded, setLoaded] = useState(false)
  const callbacks = useRef({ onTick, onGone })
  callbacks.current = { onTick, onGone }

  const current = useRef<{ listId: string; pressId: string | null }>({ listId, pressId: null })
  if (current.current.listId !== listId) current.current = { listId, pressId: null }

  // Only the newest question counts: a slow answer never replaces what was opened since.
  const asked = useRef(0)
  const load = useCallback(
    async (which: Parameters<typeof fetchPress>[0]) => {
      const mine = ++asked.current
      const next = await fetchPress(which)
      if (current.current.listId !== listId || mine !== asked.current) return null
      current.current.pressId = next.press?.id ?? null
      setPayload(next)
      if (tookItsListAlong(next.press)) callbacks.current.onGone()
      return next
    },
    [listId],
  )
  const refresh = useCallback(
    (newest = true) => {
      const { pressId } = current.current
      return load(!newest && pressId ? { id: pressId } : { listId })
    },
    [listId, load],
  )

  // Asked until it answers: without one, nobody knows whether the list was searched.
  useEffect(() => {
    let cancelled = false
    let timer: ReturnType<typeof setTimeout>
    setPayload(NOTHING)
    setLoaded(false)
    const first = async () => {
      const answer = await refresh().catch(() => null)
      if (cancelled) return
      if (answer) setLoaded(true)
      else timer = setTimeout(first, PRESS_POLL_INTERVAL_MS)
    }
    void first()
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [refresh])

  const live = payload.press?.status === 'live'
  useEffect(() => {
    if (!live) return
    let cancelled = false
    let timer: ReturnType<typeof setTimeout>
    const tick = async () => {
      // By its own id: a press that takes its list along can't be asked for by list.
      const next = await refresh(false).catch(() => undefined)
      if (cancelled) return
      if (next && !tookItsListAlong(next.press)) callbacks.current.onTick()
      timer = setTimeout(tick, PRESS_POLL_INTERVAL_MS)
    }
    timer = setTimeout(tick, PRESS_POLL_INTERVAL_MS)
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [live, refresh])

  /** Shows an earlier press, from Past searches. */
  const open = useCallback(async (pressId: string) => void (await load({ id: pressId })), [load])

  return { ...payload, live, loaded, refresh, open }
}
