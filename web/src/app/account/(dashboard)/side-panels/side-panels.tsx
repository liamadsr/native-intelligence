'use client'

/**
 * The side panel beside the main chat (Liam, 10-15: "make it a lot more
 * smoother so that they all fit nicely"), on its right, with two views
 * (Liam, 11-11: "move the for you cards to the right hand side panel then you
 * should be able to switch between the agent browser and context cards and
 * the for you cards but you can't see both at the same time"):
 *
 *   panel    its sections (below), the default view.
 *   For you  the cards the bots bring you (chat/for-you-column.tsx
 *            ForYouView, components/attention/for-you-column-panel.tsx),
 *            filling the panel's width, down to its bottom, then scrolling.
 *            Only while it has cards: the panel saved on For you with none
 *            is off screen (side-panel-store.ts rightShown), the chat with
 *            its room back, and comes back on For you with the next card.
 *            A coding agent's work is never here (Liam, 11-20): on Code the
 *            panel's two views are the Code view's own For you (only that
 *            work, opened by the For you button there) and the selected
 *            coding chat's details (code-chat-sections.tsx).
 *
 *   One way in   two buttons side by side in the top bar's right header
 *                (side-panel-toggles.tsx), one per view: each opens the
 *                panel on its view, swaps to it, or closes the panel while
 *                its view shows, and is lit only while its view is on
 *                screen. ⌘\ opens and closes the panel on the view it had;
 *                Esc closes it while the focus is inside it, the focus back
 *                on the button of the view that showed.
 *   One motion   the panel slides in and out on a transform (PANEL_SLIDE_MS,
 *                none under reduced motion); width, left and grid columns are
 *                never animated. Switching views swaps them in place with no
 *                motion at all (Liam: the less movement in the app, the
 *                better).
 *   One plan     space-plan.ts decides, from the row's width and where the
 *                chat's content stands, whether the panel makes room (it fits
 *                in the free space beside the content and the chat does not
 *                move at all, or the content moves by just the shortfall,
 *                once, never animated) or floats over the chat's edge. Where
 *                the chat moves, its scroll keeps its distance from the
 *                bottom (side-panel-store.ts captureChatAnchor /
 *                restoreChatAnchor).
 *   No remounts  the panel mounts on its first open and then stays mounted,
 *                hidden off-screen and `inert`, so its rows and a steer half
 *                typed survive closing it; inside it each view mounts on its
 *                first showing and then stays mounted, `hidden` and inert
 *                while the other shows.
 *   No flaps     (Liam, 10-16: "it shouldn't feel like you have two side
 *                panels; you just have floating cards") the panel draws no
 *                box of its own: an invisible, click-through column
 *                (pointer-events: none) of floating cards that take the
 *                pointer, on the For you cards' surface
 *                (components/attention/card-skin.ts: solid, no backdrop blur
 *                over the moving sky).
 *
 * The sections, each only when it has something (Liam's "hide
 * empty widgets"), except the agent's own: Computer, always (Liam, 10-24: the
 * agent card always shows; with no cloud browser yet its computer row offers
 * to start one, and the agent's first browsing fills it in) (computer-section.tsx,
 * open by default: its preview is the point; its row is the agent's, with its
 * bot and name, as Dots' agent card; its bot and the settings icon at its far
 * right open the agent's editor, its name and look; a Call under its row
 * starts voice mode (on the desktop); always first, and the one card that
 * can't be moved),
 * Agents while anything runs, Plan when the main chat has
 * one, Context once the main chat's conversation has a measured size
 * (context-section.tsx), Environment while the main chat has one (a Mac or a
 * cloud environment, environment-section.tsx), Connections always. So the last run
 * settling never empties the panel
 * under the cursor: Connections stays. Each is a card that reads, closed, as
 * one row (Liam, 10-16, the Claude app's right panel: "you can see things at
 * a high level then you can open them"): its title, a chevron and a one-line
 * summary (card-heading.tsx), opened in place, remembered per device. They
 * stand in the person's order (dragged by the row's ⋮⋮ handle, card-drag.ts,
 * or ⌥↑ / ⌥↓ on it; remembered, a hidden card keeping its slot), Agents ·
 * Plan · Context · Environment · Connections until then.
 *
 * Flat cost: the sections read and poll only while they are on screen (the
 * panel open on them, never while For you shows): no timer but the Agents
 * section's once-a-minute elapsed redraw while its rows show, the computer's
 * 15 s read and the environment's 30 s read while the sections show and the
 * page is visible (the connections refresh when the sections show, on
 * window focus while they do, and after a connect returns; the context when
 * they show and after each reply), no idle
 * animation (the computer card's bot moves only while someone is watching:
 * agent-orb/agent-orb.tsx); the row re-renders only when the panel's mode changes, never per
 * frame of a resize (a resize that only changes how far the content moves
 * sets the strip's margins on the row's CSS variables, no render).
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties, type KeyboardEvent, type ReactNode, type RefObject } from 'react'
import { afterPaint, inPageStepsOverChat } from '@/lib/chat-cards/page-steps'
import { cn } from '@/lib/utils'
import { useAppLayout, useChatSize } from '@/components/use-app-layout'
import { frontCard, subscribeFrontCard } from '@/components/chat-cards/front-card'
import { mediaMatches, subscribeMedia } from '@/lib/media-query'
import { MIN_WIDE_MAIN_PX, WIDE_COLUMNS, setStudioInColumn, columnWidth, subscribeColumns } from '@/lib/wide-columns'
import { ColumnResizeHandle } from '../column-resize-handle'
import { useHotkeys } from '@/lib/hotkeys'
import { useConnections } from '@/lib/integrations/use-connections'
import { FLOATING_CARD_CLASS } from '@/components/attention/card-skin'
import { CodeChatPanel } from './code-chat-sections'
import { setNavSlot, useNavColumn } from '../page-panel/nav-slots'
import { useOptionalAgentWorkShared } from '@/components/work/agent-work-provider'
import { ForYouView, useForYouEntries } from '../chat/for-you-column'
import { CardHeading, type SummaryTone } from './card-heading'
import { AgentsSection, PlanSection, planHeaderCount, useAgentsSummary } from '../chat/chat-widgets'
import { useChatFeed } from './chat-feed'
import { ConnectionsSection, connectionsSummary } from './connections-section'
import { EnvironmentSection, useEnvironmentCard } from './environment-section'
import { ContextSection, contextSummary } from './context-section'
import { ComputerSection, agentOrbState, agentSummary } from './computer-section'
import { AgentEditButton, AgentEditorHost, AgentOrbButton } from '@/components/bots/agent-editor'
import { AgentCallButton } from '@/components/bots/agent-call-button'
import { useComputer, useComputerPolling } from '@/lib/cloud-browser/computer-client'
import { useAssistantName } from '@/lib/voice/assistant-name-store'
import { useChatContext } from '@/lib/chat/context-client'
import {
  CHAT_THREAD_SELECTOR,
  codeChangesShown,
  getServerSidePanelState,
  getSidePanelState,
  moveSection,
  restoreChatAnchor,
  rightShown,
  setCodeDetailsOpen,
  setConnectionsAttention,
  setForYouContent,
  setRightPanelOpen,
  shownView,
  setMainFilled,
  noteColumnHidden,
  setColumnTight,
  selectSideTab,
  setSideColumn,
  sideCover,
  subscribeSidePanels,
  closeCover,
  toggleRightPanel,
  toggleSidePanelView,
  type SectionId,
  type SidePanelState,
  type SidePanelView,
} from './side-panel-store'
import {
  CHANGES_PANEL_WIDTH_PX,
  CHAT_CONTENT_MAX_PX,
  NO_PANELS,
  PANEL_GUTTER_PX,
  PANEL_SLIDE_MS,
  RIGHT_PANEL_WIDTH_PX,
  planKeyOf,
  planColumns,
  planSpace,
  type PanelMode,
  type SpacePlan,
} from './space-plan'
import { TOP_BAR_RIGHT_INSET_PX } from '../top-bar/insets'

export function useSidePanelState(): SidePanelState {
  return useSyncExternalStore(subscribeSidePanels, getSidePanelState, getServerSidePanelState)
}

/**
 * Where the panels go in a row this wide, as the store says they are: the
 * right one on screen while open, on the sections or on For you with cards
 * (rightShown); the page panel beside the navigation while it has something
 * to show, is open (its button in the rail's header, Liam 11-11; open by
 * default) and the capture's notepad doesn't hold the left. The page panel
 * as the device remembered it shows only where it makes room; opened by
 * hand this session (pagePanelFloatOk) it floats where there's none, and
 * a page's sub-nav with its card in front (pagePanelPage) shows while open,
 * room or not, before the right panel (space-plan.ts leftPinned).
 * `content` is the chat's widest content (measureChatContent), `was` the
 * plan in force (the hysteresis). `columns`: the wide layout, where the panels
 * are columns of the window (space-plan.ts planColumns).
 */
