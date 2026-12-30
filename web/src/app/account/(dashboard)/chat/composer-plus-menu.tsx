'use client'

/**
 * The main chat's "+" in the wide layout (lib/app-layout.ts, from `md` up):
 * files, a folder on this Mac, and Start capture, which has no button of its
 * own there. While a capture records, the timer is the field's first control
 * (composer-recording-pill.tsx) and Start capture is not offered.
 *
 * With files alone to offer, the "+" opens the file picker itself; with
 * nothing (Code, while recording), it isn't there.
 *
 * Everywhere else the "+" is chat-input.tsx's own.
 */
import { useEffect, type KeyboardEvent, type PointerEvent } from 'react'
import { CircleDot, FolderOpen, Paperclip, Plus } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuShortcut, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { useIsDesktop } from '@/components/desktop-titlebar'
import { useModKeyLabel } from '@/lib/hotkeys'
import type { ComposerRecording } from './composer-capture-button'
import { useMenuAboveField } from './use-menu-above-field'

const stop = (e: { stopPropagation: () => void }) => e.stopPropagation()
const ITEM = 'gap-2.5 py-2'
const ICON = 'text-muted-foreground'

export interface ComposerPlusMenuProps {
  recording: ComposerRecording
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Opens the file picker; null where the chat takes no files (Code). */
  onPickFiles: (() => void) | null
  /** Picks a folder on this Mac for local agents (desktop only). */
  folder: { picking: boolean; pick: () => void } | null
}

export function ComposerPlusMenu({ recording: rec, open, onOpenChange, onPickFiles, folder }: ComposerPlusMenuProps) {
  const isDesktop = useIsDesktop()
  const captureKey = useModKeyLabel('N')
  const { trigger, sideOffset, measure } = useMenuAboveField()
  const capture = !rec.isRecording
  // A capture started from the keyboard under the open menu leaves no menu to come back to.
  const noMenu = !capture && !folder
  useEffect(() => {
    if (noMenu && open) onOpenChange(false)
  }, [noMenu, open, onOpenChange])
  if (noMenu && !onPickFiles) return null

  /** Files alone: the "+" is the picker's button. The same element either way, so it keeps the focus as a capture starts. */
  const direct = noMenu ? onPickFiles : null

  return (
    <DropdownMenu
      open={open && !direct}
      onOpenChange={(next) => {
        if (next) measure()
        onOpenChange(next)
      }}
    >
      <DropdownMenuTrigger asChild>
        <Button
          ref={trigger}
          type="button"
          variant="ghost"
          size="icon"
          className="h-8 w-8 shrink-0 rounded-full text-muted-foreground hover:text-foreground @max-[273px]/chatinput:w-7"
          aria-label={direct ? 'Upload file' : 'Add'}
          data-onboarding-target={capture ? 'capture' : undefined}
          onClick={(e) => {
            e.stopPropagation()
            direct?.()
          }}
          {...(direct && {
            'aria-haspopup': undefined,
            'aria-expanded': undefined,
            // The menu's own openings, held back.
            onPointerDown: (e: PointerEvent) => e.preventDefault(),
            onKeyDown: (e: KeyboardEvent) => {
              if (e.key !== 'Enter' && e.key !== ' ' && e.key !== 'ArrowDown') return
              e.preventDefault()
              if (e.key !== 'ArrowDown') direct()
            },
          })}
        >
          <Plus className="h-4 w-4" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        side="top"
        align="start"
        sideOffset={sideOffset}
        className="w-[232px]"
        data-composer-plus-menu=""
        aria-label="Add"
        onMouseDown={stop}
        onClick={stop}
        onKeyDown={stop}
      >
        {onPickFiles && (
          <DropdownMenuItem className={ITEM} onSelect={onPickFiles}>
            <Paperclip className={ICON} strokeWidth={1.75} />
            Upload file
          </DropdownMenuItem>
        )}
        {folder && (
          <DropdownMenuItem className={ITEM} data-composer-select-folder="" disabled={folder.picking} onSelect={folder.pick}>
            <FolderOpen className={ICON} strokeWidth={1.75} />
            Select folder…
          </DropdownMenuItem>
        )}
        {capture && (
          <DropdownMenuItem
            className={ITEM}
            data-composer-capture={rec.isStarting ? 'starting' : 'idle'}
            disabled={rec.isStarting}
            onSelect={() => void rec.startRecording()}
          >
            <CircleDot className={ICON} strokeWidth={1.75} />
            {rec.isStarting ? 'Starting…' : 'Start capture'}
            {!rec.isStarting && (isDesktop ? <DropdownMenuShortcut>{captureKey}</DropdownMenuShortcut> : <span className="ml-auto text-xs text-muted-foreground">Mic only</span>)}
          </DropdownMenuItem>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
