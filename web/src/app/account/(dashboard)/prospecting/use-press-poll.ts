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

  const refresh = useCallback(
    async (newest = true) => {
      const { pressId } = current.current
      const next = await fetchPress(!newest && pressId ? { id: pressId } : { listId })
      if (current.current.listId !== listId) return null
      current.current.pressId = next.press?.id ?? null
      setPayload(next)
      if (tookItsListAlong(next.press)) callbacks.current.onGone()
      return next
    },
    [listId],
  )

  useEffect(() => {
    let cancelled = false
    setPayload(NOTHING)
    setLoaded(false)
    refresh()
      .catch(() => null)
      .finally(() => !cancelled && setLoaded(true))
    return () => {
      cancelled = true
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
  const open = useCallback(
    async (pressId: string) => {
      current.current.pressId = pressId
      await refresh(false)
    },
    [refresh],
  )

  return { ...payload, live, loaded, refresh, open }
}