export function planFor(
  width: number,
  state: Pick<SidePanelState, 'rightOpen' | 'view' | 'forYouContent' | 'captureDock'> &
    Partial<Pick<SidePanelState, 'pagePanel' | 'pagePanelOpen' | 'pagePanelFloatOk' | 'pagePanelPage' | 'column' | 'columnHidden' | 'pageTab' | 'mainFilled' | 'cover' | 'chatKind' | 'codeDetailsOpen' | 'codeChanges'>>,
  { content, was = null, columns = false }: { content?: number; was?: SpacePlan | null; columns?: boolean } = {},
): SpacePlan {
  // The wide layout's left column is the app's navigation: there on every page.
  const left = columns ? state.pagePanelOpen !== false : !!state.pagePanel && state.pagePanelOpen !== false && !state.captureDock
  return (columns ? planColumns : planSpace)({ width, right: !state.mainFilled && rightShown(state), rightWidth: columns ? columnWidth('right') : rightPanelWidth(state), leftWidth: columns ? columnWidth('list') : undefined, left, leftFloat: !!state.pagePanelFloatOk, leftPinned: !!state.pagePanelPage, content, dock: state.captureDock, was })
}

/** How wide the right panel is: wider while it shows a coding chat's Changes (space-plan.ts CHANGES_PANEL_WIDTH_PX). */
export function rightPanelWidth(state: Parameters<typeof codeChangesShown>[0]): number {
  return codeChangesShown(state) ? CHANGES_PANEL_WIDTH_PX : RIGHT_PANEL_WIDTH_PX
}

