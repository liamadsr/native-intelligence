'use client'

/**
 * The header of the wide layout's one right column (lib/app-layout.ts), on
 * every page, Home included: its tabs (side-panels/side-tabs.tsx), then the
 * properties, which take the column over, and last the button that hides or
 * shows the column, always in that place. Hidden, those buttons are all there
 * is, at the same spot, with Capture before them while a page covers the
 * composer that has it; a blue dot on the last says something waits in Incoming.
 *
 * Beside a page the Chat tab has the chat's full size too; the way back is at
 * the end of the chat's own header then (Minimize), and a press hands the
 * focus to the button that undoes it. In a narrow column the views' buttons go
 * under one ("More"), before a tab's name is ever cut.
 *
 * A recording's timer is first in the composer. With the chat out of sight
 * behind another tab or a view, it is in the same place, at the column's
 * bottom left (`data-side-recording`).
 *
 * Where they stand is CSS (styles/app-layout-wide.css).
 */
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type ReactNode, type Ref } from 'react'
import { Ellipsis, Maximize2, Minimize2, PanelRightClose, PanelRightOpen } from 'lucide-react'
import { DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip'
import { frontCard, subscribeFrontCard } from '@/components/chat-cards/front-card'
import { useChatSize } from '@/components/use-app-layout'
import { setChatSize, type ChatSize } from '@/lib/app-layout'
import { useHasTrafficLights } from '@/components/desktop-titlebar'
import { useOptionalRecordingStable } from '@/hooks/recording-context'
import { ComposerCaptureButton } from './chat/composer-capture-button'
import { useNavColumn } from './page-panel/nav-slots'
import { columnShown, shownView, sideCover, toggleColumn, toggleSidePanelView } from './side-panels/side-panel-store'
import { SidePanelToggle } from './side-panels/side-panel-toggles'
import { SideTabs, useIncomingMark, useSideTab } from './side-panels/side-tabs'
import { useSidePanelState } from './side-panels/side-panels'
import { ColumnResizeHandle } from './column-resize-handle'

const noFrontCard = () => null
const BUTTON =
  'relative grid size-8 shrink-0 place-items-center rounded-full text-muted-foreground transition-colors hover:bg-foreground/[0.06] hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none'

/** The room each button takes in the header, with the gap before it, px. */
const BUTTON_ROOM = 30
/** Beside a page, a column narrower than this has its three tabs closer together, so a count fits too, px. */
const NARROW = 336
/** The same with Studio's tab after them. */
const NARROW_STUDIO = 376
/** The header's own edges, and the least room between the tabs and the buttons. */
const EDGES = 24 + 14

function HeaderButton({ label, onClick, buttonRef, expanded, children }: { label: string; onClick: () => void; buttonRef?: Ref<HTMLButtonElement>; expanded?: boolean; children: ReactNode }) {
  return (
    <Tooltip>
      <TooltipTrigger
        asChild
        onFocus={(e) => {
          // The focus handed over after a mouse press opens no tooltip.
          if (!e.currentTarget.matches(':focus-visible')) e.preventDefault()
        }}
      >
        <button ref={buttonRef} type="button" aria-label={label} aria-expanded={expanded} onClick={onClick} className={BUTTON}>
          {children}
        </button>
      </TooltipTrigger>
      <TooltipContent collisionPadding={8}>{label}</TooltipContent>
    </Tooltip>
  )
}

/** The properties and the full size under one button, where the column is too narrow for both beside its tabs. */
function MoreMenu({ onFull }: { onFull: (() => void) | null }) {
  const state = useSidePanelState()
  const view = shownView(state)
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button type="button" data-side-more="" aria-label="More" className={BUTTON}>
          <Ellipsis className="size-4" strokeWidth={1.75} />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-48">
        {state.chatKind !== 'code-new' && (
          <DropdownMenuCheckboxItem checked={view === 'panel'} onCheckedChange={() => toggleSidePanelView('panel')}>
            {state.chatKind === 'code' ? 'Details' : 'Properties'}
          </DropdownMenuCheckboxItem>
        )}
        {onFull && (
          <DropdownMenuItem inset onSelect={onFull}>
            Full screen chat
          </DropdownMenuItem>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

export function ChatSizeControls() {
  return useNavColumn() ? <SideColumnHeader /> : null
}

function SideColumnHeader() {
  const size = useChatSize()
  const front = useSyncExternalStore(subscribeFrontCard, frontCard, noFrontCard)
  const state = useSidePanelState()
  const { tab, shown: tabShown } = useSideTab(state)
  const recording = useOptionalRecordingStable()
  const incoming = useIncomingMark()
  const trafficLights = useHasTrafficLights()
  const drawn = columnShown(state) ? 'side' : 'hidden'
  const beside = state.mainFilled
  const studio = state.studioTab
  const full = size === 'full' && (!!front || state.captureColumn)

  /** The size a press here asked for; null when something else changed it, whose focus is its own. */
  const pressed = useRef<ChatSize | null>(null)
  const minimizeRef = useRef<HTMLButtonElement>(null)
  const fullRef = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (pressed.current !== size) return
    const target = size === 'full' ? minimizeRef.current : fullRef.current
    // The column is the chat's again a moment after the size.
    if (!target) return
    pressed.current = null
    target.focus({ preventScroll: true })
  }, [size, beside])
  const press = (next: ChatSize) => {
    pressed.current = next
    setChatSize(next)
  }

  // Its width, for what ends beside it, and whether every button has room after the tabs.
  const groupRef = useRef<HTMLDivElement>(null)
  const tabsRef = useRef<HTMLDivElement>(null)
  const [tight, setTight] = useState(false)
  const [narrow, setNarrow] = useState(false)
  // The full size counts beside a page whichever tab is on, so the buttons never move between tabs.
  const room = EDGES + BUTTON_ROOM + (beside ? BUTTON_ROOM : 0) + (state.chatKind === 'code-new' ? 0 : BUTTON_ROOM)
  useLayoutEffect(() => {
    const group = groupRef.current
    if (!group || typeof ResizeObserver === 'undefined') return
    // At full size, and on Home, the top bar's own controls end the chat's header.
    const bar = document.querySelector<HTMLElement>('[data-tab-bar-trail]')
    const measure = () => {
      const { style } = document.documentElement
      style.setProperty('--wide-size-controls-w', `${group.offsetWidth}px`)
      if (bar) style.setProperty('--wide-top-bar-w', `${bar.offsetWidth}px`)
      setNarrow(group.offsetWidth < (studio ? NARROW_STUDIO : NARROW))
      const tabs = tabsRef.current
      if (tabs && group.offsetWidth) setTight(tabs.offsetWidth + room > group.offsetWidth)
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(group)
    // A count come or gone.
    if (tabsRef.current) observer.observe(tabsRef.current)
    if (bar) observer.observe(bar)
    return () => observer.disconnect()
  }, [room, drawn, beside, studio])

  const chatHere = beside && tabShown && tab === 'chat'
  return (
    <TooltipProvider delayDuration={300}>
      {/* The column's header moves the window (the desktop app), as the rest of the header's empty space does. */}
      <div
        ref={groupRef}
        data-chat-size-controls={drawn}
        data-tauri-drag-region={drawn === 'side' ? '' : undefined}
        data-narrow={drawn === 'side' && beside && narrow ? '' : undefined}
        data-traffic-lights={trafficLights ? '' : undefined}
        role="group"
        aria-label="Side column"
        className="absolute z-[46] hidden items-center md:flex"
      >
        {drawn === 'side' && <SideTabs state={state} incoming={incoming} tabsRef={tabsRef} />}
        <div data-side-tools="" className="ml-auto flex shrink-0 items-center gap-0.5">
          {/* The composer has Capture and the timer, and is out of sight. */}
          {drawn === 'hidden' && beside && recording && <ComposerCaptureButton recording={recording} variant="corner" />}
          {drawn === 'side' && tight ? (
            <MoreMenu onFull={chatHere ? () => press('full') : null} />
          ) : (
            <>
              {chatHere && drawn === 'side' && (
                <HeaderButton label="Full screen chat" buttonRef={fullRef} onClick={() => press('full')}>
                  <Maximize2 className="size-4" strokeWidth={1.75} />
                </HeaderButton>
              )}
              <SidePanelToggle variant="header" />
            </>
          )}
          <HeaderButton key="column" label={drawn === 'side' ? 'Hide panel' : ['Show panel', incoming.words].filter(Boolean).join(', ')} expanded={drawn === 'side'} onClick={toggleColumn}>
            {drawn === 'side' ? <PanelRightClose className="size-4" strokeWidth={1.75} /> : <PanelRightOpen className="size-4" strokeWidth={1.75} />}
            {drawn === 'hidden' && incoming.words && <span aria-hidden data-side-column-dot="" className="absolute right-1 top-1 size-1.5 rounded-full" />}
          </HeaderButton>
        </div>
      </div>
      {full && (
        <div data-chat-minimize="" data-traffic-lights={trafficLights ? '' : undefined} className="absolute z-[46] hidden md:block">
          <HeaderButton label="Minimize chat" buttonRef={minimizeRef} onClick={() => press('side')}>
            <Minimize2 className="size-4" strokeWidth={1.75} />
          </HeaderButton>
        </div>
      )}
      {sideCover(state) && recording?.isRecording && (
        <div data-side-recording="" className="absolute z-[46] hidden items-center md:flex">
          <ComposerCaptureButton recording={recording} variant="corner" />
        </div>
      )}
      {beside && drawn === 'side' && <ColumnResizeHandle column="right" />}
    </TooltipProvider>
  )
}
