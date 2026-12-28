'use client'

/**
 * A recording in the wide layout: one quiet pill, a dot and the elapsed time,
 * first in the composer, before the "+" that started it (composer-plus-menu.tsx) (or at the top right
 * while the chat is hidden: chat-size-controls.tsx). It is the same whether
 * the live agent's panel shows or not, so it never changes shape in a call.
 *
 * Everything else is in its menu: pause / resume, stop, the live agent's panel
 * (lib/live-agent/hud-hidden.ts) and, when they are out of sight, the notes.
 * The dot is the only colour at rest: red, grey while paused, or the
 * transcription's trouble, whose words are in the menu and the tooltip.
 *
 * The time is its own leaf, so a tick renders nothing else, in tabular
 * figures, so it never moves what is beside it.
 */
import { useRef, useSyncExternalStore } from 'react'
import { FileText, Pause, PictureInPicture2, Play, Square } from 'lucide-react'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { cn } from '@/lib/utils'
import { useChatSize } from '@/components/use-app-layout'
import { frontCard, subscribeFrontCard } from '@/components/chat-cards/front-card'
import { openActiveCapture, recordingDotClass, recordingStatusLabel } from '@/components/capture/recording-status'
import { SHOW_LIVE_AGENT_LABEL } from '@/components/live-hud/show-live-agent-button'
import { useRecordingElapsed } from '@/hooks/recording-context'
import { formatTime } from '@/hooks/use-recording'
import { hudShowsRecordingControls, subscribeHudRecordingControls } from '@/lib/live-agent/hud-recording'
import { hideLiveHud, showLiveHud, useLiveHudHidden } from '@/lib/live-agent/hud-hidden'
import { getSidePanelState, subscribeSidePanels } from '../side-panels/side-panel-store'
import type { ComposerRecording } from './composer-capture-button'
import { MENU_GAP_PX, useMenuAboveField } from './use-menu-above-field'

const stop = (e: { stopPropagation: () => void }) => e.stopPropagation()
const pageInFront = () => frontCard() !== null
const notesInColumn = () => getSidePanelState().captureColumn
const no = () => false

function Elapsed() {
  return <>{formatTime(useRecordingElapsed())}</>
}

const ITEM = 'gap-2.5 py-2'
const ICON = 'text-muted-foreground'