/** The row's CSS variables holding the chat strip's margins (dashboard-shell.tsx reads them). */
/** Its width as drawn: the same, or in the wide layout the right column's, whatever it shows (--wide-right-w: styles/app-layout-wide.css). */
export function rightPanelWidthCss(state: Parameters<typeof codeChangesShown>[0]): string {
  return `var(--wide-right-w, ${rightPanelWidth(state)}px)`
}

export const INSET_LEFT_VAR = '--side-panel-inset-left'
export const INSET_RIGHT_VAR = '--side-panel-inset-right'

/** The wide layout's own styles apply from `md` up (styles/app-layout-wide.css): a phone keeps the floating plan. */
function isColumnsWindow(): boolean {
  return typeof window !== 'undefined' && window.innerWidth >= 768
}

/**
 * How wide the chat's content stands at its cap, px: the reading column's
 * cap (--chat-reading-max, the token the conversation, the composer and the
 * inline cards share), widened by any card in the conversation reaching past
 * the column, as a share of the column (so it holds whatever the strip's
 * width is now). A kept page waiting out of sight (inert) never counts.
 */
export function measureChatContent(row: HTMLElement): number {
  const cap = parseFloat(getComputedStyle(row).getPropertyValue('--chat-reading-max')) || CHAT_CONTENT_MAX_PX
  const column = row.querySelector<HTMLElement>(CHAT_THREAD_SELECTOR)
  const box = column?.getBoundingClientRect()
  if (!column || !box || !(box.width > 0)) return cap
  const centre = box.left + box.width / 2
  let half = box.width / 2
  for (const card of column.querySelectorAll<HTMLElement>('[data-chat-card]')) {
    if (card.closest('[inert]')) continue
    const r = card.getBoundingClientRect()
    if (r.width > 0) half = Math.max(half, centre - r.left, r.right - centre)
  }
  return Math.round((cap * 2 * half) / box.width)
}

/**
 * The row's space plan. Re-planned when the store changes (a toggle, For you
 * gaining or losing its cards, the page panel gaining or losing its rows,
 * the capture's notepad docking) and as the row resizes
 * (the chat's content measured again then). A render only when a panel's
 * mode changes: a resize that only changes how far the content moves writes
 * the strip's margins on the row's CSS variables (INSET_LEFT_VAR /
 * INSET_RIGHT_VAR) straight from the ResizeObserver, so the returned plan's
 * insets are as of its last render and the row's variables are the live
 * ones. After a toggle the chat goes back to where it was from its bottom,
 * before paint.
 */
