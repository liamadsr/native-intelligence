'use client'

/**
 * The small "i" beside a row's name on Settings › Model providers: the row's
 * explanation lives here instead of under the row (the owner's ask,
 * 2026-12-08: "everything is a bit too wordy").
 *
 * Opens on hover and on focus (closes again when the pointer or the focus
 * leaves, unless it was clicked), and on click, which keeps it open until a
 * second click, Escape or a press outside. Its content doesn't take the
 * focus: it is words to read, with at most a link. The button is 24px square
 * and named "About <row>"; the panel is that name's dialog.
 */
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Info } from 'lucide-react'
import { cn } from '@/lib/utils'
import { Popover, PopoverAnchor, PopoverContent } from '@/components/ui/popover'

/** How long the panel stays after the pointer leaves, so it can be reached. */
const LEAVE_MS = 150

export function InfoPopover({ label, children, className }: { label: string; children: ReactNode; className?: string }) {
  const [open, setOpen] = useState(false)
  // Opened by a click: it stays until a second click, Escape or a press outside.
  const [pinned, setPinned] = useState(false)
  const button = useRef<HTMLButtonElement>(null)
  const leaving = useRef<ReturnType<typeof setTimeout> | null>(null)

  const stay = () => {
    if (leaving.current) clearTimeout(leaving.current)
    leaving.current = null
  }
  const leave = () => {
    if (pinned) return
    stay()
    leaving.current = setTimeout(() => setOpen(false), LEAVE_MS)
  }
  const close = () => {
    stay()
    setOpen(false)
    setPinned(false)
  }
  useEffect(() => stay, [])

  return (
    <Popover open={open} onOpenChange={(next) => (next ? setOpen(true) : close())}>
      <PopoverAnchor asChild>
        <button
          ref={button}
          type="button"
          aria-label={label}
          aria-expanded={open}
          data-info-button=""
          onClick={() => {
            stay()
            if (open && pinned) close()
            else {
              setOpen(true)
              setPinned(true)
            }
          }}
          onPointerEnter={(e) => {
            if (e.pointerType === 'touch') return
            stay()
            setOpen(true)
          }}
          onPointerLeave={leave}
          onFocus={() => {
            stay()
            setOpen(true)
          }}
          onBlur={() => {
            if (!pinned) close()
          }}
          onKeyDown={(e) => {
            if (e.key === 'Escape' && open) {
              e.stopPropagation()
              close()
            }
          }}
          className={cn(
            'inline-flex size-6 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
            className,
          )}
        >
          <Info className="size-3.5" aria-hidden />
        </button>
      </PopoverAnchor>
      <PopoverContent
        align="start"
        aria-label={label}
        data-info-content=""
        onOpenAutoFocus={(e) => e.preventDefault()}
        onCloseAutoFocus={(e) => e.preventDefault()}
        // The button is outside the panel: a press on it is its own toggle, not a press outside.
        onInteractOutside={(e) => {
          if (button.current && e.target instanceof Node && button.current.contains(e.target)) e.preventDefault()
        }}
        onPointerEnter={stay}
        onPointerLeave={leave}
        className="w-80 space-y-1.5 rounded-2xl p-3 text-xs leading-relaxed text-muted-foreground"
      >
        {children}
      </PopoverContent>
    </Popover>
  )
}
