'use client'

/** The chat's setup, read and saved (src/app/api/account/website/chat). Every save answers with the setup as it now is. */
import { useCallback, useEffect, useRef, useState } from 'react'
import { call, postJson } from '@/components/keep-website/use-keep'
import type { SetupAction, SetupView } from '@/lib/site-chat/setup'
import { toast } from '@/lib/toast'

const URL = '/api/account/website/chat'
const READ_MS = 10_000
export type SetupAct = (action: SetupAction) => Promise<SetupView | null>

export function useSetup(inFront: boolean): { setup: SetupView | null; failed: boolean; busy: string | null; act: SetupAct; reload: () => Promise<void> } {
  const [setup, setSetup] = useState<SetupView | null>(null)
  const [failed, setFailed] = useState(false)
  const [busy, setBusy] = useState<string | null>(null)
  const seq = useRef(0)
  const put = useCallback((next: SetupView) => {
    setFailed(false)
    // A new pass comes with every read: it alone is no change.
    const plain = (v: SetupView | null) => JSON.stringify(v && { ...v, site: v.site && { ...v.site, trial: '' } })
    setSetup((now) => {
      if (!now || plain(now) !== plain(next)) return next
      if (now.site && next.site) now.site.trial = next.site.trial
      return now
    })
  }, [])
  const reload = useCallback(async () => {
    const n = ++seq.current
    const got = await call<SetupView>(URL)
    if (n !== seq.current) return
    if (got.ok) put(got.data)
    else setFailed(true)
  }, [put])
  useEffect(() => void reload(), [reload])
  useEffect(() => {
    if (!inFront || setup?.on === false) return
    const t = setInterval(() => void (document.visibilityState === 'visible' && reload()), READ_MS)
    return () => clearInterval(t)
  }, [inFront, reload, setup?.on])
  const act = useCallback<SetupAct>(
    async (action) => {
      setBusy(action.do)
      seq.current++
      try {
        const got = await call<SetupView>(URL, postJson(action))
        seq.current++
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
    [put, reload],
  )
  return { setup, failed, busy, act, reload }
}