export function useSidePanelPlan(rowRef: RefObject<HTMLElement | null>): SpacePlan {
  const state = useSidePanelState()
  const stateRef = useRef(state)
  stateRef.current = state
  const wide = useAppLayout() === 'wide'
  // The row's width and the chat's content in refs: a render only when they change the modes.
  const widthRef = useRef(0)
  const contentRef = useRef(CHAT_CONTENT_MAX_PX)
  // The plan on the row now: what the hysteresis holds to.
  const appliedRef = useRef<SpacePlan>(NO_PANELS)
  const [modesTick, setModesTick] = useState(0)

  const apply = useCallback(
    (plan: SpacePlan) => {
      appliedRef.current = plan
      const row = rowRef.current
      if (row) {
        setPxVar(row, INSET_LEFT_VAR, plan.insetLeft)
        setPxVar(row, INSET_RIGHT_VAR, plan.insetRight)
        // For what stands outside the row, at the end of a full-size chat's header (styles/app-layout-wide.css).
        setPxVar(document.documentElement, '--wide-inset-right', plan.insetRight)
      }
    },
    [rowRef],
  )

  useLayoutEffect(() => {
    const el = rowRef.current
    if (!el) return
    const replan = () => {
      const next = planFor(widthRef.current, stateRef.current, { content: contentRef.current, was: appliedRef.current, columns: wide && isColumnsWindow() })
      if (planKeyOf(next) !== planKeyOf(appliedRef.current)) setModesTick((n) => n + 1)
      else apply(next)
    }
    const measure = () => {
      // The laid-out width (never the drawn one: a window gliding to a snap is drawn scaled).
      const width = el.clientWidth
      const content = measureChatContent(el)
      if (width === widthRef.current && content === contentRef.current) return
      widthRef.current = width
      contentRef.current = content
      replan()
    }
    measure()
    // A column dragged in the wide layout: the chat follows it, with no render.
    const stopColumns = wide ? subscribeColumns(replan) : undefined
    if (typeof ResizeObserver === 'undefined') return stopColumns
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    return () => {
      observer.disconnect()
      stopColumns?.()
    }
  }, [rowRef, apply, wide])

  const computed = useMemo(
    () => planFor(widthRef.current, state, { content: contentRef.current, was: appliedRef.current, columns: wide && isColumnsWindow() }),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- modesTick says the refs moved the modes
    [state, modesTick, wide],
  )
  // On the row before paint; then the chat's re-wrapped text goes back to the
  // same distance from its bottom (after a toggle, in the commit that moved it).
  useLayoutEffect(() => {
    apply(computed)
    restoreChatAnchor()
  }, [computed, apply])
  // One reference while the plan is the same, whatever re-planned it.
  const key = `${planKeyOf(computed)}|${computed.insetLeft}|${computed.insetRight}`
  // eslint-disable-next-line react-hooks/exhaustive-deps -- key is the plan
  return useMemo(() => computed, [key])
}

function setPxVar(el: HTMLElement, name: string, px: number): void {
  const value = `${px}px`
  if (el.style.getPropertyValue(name) !== value) el.style.setProperty(name, value)
}

/**
 * The slide, on the compositor (motion-reduce: none). Tailwind 4's
 * `translate-x-*` sets the separate `translate` property, not `transform`,
 * so `translate` is what transitions: a `transform` transition would never
 * run and the panel would snap.
 */
export const SLIDE_CLASS = 'transition-[translate,visibility] ease-out motion-reduce:transition-none'
export const SLIDE_STYLE: CSSProperties = { transitionDuration: `${PANEL_SLIDE_MS}ms` }

/**
 * The panel's top: just under the top bar, half a gutter after it, close
 * under its buttons (Liam, 11-09: too much space between a button and its
 * cards). The bar's blur is under it, not over it (dashboard-shell.tsx
 * ChatRow), so it's sharp from its top. Its outer side lines up with the
 * bar's buttons (top-bar/insets.ts).
 */
export const PANEL_TOP = `calc(var(--chat-top-inset, 0px) + ${PANEL_GUTTER_PX / 2}px)`

const MD_QUERY = '(min-width: 48rem)'
const subscribeMd = (onChange: () => void) => subscribeMedia(MD_QUERY, onChange)
/** Room for the three columns at their least: the list, the chat and the right one (lib/wide-columns.ts). */
const ROOM_QUERY = `(min-width: ${WIDE_COLUMNS.list.min + MIN_WIDE_MAIN_PX + WIDE_COLUMNS.right.min}px)`
const subscribeRoom = (onChange: () => void) => subscribeMedia(ROOM_QUERY, onChange)
const pageInFront = () => frontCard() !== null
const no = () => false
const yes = () => true

/** On <html> while a view covers the chat beside a page or a capture (styles/app-layout-wide.css). */
export const SIDE_COVER_ATTR = 'data-side-cover'

/**
 * The wide layout, a page or a live capture's notes in the main column: there
 * is exactly one column at their right, the chat's, and the panel's views
 * cover the chat in it (side-panel-store.ts mainFilled). Before paint, so the
 * panel's own column on Home never shows beside a page.
 */
function useOneSideColumn(state: SidePanelState): void {
  const wide = useAppLayout() === 'wide'
  const size = useChatSize()
  const md = useSyncExternalStore(subscribeMd, () => mediaMatches(MD_QUERY), no)
  const page = useSyncExternalStore(subscribeFrontCard, pageInFront, no)
  const filled = wide && md && size !== 'full' && (page || state.captureColumn)
  useLayoutEffect(() => {
    // Opened from the side menu, the chat moves beside the page a frame later (lib/chat-cards/page-steps.ts).
    if (filled && inPageStepsOverChat()) return afterPaint(() => setMainFilled(true))
    setMainFilled(filled)
  }, [filled])
  useLayoutEffect(() => () => setMainFilled(false), [])
  const room = useSyncExternalStore(subscribeRoom, () => mediaMatches(ROOM_QUERY), yes)
  useLayoutEffect(() => {
    setColumnTight(wide && !room)
  }, [wide, room])
  // At full size the chat is the main column, and the right one is as it was.
  useLayoutEffect(() => {
    if (wide && size !== 'full') noteColumnHidden(size === 'hidden')
  }, [wide, size])
  const studio = state.mainFilled && state.studioTab
  useLayoutEffect(() => {
    if (!studio) return
    setStudioInColumn(true)
    return () => setStudioInColumn(false)
  }, [studio])
  const cover = sideCover(state)
  useLayoutEffect(() => {
    if (!cover) return
    const html = document.documentElement
    html.setAttribute(SIDE_COVER_ATTR, cover)
    return () => html.removeAttribute(SIDE_COVER_ATTR)
  }, [cover])
}

