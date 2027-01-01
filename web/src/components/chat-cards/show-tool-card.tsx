'use client'

/**
 * A page in the chat (docs/plans/one-agent-and-chat-pages.md, "The card"):
 * what a `show` result draws in a reply. Three states, as in Liam's reference:
 *
 *   inline      the page at a fixed height (about 420px), at the reading
 *               column's full width, under a slim header (Back and Forward,
 *               title, the page's search and Properties, Save as view), with
 *               big round Full screen and Close buttons over its corner;
 *   full screen the same card over the whole window, everything else blurred
 *               behind it (in the dashboard, beside the app rail, on the
 *               app's own background instead: front-card.ts; and past the
 *               home page's panel while it shows, Liam 11-11: the panel
 *               persists, the card makes room for both; its top level with
 *               the side panels' top, Liam 11-11: "when you open a panel its
 *               header… should match the top of the sidepanel"; and above
 *               the main chat's composer, which stays on screen beside the
 *               rail, Liam 11-11: "you can still see the main chat input even
 *               when you have a panel open"; a message sent from it puts the
 *               card back in the chat); the X, the button under it, a click
 *               outside it puts it back (Esc only where it opened over the
 *               window from a narrow host: a page stays, Liam, 12-28), and from `md` up beside the
 *               rail it minimizes into the tile at the bottom left on its
 *               way (Liam, 11-11: "minimize and animate that same way and go
 *               to the bottom left … click on it again and bring it back";
 *               ./minimized-card.ts), growing back out of the tile when it
 *               is clicked;
 *   collapsed   one line, "Showed 12 actions · Due this week".
 *
 * Only the newest three cards in a chat are live (older ones fold to their
 * pill and mount again when expanded), and a card mounts only once it scrolls
 * into view. Its page then stays mounted, but far from what the chat shows a
 * while, it goes dormant (display: none) inside its fixed-height frame, and
 * wakes before it scrolls back into view. In a narrow host (the bot bubble, a
 * run chat) a card is its pill, and a click opens it full screen.
 *
 * This file is the light half (the frame); the page itself (./card-body.tsx)
 * loads lazily, the first time a card mounts. The frame owns the card's
 * history (./card-history.tsx), so a move to full screen and back keeps it;
 * the page reaches the header through its slots (./card-header-slot.tsx).
 * The page itself stays mounted across that move: it lives in a DOM node of
 * its own that moves between the inline frame and the full-screen layer
 * (BodySlot), so a calendar or a mailbox never loads again on the way.
 *
 * Every card is glass, as a window was: a translucent, blurred layer of its
 * own behind the content.
 *
 * A page the person opened (from `/`, a chip, a notification…) is not drawn
 * in the chat at all: it opens full screen, and its X puts it away. Its
 * ShowToolCard (`place="kept"`) is mounted by the chat's kept-card host
 * (chat/kept-card-host.tsx) only while it is full screen, docked beside the
 * chat (the live capture's), or one of the pages visited last. It draws
 * nothing of its own then but its full screen and its page, parked out of
 * sight at its full-screen size, so opening one again never loads it again.
 * Parked a while, the page goes dormant (display: none: no style or layout
 * work at all) and wakes, still out of sight, before it shows again.
 *
 * Each card redraws only when its own draw state changes (the store's
 * drawKey), not on every change to any card in the chat.
 */
import { EntityIcon } from '@/components/entities/entity-icon'
import * as React from 'react'
import { createPortal } from 'react-dom'
import { CalendarDays, ChevronRight, Clapperboard, LayoutList, Mail, Maximize2, Minimize2, X } from 'lucide-react'
import type { CardOpenRecord } from './card-storage'
import { cn } from '@/lib/utils'
import { countLabel, type CardSpec } from '@/lib/chat-cards/kinds'
import type { EditionDefinition } from '@/lib/editions/manifest'
import { useWorkspaceEdition } from '@/app/account/workspace-switcher'
import { ListenFramePulseHere, ListenFrameRegistry } from '@/components/read-aloud/listen-frame'
import { ListenModeToggle } from '@/components/read-aloud/listen-mode-toggle'
import { useChatCardHost } from './card-host'
import { CARD_FRAME_ATTR } from './card-frame-attr'
import { FULL_SCREEN_CONTROL_ATTR, isOutsideCardPress, isOutsideDockPress, popoverLayerOpen } from './outside-card-press'
import { followWindowDragPress, isFollowedDragPress, isWindowDragPress } from './window-drag-press'
import { WindowDragStrip } from '@/components/desktop/window-drag-strip'
import { ChatCardStore } from './card-store'
import { CardHistoryButtons, CardHistoryProvider, OwnHistoryButtons, cardOwnsHistoryKeys, isHistoryKey } from './card-history'
import { addHistoryKeyHandler } from './history-keys'
import { appTrail, trailWalk } from '@/lib/navigation/app-trail'
import { CardHeaderSlotsProvider, type CardHeaderBack, type CardHeaderSlots } from './card-header-slot'
import { CARD_HEADER_ICON_BUTTON } from './card-header-button'
import { useLiveCaptureDockSlot } from './card-dock-slot'
import { CARD_GLASS_FRAME, CardGlass } from './card-glass'
import { COLUMN_CARD_SKIN } from '@/components/attention/card-skin'
import { SKY_PILL, SkyHeaderRow } from './sky-header-row'
import { frontCard, holdFrontCard } from './front-card'
import { besideAppRail, minimizeCard, minimizeSoon, minimizedCard, minimizedFlightKey, minimizesIntoTile, recheckMinimized, subscribeBesideAppRail, subscribeMinimized } from './minimized-card'
import { landTileFlight } from '@/lib/chat/tile-flight'
import { PANEL_GUTTER_PX } from '@/app/account/(dashboard)/side-panels/space-plan'
import { CARD_LAYER_Z } from '@/lib/layers'
import { afterPaint, inPageSteps, inPageStepsOverChat } from '@/lib/chat-cards/page-steps'


const CardBody = React.lazy(() => import('./card-body'))

/** The inline card's height. */
export const INLINE_CARD_HEIGHT = 420

function countText(spec: CardSpec, count: number | null, edition: EditionDefinition): string {
  return countLabel(spec, count, edition)
}

/** The kind's icon, in the header and the pill (and the minimized card's tile). */
export function KindIcon({ spec, className }: { spec: CardSpec; className: string }) {
  if (spec.kind === 'calendar') return <CalendarDays className={className} strokeWidth={1.75} />
  if (spec.kind === 'mail') return <Mail className={className} strokeWidth={1.75} />
  if (spec.kind === 'studio') return <Clapperboard className={className} strokeWidth={1.75} />
  return <LayoutList className={className} strokeWidth={1.75} />
}

/** Mount once on screen; until then, nothing heavy. */
function useSeen(ref: React.RefObject<HTMLElement | null>, active: boolean): boolean {
  const [seen, setSeen] = React.useState(false)
  React.useEffect(() => {
    if (!active || seen) return
    const el = ref.current
    if (!el || typeof IntersectionObserver === 'undefined') {
      setSeen(true)
      return
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setSeen(true)
          observer.disconnect()
        }
      },
      { rootMargin: '200px 0px' },
    )
    observer.observe(el)
    return () => observer.disconnect()
  }, [ref, active, seen])
  return seen
}

/** The nearest ancestor that scrolls vertically (the chat's scroller); null: the window does. */
function scrollParent(el: HTMLElement): HTMLElement | null {
  for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
    const overflowY = getComputedStyle(p).overflowY
    if (overflowY === 'auto' || overflowY === 'scroll') return p
  }
  return null
}

/**
 * Is the card within about a window's height of what its chat shows? Observed
 * on the chat's own scroller: on the window's, the scroller clips a card out
 * of sight to nothing, whatever the margin. The margin is in px, the only unit
 * WebKit takes there. Without an IntersectionObserver, always near.
 */
