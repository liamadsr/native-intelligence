'use client'

/**
 * The live agent's panel back on screen, after the person hid it for this
 * call (lib/live-agent/hud-hidden.ts). It stands with the recording's
 * controls in the main app, which take over from the panel's meanwhile.
 * Nothing while the panel isn't hidden.
 */
import { PictureInPicture2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { PromptInputAction } from '@/components/ui/prompt-input'
import { cn } from '@/lib/utils'
import { showLiveHud, useLiveHudHidden } from '@/lib/live-agent/hud-hidden'

export const SHOW_LIVE_AGENT_LABEL = 'Show live agent'

export function ShowLiveAgentButton({ captureId, labelled = false, className }: { captureId: string | null; labelled?: boolean; className?: string }) {
  const hidden = useLiveHudHidden(captureId)
  if (!hidden || !captureId) return null
  const button = (
    <Button
      variant="ghost"
      size={labelled ? 'sm' : 'icon'}
      aria-label={SHOW_LIVE_AGENT_LABEL}
      data-show-live-agent=""
      className={cn(
        'shrink-0 rounded-full text-muted-foreground hover:text-foreground',
        labelled ? 'h-7 gap-1.5 px-2.5 text-[12px] font-normal' : 'h-8 w-8',
        className,
      )}
      onClick={() => showLiveHud(captureId)}
    >
      <PictureInPicture2 className="h-3.5 w-3.5" />
      {labelled && <span>{SHOW_LIVE_AGENT_LABEL}</span>}
    </Button>
  )
  return labelled ? button : <PromptInputAction tooltip={SHOW_LIVE_AGENT_LABEL}>{button}</PromptInputAction>
}