/** The button that opens each view (side-panel-toggles.tsx): where Esc puts the focus back. */
const VIEW_TOGGLE_SELECTOR: Record<SidePanelView, string> = {
  panel: '[data-side-panel-toggle]',
  forYou: '[data-for-you-panel-toggle]',
  recent: '[data-side-tab][tabindex="0"]',
  studio: '[data-side-tab][tabindex="0"]',
}

/** The open view off, and the focus back on its button (Esc in it). */
export function closeSideView(): void {
  const state = getSidePanelState()
  const view = shownView(state) ?? 'panel'
  // Studio's own to close: it lets go of what was picked (components/studio/ui/StudioTab.tsx).
  if (view === 'studio') return
  if (view === 'recent') {
    // A tab of the column: beside a page the chat's is under it; elsewhere it stays.
    if (!state.mainFilled) return
    selectSideTab('chat')
  } else if (state.column || state.mainFilled) closeCover()
  // A coding chat: its details close; the agent's own panel stays as it was.
  else if (state.chatKind !== 'agent') setCodeDetailsOpen(false)
  else setRightPanelOpen(false)
  ;(document.querySelector<HTMLElement>(VIEW_TOGGLE_SELECTOR[view]) ?? document.querySelector<HTMLElement>(VIEW_TOGGLE_SELECTOR.panel))?.focus()
}

/** Where Home's Recent and Incoming draw themselves (page-panel/page-panel-frame.tsx): this panel, in the wide layout. */
function RecentSlot({ shown }: { shown: boolean }) {
  const ref = useCallback((el: HTMLDivElement | null) => setNavSlot('home', el), [])
  return <div ref={ref} id={SIDE_TAB_PANEL_ID} role="tabpanel" aria-label="Recent and incoming" data-nav-slot="home" hidden={!shown} inert={!shown} className="pointer-events-auto min-h-0 flex-1" />
}

/** Where Studio draws what is picked in it (components/studio/ui/StudioTab.tsx), kept while another tab shows.
 *  No data-nav-slot: that is what the lists' own styles hang on, and this is no list. */
function StudioSlot({ shown }: { shown: boolean }) {
  const ref = useCallback((el: HTMLDivElement | null) => setNavSlot('studio', el), [])
  return <div ref={ref} id={STUDIO_TAB_PANEL_ID} role="tabpanel" aria-label="Studio" data-studio-slot="" hidden={!shown} inert={!shown} className="pointer-events-auto min-h-0 flex-1" />
}

/**
 * The right side panel. Always rendered by the row (its toggle's shortcut,
 * the connections' status for the toggle's dot, and whether For you has
 * cards read live here), the panel itself from its first open, each view
 * from its first showing.
 */