function useNearView(ref: React.RefObject<HTMLElement | null>, active: boolean): boolean {
  const [near, setNear] = React.useState(true)
  React.useEffect(() => {
    const el = ref.current
    if (!active || !el || typeof IntersectionObserver === 'undefined') return
    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries[entries.length - 1]
        if (entry) setNear(entry.isIntersecting)
      },
      { root: scrollParent(el), rootMargin: `${Math.round(window.innerHeight)}px 0px` },
    )
    observer.observe(el)
    return () => {
      observer.disconnect()
      setNear(true)
    }
  }, [ref, active])
  return near
}

/** Is another layer (a popover, a menu, a dialog) open, which Esc should close first? */
function anotherLayerOpen(): boolean {
  // `data-chat-card-layer`: a page's own layer inside a card (the flow canvas).
  return !!document.querySelector(
    '[data-radix-popper-content-wrapper], [role="dialog"][data-state="open"], [role="menu"][data-state="open"], [data-chat-card-layer]',
  )
}

/**
 * The card's own big controls, round and dark over its corner (Liam's
 * reference), so that a card can be opened full screen, or put away, reads at
 * a glance rather than hiding among the header's small buttons.
 */
function OverlayButton({ label, onClick, testId, children }: { label: string; onClick: () => void; testId?: string; children: React.ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      title={label}
      data-testid={testId}
      className="pointer-events-auto inline-flex size-11 items-center justify-center rounded-full bg-foreground/90 text-background shadow-lg shadow-black/20 backdrop-blur-sm transition-colors hover:bg-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
    >
      {children}
    </button>
  )
}

/**
 * A full-screen card's size: a wide screen (16:10) as large as the window
 * allows, up to 1440px across, centred across. Beside the app rail (`md` up
 * in the dashboard) its top is the side panels' top (Liam, 11-11), so the
 * stage aligns it to its start; elsewhere (a phone) it is centred down too,
 * as before. The column never runs past the stage (the sizes below keep the
 * card and its controls' row within the room), so top-aligned it still ends
 * above the layer's bottom padding. Filling the height under a width cap
 * turned it near square on a big window. The stage is a size container, so
 * the card's width can read the room's height: the width that keeps 16:10
 * within it, less the controls' row under the card.
 *
 * Narrow windows (a phone, a desktop window dragged thin) are the exception:
 * there the WINDOW's width is what stops the card, and holding 16:10 left it
 * a short strip with dead space above and below (Liam, 10-25). So the card
 * takes the room's full height once the window's width binds, and grows
 * taller the narrower the window gets. The height
 *
 *   max(width / 1.6,  room - (100cqw - width) * 10)
 *
 * is 16:10 whenever the 1440px cap binds (100cqw runs past the card's width,
 * so the second term falls away within a few pixels), the full room whenever
 * the window's width binds (100cqw IS the card's width), and the full room
 * too when the room's height binds (16:10 of it is the room). Continuous,
 * no breakpoint to jump at.
 */
const FULL_SCREEN_STAGE = 'flex min-h-0 w-full flex-1 items-center justify-center [container-type:size] md:[html[data-app-rail]_&]:items-start'
const FULL_SCREEN_COLUMN = 'flex flex-col'
/**
 * The column and the frame's size, for a room: the stage less the controls'
 * row under the card (a card from the chat: its Minimize), or less a small
 * margin (a page the person opened: no row, its X is in its header).
 * Plain inline CSS (not Tailwind arbitrary values), so the math is exactly
 * what reaches the browser.
 */
function fullScreenSizes(room: string): { column: React.CSSProperties; frame: React.CSSProperties } {
  /** The card's width: 16:10 of the room, the 1440px cap, or the window's width. */
  const width = `min(100cqw, 1440px, calc(${room} * 1.6))`
  return {
    column: { width },
    frame: { height: `max(calc(${width} / 1.6), calc(${room} - (100cqw - ${width}) * 10))` },
  }
}
const FULL_SCREEN_WITH_CONTROLS = fullScreenSizes('calc(100cqh - 3.75rem)')
const FULL_SCREEN_PAGE = fullScreenSizes('calc(100cqh - 1rem)')
/**
 * The full-screen layer: the window from the app rail's edge and under its
 * header (rail/app-rail.tsx; 0 without the rail), and past the page panel
 * while it shows (PAGE_PANEL_W_VAR, front-card.ts; Liam, 11-11: the panel
 * persists when you open something, the card makes room for both). The card
 * sizes from its stage, so it simply gets narrower; no motion when it changes.
 *
 * Its card's top is the side panels' top (Liam, 11-11: "when you open a
 * panel its header… should match the top of the sidepanel"), from `md` up
 * beside the rail. The panels (side-panels.tsx PANEL_TOP, and the page
 * panel's frame) stand at `--chat-top-inset + PANEL_GUTTER_PX / 2` in the
 * chat row, whose top is the window's (the shell is the window's height, the
 * row its first child in the flow; the top bar and the rail float over it),
 * and `--chat-top-inset` there is the top bar's height, `--top-bar-h`
 * (dashboard-shell.tsx, on <html> so this layer on <body> reads it). So in
 * the window's coordinates, where this fixed layer lives, the panels' top is
 * CARD_PANEL_TOP_VAR below. The layer starts at the rail header's bottom (or
 * at the panels' top, should that ever be higher: the min()), and its top
 * padding is the rest, so the stage, its card at its start, begins exactly
 * there, the Recent panel showing or not. Below `md` (no rail): as before,
 * `pt-14` under the window's top. The classes are on the layer's className.
 *
 * Its bottom, from `md` up beside the rail, is the main chat's composer dock's
 * height (COMPOSER_RESERVE_VAR on <html>, front-card.ts; 0 without the main
 * chat), so the layer ends above the composer, which keeps painting there
 * (tailwind.css; Liam, 11-11: "you can still see the main chat input even
 * when you have a panel open"), its bottom padding the gutter between them.
 * The stage sizes from what is left, so the whole card, its Minimize row
 * included, sits above the composer. Below `md` it runs to the window's
 * bottom, over the composer, as before. A class too (the className).
 *
 * Both offsets, the page panel's on the left and the composer's at the
 * bottom, live behind the `md:[html[data-app-rail]_&]` variant only (Liam,
 * 11-11: at a 741px window the card started past a panel that was not there
 * and left the chat showing): below `md` the layer is the whole window, as
 * before today, whatever those variables say.
 */
const CARD_PANEL_TOP_VAR = '--card-panel-top'
const FULL_SCREEN_LAYER_STYLE = {
  // Its place among the window's layers (src/lib/layers.ts): the Studio's dialogs go over it.
  zIndex: CARD_LAYER_Z,
  // `left` is on the className: past the page panel only from `md` up beside
  // the rail (an inline style would hold below `md` too).
  // --card-layer-top: set from `md` up beside the rail (the className); the header's bottom otherwise, as before.
  top: 'var(--card-layer-top, var(--app-header-bottom, 0px))',
  [CARD_PANEL_TOP_VAR]: `calc(var(--top-bar-h, 0px) + ${PANEL_GUTTER_PX / 2}px)`,
} as React.CSSProperties
/** The row under the card (the button and its gap: 3.75rem, as the column allows). */
const FULL_SCREEN_CONTROLS = 'flex h-[3.75rem] shrink-0 items-end justify-end gap-2'

/**
 * A parked page's size before it was ever full screen (the live capture's,
 * docked first): about a full-screen card's on a laptop.
 */
const PARKED_SIZE = { width: 1200, height: 690 }

/**
 * Interactive (listen mode) over a full-screen card, top right: the top bar's
 * own toggle is under the card's layer, and its controls (the mic, Next)
 * should stay at hand while a card is in front. It reads the app's listen
 * state, so it is the same switch as the bar's.
 *
 * From `md` up beside the rail it stands exactly where the top bar's right
 * header stands (Capture, For you, the side panel: hidden while a card is in
 * front), in the same capsule: the card's top is level with the side panels'
 * now, so 12px under the layer's top it sat on the card's header (Liam,
 * 11-11: "it's in the wrong place it needs to be in the top right corner …
 * it's colliding with the open window"). Fixed to the window (the layer has
 * no transform), 3px from the top like that header (42px tall in the bar's
 * row) and TOP_BAR_RIGHT_INSET_PX from the right. Nothing to read here: the
 * toggle draws nothing and the capsule goes with it (`empty:hidden`). Below
 * `md` it stays in the layer's corner, above the card, in the same capsule.
 * Not drawn beside the rail since 11-23: the page's header is up in that
 * row now (sky-header-row.tsx), and Interactive is in its controls' pill
 * (ListenModeToggle variant="header"), one row of pills, not two things.
 */
