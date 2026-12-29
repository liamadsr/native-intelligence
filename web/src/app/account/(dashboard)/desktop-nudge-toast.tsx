'use client'

import { useEffect, useRef } from 'react'
import { toast } from '@/lib/toast'
import { Download } from 'lucide-react'
import { hasDownload } from '@/lib/app-download'
import { isDesktopApp } from '@/lib/platform'

/**
 * A dismissible "Get the Mac app" nudge, shown as news (lib/toast.tsx), as the
 * admin in-app messages are (see in-app-message-toaster.tsx).
 *
 * Reuses the exact isDesktopApp() guard the onboarding DesktopDownloadTile
 * uses, so it never shows inside the desktop app (capture is native there — a
 * download nudge is noise). Clicking the card starts the download; both the
 * click and the X persist the dismissal (localStorage). Leaving by itself does
 * not: it comes back on the next visit, until it is opened or closed.
 *
 * Fires a few seconds after mount so the arrival brief banner lands first —
 * two surfaces animating in on the same first frame reads as clutter.
 *
 * Renders nothing — it only drives the global <Toaster> mounted in the shell.
 */

const DISMISS_KEY = 'ni:desktop-nudge-dismissed'
const TOAST_ID = 'desktop-nudge'
const SHOW_DELAY_MS = 4000

export function DesktopNudgeToast() {
  const firedRef = useRef(false)

  useEffect(() => {
    // No nudge inside the desktop app, or when this deployment offers no download.
    if (firedRef.current || isDesktopApp() || !hasDownload()) return
    try {
      if (localStorage.getItem(DISMISS_KEY) === '1') return
    } catch {
      /* ignore storage errors */
    }

    const timer = setTimeout(() => {
      firedRef.current = true
      showDesktopNudgeToast()
    }, SHOW_DELAY_MS)
    // Cancel only the un-fired timer: once the toast is up it's global chrome
    // and should survive this component unmounting (e.g. a workspace switch).
    return () => clearTimeout(timer)
  }, [])

  return null
}

function persistDismiss() {
  try {
    localStorage.setItem(DISMISS_KEY, '1')
  } catch {
    /* ignore storage errors */
  }
}

function showDesktopNudgeToast() {
  toast.news({
    id: TOAST_ID,
    title: 'Get the Mac app',
    description: 'Native meeting capture from your menu bar — Native Intelligence detects calls and starts recording the moment they begin.',
    icon: Download,
    onOpen: () => {
      persistDismiss()
      window.location.assign('/api/download')
    },
    onClose: persistDismiss,
  })
}