export function RightSidePanel({ mode: planned }: { mode: PanelMode }) {
  const state = useSidePanelState()
  useOneSideColumn(state)
  const column = useNavColumn()
  useLayoutEffect(() => {
    setSideColumn(column)
    return () => setSideColumn(false)
  }, [column])
  // Beside a page or a capture it has no column of its own: a view is in the chat's, over it.
  const mode = !state.mainFilled ? planned : sideCover(state) ? 'column' : 'off'
  const open = mode !== 'off'
  const [mounted, setMounted] = useState(open)
  if (open && !mounted) setMounted(true)

  // For you's cards: the panel says whether there are any (with none, its view is never on screen).
  // The agent's For you never lists a coding agent's work (Liam, 11-20): that is the chat's own row in Recent.
  const shared = useOptionalAgentWorkShared()
  const entries = useForYouEntries()
  const hasForYou = shared !== null && entries.length > 0
  useEffect(() => {
    setForYouContent(hasForYou)
  }, [hasForYou])
  useEffect(() => () => setForYouContent(false), [])

  // Which view is on screen: one at a time, the other hidden and inert. A coding chat's panel is its details
  // (code-chat-sections.tsx); the agent's is its sections or For you. A coding chat that waits on the person is
  // its own row in Recent, never a second For you here (docs/plans/one-home.md).
  const shown = shownView(state)
  const agentView = state.column || state.mainFilled ? shown : state.view
  const onAgent = state.chatKind === 'agent'
  const codeDetailsOn = open && state.chatKind === 'code' && shown === 'panel'
  // Its Changes, in the details' place (the Changes card's "View changes", the branch card): one at a time.
  const codeChangesOn = codeDetailsOn && state.codeChanges
  const width = rightPanelWidthCss(state)
  const sectionsOn = open && onAgent && agentView === 'panel'
  const recentOn = open && shown === 'recent'
  const forYouOn = open && onAgent && agentView === 'forYou' && hasForYou
  // Each view mounted on its first showing, then kept.
  const [seen, setSeen] = useState({ panel: sectionsOn, forYou: forYouOn })
  if ((sectionsOn && !seen.panel) || (forYouOn && !seen.forYou)) setSeen({ panel: seen.panel || sectionsOn, forYou: seen.forYou || forYouOn })

  // ⌘\ anywhere (the composer too: it's a chord, never typed text).
  useHotkeys([{ key: '\\', mod: true, allowInInput: true, handler: () => toggleRightPanel() }])

  // The connections: read at load (so the toggle's dot can show), when the
  // sections show, on focus while they do, and after a connect returns.
  const connections = useConnections({ active: sectionsOn })
  useEffect(() => {
    setConnectionsAttention(connections.needsAttention)
  }, [connections.needsAttention])

  // Floating over the chat it ends above the composer, never over it.
  const composer = useComposerReserve(open && mode === 'float')
  const bottom = composer > 0 ? composer + PANEL_GUTTER_PX : PANEL_GUTTER_PX

  const panelRef = useRef<HTMLElement>(null)
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key !== 'Escape' || e.defaultPrevented) return
    e.preventDefault()
    closeSideView()
  }

  if (!mounted) return null
  return (
    <aside
      ref={panelRef}
      id={RIGHT_PANEL_ID}
      aria-label="Side panel"
      data-side-panel={mode}
      data-side-panel-view={agentView ?? state.view}
      tabIndex={-1}
      inert={!open}
      aria-hidden={!open || undefined}
      onKeyDown={onKeyDown}
      // No box of its own: a click-through column, its cards take the pointer.
      className={cn(
        'pointer-events-none absolute z-[25] flex flex-col focus-visible:outline-none',
        // Over the shell's blur while a card waits as the chat's Reply chip: the card in hand shows where it came from (CARD_REPLY_FOCUS_ATTR).
        onAgent && agentView === 'forYou' && '[html[data-card-reply-focus]_&]:z-[46]',
        // Over the chat it is there or not, never sliding.
        !state.mainFilled && SLIDE_CLASS,
        open ? 'visible translate-x-0' : 'invisible translate-x-[calc(100%+1rem)]',
      )}
      // Never wider than the window less its gutters (a phone: the Changes panel floats edge to edge).
      style={{ ...SLIDE_STYLE, top: PANEL_TOP, right: TOP_BAR_RIGHT_INSET_PX, bottom, width, maxWidth: `calc(100% - ${TOP_BAR_RIGHT_INSET_PX + PANEL_GUTTER_PX}px)` }}
    >
      {!state.mainFilled && <ColumnResizeHandle column="right" />}
      {/* A coding chat: its details, in the sections' place; or its Changes, the panel's whole height ("‹ Details" back). */}
      {codeDetailsOn && (
        <div
          data-side-panel-code={codeChangesOn ? 'changes' : ''}
          className={cn('pointer-events-none -mx-1 flex min-h-0 flex-col px-1 pb-1', codeChangesOn ? 'flex-1' : 'overflow-y-auto overscroll-contain scrollbar-hide-deep')}
        >
          <CodeChatPanel changes={codeChangesOn} />
        </div>
      )}
      {/* The sections: as tall as their cards (down to the panel's bottom, then they scroll), a hair of room round them for their lift and focus rings. */}
      {seen.panel && (
        <div
          data-side-panel-cards=""
          hidden={!sectionsOn}
          inert={!sectionsOn}
          className="pointer-events-none -mx-1 flex min-h-0 flex-col gap-2.5 overflow-y-auto overscroll-contain px-1 pb-1 scrollbar-hide-deep"
        >
          <PanelSections open={sectionsOn} state={state} connections={connections} />
        </div>
      )}
      {column && <RecentSlot shown={recentOn} />}
      {column && <StudioSlot shown={open && shown === 'studio'} />}
      {/* For you: its cards fill the panel's box, down to its bottom (then they scroll). */}
      {seen.forYou && shared && (
        <div data-side-panel-for-you="" hidden={!forYouOn} inert={!forYouOn} className="pointer-events-none relative min-h-0 flex-1">
          <ForYouView entries={entries} shared={shared} />
        </div>
      )}
    </aside>
  )
}