export function ComposerRecordingPill({ recording: rec, corner = false }: { recording: ComposerRecording; corner?: boolean }) {
  const captureId = rec.captureId ?? null
  const { isPaused, isAgentFinalizing, transcriptionStatus, pauseRecording, resumeRecording, stopRecording } = rec
  const panelHidden = useLiveHudHidden(captureId)
  const panelUp = useSyncExternalStore(subscribeHudRecordingControls, () => hudShowsRecordingControls(captureId), no)
  const covered = useSyncExternalStore(subscribeFrontCard, pageInFront, no)
  const inColumn = useSyncExternalStore(subscribeSidePanels, notesInColumn, no)
  const chatFull = useChatSize() === 'full'
  const notesOnScreen = inColumn && !covered && !chatFull
  const { trigger, sideOffset, measure } = useMenuAboveField()
  /** The field, once Stop was picked: this pill goes, so the focus goes there. */
  const stoppedIn = useRef<HTMLTextAreaElement | null>(null)

  const status = recordingStatusLabel(transcriptionStatus)
  const trouble = status !== 'Recording'
  const state = isPaused ? 'Paused' : status
  const panelItem = !!captureId && (panelHidden || panelUp)
  const notesItem = !!captureId && !notesOnScreen

  return (
    <DropdownMenu
      onOpenChange={(open) => {
        if (open && !corner) measure()
      }}
    >
      <Tooltip>
        <TooltipTrigger
          asChild
          onFocus={(e) => {
            // The focus the menu hands back after a mouse press opens no tooltip.
            if (!e.currentTarget.matches(':focus-visible')) e.preventDefault()
          }}
        >
          <DropdownMenuTrigger asChild>
            <button
              ref={trigger}
              type="button"
              data-composer-capture="recording"
              data-paused={isPaused ? '' : undefined}
              data-onboarding-target="stop-recording"
              onClick={stop}
              className={cn(
                'inline-flex h-8 shrink-0 items-center gap-2 rounded-full bg-black/[0.07] pl-[11px] pr-3 text-sm font-medium leading-none text-foreground hover:bg-black/[0.11] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring data-[state=open]:bg-black/[0.11] motion-reduce:transition-none dark:bg-white/10 dark:hover:bg-white/[0.15] dark:data-[state=open]:bg-white/[0.15]',
                // It opens beside the "+" and the text, which slide over for it (its first width and gap: "0:00").
                corner ? 'transition-colors' : 'transition-[margin,opacity,background-color] duration-200 ease-out starting:-mr-[74px] starting:opacity-0',
              )}
            >
              <span aria-hidden data-recording-dot="" className={cn('size-2 shrink-0 rounded-full', isPaused ? 'bg-muted-foreground/60' : recordingDotClass(transcriptionStatus))} />
              <span className="sr-only">{`${state}, `}</span>
              <span data-recording-time="" className={cn('tabular-nums', isPaused && 'text-foreground/50')}>
                <Elapsed />
              </span>
            </button>
          </DropdownMenuTrigger>
        </TooltipTrigger>
        <TooltipContent side={corner ? 'bottom' : 'top'} collisionPadding={8}>
          {state}
        </TooltipContent>
      </Tooltip>
      <DropdownMenuContent
        side={corner ? 'bottom' : 'top'}
        align={corner ? 'end' : 'start'}
        sideOffset={corner ? MENU_GAP_PX : sideOffset}
        className="w-[232px]"
        data-recording-menu=""
        aria-label="Recording"
        onMouseDown={stop}
        onClick={stop}
        onKeyDown={stop}
        onCloseAutoFocus={(e) => {
          if (!stoppedIn.current) return
          e.preventDefault()
          stoppedIn.current.focus({ preventScroll: true })
          stoppedIn.current = null
        }}
      >
        {trouble && (
          <p data-recording-trouble="" className="flex items-center gap-2.5 px-2 pb-1.5 pt-1 text-[12px] text-muted-foreground">
            <span aria-hidden className="grid size-4 place-items-center">
              <span className={cn('size-2 rounded-full', recordingDotClass(transcriptionStatus))} />
            </span>
            {status}
          </p>
        )}
        <DropdownMenuItem className={ITEM} disabled={isAgentFinalizing} onSelect={isPaused ? resumeRecording : pauseRecording}>
          {isPaused ? <Play className={ICON} strokeWidth={1.75} /> : <Pause className={ICON} strokeWidth={1.75} />}
          {isPaused ? 'Resume' : 'Pause'}
        </DropdownMenuItem>
        <DropdownMenuItem
          className={cn(ITEM, 'text-red-600 focus:text-red-600 dark:text-red-400 dark:focus:text-red-400')}
          disabled={isAgentFinalizing}
          onSelect={() => {
            stoppedIn.current = trigger.current?.closest('[data-bot-chat-box]')?.querySelector('textarea') ?? null
            void stopRecording()
          }}
        >
          <Square strokeWidth={1.75} />
          Stop recording
        </DropdownMenuItem>
        {(panelItem || notesItem) && <DropdownMenuSeparator className="mx-0 my-1" />}
        {panelItem && (
          <DropdownMenuItem className={ITEM} onSelect={() => (panelHidden ? showLiveHud(captureId) : hideLiveHud(captureId))}>
            <PictureInPicture2 className={ICON} strokeWidth={1.75} />
            {panelHidden ? SHOW_LIVE_AGENT_LABEL : 'Hide live agent'}
          </DropdownMenuItem>
        )}
        {notesItem && (
          <DropdownMenuItem className={ITEM} onSelect={() => openActiveCapture(captureId)}>
            <FileText className={ICON} strokeWidth={1.75} />
            Open notes
          </DropdownMenuItem>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
