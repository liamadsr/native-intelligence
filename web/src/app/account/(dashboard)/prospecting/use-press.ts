'use client'

/**
 * One press of Find clients from the page. The key is made here, once per
 * press, and the button is off until the answer is back: a second press while
 * the first is on its way does nothing, and the same press sent twice is one
 * search on the server.
 */
import { useCallback, useRef, useState } from 'react'
import { NEEDS_SEAT_CODE } from '@/lib/billing/free-account'
import type { NotReadyReason } from '@/lib/prospecting/ready'
import { errorMessage, pressFind, ProspectingRequestError, type PressBody } from './api'

/** What the server said when it wouldn't start, as the notice that explains it. */
export const CANT_RUN_CODES: Record<string, NotReadyReason> = {
  [NEEDS_SEAT_CODE]: 'needs_plan',
  NOT_SET_UP: 'not_set_up',
  MONTH_LIMIT: 'month_limit',
}

export function usePress({
  onStarted,
  onRefused,
}: {
  /** A search runs on this list: the one just started, or one already running. */
  onStarted: (listId: string, name: string) => void
  onRefused?: (reason: NotReadyReason) => void
}): { pressing: boolean; error: string | null; press: (body: Omit<PressBody, 'key'>) => Promise<void> } {
  const [pressing, setPressing] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const busy = useRef(false)
  // Kept after a lost answer, so trying again asks about the same press.
  const attempt = useRef<{ key: string; body: string } | null>(null)

  const press = useCallback(
    async (body: Omit<PressBody, 'key'>) => {
      if (busy.current) return
      busy.current = true
      setPressing(true)
      setError(null)
      const said = JSON.stringify(body)
      if (attempt.current?.body !== said) attempt.current = { key: crypto.randomUUID(), body: said }
      try {
        const started = await pressFind({ ...body, key: attempt.current.key })
        attempt.current = null
        onStarted(started.list_id, started.list_name)
      } catch (err) {
        if (err instanceof ProspectingRequestError) {
          // The server answered: a new press is a new one.
          if (err.apiError.status < 500) attempt.current = null
          const { code, details } = err.apiError
          const running = details?.list_id
          if (code === 'RUN_ALREADY_LIVE' && typeof running === 'string') {
            onStarted(running, '')
            return
          }
          if (CANT_RUN_CODES[code]) {
            onRefused?.(CANT_RUN_CODES[code])
            return
          }
        }
        setError(errorMessage(err, 'The search didn’t start. Try again.'))
      } finally {
        busy.current = false
        setPressing(false)
      }
    },
    [onStarted, onRefused],
  )

  return { pressing, error, press }
}
