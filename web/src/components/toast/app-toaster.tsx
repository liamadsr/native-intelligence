'use client'

/**
 * Where the pop-up messages (lib/toast.tsx) show: top center, newest on top,
 * three at most, each one whole. Sonner stacks them; how they look and move is
 * `.ni-toaster` in styles/tailwind.css.
 */
import type { CSSProperties } from 'react'
import { Toaster, type ToasterProps } from 'sonner'
import { VISIBLE_TOASTS } from './toast-card'

const GAP_PX = 8
const STYLE = { '--width': '440px', zIndex: 2147483647 } as CSSProperties
/** Under the app's top bar (dashboard-shell.tsx keeps its height on <html>). */
const UNDER_TOP_BAR: Pick<ToasterProps, 'offset' | 'mobileOffset'> = {
  offset: { top: 'calc(var(--top-bar-h, 48px) + 12px)' },
  mobileOffset: { top: 'calc(var(--top-bar-h, 48px) + 8px)', left: 12, right: 12 },
}
/** A window of its own, with no top bar. */
const AT_THE_TOP: Pick<ToasterProps, 'offset' | 'mobileOffset'> = {
  offset: { top: 12 },
  mobileOffset: { top: 12, left: 12, right: 12 },
}

export function AppToaster({ topBar = true }: { topBar?: boolean }) {
  return (
    <Toaster
      className="ni-toaster"
      position="top-center"
      expand
      gap={GAP_PX}
      visibleToasts={VISIBLE_TOASTS}
      style={STYLE}
      {...(topBar ? UNDER_TOP_BAR : AT_THE_TOP)}
    />
  )
}
