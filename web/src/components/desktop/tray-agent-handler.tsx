'use client'

import { useEffect, useRef } from 'react'
import { fetchSessionPage } from '@/components/local-agent/session-api'
import { useOpenWorkItem } from '@/hooks/use-open-teammate'
import { emitSoftNavigate } from '@/lib/navigation-events'
import { isDesktopApp } from '@/lib/platform'
import { getThisWebviewLabel, tauriBridge } from '@/lib/tauri-bridge'
import { listenScoped } from '@/lib/tauri-unlisten'

const JOB_ID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i

/**
 * A click on an agent's row in the menu bar ("Claude Code is working in …",
 * desktop/src-tauri/src/tray.rs): its job opens where any work item opens.
 * The Mac's job id is the job's session, and one read names its current
 * turn's row. A job with none (a background job) leaves the window as it is,
 * which the Mac has brought to the front.
 *
 * Rust tells every window; only the main one acts, as for the tray's other
 * clicks (tray-start-capture-handler.tsx).
 */
export function TrayAgentHandler() {
  const open = useOpenWorkItem()
  const openRef = useRef(open)
  openRef.current = open

  useEffect(() => {
    if (!isDesktopApp()) return
    let active = true
    // The newest click wins over an earlier one still being read.
    let latest = 0
    const label = getThisWebviewLabel().catch(() => null)
    const stop = listenScoped((gate) =>
      tauriBridge.onTrayAgentClicked(
        gate((event) => {
          const jobId = event?.jobId
          if (typeof jobId !== 'string' || !JOB_ID.test(jobId)) return
          const click = ++latest
          void (async () => {
            const window = await label
            if (window !== null && window !== 'main') return
            const read = await fetchSessionPage(jobId, Number.MAX_SAFE_INTEGER)
            if (!active || click !== latest || !read.ok || !read.value.session.trackedJobId) return
            // Settings over the chat would hide it.
            emitSoftNavigate({ path: '/account' })
            openRef.current(read.value.session.trackedJobId, [])
          })()
        }),
      ),
    )
    return () => {
      active = false
      stop()
    }
  }, [])

  return null
}