function FullScreenInteractive() {
  return (
    <div
      {...{ [FULL_SCREEN_CONTROL_ATTR]: '' }}
      className={cn(
        'absolute right-4 top-3 z-10 flex items-center rounded-full border border-border/60 p-1 empty:hidden',
        COLUMN_CARD_SKIN,
        'md:[html[data-app-rail]_&]:fixed md:[html[data-app-rail]_&]:right-2 md:[html[data-app-rail]_&]:top-[3px] md:[html[data-app-rail]_&]:h-[42px]',
      )}
    >
      <ListenModeToggle />
    </div>
  )
}

/**
 * The card's page lives in a DOM node of its own, made once per card and moved
 * between the inline frame and the full-screen layer (BodySlot), so the page in
 * it stays the same instance across the move: no remount, nothing fetched
 * again. Its React home never moves (see ShowToolCard's return).
 */
function useBodyHost(): HTMLDivElement | null {
  const [host] = React.useState(() => {
    if (typeof document === 'undefined') return null
    const el = document.createElement('div')
    el.className = 'h-full min-h-0'
    el.setAttribute('data-card-body-host', '')
    return el
  })
  return host
}

/** Scroll offsets inside a page between its slots: a node out of the document forgets them. */
const keptScroll = new WeakMap<HTMLElement, Array<[Element, number, number]>>()

/** A dormant page's node (display: none): it has no offsets to read, so its saved ones stand. */
const dormantHosts = new WeakSet<HTMLElement>()

function readScroll(host: HTMLElement): Array<[Element, number, number]> {
  const scrolled: Array<[Element, number, number]> = []
  for (const el of host.querySelectorAll('*')) if (el.scrollTop || el.scrollLeft) scrolled.push([el, el.scrollTop, el.scrollLeft])
  return scrolled
}

function restoreScroll(host: HTMLElement): void {
  for (const [el, top, left] of keptScroll.get(host) ?? []) {
    el.scrollTop = top
    el.scrollLeft = left
  }
}

/**
 * display: none cancels a page's CSS animations, and showing it starts them
 * over: a row's fade-in would play again on a page long since drawn. A woken
 * page's one-shot animations end where they ended before; endless ones (a
 * spinner) just run.
 */
function finishOneShotAnimations(host: HTMLElement): void {
  if (typeof host.getAnimations !== 'function') return
  for (const animation of host.getAnimations({ subtree: true })) {
    if (animation.effect?.getTiming().iterations === Infinity) continue
    try {
      animation.finish()
    } catch {
      // An animation with no end to go to: leave it.
    }
  }
}

/**
 * Where the card's page is drawn now: holds its node while mounted. An inline
 * card's page dormant in its frame (`dormant`): display: none while asleep,
 * displayed again while it wakes.
 */
function BodySlot({ host, className, dormant }: { host: HTMLElement | null; className?: string; dormant?: 'asleep' | 'waking' }) {
  const ref = React.useRef<HTMLDivElement>(null)
  React.useLayoutEffect(() => {
    const slot = ref.current
    if (!slot || !host) return
    slot.appendChild(host)
    restoreScroll(host)
    if (!dormantHosts.has(host)) keptScroll.delete(host)
    return () => {
      if (host.parentNode !== slot) return
      if (!dormantHosts.has(host)) keptScroll.set(host, readScroll(host))
      slot.removeChild(host)
    }
  }, [host])
  return (
    <div
      ref={ref}
      className={className}
      {...(dormant ? { 'data-card-dormant': dormant === 'asleep' ? '' : 'waking' } : {})}
      style={dormant === 'asleep' ? { display: 'none' } : undefined}
    />
  )
}

/**
 * How long a kept page waits parked, laid out out of sight, before it goes
 * dormant (display: none). Parked, every element of it is still styled and
 * laid out with the rest of the window: three heavy pages parked made each
 * whole-window style pass several times dearer in the desktop app's WebKit
 * (10-19), and a reload, which parks none, "fixed" it. Dormant, its React
 * tree, its data and its scroll offsets stay; only drawing stops.
 */
export const DORMANT_AFTER_MS = 15_000

/**
 * The frames a dormant page gets, displayed again but still parked out of
 * sight, before it shows: its ResizeObservers, virtual lists and measured
 * layouts saw it at zero size while dormant, and settle at its real size here
 * first. With a time cap, since a hidden window runs no frames.
 */
const WAKE_FRAMES = 3
const WAKE_MAX_MS = 150

/**
 * How long an inline card's page waits more than a window's height from what
 * the chat shows before it goes dormant, in its frame. Its frame is a fixed
 * height, so nothing around it moves; scrolled back within a window's height,
 * it wakes there, still out of sight.
 */
export const INLINE_DORMANT_AFTER_MS = 5_000

/**
 * A jump (the jump-to-bottom spring, a page key) can carry the chat past that
 * window's height in a frame, and the observer reports only after the frame
 * has painted. So while asleep, the card checks each scroll of its chat, before
 * the frame paints, and wakes there if the next steps could bring it into
 * view: the spring scrolls from requestAnimationFrame, which this sees a frame
 * late, and its steps grow at most about 1.6x a frame.
 */
const WAKE_AHEAD_STEPS = 3

