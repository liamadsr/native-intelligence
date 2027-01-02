'use client'

/** Reading and changing the website a business keeps. Entries and changes arrive by themselves, so the page asks again while it is in front. */
import { useCallback, useEffect, useRef, useState } from 'react'
import { toast } from '@/lib/toast'
import type { KeepAction, KeepView } from '@/lib/website-forms/types'

const READ_MS = 5_000
const URL = '/api/account/website/keep'
export type KeepDone = { form: string | null; link: string | null }

export async function call<T>(url: string, init?: RequestInit): Promise<{ ok: true; data: T } | { ok: false; error: string | null; status: number }> {
  const res = await fetch(url, init).catch(() => null)
  const data = (await res?.json().catch(() => null)) as (T & { error?: string }) | null
  return res?.ok && data ? { ok: true, data } : { ok: false, error: data?.error ?? null, status: res?.status ?? 0 }
}
export const postJson = (body: unknown): RequestInit => ({ method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })

export function useKeep(inFront: boolean) {
  const [view, setView] = useState<KeepView | null>(null)
  const [failed, setFailed] = useState(false)
  const [busy, setBusy] = useState<string | null>(null)
  const seq = useRef(0)
  // The same answer keeps the same object: the page stays still.
  const put = useCallback((next: KeepView) => {
    setFailed(false)
    setView((now) => (JSON.stringify(now) === JSON.stringify(next) ? now : next))
  }, [])
  const reload = useCallback(async () => {
    const n = ++seq.current
    const got = await call<KeepView>(URL)
    if (n !== seq.current) return
    if (got.ok) put(got.data)
    else setFailed(true)
  }, [put])
  useEffect(() => void reload(), [reload])
  useEffect(() => {
    if (!inFront) return
    const read = () => document.visibilityState === 'visible' && void reload()
    const timer = setInterval(read, READ_MS)
    document.addEventListener('visibilitychange', read)
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', read)
    }
  }, [inFront, reload])

  /** What it did, or null: what went wrong is said in a toast. */
  const act = useCallback(
    async (action: KeepAction): Promise<KeepDone | null> => {
      setBusy(action.do)
      seq.current++
      try {
        const got = await call<{ view: KeepView } & KeepDone>(URL, postJson(action))
        seq.current++
        if (got.ok) {
          put(got.data.view)
          return { form: got.data.form, link: got.data.link }
        }
        toast.error(got.error ?? 'That didn’t work. Try again.')
        void reload()
        return null
      } finally {
        setBusy(null)
      }
    },
    [put, reload],
  )
  /** Their yes or no to a change: the same card the chat shows, answered here. */
  const answer = useCallback(
    async (card: string, yes: boolean) => {
      setBusy('answer')
      try {
        const got = await call<{ message?: string }>('/api/account/attention-items', { ...postJson({ id: card, action: yes ? 'accept' : 'dismiss' }), method: 'PATCH' })
        if (!got.ok) toast.error(got.error ?? 'That didn’t go through. Try again.')
        else if (got.data.message) toast.success(got.data.message)
        await reload()
      } finally {
        setBusy(null)
      }
    },
    [reload],
  )
  return { view, failed, busy, act, answer, reload }
}
export type Act = ReturnType<typeof useKeep>['act']