export const RIGHT_PANEL_ID = 'ni-side-panel'
/** Where the Recent and Incoming tabs show (side-tabs.tsx). */
export const SIDE_TAB_PANEL_ID = 'ni-side-tab-panel'
/** Where Studio's tab shows. */
export const STUDIO_TAB_PANEL_ID = 'ni-side-studio-panel'

/** The main chat's composer dock (chat-panel.tsx): the composer and what rises above it. */
export const COMPOSER_DOCK_SELECTOR = '#ni-chat-strip-slot [data-chat-composer-dock]'

/**
 * How tall the main chat's composer dock stands, px, followed while `active`
 * (a panel floating over the chat, which must end above the composer). Event
 * driven: a ResizeObserver on the dock, found again when its node goes (a
 * chat remount reports the old one shrinking to nothing). 0 while inactive.
 */
export function useComposerReserve(active: boolean): number {
  const [height, setHeight] = useState(0)
  useLayoutEffect(() => {
    if (!active || typeof document === 'undefined') return
    let dock: HTMLElement | null = null
    let observer: ResizeObserver | null = null
    const measure = () => {
      if (!dock?.isConnected) {
        attach()
        return
      }
      const next = dock.offsetHeight
      setHeight((was) => (was === next ? was : next))
    }
    const attach = () => {
      const next = document.querySelector<HTMLElement>(COMPOSER_DOCK_SELECTOR)
      if (next !== dock) {
        if (dock) observer?.unobserve(dock)
        dock = next
        if (dock) observer?.observe(dock)
      }
      const h = dock?.offsetHeight ?? 0
      setHeight((was) => (was === h ? was : h))
    }
    observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure)
    attach()
    return () => {
      observer?.disconnect()
      setHeight(0)
    }
  }, [active])
  return height
}

const SECTION_TITLE: Record<SectionId, string> = {
  computer: 'Computer',
  agents: 'Agents',
  plan: 'Plan',
  context: 'Context',
  environment: 'Environment',
  connections: 'Connectors',
}

/** One card's part in the column: what it says closed, and its body. */
interface SectionSpec {
  id: SectionId
  title: string
  summary: string | null
  tone?: SummaryTone
  /** A face before the title (the computer card's agent). */
  avatar?: ReactNode
  /** A control at the row's far right (the agent card's settings). */
  action?: ReactNode
  /** The body's padding, when its rows don't bring their own. */
  bodyClassName?: string
  body: ReactNode
}

