'use client'

/**
 * The window's Back and Forward, mounted once in the dashboard shell: it
 * starts the trail (lib/navigation/app-trail.ts), tells it whatever may have
 * moved the main area, and hands it the keys and, in the Mac app, a mouse's
 * side buttons. A browser moves its own history for those buttons, and the
 * trail follows it (popstate).
 *
 * Flat cost: a few passive listeners and module subscriptions; it draws
 * nothing.
 */
import { useEffect, useLayoutEffect, useRef } from 'react'
import { usePathname } from 'next/navigation'
import { frontCard, subscribeFrontCard } from '@/components/chat-cards/front-card'
import { takeOtherHistoryKeys } from '@/components/chat-cards/history-keys'
import { isHistoryKey } from '@/components/chat-cards/card-history'
import { appTrail } from '@/lib/navigation/app-trail'
import { desktopOS } from '@/lib/platform'
import { tauriBridge } from '@/lib/tauri-bridge'
import { useSwitchWorkspace } from '../../workspace-switcher'
import { useWorkspaceTransition } from '../../workspace-transition'
import { deepLinkCodingChat } from '../chat/coding-chat-link'
import { subscribeCurrentChat } from '../chat/current-chat-store'
import { deepLinkCard, useMainChat } from '../main-chat/main-chat-context'
import { isTabStateWipeActive } from '../main-chat/state-wipe'
import { subscribeSelectedPlace } from '../rail/selected-place'
import { useSettingsOverlay } from '../settings-overlay'
import { createTrailWorld, mainScrollOf } from './app-trail-world'

/** The browser's own history is the app's only in a window of its own: never in a frame, nor in the public demo. */
export function ownsBrowserHistory(): boolean {
  return window.self === window.top && !/^\/demo(\/|$)/.test(window.location.pathname)
}

/** The address opens something itself: it wins over the step a refresh would come back to. */
function addressNamesAPlace(): boolean {
  try {
    const params = new URLSearchParams(window.location.search)
    return !!deepLinkCodingChat(params) || !!deepLinkCard(params) || params.has('meeting')
  } catch {
    return false
  }
}

export function AppTrailMount() {
  const { isOpen, subPath, openSettings, closeSettings } = useSettingsOverlay()
  const switchWorkspace = useSwitchWorkspace()
  const { isTransitioning } = useWorkspaceTransition()
  const { chatWorkspaceId } = useMainChat()
  const pathname = usePathname()
  const now = useRef({ isOpen, subPath, openSettings, closeSettings, switchWorkspace, isTransitioning, workspaceId: chatWorkspaceId })

  // Before the start below, and before any microtask reads it.
  useLayoutEffect(() => {
    now.current = { isOpen, subPath, openSettings, closeSettings, switchWorkspace, isTransitioning, workspaceId: chatWorkspaceId }
    appTrail.note()
  })

  // A layout effect: the address is read before the chat's provider takes its link off it.
  useLayoutEffect(() => {
    const world = createTrailWorld({
      workspaceId: () => now.current.workspaceId,
      settings: () => now.current,
      openSettings: (path) => now.current.openSettings(path),
      closeSettings: () => now.current.closeSettings(),
      switchWorkspace: (id) => now.current.switchWorkspace(id),
      switching: () => now.current.isTransitioning,
    })
    let offHistory: (() => void) | undefined
    const followFront = () => {
      offHistory?.()
      offHistory = frontCard()?.history?.subscribe(appTrail.note)
      appTrail.note()
    }
    const offs = [subscribeFrontCard(followFront), subscribeCurrentChat(appTrail.note), subscribeSelectedPlace(appTrail.noteRail)]
    offHistory = frontCard()?.history?.subscribe(appTrail.note)
    appTrail.start(world, { browser: ownsBrowserHistory(), linked: addressNamesAPlace(), canStore: () => !isTabStateWipeActive() })
    return () => {
      appTrail.stop()
      offHistory?.()
      for (const off of offs) off()
    }
  }, [])

  // Next writes the browser's entry on a route change: the trail marks it again.
  useEffect(() => appTrail.note(), [pathname])

  useEffect(() => {
    // Presses: several moves of one press are one step. Side buttons are Back and Forward themselves.
    const onDown = (e: PointerEvent) => {
      if (e.button < 3) appTrail.notePress()
    }
    const onUp = (e: PointerEvent) => {
      if (e.button < 3) appTrail.notePress(true)
    }
    // A modifier alone, or Back and Forward themselves, ask for nothing else.
    const onKey = (e: KeyboardEvent) => {
      if (!['Meta', 'Control', 'Alt', 'Shift'].includes(e.key) && isHistoryKey(e) === null) appTrail.notePress(e.repeat)
    }
    const onScroll = (e: Event) => {
      const scroll = mainScrollOf(e.target)
      if (scroll) appTrail.noteScroll(scroll)
    }
    const onHide = () => appTrail.save()
    window.addEventListener('pointerdown', onDown, true)
    window.addEventListener('pointerup', onUp, true)
    window.addEventListener('keydown', onKey, true)
    window.addEventListener('scroll', onScroll, { capture: true, passive: true })
    window.addEventListener('pagehide', onHide)
    // Always taken, even with nowhere to go: a browser's own ⌘[ would leave the app.
    const offKeys = takeOtherHistoryKeys((e) => {
      const delta = isHistoryKey(e)
      if (delta === null) return
      e.preventDefault()
      appTrail.go(delta)
    })
    // The Mac app's web view would walk its own history for a side button; the trail does, one step a press.
    const mac = desktopOS() === 'macos'
    const onMouseUp = (e: MouseEvent) => {
      if (e.button !== 3 && e.button !== 4) return
      e.preventDefault()
      appTrail.go(e.button === 3 ? -1 : 1)
    }
    let offSwipe: (() => void) | undefined
    let gone = false
    if (mac) {
      window.addEventListener('mouseup', onMouseUp, true)
      // Those the mouse's own software sends as swipes, which no web page hears: the shell does.
      tauriBridge
        .onHistoryNav((direction) => void appTrail.go(direction === 'back' ? -1 : 1))
        .then((off) => {
          if (gone) off()
          else offSwipe = off
        })
        .catch(() => {
          // No event bridge: the other ways still work.
        })
    }
    return () => {
      gone = true
      offSwipe?.()
      window.removeEventListener('pointerdown', onDown, true)
      window.removeEventListener('pointerup', onUp, true)
      window.removeEventListener('keydown', onKey, true)
      window.removeEventListener('scroll', onScroll, true)
      window.removeEventListener('pagehide', onHide)
      window.removeEventListener('mouseup', onMouseUp, true)
      offKeys()
    }
  }, [])

  return null
}
