'use client'

/**
 * Reading and changing the business's website. The agent changes it too, from
 * the chat or by text, so the page asks again: often while it is being made,
 * now and then while it is in front, never in the background.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import type { SiteAction, SiteView } from '@/lib/sites/view-types'
import { toast } from '@/lib/toast'

const MAKING_MS = 2_500
const IDLE_MS = 5_000
const URL = '/api/account/my-website'

export function useMyWebsite(inFront: boolean) {
  const [view, setView] = useState<SiteView | null>(null)
  const [failed, setFailed] = useState(false)
  const [busy, setBusy] = useState<SiteAction['action'] | null>(null)
  const seq = useRef(0)
  const put = useCallback((next: SiteView) => {
    setFailed(false)
    // The same answer keeps the same object: the page and its preview stay still.
    setView((now) => (JSON.stringify(now) === JSON.stringify(next) ? now : next))
  }, [])
  const reload = useCallback(async () => {
    const n = ++seq.current
    const res = await fetch(URL).catch(() => null)
    const json = res?.ok ? ((await res.json().catch(() => null)) as SiteView | null) : null
    if (n !== seq.current) return
    if (json) put(json)
    else setFailed(true)
  }, [put])
  useEffect(() => void reload(), [reload])

  const making = !!view?.site?.making || view?.old?.state === 'reading'
  useEffect(() => {
    if (!inFront) return
    const read = () => document.visibilityState === 'visible' && void reload()
    const timer = setInterval(read, making ? MAKING_MS : IDLE_MS)
    document.addEventListener('visibilitychange', read)
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', read)
    }
  }, [inFront, making, reload])

  /** True when it was done. What went wrong is said in a toast. */
  const act = useCallback(
    async (action: SiteAction): Promise<boolean> => {
      setBusy(action.action)
      seq.current++
      try {
        const res = await fetch(URL, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(action) }).catch(() => null)
        const json = (await res?.json().catch(() => null)) as (SiteView & { error?: string }) | null
        seq.current++
        if (res?.ok && json) {
          put(json)
          return true
        }
        toast.error(json?.error ?? 'That didn’t work. Nothing changed online. Try again.')
        void reload()
        return false
      } finally {
        setBusy(null)
      }
    },
    [put, reload],
  )
  /** An export or a PDF of the old website, read instead of its address. */
  const sendFiles = useCallback(
    async (files: File[]) => {
      const body = new FormData()
      for (const f of files) body.append('file', f)
      const res = await fetch(`${URL}/old`, { method: 'POST', body }).catch(() => null)
      const json = (await res?.json().catch(() => null)) as (SiteView & { error?: string }) | null
      seq.current++
      if (res?.ok && json) put(json)
      else toast.error(json?.error ?? 'The files didn’t arrive. Try again.')
    },
    [put],
  )
  /** What a purchase answered, before the next read. */
  const putBuy = useCallback((buy: SiteView['buy']) => {
    seq.current++
    setView((now) => now && { ...now, buy })
    void reload()
  }, [reload])
  return { view, putBuy, failed, busy, act, reload, sendFiles }
}
