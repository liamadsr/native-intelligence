'use client'

/**
 * The floating layout: a recording's controls on a slim row above the main
 * chat's composer, while the person has the live agent's panel hidden
 * (lib/live-agent/hud-hidden.ts) and a page is in front: on Home the top bar
 * has the controls (top-bar/top-bar.tsx), and a page covers those, but never
 * the composer. The wide layout has them all in the composer's own capture
 * button (composer-recording-pill.tsx), and no row.
 *
 * Raised over the dock's fade, which would wash its words out.
 *
 * From `md` up: a phone's composer has the controls inside it.
 */
import { useSyncExternalStore } from 'react'
import { Pause, Play, Square } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { BOT_GLASS_PILL } from '@/components/agent-ui/glass'
import { useAppLayout } from '@/components/use-app-layout'
import { frontCard, subscribeFrontCard } from '@/components/chat-cards/front-card'
import { openActiveCapture, recordingDotClass, recordingStatusLabel } from '@/components/capture/recording-status'
import { ShowLiveAgentButton } from '@/components/live-hud/show-live-agent-button'
import { useRecordingElapsed } from '@/hooks/recording-context'
import { formatTime } from '@/hooks/use-recording'
import { useLiveHudHidden } from '@/lib/live-agent/hud-hidden'
import type { ComposerRecording } from './composer-capture-button'

const noFrontCard = () => null

/** Its own leaf: the row never renders for a tick. */
function Elapsed({ paused }: { paused: boolean }) {
  const elapsed = useRecordingElapsed()
  return <span className={cn('tabular-nums', paused ? 'opacity-50' : 'opacity-70')}>{formatTime(elapsed)}</span>
}

export function ComposerRecordingRow({ recording: rec }: { recording: ComposerRecording }) {
  const captureId = rec.isRecording ? (rec.captureId ?? null) : null
  const floating = useAppLayout() === 'floating'
  const pageInFront = useSyncExternalStore(subscribeFrontCard, frontCard, noFrontCard) !== null
  const hidden = useLiveHudHidden(captureId)
  if (!captureId || !floating || !hidden || !pageInFront) return null
  const { isPaused, isAgentFinalizing, transcriptionStatus, pauseRecording, resumeRecording, stopRecording } = rec
  const label = recordingStatusLabel(transcriptionStatus)
  return (
    <div role="group" aria-label="Recording" data-composer-recording-row="" className="@container/recrow relative z-[1] hidden pb-1.5 md:block">
      {/* The sky is behind it: glass, as the message box. */}
      <div className={cn('flex h-9 items-center gap-0.5 px-1 text-[12px]', BOT_GLASS_PILL)}>
        <Button
          variant="ghost"
          size="sm"
          className="h-7 min-w-0 shrink gap-1.5 rounded-full px-2 text-[12px] font-normal"
          aria-label={`${label}: return to active capture`}
          title="Return to active capture"
          onClick={() => openActiveCapture(captureId)}
        >
          <span aria-hidden className={cn('size-2 shrink-0 rounded-full', recordingDotClass(transcriptionStatus))} />
          <span className="truncate @max-[330px]/recrow:hidden">{isPaused ? 'Paused' : label}</span>
          <Elapsed paused={isPaused} />
        </Button>
        <Button
          variant="ghost"
          size="icon"
          className="size-7 shrink-0 rounded-full text-muted-foreground hover:text-foreground"
          aria-label={isPaused ? 'Resume recording' : 'Pause recording'}
          title={isPaused ? 'Resume recording' : 'Pause recording'}
          disabled={isAgentFinalizing}
          onClick={isPaused ? resumeRecording : pauseRecording}
        >
          {isPaused ? <Play className="size-3" /> : <Pause className="size-3" />}
        </Button>
        <Button
          variant="ghost"
          size="icon"
          className="size-7 shrink-0 rounded-full text-red-500 hover:text-red-600"
          aria-label="Stop recording"
          title="Stop recording"
          data-onboarding-target="stop-recording"
          disabled={isAgentFinalizing}
          onClick={() => stopRecording()}
        >
          <Square className="size-3 fill-current" />
        </Button>
        <span className="min-w-0 flex-1" />
        <ShowLiveAgentButton captureId={captureId} labelled />
      </div>
    </div>
  )
}
