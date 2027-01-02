'use client'

/** The website's visitors, read and changed (src/app/api/account/website/visits). People come and go by themselves, so what is in front is asked for again. */
import { useCallback, useEffect, useRef, useState } from 'react'
import { call, postJson } from '@/components/keep-website/use-keep'
import type { VisitsAction } from '@/lib/site-visits/act'
import type { Range, VisitorsView } from '@/lib/site-visits/types'
import { toast } from '@/lib/toast'

export const VISITS_URL = '/api/account/website/visits'
/** Somebody who has just come shows within five seconds. */
const READ_MS = 4_000

/** One address, read now and again while it is in front. An answer to an earlier question is never shown. `missing`: there is no such thing, so it isn't asked for again. */
export function useRead<T>(url: string | null, inFront: boolean): { data: T | null; failed: boolean; missing: boolean; reload: () => Promise<void>; put: (v: T) => void } {
  const [got, setGot] = useState<{ url: string; data: T | null; failed: boolean; missing?: boolean } | null>(null)
  const seq = useRef(0)
  const put = useCallback(
    (data: T) => {
      if (!url) return
      seq.current++
      setGot((now) => (now?.url === url && !now.failed && JSON.stringify(now.data) === JSON.stringify(data) ? now : { url, data, failed: false }))
    },
    [url],
  )
  const reload = useCallback(async () => {
    if (!url) return
    const n = ++seq.current
    const res = await call<T>(url)
    if (n !== seq.current) return
    if (res.ok) put(res.data)
    else if (res.status === 404) setGot({ url, data: null, failed: true, missing: true })
    else setGot((now) => (now?.url === url && now.data ? now : { url, data: null, failed: true }))
  }, [url, put])
  useEffect(() => void reload(), [reload])
  const mine = got?.url === url ? got : null
  const missing = !!mine?.missing
  const wasInFront = useRef(inFront)
  useEffect(() => {
    const back = inFront && !wasInFront.current
    wasInFront.current = inFront
    if (!inFront || !url || missing) return
    const read = () => document.visibilityState === 'visible' && void reload()
    // What was read before it went out of sight is old by now.
    if (back) read()
    const timer = setInterval(read, READ_MS)
    document.addEventListener('visibilitychange', read)
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', read)
    }
  }, [inFront, missing, reload, url])
  return { data: mine?.data ?? null, failed: !!mine?.failed, missing, reload, put }
}

export type VisitsAct = (action: VisitsAction) => Promise<VisitorsView | null>

/** `open`: the tab is looked at. Off it, one read says whether there is a tab at all. */
export function useVisitors(open: boolean, range: Range) {
  const { data: view, failed, reload, put } = useRead<VisitorsView>(`${VISITS_URL}?range=${range}`, open)
  const [busy, setBusy] = useState<string | null>(null)
  const act = useCallback<VisitsAct>(
    async (action) => {
      setBusy(action.do)
      try {
        const got = await call<VisitorsView>(VISITS_URL, postJson({ ...action, range }))
        if (got.ok) {
          put(got.data)
          return got.data
        }
        toast.error(got.error ?? 'That didn’t work. Try again.')
        void reload()
        return null
      } finally {
        setBusy(null)
      }
    },
    [put, range, reload],
  )
  // Another range is on its way: the page keeps its shape until it is here.
  const last = useRef<VisitorsView | null>(null)
  if (view) last.current = view
  return { view, known: view ?? last.current, failed, busy, act, reload }
}