export function ShowToolCard({
  toolCallId,
  spec,
  count: shownCount,
  number,
  opened = false,
  place = 'inline',
}: {
  toolCallId: string
  spec: CardSpec
  count: number | null
  /** The card's number for the conversation, from its show result. */
  number?: number | null
  /**
   * The person opened it from `/` (lib/chat-cards/opened-card.ts): it sits in
   * their own message, which spans the reading column, so it draws at the
   * column's width rather than breaking out of a reply's 80%, and its pill
   * says Opened.
   */
  opened?: boolean
  /**
   * Where it draws when not full screen: in its message (`inline`), or
   * nowhere but its parked page (`kept`, a page the person opened, mounted by
   * the chat's kept-card host while it is kept; the live capture's draws in
   * its dock).
   */
  place?: 'inline' | 'kept'
}) {
  const kept = place === 'kept'
  const host = useChatCardHost()
  // A host without a store (the narrow ones) gives each card its own.
  const ownStore = React.useMemo(() => {
    if (host.store) return null
    const store = new ChatCardStore()
    store.setCards([{ id: toolCallId, spec, number, opened }])
    return store
  }, [host.store, toolCallId, spec, number, opened])
  const store = host.store ?? ownStore!
  // This card's own draw state only: a change to another card leaves it be.
  const drawKey = React.useCallback(() => store.drawKey(toolCallId), [store, toolCallId])
  const drawn = React.useSyncExternalStore(store.subscribe, drawKey, drawKey)

  const fullScreen = store.fullScreen() === toolCallId
  // A kept card has no inline frame: out of full screen it is put away.
  const collapsed = kept ? !fullScreen : host.wide ? store.isCollapsed(toolCallId) : !fullScreen
  const [liveCount, setLiveCount] = React.useState<number | null>(shownCount)
  const frameRef = React.useRef<HTMLDivElement>(null)
  // The full-screen card's own frame (header and page): a press anywhere
  // else on its layer, but a control, puts it back (isOutsideCardPress).
  const fullScreenFrameRef = React.useRef<HTMLDivElement>(null)
  const seen = useSeen(frameRef, !collapsed && !fullScreen)
  // The page: drawn once the card is on screen (or full screen), and kept
  // mounted from then on, inline and full screen alike, until the card folds
  // to its pill. A kept card keeps its page as long as it is mounted (the host mounts it
  // while it is one of the pages visited last), parked out of sight between
  // visits; it goes with the card when the host lets the card go.
  const bodyHost = useBodyHost()
  // The live capture's card, docked beside its chat while it records
  // (chat/live-capture-dock.tsx): the card itself, as it draws inline, in the
  // dock's spot, the same page that goes full screen. The card the store just
  // let go stays there while the dock slides away. `dockMatch` holds while it
  // is full screen too (the spot keeps the card's "full screen" line).
  const dock = useLiveCaptureDockSlot()
  const dockMatch =
    kept && !!dock && (store.docked() === toolCallId || (dock.ending && store.dockReleased() === toolCallId))
  const docked = dockMatch && !fullScreen && !!dock?.body
  // Minimized into the tile (a press outside the notepad, or out of full
  // screen by an empty press or Esc): still docked and mounted, its notepad
  // out of sight until the tile brings it back (card-store.ts dockAway).
  const columnHeader = docked ? (dock?.headerHost ?? null) : null
  // The wide layout's column is the capture's whole page: brought full screen (before the layout changed), it goes back there.
  const inColumn = dockMatch && !!dock?.column
  React.useEffect(() => {
    if (!inColumn || !fullScreen) return
    store.setDockAway(false)
    store.exitFullScreen()
  }, [inColumn, fullScreen, store])
  const dockAway = dockMatch && store.docked() === toolCallId && store.dockAway()
  const bodyShown = fullScreen ? true : kept ? docked : !collapsed && seen
  const [bodyKept, setBodyKept] = React.useState(false)
  const letsPageGo = !kept && collapsed && !fullScreen
  if (bodyShown && !bodyKept) setBodyKept(true)
  if (!bodyShown && bodyKept && letsPageGo) setBodyKept(false)
  const bodyMounted = bodyShown || bodyKept

  // Is the focus in the inline card (its frame, or a popover it opened: React's
  // focus events cross portals)? With full screen, what makes it the card in
  // front for its Properties (card-body.tsx). A blur waits a task for the
  // focus that may follow it, so moving between the card and its popover never
  // reads as leaving.
  const [focusWithin, setFocusWithin] = React.useState(false)
  const blurTimer = React.useRef<ReturnType<typeof setTimeout> | null>(null)
  React.useEffect(() => () => {
    if (blurTimer.current) clearTimeout(blurTimer.current)
  }, [])
  const onFrameFocus = React.useCallback(() => {
    if (blurTimer.current) clearTimeout(blurTimer.current)
    blurTimer.current = null
    setFocusWithin(true)
  }, [])
  const onFrameBlur = React.useCallback(() => {
    if (blurTimer.current) clearTimeout(blurTimer.current)
    blurTimer.current = setTimeout(() => {
      blurTimer.current = null
      setFocusWithin(false)
    }, 0)
  }, [])

  // A page goes dormant (display: none), its tree and data kept: a kept page
  // parked DORMANT_AFTER_MS, an inline card's page more than a window's height
  // from what the chat shows INLINE_DORMANT_AFTER_MS (never while the focus is
  // in it: display: none would drop the focus). Wanted on screen again (full
  // screen, its dock, or back within that window's height), it wakes where it
  // sleeps, out of sight (WAKE_FRAMES), and only then moves or shows, so what
  // shows is already laid out at its size.
  const [dormant, setDormant] = React.useState(false)
  // Let go (folded to its pill): its page, mounted again, starts awake.
  if (dormant && !bodyMounted) setDormant(false)
  const inline = !kept && host.wide && !collapsed && bodyMounted
  const near = useNearView(frameRef, inline)
  const wanted = fullScreen || (kept ? dockMatch && !!dock?.body : near)
  const shownFullScreen = fullScreen && !dormant
  const dockHost = dockMatch && !dormant ? (dock?.body ?? null) : null
  const parked = kept && bodyMounted && (dormant || (!fullScreen && !dockHost))
  const resting = kept ? parked : inline && !fullScreen && !near && !focusWithin
  const sleeping = dormant && !wanted
  React.useEffect(() => {
    if (!resting || dormant || !bodyHost) return
    const timer = window.setTimeout(() => {
      keptScroll.set(bodyHost, readScroll(bodyHost))
      dormantHosts.add(bodyHost)
      setDormant(true)
    }, kept ? DORMANT_AFTER_MS : INLINE_DORMANT_AFTER_MS)
    return () => window.clearTimeout(timer)
  }, [resting, dormant, bodyHost, kept])
  // Awake, its scroll offsets are read where it is again.
  React.useLayoutEffect(() => {
    if (!dormant && bodyHost) dormantHosts.delete(bodyHost)
  }, [dormant, bodyHost])
  React.useLayoutEffect(() => {
    if (!dormant || !wanted || !bodyHost) return
    // Displayed again (this commit), still out of sight: parked, or far down the chat.
    dormantHosts.delete(bodyHost)
    restoreScroll(bodyHost)
    finishOneShotAnimations(bodyHost)
    let frames = 0
    let raf = 0
    let cap = 0
    let woke = false
    const wake = () => {
      woke = true
      cancelAnimationFrame(raf)
      window.clearTimeout(cap)
      restoreScroll(bodyHost)
      finishOneShotAnimations(bodyHost)
      setDormant(false)
    }
    // A list drawn again only now has its height back: restore its offsets each frame.
    const step = () => {
      restoreScroll(bodyHost)
      if (++frames >= WAKE_FRAMES) wake()
      else raf = requestAnimationFrame(step)
    }
    raf = requestAnimationFrame(step)
    cap = window.setTimeout(wake, WAKE_MAX_MS)
    return () => {
      cancelAnimationFrame(raf)
      window.clearTimeout(cap)
      // Put away again before it woke: dormant still, its saved offsets standing.
      if (!woke) dormantHosts.add(bodyHost)
    }
  }, [dormant, wanted, bodyHost])
  // Asleep in its frame: a scroll that could bring it into view within
  // WAKE_AHEAD_STEPS steps of its chat wakes it in that scroll's event, before
  // the frame paints. Displayed again there and then; React catches up after.
  const asleepInline = !kept && sleeping
  React.useEffect(() => {
    const frame = frameRef.current
    if (!asleepInline || !frame || !bodyHost) return
    const scroller = scrollParent(frame)
    const offset = () => (scroller ? scroller.scrollTop : window.scrollY)
    let last = offset()
    let woke = false
    const check = () => {
      const now = offset()
      const step = Math.abs(now - last)
      last = now
      if (woke) return
      const view = scroller ? scroller.getBoundingClientRect() : { top: 0, bottom: window.innerHeight }
      const box = frame.getBoundingClientRect()
      if (Math.max(box.top - view.bottom, view.top - box.bottom, 0) > WAKE_AHEAD_STEPS * step) return
      woke = true
      const slot = bodyHost.parentElement
      if (slot) slot.style.display = ''
      dormantHosts.delete(bodyHost)
      restoreScroll(bodyHost)
      finishOneShotAnimations(bodyHost)
      // A list drawn again only now has its height back: its offsets again for a few frames.
      let frames = 0
      const settle = () => {
        restoreScroll(bodyHost)
        if (++frames < WAKE_FRAMES) requestAnimationFrame(settle)
      }
      requestAnimationFrame(settle)
      setDormant(false)
    }
    const target = scroller ?? window
    target.addEventListener('scroll', check, { passive: true })
    window.addEventListener('resize', check)
    return () => {
      target.removeEventListener('scroll', check)
      window.removeEventListener('resize', check)
    }
  }, [asleepInline, bodyHost])

  // A kept card's page waits, parked between visits, at the size it last had
  // full screen: measured as it goes full screen (its node is in the
  // full-screen layer by then, BodySlot's layout effect running first), so it
  // opens again without laying out anew.
  const [parkedSize, setParkedSize] = React.useState(PARKED_SIZE)
  React.useLayoutEffect(() => {
    if (!kept || !shownFullScreen || !bodyHost?.isConnected) return
    const rect = bodyHost.getBoundingClientRect()
    const width = Math.round(rect.width)
    const height = Math.round(rect.height)
    if (width > 0 && height > 0) setParkedSize((was) => (was.width === width && was.height === height ? was : { width, height }))
  }, [kept, shownFullScreen, bodyHost])
  // Tell the dock its card is here (it slides in then), while docked or full
  // screen from the dock (the dock keeps its place meanwhile).
  const dockAttach = dockMatch && !dormant ? dock?.attach : undefined
  React.useEffect(() => {
    if (!dockAttach) return
    return dockAttach({ title: spec.title, fullScreen, away: dockAway, enterFullScreen: () => store.enterFullScreen(toolCallId) })
  }, [dockAttach, spec.title, fullScreen, dockAway, store, toolCallId])
  // Back and Forward inside the card: kept in the chat's card store by the
  // card's id, so a remount (a card opened during a turn joining the thread
  // once it settles) keeps its steps.
  const history = store.history(toolCallId)
  // Full screen in the main chat it fills the window: Back and Forward there
  // are the window's trail (lib/navigation/app-trail.ts), over this card's own.
  const onTrail = fullScreen && host.wide
  // The record open over the card's page (an action opened from My Actions:
  // the `open` channel of card-body.tsx useOpenRecords, read where its Back
  // reads it): the header names it after the page's title, as a trail
  // (Liam, 11-20: "when you click into an action item that header section
  // needs to be cleaned up too").
  const openRecord = React.useSyncExternalStore(
    history.subscribe,
    () => history.read<CardOpenRecord | null>('open', () => store.state(toolCallId).open ?? null),
    () => null,
  )
  // The header's slots for the page's own controls (the Properties button),
  // and a place inside the page after the title (CardHeaderTrail), whose
  // `back` makes the title the way back to the page.
  const [back, setBack] = React.useState<CardHeaderBack | null>(null)
  const backRef = React.useRef(back)
  React.useLayoutEffect(() => {
    backRef.current = back
  })
  // The title is the way back from a record open over the page too, to what it was opened over. A record's own
  // card on another of its sections is not a record opened over it.
  const ownRecord = spec.kind === 'record' && openRecord?.type === spec.record.type && openRecord.id === spec.record.id
  const recordBack: CardHeaderBack | null =
    openRecord && !ownRecord
      ? {
          go: () => {
            history.push('open', null)
            store.update(toolCallId, { open: null }, { touch: true })
          },
          label: `Back to ${spec.title}`,
        }
      : null
  const [slots, setSlots] = React.useState<CardHeaderSlots>(() => ({ left: null, right: null, trail: null, title: null, setBack }))
  const leftSlotRef = React.useCallback((left: HTMLElement | null) => setSlots((s) => (s.left === left ? s : { ...s, left })), [])
  const rightSlotRef = React.useCallback((right: HTMLElement | null) => setSlots((s) => (s.right === right ? s : { ...s, right })), [])
  const trailSlotRef = React.useCallback((trail: HTMLElement | null) => setSlots((s) => (s.trail === trail ? s : { ...s, trail })), [])
  const titleSlotRef = React.useCallback((title: HTMLElement | null) => setSlots((s) => (s.title === title ? s : { ...s, title })), [])

  // Full screen beside the rail, the header is up on the sky above the page:
  // two glass pills in the window's top row, level with the rail's header
  // (sky-header-row.tsx; Liam, 11-23: "Lets try G"). It was a row inside the
  // page, inset like a side panel row (11-22), and an island in the top bar's
  // row before that (11-21).
  const besideRail = React.useSyncExternalStore(subscribeBesideAppRail, besideAppRail, () => false)
  const headerIsland = shownFullScreen && besideRail

  // A card that goes full screen takes the keyboard: its frame gets the
  // focus (unless something inside it already has it, or a hub's list does). Keys belong to where
  // the focus is, so the page beside it keeps its own once clicked.
  const fullScreenRef = React.useRef<HTMLDivElement>(null)
  // A press on the layer's window-drag strip, followed to its end (window-drag-press.ts): let go with the layer.
  const layerDragRef = React.useRef<(() => void) | null>(null)
  React.useEffect(() => {
    if (shownFullScreen) return
    layerDragRef.current?.()
    layerDragRef.current = null
  }, [shownFullScreen])
  React.useEffect(() => () => layerDragRef.current?.(), [])
  React.useEffect(() => {
    const frame = fullScreenRef.current
    if (!shownFullScreen || !frame || frame.contains(document.activeElement)) return
    // Opened from a hub's list (home's Recent, Inbox's: rail/selected-place.ts
    // HUB_PLACE_ATTR) with the focus still there: the keys stay with the list,
    // so J / K flip on to the next item (Liam, 11-23).
    // So does a section's name in the left column, pressed with a key (rail/app-rail.tsx).
    const take = () => {
      if (!frame.contains(document.activeElement) && !document.activeElement?.closest('[data-hub-place], [data-keep-focus]')) frame.focus({ preventScroll: true })
    }
    // From the side menu, last: after the page is in front and the chat beside it.
    if (inPageSteps()) return afterPaint(take, 3)
    take()
  }, [shownFullScreen])

  // ⌘/Ctrl+[ and ] walk the card's history: the card the focus is in, or the
  // one a narrow host has full screen. One window listener for every card (history-keys.ts), not one each.
  React.useEffect(() => {
    return addHistoryKeyHandler((e) => {
      const delta = isHistoryKey(e)
      if (delta === null || e.defaultPrevented || onTrail) return
      if (!cardOwnsHistoryKeys({ elements: [frameRef.current, fullScreenRef.current], fullScreen })) return
      e.preventDefault()
      history.go(delta)
    })
  }, [fullScreen, history, onTrail])

  // `spec` as it is now, for what reads it later (a minimize).
  const specRef = React.useRef(spec)
  React.useLayoutEffect(() => {
    specRef.current = spec
  })
  // Out of full screen as a minimize the person asked for (an empty
  // press: EmptyPressMinimizes): the flight into the tile first, the store
  // letting it go a frame later (minimized-card.ts minimizeSoon; Liam, 11-11:
  // "its better but the animation isnt as smooth"). At once where it would
  // not minimize (below `md`, no tile).
  const minimizeFromFullScreen = React.useCallback(() => {
    minimizeSoon({ id: toolCallId, spec: specRef.current, store }, fullScreenFrameRef.current, () => {
      if (store.fullScreen() !== toolCallId) return
      // The live capture's goes into the tile like any other panel, not back to its notepad (Liam, 11-16).
      if (store.docked() === toolCallId) store.setDockAway(true)
      store.exitFullScreen()
    })
  }, [store, toolCallId])

  // The live capture's notepad minimizes like any other panel (Liam, 11-16:
  // "you should be able to click anywhere and minimize the active capture
  // panel like you can with any other panel"): a press anywhere outside it
  // that is not on a control (outside-card-press.ts isOutsideDockPress) puts
  // it in the tile at the bottom left, and its dock slides it away. The press
  // still does what it did: the chat beside the notepad is live. One window
  // listener, there only while the notepad is out.
  // A press on the window's drag surface (the desktop app's top bar strip,
  // the rail's corner) minimizes it only at its end, and only when it was a
  // click: a press that moves the window keeps it out (window-drag-press.ts;
  // Liam, 11-26).
  React.useEffect(() => {
    if (!docked || dockAway) return
    let following: (() => void) | null = null
    const minimize = () => {
      minimizeCard({ id: toolCallId, spec: specRef.current, store }, frameRef.current, { fly: false })
      const tile = minimizedCard()
      // Only with a tile to bring it back from (none below `md`): never out of reach.
      if (tile?.id === toolCallId && tile.store === store) store.setDockAway(true)
    }
    const onPress = (e: PointerEvent) => {
      following?.()
      following = null
      if (e.button !== 0 || e.defaultPrevented) return
      if (frontCard() || !minimizesIntoTile() || popoverLayerOpen() || !isOutsideDockPress(e.target, frameRef.current)) return
      if (isWindowDragPress(e.target)) {
        following = followWindowDragPress(e, () => {
          following = null
          if (!frontCard() && !popoverLayerOpen()) minimize()
        })
        return
      }
      minimize()
    }
    window.addEventListener('pointerdown', onPress, true)
    return () => {
      following?.()
      window.removeEventListener('pointerdown', onPress, true)
    }
  }, [docked, dockAway, store, toolCallId])
  // Minimized, it is out of sight only while the tile holds it: the tile
  // cleared or taken by another card, its notepad comes back (a capture that
  // is recording is never out of reach).
  React.useEffect(() => {
    if (!dockAway || fullScreen) return
    const check = () => {
      const tile = minimizedCard()
      // No tile shows without the app rail (a narrow window): the notepad comes back there too.
      if (!tile || tile.id !== toolCallId || tile.store !== store || !minimizesIntoTile()) store.setDockAway(false)
    }
    check()
    const stop = subscribeMinimized(check)
    window.addEventListener('resize', check)
    return () => {
      stop()
      window.removeEventListener('resize', check)
    }
  }, [dockAway, fullScreen, store, toolCallId])

  // Esc never leaves a page (Liam, 12-28: it closes an open email or a
  // pop-up, and otherwise the person stays where they are). A card a narrow
  // host (the bot bubble, a run chat) opened over the window is a pop-up: Esc
  // puts that one back, unless a popover inside it is open.
  React.useEffect(() => {
    if (!fullScreen || host.wide) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented || anotherLayerOpen()) return
      minimizeFromFullScreen()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [fullScreen, host.wide, minimizeFromFullScreen])

  // Full screen, it is the card in front for the app rail (front-card.ts):
  // the rail lights its page, Home or New put it back, and beside the rail
  // the chat under its layer stops painting. From the moment it is asked for
  // (a parked page still waking counts), so the rail answers the click at
  // once. Before paint, so a switch from one page to the next never shows a
  // frame of the chat between them.
  React.useLayoutEffect(() => {
    if (!fullScreen) return
    const hold = () => holdFrontCard({
      id: toolCallId,
      spec,
      history,
      close: () => {
        if (store.fullScreen() === toolCallId) store.exitFullScreen()
      },
      minimize: minimizeFromFullScreen,
      // A page that keeps its place itself (a flow's editor) goes back by its own breadcrumb.
      toTop: () => {
        if (!history.toTop()) backRef.current?.go()
      },
    })
    // From the side menu it takes the front a frame after it is drawn over the chat.
    if (!inPageStepsOverChat()) return hold()
    let release = () => {}
    const cancel = afterPaint(() => {
      release = hold()
    })
    return () => {
      cancel()
      release()
    }
    // `spec` as it went full screen: a card's kind never changes under its id,
    // and a reply's spec may be a new object each render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fullScreen, toolCallId, store])

  // Leaving full screen, however it goes (an empty press, its X, Home,
  // Minimize, a send, another card taking the front), it minimizes into the
  // tile at the bottom left (./minimized-card.ts; Liam, 11-11): told the
  // moment its store lets it go, while its frame is still on screen for the
  // flight's copy. Its fate is otherwise as before (back in its message, or
  // its place); the tile is a shortcut to it. Before paint, so no exit is missed.
  React.useLayoutEffect(() => {
    if (!shownFullScreen) return
    let left = false
    return store.subscribe(() => {
      if (left || store.fullScreen() === toolCallId) return
      left = true
      // Back or Forward put it away: no flight into the tile.
      minimizeCard({ id: toolCallId, spec: specRef.current, store }, fullScreenFrameRef.current, { fly: !appTrail.isLanding })
    })
  }, [shownFullScreen, store, toolCallId])
  // Brought back from the tile: its copy grows into the frame
  // (lib/chat/tile-flight.ts), landed here as it shows: the frame hidden till
  // the copy reaches it, shown in that frame.
  React.useLayoutEffect(() => {
    if (!shownFullScreen) return
    return landTileFlight(minimizedFlightKey(toolCallId), fullScreenFrameRef.current)
  }, [shownFullScreen, toolCallId])
  // Gone (its chat let its cards go): the tile checks its card still is.
  React.useEffect(() => () => void window.setTimeout(recheckMinimized, 0), [])

  // In the workspace's words ("12 jobs" in a service business: src/lib/editions/words.ts).
  const edition = useWorkspaceEdition()
  const label = `${countText(spec, liveCount, edition)} · ${spec.title}`
  // The page, drawn again only when what it is given changes or the store
  // redraws this card (`drawn`): the frame's own changes (its count, near or
  // far, dormant) leave a heavy page be, mid-scroll too.
  const focused = fullScreen || focusWithin
  const onClose = React.useCallback(() => store.collapse(toolCallId), [store, toolCallId])
  const body = React.useMemo(
    () => (
      <React.Suspense fallback={<div className="p-4 text-xs text-muted-foreground">Loading…</div>}>
        <CardHistoryProvider value={history}>
        <CardHeaderSlotsProvider value={slots}>
        <CardBody
          toolCallId={toolCallId}
          spec={spec}
          store={store}
          fullScreen={fullScreen}
          focused={focused}
          onCount={setLiveCount}
          onClose={onClose}
        />
        </CardHeaderSlotsProvider>
        </CardHistoryProvider>
      </React.Suspense>
    ),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `drawn`: the page redraws whenever the card would have
    [history, slots, toolCallId, spec, store, fullScreen, focused, onClose, drawn],
  )

  // The page's React home, which never moves: its node is moved instead
  // (BodySlot). Focus inside it still reaches here, for the inline card's
  // focusWithin, whichever frame its node sits in.
  const bodyAnchor = (
    <div hidden data-card-body-anchor="" onFocus={onFrameFocus} onBlur={onFrameBlur}>
      {bodyHost && bodyMounted ? createPortal(body, bodyHost, 'body') : null}
    </div>
  )

  // Listen mode reads what the card shows (an email, a document): the card in
  // front (full screen) is the one it reads and pulses around. The pulse fills
  // the frame it is drawn in, header and page together, as one card.
  const pulse = <ListenFramePulseHere focused={fullScreen} drawn />

  // A page the person opened, full screen (kept, not the live capture's
  // notes): closed from its header. A card from the chat closes with its
  // Minimize, under it: back into its message.
  const pageClose = kept && shownFullScreen && !dockMatch
  const renderHeader = (island: boolean) => {
    // The title and the controls only: the count and the card's number are
    // the agent's business (its note), not the reader's. A container, for the
    // page's own controls in its slots.
    // Back and Forward lead it, as they led a window's header; full screen
    // beside the rail they are the rail header's, for the whole app
    // (Liam, 11-21), so not here too.
    // Beside the rail full screen (headerIsland): up on the sky above the
    // card, two glass pills in the window's top row, level with the rail's
    // header (sky-header-row.tsx; Liam, 11-23: "Lets try G"), the title's at
    // the card's left edge, the controls' at its right. Its controls are 24px
    // (card-header-button.ts), concentric in the pill's round end. A press on
    // either is the card's, never an outside press.
    const title = (
      <>
        {/* The live capture's notes in the wide layout's column: their own steps (the rail's pair is the window's). */}
        {columnHeader !== null && <OwnHistoryButtons history={history} />}
        <div ref={leftSlotRef} data-card-header-slot="left" className="flex shrink-0 items-center empty:hidden" />
        <KindIcon spec={spec} className="size-3.5 shrink-0 text-muted-foreground" />
        {titleText(island)}
      </>
    )
    if (island) {
      return (
        <SkyHeaderRow data-card-header="" data-card-header-island="">
          {/* In a narrow header the title gives way three times as fast as the controls' pill, so the controls stay in the card. */}
          <div data-card-header-pill="title" className={cn(SKY_PILL, 'min-w-0 shrink-[3] gap-2 pl-3.5 pr-4')}>
            {title}
          </div>
          {/* Hidden while it holds no control (a card from the chat with no page controls: its Minimize is under it).
              Interactive (listen mode, the desktop app) leads it, the same toggle as the top bar's at the header's
              24px, as its other controls (Liam, 11-23: "that button also shows in the header so it's not a
              different thing"); first, so the page's controls and Minimize never move as it comes and goes. */}
          <div data-card-header-pill="controls" className={cn(SKY_PILL, 'ni-header-controls -mr-[var(--sky-reserve,0px)] ml-auto min-w-0 shrink gap-0.5 px-2 [&:not(:has(button))]:hidden')}>
            <ListenModeToggle variant="header" />
            {controls}
          </div>
        </SkyHeaderRow>
      )
    }
    return (
      <div data-card-header="" className="@container relative z-20 flex h-10 shrink-0 items-center gap-2 border-b px-4">
        <div className={cn('flex shrink-0 items-center', shownFullScreen && 'md:[html[data-app-rail]_&]:hidden')}>
          <CardHistoryButtons history={onTrail ? trailWalk : history} />
        </div>
        {title}
        <div className="ml-auto flex min-w-0 items-center gap-0.5">{controls}</div>
      </div>
    )
  }
  const backButton = (to: CardHeaderBack, className: string) => (
    <button
      type="button"
      onClick={to.go}
      aria-label={to.label}
      title={to.label}
      data-card-header-back=""
      className={cn(
        'block h-6 shrink-0 truncate rounded leading-6 text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none',
        className,
      )}
    >
      {spec.title}
    </button>
  )
  const titleText = (island: boolean) =>
      openRecord?.label ? (
        // A record open over the page: the page, then the record, one line.
        <div data-card-header-trail="" className="flex min-w-0 flex-1 items-center gap-1.5 text-[13px]">
          {recordBack ? backButton(recordBack, 'max-w-[40%]') : <span className="max-w-[40%] shrink-0 truncate text-muted-foreground">{spec.title}</span>}
          <ChevronRight aria-hidden className="size-3.5 shrink-0 text-muted-foreground/60" strokeWidth={1.75} />
          <EntityIcon kind={openRecord.type} size="sm" />
          {openRecord.ref && <span className="shrink-0 font-mono text-[11px] text-muted-foreground">{openRecord.ref}</span>}
          <span className="min-w-0 truncate font-medium">{openRecord.label}</span>
        </div>
      ) : (
        // In the island the title gives way (truncates) before the controls do: they keep the far end.
        // A place inside the page (CardHeaderTrail) follows it, the title then the way back to the page.
        <div data-card-header-title="" className={cn('ni-card-title flex items-center gap-1.5 text-[13px]', island ? 'min-w-0' : 'min-w-[6rem] flex-1 sm:flex-none')}>
          {back ? (
            backButton(back, 'max-w-[12rem]')
          ) : recordBack ? (
            // A record with no name to show yet (an action opened from the calendar).
            backButton(recordBack, 'max-w-[12rem]')
          ) : (
            // Hidden while the page names itself in the title slot (CardHeaderTitle: the calendar's dates).
            <span className="ni-card-title-name min-w-0 truncate font-medium">{spec.title}</span>
          )}
          {!back && <span ref={titleSlotRef} data-card-header-slot="title" className="ni-card-title-slot flex min-w-0 items-center truncate font-medium empty:hidden" />}
          {back && <ChevronRight aria-hidden className="size-3.5 shrink-0 text-muted-foreground/60" strokeWidth={1.75} />}
          <div ref={trailSlotRef} data-card-header-slot="trail" className="flex min-w-0 items-center gap-1.5 empty:hidden" />
        </div>
      )
  const controls = (
    <>
      {/* No Save as view here (Liam, 11-21: "remove this save button from
          every page"): a list's changes are saved from its toolbar (Save
          as new view, view-toolbar.tsx). */}
      <div ref={rightSlotRef} data-card-header-slot="right" className="ni-header-right-slot flex shrink-0 items-center empty:hidden" />
      {/* The live capture's notepad: Full screen here in its header, not
          round over its corner (Liam, 11-20: nothing floats at the foot of
          the capture's page; its corner sat on the page's last row). */}
      {dockMatch && !fullScreen && !inColumn && (
        <button
          type="button"
          onClick={() => store.enterFullScreen(toolCallId)}
          aria-label="Full screen"
          title="Full screen"
          data-card-header-fullscreen=""
          className={cn('ml-1 grid size-6 shrink-0 place-items-center', CARD_HEADER_ICON_BUTTON)}
        >
          <Maximize2 className="size-3.5" strokeWidth={1.75} />
        </button>
      )}
      {/* A page the person opened (the app rail, `/`): its one way out, here
          in its own header (Liam, 11-09: the floating X "feels so out of
          place", and Minimize did the same as it). Minimize's icon, not an X
          (Liam, 11-23): it never closes the page, it flies into its tile. */}
      {pageClose && (
        <button
          type="button"
          // As an empty press: its flight into the tile first (minimizeFromFullScreen), one sequence whatever closes it.
          onClick={minimizeFromFullScreen}
          aria-label="Minimize"
          title="Minimize"
          data-testid="card-close"
          data-card-header-close=""
          className="ml-1 grid size-6 shrink-0 place-items-center rounded-full text-muted-foreground transition-colors hover:bg-foreground/[0.06] hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none"
        >
          <Minimize2 className="size-3.5" strokeWidth={1.75} />
        </button>
      )}
    </>
  )
  // One header drawn at a time (its slots are one pair of hosts): the island
  // full screen beside the rail, else the row at the card's top.
  const header = renderHeader(false)

  const pill = (
    <button
      type="button"
      data-chat-card-pill={toolCallId}
      onClick={() => (host.wide ? store.expand(toolCallId) : store.enterFullScreen(toolCallId))}
      className="inline-flex max-w-full items-center gap-2 self-start rounded-full border bg-background/60 px-3 py-1 text-xs text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
    >
      <KindIcon spec={spec} className="size-3.5 shrink-0" />
      <span className="truncate">{opened ? 'Opened' : 'Showed'} {label}</span>
    </button>
  )

  // What the card is, on its roots (data-chat-card / data-chat-card-fullscreen),
  // for UI automation (src/lib/automation/README.md): its kind, and a list's entity.
  const kindAttrs = { 'data-card-kind': spec.kind, 'data-card-entity': spec.kind === 'list' ? spec.entity_type : undefined }
  // The docked capture's goes back to its notes; a card from the chat, into its message.
  const minimizeLabel = dockMatch ? 'Back to notes' : 'Back into the chat'
  const sizes = pageClose ? FULL_SCREEN_PAGE : FULL_SCREEN_WITH_CONTROLS

  const overlay = !shownFullScreen
    ? null
    : // The whole window, over the top bar and the composer too (the layer
      // sits on <body>); beside the rail, above the main chat's composer,
      // which stays on screen (FULL_SCREEN_LAYER_STYLE).
      createPortal(
          <div
            ref={fullScreenRef}
            data-chat-card-fullscreen={toolCallId}
            {...kindAttrs}
            // Takes the focus when it opens, so the page's keys (a mail card's
            // j/k, Esc) are the card's until the person clicks elsewhere.
            tabIndex={-1}
            // Everything behind the card goes soft and grey (tailwind.css), so
            // the card is what's in focus. z-50 (CARD_LAYER_Z) like Radix's popovers, which
            // open after it and so paint over it. In the dashboard it starts
            // at the app rail's edge (--app-rail-w), past the page panel while
            // it shows (--page-panel-w: the panel stays clickable beside it,
            // never under the layer), and, beside the rail, has
            // no veil (`card-page-layer`): the page sits on the app's own
            // background and the rail stays at hand.
            // pt-14 below `md` (clear of the Mac app's traffic lights, no rail
            // header there); from `md` up the layer starts under the rail's
            // header already, and beside the rail its padding takes the
            // card's top to the side panels' top (Liam, 11-11;
            // FULL_SCREEN_LAYER_STYLE says the arithmetic), and its bottom is
            // the composer's top (--composer-reserve; Liam, 11-11). A call
            // the person is in keeps its edge of the window (--call-dock-w
            // at the right, --call-dock-b at the bottom: src/lib/team-calls/
            // call-place.ts; Liam, 11-18), and the layer ends there, its
            // wide side padding given up beside the call's column. Beside the
            // rail the card takes the room too, a panel's gap from each side
            // (Liam, 11-21: "the width of the entire panel could be larger").
            className="card-focus-backdrop card-page-layer fixed top-0 bottom-[var(--call-dock-b,0px)] right-[var(--call-dock-w,0px)] flex flex-col items-center px-4 pb-6 pt-14 outline-none sm:px-16 sm:[html[data-call-dock]_&]:px-4 md:[html[data-app-rail]_&]:px-2.5 md:pt-2 md:[html[data-app-rail]_&]:[--card-layer-top:min(var(--app-header-bottom,0px),var(--card-panel-top))] md:[html[data-app-rail]_&]:pt-[calc(var(--card-panel-top)_-_var(--card-layer-top))] left-[var(--app-rail-w,0px)] md:[html[data-app-rail]_&]:left-[calc(var(--app-rail-w,0px)_+_var(--page-panel-w,0px))] md:[html[data-app-rail]_&]:bottom-[calc(var(--composer-reserve,0px)_+_var(--call-dock-b,0px))]"
            style={FULL_SCREEN_LAYER_STYLE}
            // A press anywhere outside the card (the space all round, beside
            // the button under it) puts it back in its message. From `md` up
            // beside the rail the app's one rule for empty presses took it
            // already (outside-card-press.ts isEmptyAppPress, before this,
            // the press prevented): never twice.
            onPointerDown={(e) => {
              layerDragRef.current?.()
              layerDragRef.current = null
              if (e.nativeEvent.defaultPrevented || isFollowedDragPress(e.nativeEvent)) return
              if (!isOutsideCardPress(e, fullScreenFrameRef.current)) return
              // Its window-drag strip (below): put back only at the end of a click, never prevented (window-drag-press.ts).
              if (isWindowDragPress(e.target)) {
                layerDragRef.current = followWindowDragPress(e.nativeEvent, () => {
                  layerDragRef.current = null
                  if (store.fullScreen() === toolCallId && !popoverLayerOpen()) store.exitFullScreen()
                })
                return
              }
              e.preventDefault()
              store.exitFullScreen()
            }}
          >
            {/* Below `md` the layer covers the whole window, the top bar's
                drag strip too: its own, over its top (the traffic lights'
                band, the desktop app only), so the window moves with a card
                in front (Liam, 11-26). Under Interactive's capsule (z-10).
                Beside the rail the top bar's strip is above the layer. */}
            <WindowDragStrip className="bottom-auto h-14 md:hidden" />
            {/* No floating X (Liam, 11-09: "feels so out of place"): a page
                closes from its header, a card from the chat with Minimize
                under it, and either with Esc or a press outside it.
                Interactive: in the header's controls pill beside the rail,
                its own capsule otherwise. */}
            {!headerIsland && <FullScreenInteractive />}
            <div className={FULL_SCREEN_STAGE}>
            <div className={cn(FULL_SCREEN_COLUMN, 'relative')} style={sizes.column}>
              <div ref={fullScreenFrameRef} {...{ [CARD_FRAME_ATTR]: '' }} className={cn('relative flex w-full flex-col overflow-hidden shadow-2xl', CARD_GLASS_FRAME)} style={sizes.frame}>
                <CardGlass />
                {!headerIsland && header}
                <BodySlot host={bodyHost} className="relative z-10 min-h-0 flex-1" />
                {pulse}
              </div>
              {/* Beside the rail: up on the sky above the card, level with the rail's header (sky-header-row.tsx). */}
              {headerIsland && renderHeader(true)}
              {/* Minimize: for a card from the chat (back into its message) or
                  the capture's notes; a page the person opened has its X in
                  its header instead (Liam, 11-09: the two did the same). */}
              {!pageClose && (
                <div className={FULL_SCREEN_CONTROLS}>
                  <OverlayButton
                    label={minimizeLabel}
                    onClick={() => {
                      // "Back to notes": the notepad, wherever it was.
                      store.setDockAway(false)
                      store.exitFullScreen()
                    }}
                    testId="card-minimize"
                  >
                    <Minimize2 className="size-4" strokeWidth={2} />
                  </OverlayButton>
                </div>
              )}
            </div>
            </div>
          </div>,
          document.body,
        )

  // The card in its frame, as it draws in its message: its glass, its header
  // (Back and Forward, the title, the page's controls in its slots, Save as
  // view), its page and its round Full screen and Close over its corner. In
  // the live capture's notepad (`inDock`) the same card fills the dock's spot,
  // without Close (it leaves only when the capture ends) and with Full screen
  // in its header instead of over its corner.
  const frame = (inDock: boolean) => (
    <div
      ref={frameRef}
      data-chat-card={toolCallId}
      {...kindAttrs}
      {...(inDock ? { 'data-chat-card-docked': '' } : {})}
      // Open in its message: the reply's line about it rides its foot (tailwind.css, data-chat-panel).
      {...(!inDock && !shownFullScreen ? { 'data-chat-panel': 'card' } : {})}
      // Focusable, so a click on the card (or a focus nothing inside can
      // hold any longer) keeps the focus in it, and its keys with it.
      tabIndex={-1}
      onFocus={onFrameFocus}
      onBlur={onFrameBlur}
      // The message column holds at 80% of the reading column when it has a
      // card (chat-message.tsx), so 125% of it is the column's full width.
      // An opened card's message already spans the column.
      className={cn(
        'relative max-w-none overflow-hidden outline-none',
        CARD_GLASS_FRAME,
        inDock ? 'h-full w-full' : opened ? 'w-full' : 'w-[125%]',
      )}
      // Still its page while a dormant page wakes in it to go full screen.
      style={inDock || shownFullScreen ? undefined : { height: INLINE_CARD_HEIGHT }}
    >
      <CardGlass />
      {shownFullScreen ? (
        <div className="relative z-10 flex h-10 items-center gap-2 px-4 text-xs text-muted-foreground">
          <LayoutList className="size-3.5" strokeWidth={1.75} />
          <span className="truncate">{label} · full screen</span>
          <button type="button" onClick={() => store.exitFullScreen()} className="ml-auto rounded-full px-2.5 py-1 transition-colors hover:bg-foreground/[0.06] hover:text-foreground">
            Put back
          </button>
        </div>
      ) : (
        <div className="relative z-10 flex h-full min-h-0 flex-col">
          {inDock && columnHeader ? createPortal(renderHeader(true), columnHeader) : header}
          <BodySlot host={bodyHost} className="min-h-0 flex-1" dormant={!inDock && dormant ? (sleeping ? 'asleep' : 'waking') : undefined} />
          {pulse}
          {/* Over the pulse; between them, the page underneath still takes
              its clicks. */}
          {/* Docked, Full screen is in the header and there is no Close. */}
          {!inDock && (
            <div className="pointer-events-none absolute bottom-3 right-3 z-30 flex items-center gap-2">
              <OverlayButton label="Full screen" onClick={() => store.enterFullScreen(toolCallId)}>
                <Maximize2 className="size-4" strokeWidth={2} />
              </OverlayButton>
              <OverlayButton label="Close" onClick={() => store.collapse(toolCallId)} testId="card-close">
                <X className="size-4" strokeWidth={2} />
              </OverlayButton>
            </div>
          )}
        </div>
      )}
    </div>
  )

  if (kept) {
    // Between visits the kept page waits out of sight at its full-screen size
    // (visibility hidden keeps its layout: a detached node would measure zero
    // and a virtual list or a ResizeObserver inside it would empty out), then
    // goes dormant (display: none) until it is wanted again, and wakes here.
    // Docked: the card itself, in the live capture's notepad spot beside the chat.
    return (
      <ListenFrameRegistry>
        {bodyAnchor}
        {dockHost ? createPortal(frame(true), dockHost, `dock:${toolCallId}`) : null}
        {parked && (
          <div
            aria-hidden
            inert
            data-card-parked={toolCallId}
            {...(dormant ? { 'data-card-dormant': sleeping ? '' : 'waking' } : {})}
            className="pointer-events-none invisible fixed left-[-200vw] top-0 overflow-hidden"
            style={{ width: parkedSize.width, height: parkedSize.height, ...(sleeping ? { display: 'none' } : {}) }}
          >
            <BodySlot host={bodyHost} className="h-full min-h-0" />
          </div>
        )}
        {overlay}
      </ListenFrameRegistry>
    )
  }

  if (collapsed) return (
    <ListenFrameRegistry>
      {bodyAnchor}
      {pill}
      {overlay}
    </ListenFrameRegistry>
  )

  return (
    <ListenFrameRegistry>
      {bodyAnchor}
      {frame(false)}
      {overlay}
    </ListenFrameRegistry>
  )
}
