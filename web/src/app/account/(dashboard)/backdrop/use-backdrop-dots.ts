'use client'

/**
 * Whether the shell backdrop draws its twinkling dots (pixel-canvas.tsx): in
 * the floating layout, on every background but Glass, whose window is
 * see-through. A desktop too old for Glass shows the plain background, dots
 * included. The wide layout's background is plain, with none.
 *
 * The server can't know, so it (and hydration) says no: the dots never start
 * only to be torn down a frame later.
 */

import { useSyncExternalStore } from 'react'
import { isGlassBackground } from '@/lib/app-background'
import { GLASS_WINDOW_UNSUPPORTED_ATTR } from '@/lib/window-backdrop'
import { APP_LAYOUT_ATTR, getAppLayout } from '@/lib/app-layout'

function readDots(): boolean {
  if (getAppLayout() === 'wide') return false
  const root = document.documentElement
  return !isGlassBackground(root.getAttribute('data-app-bg')) || root.hasAttribute(GLASS_WINDOW_UNSUPPORTED_ATTR)
}

function subscribe(onChange: () => void): () => void {
  const mo = new MutationObserver(onChange)
  mo.observe(document.documentElement, { attributes: true, attributeFilter: ['data-app-bg', GLASS_WINDOW_UNSUPPORTED_ATTR, APP_LAYOUT_ATTR] })
  return () => mo.disconnect()
}

const notOnServer = () => false

export function useBackdropDots(): boolean {
  return useSyncExternalStore(subscribe, readDots, notOnServer)
}
