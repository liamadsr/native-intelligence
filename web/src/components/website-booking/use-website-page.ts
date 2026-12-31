'use client'

import * as React from 'react'
import type { WebsitePageView } from '@/lib/website-booking/types'
import { ask } from './api'

export interface WebsiteStore {
  view: WebsitePageView | null
  failed: boolean
  reload: () => Promise<WebsitePageView | null>
  /** The server's newest answer, from a change. */
  setView: (view: WebsitePageView) => void
}

/** What the "Your website" section and page show. Read when it opens, and after a change. */
export function useWebsitePage(): WebsiteStore {
  const [view, show] = React.useState<WebsitePageView | null>(null)
  const [failed, setFailed] = React.useState(false)
  const read = React.useRef(0)
  const setView = React.useCallback((next: WebsitePageView) => {
    // A read still on its way is older than this.
    read.current++
    setFailed(false)
    show(next)
  }, [])
  const reload = React.useCallback(async () => {
    const mine = ++read.current
    const out = await ask<WebsitePageView>('website-booking')
    if (mine !== read.current) return null
    if (!out.ok || typeof out.data.can_edit !== 'boolean') {
      setFailed(true)
      return null
    }
    setFailed(false)
    show(out.data)
    return out.data
  }, [])
  React.useEffect(() => {
    void reload()
    const reads = read
    return () => void reads.current++
  }, [reload])
  return { view, failed, reload, setView }
}
