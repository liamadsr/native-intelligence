'use client'

/**
 * The HUD header's last button: the panel out of sight, the call still
 * recording (lib/live-agent/hud-hidden.ts). "Show live agent" in the main app
 * brings it back. A minus, as a window's minimize: never Stop's square, nor
 * the screen-share eye. It acts on the mouse press, as the header's others do.
 */
import { Minus } from 'lucide-react'
import { cn } from '@/lib/utils'
import { BOT_GLASS_MUTED } from '@/components/agent-ui/glass'
import { usePressAction } from './use-press-action'

export const HIDE_PANEL_LABEL = 'Hide panel. The call keeps recording.'

export function HudHideButton({ captureId, onHide }: { captureId: string; onHide: (captureId: string) => void }) {
  const press = usePressAction(() => onHide(captureId))
  return (
    <button
      type="button"
      {...press}
      aria-label={HIDE_PANEL_LABEL}
      title={HIDE_PANEL_LABEL}
      data-hud-hide=""
      // Opaque: the meeting's time fills the header behind it (hud-schedule-bar.tsx), never through it.
      className={cn(
        'flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-zinc-100 transition-colors hover:bg-zinc-200 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60 dark:bg-zinc-700 dark:hover:bg-zinc-600',
        BOT_GLASS_MUTED,
      )}
    >
      <Minus aria-hidden className="h-3.5 w-3.5" />
    </button>
  )
}