function PanelSections({
  open,
  state,
  connections,
}: {
  open: boolean
  state: Pick<SidePanelState, 'sectionOpen' | 'order'>
  connections: ReturnType<typeof useConnections>
}) {
  const agents = useAgentsSummary()
  const { plan, conversationId, busy } = useChatFeed()
  // The main chat's context: read when the sections show and after each reply.
  const context = useChatContext({ conversationId, active: open, busy })
  const { sectionOpen, order } = state
  const { groups, loading } = connections
  const connectors = useMemo(() => connectionsSummary({ groups, loading }), [groups, loading])
  // Where the main chat's work runs; a Mac's folders read every 30 s while the sections show.
  const environment = useEnvironmentCard({ open, conversationId })
  // The agent's computer (its cloud browser): read every 15 s while the sections show, its preview while it runs.
  const computer = useComputer()
  useComputerPolling(open)
  const { name: assistantName } = useAssistantName()

  const specs: Partial<Record<SectionId, SectionSpec>> = {}
  // The agent's card always shows (Liam, 10-24), its computer or not: with none yet, its row starts one.
  specs.computer = {
    id: 'computer',
    // The agent's own card: its orb (a click edits its name) and its name, its status under it (its computer's is on the row below).
    title: assistantName,
    summary: agentSummary(computer),
    avatar: <AgentOrbButton name={assistantName} state={agentOrbState(computer)} active={open} size={56} />,
    action: <AgentEditButton name={assistantName} />,
    bodyClassName: 'pb-1.5',
    body: (
      <>
        {/* Call: the main chat's voice mode (desktop only; nothing where there's no voice mode). */}
        <AgentCallButton name={assistantName} className="px-3 pb-1 pt-0.5" />
        <ComputerSection computer={computer} name={assistantName} />
      </>
    ),
  }
  if (agents.running > 0) {
    specs.agents = {
      id: 'agents',
      title: SECTION_TITLE.agents,
      summary: `${agents.running} running`,
      // Its once-a-minute redraw only while its rows can be seen.
      body: <AgentsSection summary={agents} active={open && sectionOpen.agents} />,
    }
  }
  if (plan) specs.plan = { id: 'plan', title: SECTION_TITLE.plan, summary: planHeaderCount(plan), body: <PlanSection plan={plan} /> }
  // Nothing measured yet (a new chat, or before the first read), no card.
  const contextLine = contextSummary(context.context)
  if (contextLine) {
    specs.context = {
      id: 'context',
      title: SECTION_TITLE.context,
      summary: contextLine,
      // Its body pads itself 12px (context-section.tsx).
      bodyClassName: 'pb-2',
      body: <ContextSection state={context} busy={busy} />,
    }
  }
  // Nothing to show, no card (the chat has no environment, or before the first read).
  if (environment) {
    specs.environment = {
      id: 'environment',
      title: SECTION_TITLE.environment,
      summary: environment.summary,
      // Its rows pad themselves 12px (environment-section.tsx), Add folder… under them.
      bodyClassName: 'pb-1.5',
      body: <EnvironmentSection card={environment} />,
    }
  }
  specs.connections = {
    id: 'connections',
    title: SECTION_TITLE.connections,
    summary: connectors?.text ?? null,
    tone: connectors?.tone,
    // Its rows pad themselves 12px (connections-section.tsx), Show more / Manage connectors under them.
    bodyClassName: 'pb-1.5',
    body: <ConnectionsSection connections={connections} />,
  }
  // The agent's card stays first, out of the order (Liam, 10-23: "the agent card should always be at the top ... I shouldn't
  // be able to move that one"); the others stand in the person's order beneath it, and move only among themselves.
  const pinned = specs.computer ?? null
  const shown = order.flatMap((id) => (id === 'computer' ? [] : (specs[id] ?? [])))
  const visible = shown.map((s) => s.id)

  // A keyboard move keeps the focus on the moved card's handle (React moves the
  // keyed cards, and a moved node loses its focus), and says where it went.
  const [announcement, setAnnouncement] = useState('')
  const refocus = useRef<SectionId | null>(null)
  const onMove = (id: SectionId, to: number) => {
    if (document.activeElement?.closest(`[data-side-panel-drag-handle="${id}"]`)) refocus.current = id
    moveSection(id, to, visible)
    setAnnouncement(`${specs[id]?.title ?? SECTION_TITLE[id]} moved to ${to + 1} of ${visible.length}`)
  }
  useLayoutEffect(() => {
    const id = refocus.current
    refocus.current = null
    if (!id) return
    const handle = document.querySelector<HTMLElement>(`#${RIGHT_PANEL_ID} [data-side-panel-drag-handle="${id}"]`)
    if (handle && document.activeElement !== handle) handle.focus()
  }, [order])

  return (
    <>
      {/* The agent's editor, opened from its card (its bot, its settings icon); hosted here so a draft outlives the card. */}
      <AgentEditorHost />
      {pinned && <PanelSection key={pinned.id} spec={pinned} open={sectionOpen[pinned.id]} index={0} count={1} onMove={onMove} pinned />}
      {shown.map((spec, index) => (
        <PanelSection key={spec.id} spec={spec} open={sectionOpen[spec.id]} index={index} count={shown.length} onMove={onMove} />
      ))}
      <div aria-live="polite" data-side-panel-announce="" className="sr-only">
        {announcement}
      </div>
    </>
  )
}

/**
 * One floating card in the sections' column: the For you cards' surface, the
 * pointer's (the column is not). A pinned card (the agent's) is not one of
 * the cards a drag moves among (card-drag.ts CARD_SELECTOR).
 */
function PanelCard({ id, title, pinned = false, children }: { id: SectionId; title: string; pinned?: boolean; children: ReactNode }) {
  return (
    <section
      data-side-panel-section={id}
      data-side-panel-card={pinned ? undefined : ''}
      data-side-panel-pinned={pinned ? '' : undefined}
      aria-label={title}
      className={cn('pointer-events-auto relative shrink-0', FLOATING_CARD_CLASS)}
    >
      {children}
    </section>
  )
}

/** A section's card: its row opens it (remembered per device), plain rows beneath. A pinned one has no handle. */
function PanelSection({
  spec,
  open,
  index,
  count,
  onMove,
  pinned = false,
}: {
  spec: SectionSpec
  open: boolean
  index: number
  count: number
  onMove: (id: SectionId, to: number) => void
  pinned?: boolean
}) {
  const { id, title, summary, tone, avatar, action, bodyClassName, body } = spec
  const bodyId = `side-panel-${id}`
  return (
    <PanelCard id={id} title={title} pinned={pinned}>
      <CardHeading id={id} title={title} summary={summary} tone={tone} avatar={avatar} action={action} open={open} bodyId={bodyId} index={index} count={count} onMove={onMove} />
      {/* Its rows pad themselves 8px: 4px more here keeps them 12px off the edge, under the row. */}
      <div id={bodyId} hidden={!open} className={bodyClassName ?? 'px-1 pb-1.5'}>
        {body}
      </div>
    </PanelCard>
  )
}
