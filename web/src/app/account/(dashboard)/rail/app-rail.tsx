'use client'

/**
 * The app rail (Liam, 11-09, from his references, then Miro's): the way to
 * move between the pages, floating at the window's left.
 *
 *   the header  one pill at the top left, over the top bar: the
 *               workspace's thumbnail (its account menu) and Search (Liam,
 *               11-09; For you's button moved to the top bar's right header,
 *               beside the side panel's, 11-11: its cards are one of the
 *               side panel's views now), then the Recent panel's button
 *               (Liam, 11-11: "a button for opening and closing the new
 *               panel lets put it to the right of the search button";
 *               page-panel/page-panel-toggle.tsx), there only while the
 *               panel has something to show.
 *   the bar     down the left, just under the header: Create (the +)
 *               first, then Home, a hairline, then the pages the person has pinned, in their
 *               order (./rail-pages.ts railLayout; by default every page the
 *               workspace has on, a hairline between its groups: your work,
 *               customers, agents), then Customize bar's icon. Where
 *               the window is too short it scrolls. Liam, 11-11: Projects,
 *               Initiatives and Teams nest under Tasks: no icons of their own
 *               (rail-pages.ts NESTED_RAIL_PAGES), they open inside My
 *               Actions on its sub-nav's rows. Liam, 11-11: "Contacts:
 *               Companies, Contacts, Deals · Outreach: Prospecting,
 *               Sequences, Campaigns · Calendar: Captures": one icon per
 *               page group (./page-groups.ts), its member pages in its
 *               sub-nav in the page panel. Liam, 11-13: the Studio is
 *               Outreach's last member, no icon of its own.
 *
 * The person's bar (Liam, 11-09: "customise the navigation like move them up
 * and down, right click and pin and unpin them … a setting icon that lets me
 * turn on and off what shows on the navbar"), kept on their account
 * (lib/rail-prefs-store.ts): drag an icon up or down (./rail-drag.ts), or
 * Alt+↑/↓ on it; right-click it for Unpin from bar, Move up, Move down and
 * Customize bar…; the icon at the bar's end opens Customize bar, a switch per
 * page. Hiding an icon never turns its page off: it still opens from `/`,
 * Search and links. A custom order is one list, no hairlines.
 *
 *   Create   (Liam, 11-20: "a + Create button, first in the app's left
 *            rail … please don't add anything else to the side panel other
 *            than the + button"): the Create dialog (create-dialog.tsx), as
 *            `c` opens it (lib/create/open-create.ts). Fixed at the bar's
 *            very top, above Home: not in Customize bar, never dragged,
 *            unpinned or counted in the person's saved order.
 *   Search   the `/` palette, as ⌘K and `/` open it (the top bar's own
 *            Search is a phone's only now: Liam, 11-09).
 *   Home     (Liam, 11-11: "I think we should add a homepage icon on the
 *            navside for it", back after 11-09's "we don't need this
 *            button"): the chat. Puts away whatever card is in front, as a
 *            page's X does (front-card.ts minimizeFrontCards: into the tile). Fixed at
 *            the bar's top: not in Customize bar, never dragged, unpinned or
 *            counted in the person's saved order.
 *   a page   opens as `/` opens it (openTarget `page`): full screen in the
 *            main chat, the same card brought back when it was opened before.
 *            Another page open already is switched in place.
 *   a group  opens its member page last used on this device, else its
 *            default (page-groups.ts groupOpenSlug), the same way. Lit while
 *            any member page is selected.
 *   workspace  the workspace and account menu (WorkspaceSwitcher `header`:
 *            switch workspace, Settings, sign out…), the one place it lives
 *            from `md` up (Liam, 11-09: the top bar's pill is a phone's only now).
 *            In the wide layout it is the person's picture at the rail's
 *            foot instead (Liam, 12-27; RailFoot).
 *
 * The selected place is lit (Liam, 11-11: "when you open differnet artifacts
 * you don't see the pages like cal and actions page get selected"):
 * ./selected-place.ts. A page lights only while it is selected (its own card
 * in front, the person moving about inside it); Home with nothing in front
 * and under anything opened from home (the Recent panel, a chip, Search, a
 * notification). A page full screen starts at the rail's edge and under the
 * header (show-tool-card.tsx), so both stay at hand while a page is open.
 *
 * Its width is `--app-rail-w` (tailwind.css, `[data-app-rail]`): the shell
 * moves its top bar and chat clear of it. The header's right edge and bottom
 * are `--app-header-right` and `--app-header-bottom` on <html>: the top bar's
 * controls start after it. Below `md` all of it is hidden, as before. In the
 * Mac app the header sits past the traffic lights, level with them.
 *
 * Each pill is a panel like the others (Liam, 11-09: "match the glass effect
 * of the actual panels"): the floating cards' glass (attention/card-skin.ts
 * COLUMN_CARD_SKIN), their translucent fill, blur, fine edge and soft shadow.
 *
 * The wide layout (lib/app-layout.ts; Liam, 12-28, design B): the bar is one
 * labeled column, the window's whole height, as wide as the person drags it.
 * Create, Home and the pages are rows with their names, their icons in their
 * section's colour (nav-icon.tsx); each section's own list stands under its
 * row (page-panel/nav-slots.ts); Customize is the last row, and in the
 * column's right-click menu; the person's picture and name stay at its foot.
 * The header's first button closes and opens it all.
 *
 * A section there opens and closes only by its own row (Liam, 12-30, "the
 * smoother side menu"; ./open-sections.ts, page-panel/nav-fold.tsx):
 *   a press     on a closed one opens it and goes to the page last used in
 *               it, or stays when one of its pages is on screen; on an open
 *               one puts it away, the page staying. A section with one page
 *               has no list, and its row just opens that page.
 *   the keys    Enter and Space as a press, the focus staying on the name.
 *               Right opens it without leaving the page, then goes to its
 *               first row; Left comes back to the name, then puts it away.
 *   the words   Show or Hide on the row, on hover and keyboard focus.
 *   its blue    the row wears it while its page is on screen and the list
 *               doesn't show which.
 *
 * Flat cost: no polling; it redraws when the selected place changes, or the
 * workspace's edition changes. A press redraws the one row and its list.
 */
import { useCallback, useId, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ComponentProps, type ReactNode } from 'react'
import { House, LayoutList, Plus, Search, Settings2 } from 'lucide-react'
import { cn } from '@/lib/utils'
import { getMountedServerSnapshot, getMountedSnapshot, subscribeMounted, useHasTrafficLights, useIsDesktop } from '@/components/desktop-titlebar'
import { useAppLayout } from '@/components/use-app-layout'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip'
import { ContextMenu, ContextMenuContent, ContextMenuItem, ContextMenuSeparator, ContextMenuTrigger } from '@/components/ui/context-menu'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Switch } from '@/components/ui/switch'
import { Button } from '@/components/ui/button'
import { WorkspaceSwitcher, useIsWorkspaceGuest, useWorkspaceEdition } from '@/app/account/workspace-switcher'
import { pagesFor } from '@/lib/chat-cards/page-menu'
import { openTarget } from '@/lib/chat-cards/open-card'
import { openSearch } from '@/lib/chat/open-search'
import { openCreateDialog } from '@/lib/create/open-create'
import { isFullChat, leaveFullChat } from '@/lib/app-layout'
import { useModKeyLabel } from '@/lib/hotkeys'
import { goToFor, goToKeys, keysChips } from '@/lib/shortcuts'
import { frontCard, frontPageToTop, minimizeFrontCards, subscribeFrontCard } from '@/components/chat-cards/front-card'
import { backToAgent } from '../chat/current-chat-store'
import { HOME_PRESS_GOES_TO_AGENT } from '../chat/one-home-decisions'
import { CardHistoryButtons } from '@/components/chat-cards/card-history'
import { trailWalk } from '@/lib/navigation/app-trail'
import { COLUMN_CARD_SKIN } from '@/components/attention/card-skin'
import { useScrollFades } from '@/components/attention/scroll-fades'
import { isDefaultRailPrefs, type RailPrefs } from '@/lib/rail-prefs'
import { saveRailPrefs, useRailPrefs } from '@/lib/rail-prefs-store'
import { useInboxUnread } from '@/components/inbox/inbox-store'
import { useReviewsNeedYou } from '@/components/chat-cards/reviews-needs-store'
import { useNotifications } from '@/app/account/notification-context'
import {
  activeRailItem,
  moveRailPage,
  moveRailPageBy,
  ownPageOfCard,
  railLayout,
  railPagesFor,
  resetRailPrefs,
  setRailPagePinned,
  type OfferedRailPage,
  type RailLayout,
  type RailPageId,
} from './rail-pages'
import { startRailDrag } from './rail-drag'
import { groupOpenSlug, isPageGroupId } from './page-groups'
import { GROUP_PAGE_ICONS, RAIL_ICONS, loneMemberSlug } from './rail-icons'
import { openSectionPage } from './open-section-page'
import { isSectionOpen, sectionHasList, sectionListId, setSectionOpen, useSectionOpen } from './open-sections'
import { useSelectedPlace } from './selected-place'
import { NavIcon } from './nav-icon'
import { ColumnResizeHandle } from '../column-resize-handle'
import { setNavSlot, useNavColumn } from '../page-panel/nav-slots'
import { useForYouDoubles } from '../chat/for-you-column'
import { PAGE_PANEL_ID } from '../page-panel/page-panel-types'
import { PagePanelToggle } from '../page-panel/page-panel-toggle'

/** On the shell root (server markup) and <html> (for the layer on <body>): defines `--app-rail-w`. */
export const APP_RAIL_ATTR = 'data-app-rail'

/** On <html>: the header's right edge and bottom, px (0 while it is hidden, below `md`). */
export const HEADER_RIGHT_VAR = '--app-header-right'
export const HEADER_BOTTOM_VAR = '--app-header-bottom'

/** The header, centred on the top bar's row: 8px in on the web; past the traffic lights, level with them, in the Mac app. */
const HEADER_STYLE: React.CSSProperties = { left: 8, top: 3 }
const HEADER_STYLE_LIGHTS: React.CSSProperties = { left: 78, top: 9 }
/** The pills' column: the rail's width, under the header. */
// Its top 5px under the header's: level with the panels' tops (half a gutter under the top bar).
const NAV_STYLE: React.CSSProperties = { width: 'var(--app-rail-w)', top: 'calc(var(--app-header-bottom, 0px) + 5px)' }
/** A floating pill: the panels' glass (COLUMN_CARD_SKIN), rounded, its buttons stacked. */
// A capsule (rounded-full): its ends follow the round buttons inside it, 4px
// round them (Liam, 11-09: the circles and their containers didn't match).
const PILL = cn('relative flex flex-col items-center gap-0.5 rounded-full border border-border/60 p-1', COLUMN_CARD_SKIN)
/**
 * The hairline between two of the bar's groups, and before Customize bar.
 * 9px each side (with the bar's 2px gap, 27px from an icon's centre): about
 * 20.5px from the icon above and the icon below, the space between two icons,
 * as the header's divider has (Liam, 11-21: the spacing "perfect").
 */
const HAIRLINE = 'my-[9px] h-px w-5 shrink-0 bg-foreground/10'

// A tint of the foreground for hover and the lit page: it reads on the rail's
// surface in light and dark alike (bg-muted is the surface's own shade in light).
// 32px, 2px apart: every page fits a 900px window (more scroll in a shorter one).
// Round (Liam, 11-09: "the hover states should be circle"), the lit one too.
const ITEM =
  'relative flex size-8 shrink-0 items-center justify-center rounded-full text-sidebar-foreground/65 transition-colors hover:bg-foreground/[0.05] hover:text-sidebar-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none'
const ITEM_ACTIVE = 'bg-foreground/[0.08] text-sidebar-foreground hover:bg-foreground/[0.08]'
const TIP = 'flex items-center gap-1.5 rounded-lg border bg-popover px-2.5 py-1.5 text-xs text-popover-foreground shadow-md'
const KBD = 'inline-flex h-[18px] min-w-[18px] items-center justify-center rounded-[4px] border bg-muted/60 px-1 text-[10px] font-medium text-muted-foreground'

/**
 * Back and Forward for the whole app (lib/navigation/app-trail.ts; Liam,
 * 11-21: "to the top left to the right of the search and recent panel button
 * as a group"), after a hairline: pages, items, Home, chats and settings, each
 * tooltip naming where it goes. In the wide layout (`even`) no hairline: four
 * icons in a row, evenly spaced (Liam, 12-27).
 */
function AppHistory({ even }: { even: boolean }) {
  return (
    <div data-app-rail-history="" className="flex items-center">
      {/* Centred: 20.5px of space from the icon before it and from Back's
          chevron, the gap between Search's and Recent's icons. */}
      {!even && <div aria-hidden className="ml-[9px] mr-[11px] h-5 w-px shrink-0 bg-foreground/10" />}
      <CardHistoryButtons history={trailWalk} variant={even ? 'rail-even' : 'rail'} />
    </div>
  )
}

/**
 * A rail item's go-to (lib/shortcuts.ts) in its tooltip: G, then its letter.
 * A group's own (SEO), else the page its icon opens by default.
 */
function GoToHint({ home, group, slug }: { home?: boolean; group?: string; slug?: string }) {
  const def = home ? goToFor({ home: true }) : ((group && goToFor({ group })) || goToFor({ slug }))
  if (!def) return null
  const [[first], [second]] = keysChips(goToKeys(def.letter), false)
  return (
    <span data-app-rail-shortcut={def.letter} aria-label={`Shortcut: G then ${def.letter.toUpperCase()}`} className="flex items-center gap-0.5">
      <kbd className={KBD}>{first}</kbd>
      <kbd className={KBD}>{second}</kbd>
    </span>
  )
}

/** The page in front takes the keys (its own: mail's j/k, Esc). */
function focusFrontPage(): void {
  const layer = document.querySelector<HTMLElement>('[data-chat-card-fullscreen]')
  if (layer && !layer.contains(document.activeElement)) layer.focus({ preventScroll: true })
}

function RailButton({
  label,
  hint,
  active = false,
  onClick,
  buttonRef,
  data,
  className,
  children,
}: {
  label: string
  hint?: ReactNode
  active?: boolean
  onClick: () => void
  buttonRef?: React.Ref<HTMLButtonElement>
  data?: Record<string, string>
  className?: string
  children: ReactNode
}) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          ref={buttonRef}
          type="button"
          aria-label={label}
          aria-current={active ? 'page' : undefined}
          onClick={onClick}
          className={cn(ITEM, active && ITEM_ACTIVE, className)}
          {...data}
        >
          {children}
        </button>
      </TooltipTrigger>
      <TooltipContent side="right" sideOffset={8} collisionPadding={8} className={TIP}>
        <span>{label}</span>
        {hint}
      </TooltipContent>
    </Tooltip>
  )
}

/**
 * Home's dot (Liam, 11-24: Inbox lives in Home, its rail icon gone): something
 * in the Inbox is unread. Read again when a notification arrives (the
 * notifications' realtime) and on the window's focus; no timer.
 */
function HomeInboxDot() {
  const { notifications } = useNotifications()
  const unread = useInboxUnread(notifications[0]?.id ?? null, useForYouDoubles(useNavColumn()))
  if (!unread) return null
  return (
    <span aria-hidden data-app-rail-home-dot="" className="pointer-events-none absolute right-1.5 top-1.5 size-1.5 rounded-full bg-primary ring-2 ring-sidebar" />
  )
}

/** Reviews' dot: a pull request needs the person (lib/github/needs-you.ts). In the wide layout's column it ends the row. */
function ReviewsDot({ id, named }: { id: string; named: boolean }) {
  const { notifications } = useNotifications()
  const needs = useReviewsNeedYou(notifications.find((n) => n.type.startsWith('github_'))?.id ?? null)
  if (!needs) return null
  return (
    <span
      id={id}
      title="Something needs you"
      data-app-rail-reviews-dot=""
      className={named ? 'size-2 shrink-0 rounded-full bg-[var(--wide-unread)]' : 'pointer-events-none absolute right-1.5 top-1.5 size-1.5 rounded-full bg-primary ring-2 ring-sidebar'}
    />
  )
}

/** To the first row of an open section's list. */
function focusFirstRow(section: string): void {
  const list = document.getElementById(sectionListId(section))
  ;(list?.querySelector<HTMLElement>('li button') ?? list?.querySelector<HTMLElement>('button'))?.focus()
}

/** Save the bar (when it changed): the bar moves at once, then the account takes it. */
function commit(next: RailPrefs | null): boolean {
  if (!next) return false
  void saveRailPrefs(next)
  return true
}

/** A page's icon in the bar: a click opens it, a drag or Alt+↑/↓ moves it, a right-click offers its menu. */
function PageButton({
  entry,
  index,
  count,
  active,
  onOpen,
  onMoveTo,
  onUnpin,
  onCustomize,
  onMenuClosed,
  named = false,
}: {
  entry: OfferedRailPage
  index: number
  count: number
  active: boolean
  onOpen: () => void
  onMoveTo: (to: number) => void
  onUnpin: () => void
  onCustomize: () => void
  onMenuClosed: (event: Event) => void
  /** A row of the wide layout's column: the icon and the name, no tooltip. */
  named?: boolean
}) {
  const { def, label } = entry
  // What a screen reader says of the dot: the name above is the button's whole name.
  const dotId = useId()
  const lone = GROUP_PAGE_ICONS[loneMemberSlug(entry) ?? '']
  const Icon = GROUP_PAGE_ICONS[loneMemberSlug(entry) ?? ''] ?? RAIL_ICONS[def.id] ?? LayoutList
  // In the column: whether it has a list under it, and whether that is open.
  const lists = named && sectionHasList(entry)
  const open = useSectionOpen(def.id) && lists
  const button = (
    <button
      type="button"
      aria-label={label}
      aria-describedby={def.id === 'reviews' ? dotId : undefined}
      // Open, its list says which page.
      aria-current={active && !open ? 'page' : undefined}
      aria-expanded={lists ? open : undefined}
      aria-controls={lists ? sectionListId(def.id) : undefined}
      aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown"
      data-app-rail-item={def.id}
      data-app-rail-page=""
      data-current={named && active ? '' : undefined}
      onClick={(e) => {
        // Pressed with a key, the name keeps the focus when its page comes (show-tool-card.tsx).
        if (named && e.detail === 0) e.currentTarget.setAttribute('data-keep-focus', '')
        onOpen()
      }}
      onBlur={(e) => e.currentTarget.removeAttribute('data-keep-focus')}
      onPointerDown={(e) => {
        if (e.button !== 0 || e.ctrlKey || e.metaKey) return
        startRailDrag(e.currentTarget, e.pointerId, e.clientY, onMoveTo)
      }}
      onKeyDown={(e) => {
        if (e.metaKey || e.ctrlKey || e.shiftKey) return
        if (!e.altKey) {
          if (!lists || (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft')) return
          e.preventDefault()
          if (e.key === 'ArrowRight' && open) focusFirstRow(def.id)
          else setSectionOpen(def.id, e.key === 'ArrowRight')
          return
        }
        if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return
        e.preventDefault()
        onMoveTo(index + (e.key === 'ArrowUp' ? -1 : 1))
      }}
      data-section={named ? def.id : undefined}
      className={named ? NAV_ROW : cn(ITEM, 'data-[dragging]:opacity-40', active && ITEM_ACTIVE)}
    >
      {named ? (
        <>
          <NavIcon section={def.id} lone={lone} />
          <span className="min-w-0 flex-1 truncate">{label}</span>
        </>
      ) : (
        <Icon className="size-[18px]" strokeWidth={1.75} />
      )}
      {def.id === 'reviews' && <ReviewsDot id={dotId} named={named} />}
      {/* Show or Hide, by whether it is open (app-layout-wide.css): never read out. */}
      {lists && <span aria-hidden data-nav-word="" />}
    </button>
  )
  return (
    <ContextMenu modal={false}>
      {named ? (
        <ContextMenuTrigger asChild>{button}</ContextMenuTrigger>
      ) : (
        <Tooltip>
          <TooltipTrigger asChild>
            <ContextMenuTrigger asChild>{button}</ContextMenuTrigger>
          </TooltipTrigger>
          <TooltipContent side="right" sideOffset={8} collisionPadding={8} className={TIP}>
            <span>{label}</span>
            <GoToHint group={isPageGroupId(def.id) ? def.id : undefined} slug={entry.page.slug} />
          </TooltipContent>
        </Tooltip>
      )}
      <ContextMenuContent data-app-rail-menu={def.id} className="min-w-44" onCloseAutoFocus={onMenuClosed}>
        <ContextMenuItem data-app-rail-menu-item="unpin" onSelect={onUnpin}>
          Unpin from bar
        </ContextMenuItem>
        <ContextMenuItem data-app-rail-menu-item="up" disabled={index === 0} onSelect={() => onMoveTo(index - 1)}>
          Move up
        </ContextMenuItem>
        <ContextMenuItem data-app-rail-menu-item="down" disabled={index === count - 1} onSelect={() => onMoveTo(index + 1)}>
          Move down
        </ContextMenuItem>
        <ContextMenuSeparator />
        <ContextMenuItem data-app-rail-menu-item="customize" onSelect={onCustomize}>
          Customize bar…
        </ContextMenuItem>
      </ContextMenuContent>
    </ContextMenu>
  )
}

/** Customize bar: its icon at the bar's end, and beside the bar a switch per page (on: its icon shows). */
function CustomizeBar({
  layout,
  prefs,
  open,
  onOpenChange,
  onPinned,
  onReset,
  named = false,
}: {
  layout: RailLayout
  prefs: RailPrefs | null
  open: boolean
  onOpenChange: (open: boolean) => void
  onPinned: (id: RailPageId, pinned: boolean) => void
  onReset: () => void
  named?: boolean
}) {
  // Read as the bar reads them (a group hidden only when all its members are: rail-pages.ts railLayout).
  const unpinned = new Set(layout.all.filter((p) => !layout.shown.includes(p)).map((p) => p.def.id))
  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      {named ? (
        <PopoverTrigger asChild>
          <button type="button" data-app-rail-item="customize" className={cn(NAV_ROW, 'text-muted-foreground')}>
            <Settings2 aria-hidden className="size-[17px] shrink-0" strokeWidth={1.75} />
            <span className="min-w-0 flex-1 truncate">Customize</span>
          </button>
        </PopoverTrigger>
      ) : (
      <Tooltip>
        <TooltipTrigger asChild>
          <PopoverTrigger asChild>
            <button type="button" aria-label="Customize bar" data-app-rail-item="customize" className={cn(ITEM, open && ITEM_ACTIVE)}>
              <Settings2 className="size-[18px]" strokeWidth={1.75} />
            </button>
          </PopoverTrigger>
        </TooltipTrigger>
        <TooltipContent side="right" sideOffset={8} collisionPadding={8} className={TIP}>
          <span>Customize bar</span>
        </TooltipContent>
      </Tooltip>
      )}
      <PopoverContent
        side="right"
        align="end"
        sideOffset={12}
        collisionPadding={8}
        data-app-rail-customize=""
        aria-label="Navigation bar"
        className="flex max-h-[var(--radix-popover-content-available-height)] w-64 flex-col p-2"
      >
        <div className="px-2 pb-2 pt-1.5">
          <h2 className="text-sm font-medium">Navigation bar</h2>
          <p className="mt-0.5 text-xs text-muted-foreground">Hidden pages still open from Search and /.</p>
        </div>
        <ul className="min-h-0 flex-1 overflow-y-auto">
          {layout.all.map((entry) => {
            const { def, label } = entry
            const Icon = GROUP_PAGE_ICONS[loneMemberSlug(entry) ?? ''] ?? RAIL_ICONS[def.id] ?? LayoutList
            return (
              <li key={def.id} data-app-rail-customize-row={def.id}>
                <label className="flex cursor-pointer items-center gap-2.5 rounded-xl px-2 py-1.5 text-sm hover:bg-accent/60">
                  <Icon className="size-4 shrink-0 text-muted-foreground" strokeWidth={1.75} />
                  <span className="min-w-0 flex-1 truncate">{label}</span>
                  <Switch
                    checked={!unpinned.has(def.id)}
                    onCheckedChange={(on) => onPinned(def.id, on)}
                    aria-label={`Show ${label} in the bar`}
                  />
                </label>
              </li>
            )
          })}
        </ul>
        <div className="mt-1 border-t border-border/60 px-1 pt-2">
          <Button type="button" variant="ghost" size="sm" className="w-full justify-start shadow-none" disabled={isDefaultRailPrefs(prefs)} onClick={onReset} data-app-rail-customize-reset="">
            Reset to default
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  )
}

/**
 * The rail's Home: a page in front goes back into its tile, as its X
 * do (minimizeFrontCards). Pressed on Home with nothing in front, it goes to
 * the agent's chat (docs/plans/one-home.md, decision 6: Home's own button is
 * a way home from a coding chat; one-home-decisions.ts).
 */
export function pressHome(): void {
  if (frontCard()) {
    minimizeFrontCards()
    return
  }
  if (HOME_PRESS_GOES_TO_AGENT) backToAgent({ from: 'rail' })
}

/**
 * The wide layout's foot of the rail (Liam, 12-27: the profile button "to the
 * bottom left"): the person's picture and name with the workspace and account
 * menu, Settings in it. It stays while the pages above scroll.
 */
function RailFoot() {
  return (
    <div data-app-rail-foot="" className="w-full shrink-0 px-2 pb-2 pt-1.5">
      <div data-app-rail-item="workspace">
        <WorkspaceSwitcher variant="rail" withName />
      </div>
    </div>
  )
}

/** How far the column's fades reach, px. */
const NAV_FADE_PX = 20

/** A row of the wide layout's column (its colours: styles/app-layout-wide.css). */
const NAV_ROW =
  'ni-nav-row relative flex h-8 w-full shrink-0 items-center gap-2.5 rounded-lg px-2.5 text-left text-[13.5px] text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring data-[dragging]:opacity-40'

/** What the column scrolls: soft at an end while there is more past it. Its own component, so reaching an end redraws nothing else. */
function NavScroller({ children, ref, ...rest }: ComponentProps<'div'>) {
  const { scrollerRef, contentRef, onScroll, style, which } = useScrollFades<HTMLDivElement>(0, NAV_FADE_PX)
  const both = useCallback(
    (el: HTMLDivElement | null) => {
      scrollerRef.current = el
      if (typeof ref === 'function') ref(el)
      else if (ref) ref.current = el
    },
    [ref, scrollerRef],
  )
  return (
    <div {...rest} ref={both} onScroll={onScroll} style={style} data-nav-scroller="" data-nav-fade={which} className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden overscroll-contain px-2 [scrollbar-width:none]">
      <div ref={contentRef} className="pb-3">
        {children}
      </div>
    </div>
  )
}

/** Where a section's own list stands. */
function NavSlot({ section }: { section: string }) {
  const ref = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const el = ref.current
    setNavSlot(section, el)
    // A press in a page's list brings the page back, when the chat had the window. The browser's own
    // event: the list is drawn in here from elsewhere (a portal), whose React events don't pass this way.
    el?.addEventListener('click', leaveFullChat)
    return () => {
      setNavSlot(section, null)
      el?.removeEventListener('click', leaveFullChat)
    }
  }, [section])
  return <div ref={ref} data-nav-slot={section} />
}

/** A heading over a run of sections; none where a section says the same (a service business calls its contacts Customers). */
const GROUP_HEADINGS: Readonly<Record<string, string>> = { customers: 'Customers' }

export function AppRail() {
  // Hydration-safe (false on the server and the first client render), as the
  // top bar's controls are: the icons mount after hydration, the band itself
  // is in the server markup so nothing moves.
  const mounted = useSyncExternalStore(subscribeMounted, getMountedSnapshot, getMountedServerSnapshot)
  const trafficLights = useHasTrafficLights()
  const desktop = useIsDesktop()
  const wide = useAppLayout() === 'wide'
  const column = useNavColumn()
  const edition = useWorkspaceEdition()
  // A guest of the workspace: no members-only page (the Studio refuses a guest).
  const guest = useIsWorkspaceGuest()
  const searchRef = useRef<HTMLButtonElement>(null)
  const searchKey = useModKeyLabel('K')

  // <html> carries the rail's width too, for the full-screen layer on <body>.
  useLayoutEffect(() => {
    const html = document.documentElement
    html.setAttribute(APP_RAIL_ATTR, '')
    return () => html.removeAttribute(APP_RAIL_ATTR)
  }, [])

  // Calendar and Mail always: the main chat opens the person's own pages
  // whatever drives it (chat-panel.tsx openCardHere), as a chip or a notice
  // does; only `/` leaves them out where its chat may not read them.
  const pages = useMemo(() => railPagesFor(pagesFor(edition, { desktop, guest })), [edition, desktop, guest])
  const offeredIds = useMemo(() => pages.map((p) => p.def.id), [pages])
  const active = activeRailItem(useSelectedPlace(), pages)

  // The person's bar: their pinned pages in their order (the default: every page, the rail's).
  const prefs = useRailPrefs()
  const layout = useMemo(() => railLayout(pages, prefs), [pages, prefs])

  // The bar's groups, a hairline between two (your work, customers, agents;
  // a section with no page on draws nothing), while the order is the default; the person's own order is one list.
  const groups = useMemo(() => {
    if (layout.custom) return layout.shown.length ? [{ group: 'custom', pages: layout.shown }] : []
    const out: Array<{ group: string; pages: OfferedRailPage[] }> = []
    for (const p of layout.shown) {
      const last = out[out.length - 1]
      if (last && last.group === p.def.group) last.pages.push(p)
      else out.push({ group: p.def.group, pages: [p] })
    }
    return out
  }, [layout])

  const [customizeOpen, setCustomizeOpen] = useState(false)
  /** Customize bar…, picked from an icon's menu: opened once the menu has closed (so its focus doesn't close it again). */
  const customizeAfterMenu = useRef(false)

  // A move keeps the focus on the moved icon (React moves or remounts it, and
  // a moved node loses its focus), and says where it went (side-panels.tsx).
  const [announcement, setAnnouncement] = useState('')
  const refocus = useRef<RailPageId | null>(null)
  const label = (id: RailPageId) => pages.find((p) => p.def.id === id)?.label ?? id
  const moveTo = (id: RailPageId, to: number) => {
    const count = layout.shown.length
    if (!commit(moveRailPage(prefs, offeredIds, id, to))) return
    refocus.current = id
    setAnnouncement(`${label(id)} moved to ${Math.max(0, Math.min(count - 1, to)) + 1} of ${count}`)
  }
  const setPinned = (id: RailPageId, pinned: boolean) => {
    if (commit(setRailPagePinned(prefs, id, pinned))) setAnnouncement(pinned ? `${label(id)} pinned to the bar` : `${label(id)} unpinned from the bar`)
  }
  useLayoutEffect(() => {
    const id = refocus.current
    refocus.current = null
    if (!id) return
    const button = document.querySelector<HTMLElement>(`[data-app-rail-nav] [data-app-rail-item="${id}"]`)
    if (button && document.activeElement !== button) button.focus()
  }, [layout])
  // An icon's menu closed: the focus back on its icon (where it stands now),
  // Customize bar's if it went, or Customize bar opened.
  const onMenuClosed = (id: RailPageId) => (event: Event) => {
    event.preventDefault()
    if (customizeAfterMenu.current) {
      customizeAfterMenu.current = false
      setCustomizeOpen(true)
      return
    }
    const nav = document.querySelector<HTMLElement>('[data-app-rail-nav]')
    // Closed by a press elsewhere (the composer, a page): the focus stays where that put it.
    const now = document.activeElement
    if (now && now !== document.body && !nav?.contains(now)) return
    ;(nav?.querySelector<HTMLElement>(`[data-app-rail-item="${id}"]`) ?? nav?.querySelector<HTMLElement>('[data-app-rail-item="customize"]'))?.focus()
  }

  // Where the header ends, on <html>: the top bar's controls start after it,
  // and a page full screen starts under it (top-bar.tsx, show-tool-card.tsx).
  // 0 while it is hidden (below `md`). Measured again only when it resizes.
  const headerRef = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const el = headerRef.current
    if (!el) return
    const html = document.documentElement
    const measure = () => {
      const r = el.getBoundingClientRect()
      html.style.setProperty(HEADER_RIGHT_VAR, `${Math.round(r.right)}px`)
      html.style.setProperty(HEADER_BOTTOM_VAR, `${Math.round(r.bottom)}px`)
    }
    measure()
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure)
    observer?.observe(el)
    return () => {
      observer?.disconnect()
      html.style.removeProperty(HEADER_RIGHT_VAR)
      html.style.removeProperty(HEADER_BOTTOM_VAR)
    }
  }, [mounted])

  const pageButton = (entry: OfferedRailPage) => {
    const { def, page, members } = entry
    return (
      <PageButton
        key={def.id}
        entry={entry}
        index={layout.shown.indexOf(entry)}
        count={layout.shown.length}
        active={active === def.id}
        onOpen={() => {
          const lists = column && sectionHasList(entry)
          // The list answers the press at once; the page comes after it.
          if (lists) {
            const open = !isSectionOpen(def.id)
            setSectionOpen(def.id, open)
            if (!open) return
            if (active === def.id) return leaveFullChat()
          }
          // A group: its member last used here, else its default (Liam, 11-11: page groups).
          const slug = members && isPageGroupId(def.id) ? (groupOpenSlug(def.id, members.map((m) => m.slug)) ?? page.slug) : page.slug
          // Already in front, on screen: back to its main page, whatever is open in it. Under the full chat, the page
          // comes back as it was left.
          const front = frontCard()
          const again = active === def.id && !isFullChat() && !!front && ownPageOfCard(front.spec)?.slug === slug
          if (lists) return openSectionPage(def.id, slug)
          openTarget({ type: 'page', slug }, { from: 'rail' })
          // The page takes the keys back (a click left them on this button).
          if (active === def.id) {
            if (again) frontPageToTop()
            leaveFullChat()
            focusFrontPage()
          }
        }}
        onMoveTo={(to) => moveTo(def.id, to)}
        onUnpin={() => setPinned(def.id, false)}
        onCustomize={() => {
          customizeAfterMenu.current = true
        }}
        onMenuClosed={onMenuClosed(def.id)}
        named={column}
      />
    )
  }

  const customize = (
    <CustomizeBar
      layout={layout}
      prefs={prefs}
      open={customizeOpen}
      onOpenChange={setCustomizeOpen}
      onPinned={setPinned}
      onReset={() => {
        if (commit(resetRailPrefs(prefs))) setAnnouncement('The bar is back to its default')
      }}
      named={column}
    />
  )

  const columnNav = (
    <nav id={PAGE_PANEL_ID} data-app-rail-nav="" data-nav-column="" aria-label="Pages" className="absolute inset-y-0 left-0 z-30 flex flex-col">
      {mounted && (
        <TooltipProvider delayDuration={300}>
          <ContextMenu modal={false}>
            <ContextMenuTrigger asChild>
              <NavScroller>
                {/* The drag's own frame (rail-drag.ts). */}
                <div data-app-rail-pill="pages" className="relative flex flex-col">
                  <button type="button" data-app-rail-item="create" aria-keyshortcuts="C" title="Create (C)" onClick={() => openCreateDialog()} className={NAV_ROW}>
                    <Plus aria-hidden className="size-[17px] shrink-0" strokeWidth={1.75} />
                    <span className="min-w-0 flex-1 truncate">New</span>
                  </button>
                  <button
                    type="button"
                    data-app-rail-item="home"
                    data-section="home"
                    aria-current={active === 'home' ? 'page' : undefined}
                    onClick={pressHome}
                    className={cn(NAV_ROW, 'mt-2')}
                  >
                    <NavIcon section="home" />
                    <span className="min-w-0 flex-1 truncate">Home</span>
                  </button>
                  {groups.map((g, i) => {
                    const words = GROUP_HEADINGS[g.group]
                    const heading = words && !g.pages.some((p) => p.label === words) ? words : null
                    return (
                      <div key={g.group} role="group" aria-label={heading ?? undefined} data-app-rail-group={g.group} className={cn('flex flex-col', i > 0 && !heading && 'mt-3')}>
                        {heading && <h2 className="ni-nav-heading">{heading}</h2>}
                        {g.pages.map((entry) => (
                          <div key={entry.def.id}>
                            {pageButton(entry)}
                            <NavSlot section={entry.def.id} />
                          </div>
                        ))}
                      </div>
                    )
                  })}
                  <div aria-hidden data-app-rail-drop-line="" className="pointer-events-none absolute inset-x-2 hidden h-0.5 -translate-y-1/2 rounded-full bg-primary" />
                </div>
                {customize}
              </NavScroller>
            </ContextMenuTrigger>
            <ContextMenuContent className="min-w-44" onCloseAutoFocus={onMenuClosed(active === 'home' ? 'drive' : (active as RailPageId))}>
              <ContextMenuItem
                onSelect={() => {
                  customizeAfterMenu.current = true
                }}
              >
                Customize bar…
              </ContextMenuItem>
            </ContextMenuContent>
          </ContextMenu>
          <div aria-live="polite" data-app-rail-announce="" className="sr-only">
            {announcement}
          </div>
          <RailFoot />
        </TooltipProvider>
      )}
      <ColumnResizeHandle column="list" />
    </nav>
  )

  return (
    // One host element (display: contents): the header and the pills place
    // themselves on the shell.
    <div className="contents">
      {/* Window drag surface at the top-left in the Mac app (childless: Tauri
          drags only on the attributed target), where the traffic lights sit. */}
      {trafficLights && <div data-tauri-drag-region="" aria-hidden className="absolute left-0 top-0 z-30 hidden h-11 md:block" style={{ width: 'var(--app-rail-w)' }} />}

      {/* The header (Liam, 11-09, from Miro's board header): the workspace's
          thumbnail (its account menu), Search and the Recent panel's
          button, in one floating pill at the top left, over the top bar. */}
      <div
        ref={headerRef}
        data-app-rail-header=""
        data-traffic-lights={trafficLights ? '' : undefined}
        className={cn('absolute z-[45] hidden items-center gap-0.5 rounded-full border border-border/60 p-1 md:flex', COLUMN_CARD_SKIN)}
        style={trafficLights ? HEADER_STYLE_LIGHTS : HEADER_STYLE}
      >
        {mounted ? (
          <TooltipProvider delayDuration={300}>
            {/* The wide layout: the list's button, Search, Back, Forward (Liam, 12-27), each always there, so none ever moves. */}
            {wide && <PagePanelToggle fixed />}
            {!wide && (
              <div data-app-rail-item="workspace" className="flex">
                <WorkspaceSwitcher variant="header" />
              </div>
            )}
            <RailButton
              label="Search"
              hint={<kbd className={KBD}>{searchKey}</kbd>}
              buttonRef={searchRef}
              onClick={() => openSearch(searchRef.current)}
              // ⌘K and `/` fly the palette out of this one while the top bar is hidden under a page (open-search.ts).
              data={{ 'data-app-rail-item': 'search', 'data-search-button': 'rail' }}
            >
              <Search className="size-[18px]" strokeWidth={1.75} />
            </RailButton>
            {/* The Recent panel beside the rail: opens and closes it (only while it has rows). */}
            {!wide && <PagePanelToggle />}
            <AppHistory even={wide} />
          </TooltipProvider>
        ) : (
          // Its size until the controls mount (after hydration), so nothing moves.
          // The Recent button isn't counted: it comes only once its rows are read, after mount.
          <div aria-hidden className="h-8 w-[288px]" />
        )}
      </div>

      {/* The bar (Liam, 11-09, from Miro's toolbar: "one big bar instead of
          four"): every page in one floating pill, a hairline between its
          groups, down the left, at the top just under the header ("top align
          it so it's not center"); where the window is too short it scrolls. */}
      {column ? (
        columnNav
      ) : (
      <nav
        data-app-rail-nav=""
        aria-label="Pages"
        className="absolute bottom-0 left-0 z-30 hidden md:flex"
        style={NAV_STYLE}
      >
        {mounted && (
          <TooltipProvider delayDuration={300}>
            <div className="flex min-h-0 w-full flex-1 flex-col overflow-y-auto overflow-x-hidden pb-2 [scrollbar-width:none]">
              <div className="flex flex-col items-start gap-1.5 pl-2">
                <div data-app-rail-pill="pages" className={PILL}>
                  {/* Create (Liam, 11-20), fixed above Home: the Create dialog, as `c` opens it. A filled
                      circle, so it reads as the one action in a bar of places. Not one of the person's pages. */}
                  <RailButton
                    label="Create"
                    hint={<kbd className={KBD}>C</kbd>}
                    onClick={() => openCreateDialog()}
                    className="bg-foreground/[0.07] text-sidebar-foreground ring-1 ring-inset ring-foreground/10 hover:bg-foreground/[0.12]"
                    data={{ 'data-app-rail-item': 'create', 'aria-keyshortcuts': 'C' }}
                  >
                    <Plus className="size-[18px]" strokeWidth={2} />
                  </RailButton>
                  {/* A hairline between Create and Home (Liam, 11-21). */}
                  <div aria-hidden data-app-rail-create-line="" className={HAIRLINE} />
                  {/* Home (Liam, 11-11), fixed at the top: the chat, every card in front put away. Not one of the person's pages. */}
                  <RailButton label="Home" hint={<GoToHint home />} active={active === 'home'} onClick={pressHome} data={{ 'data-app-rail-item': 'home' }} className="relative">
                    <House className="size-[18px]" strokeWidth={1.75} />
                    <HomeInboxDot />
                  </RailButton>
                  <div aria-hidden data-app-rail-home-line="" className={HAIRLINE} />
                  {groups.map((g, i) => (
                    <div key={g.group} data-app-rail-group={g.group} className="flex flex-col items-center gap-0.5">
                      {/* A hairline where a group starts (your work, customers, agents). */}
                      {i > 0 && <div aria-hidden data-app-rail-group-line="" className={HAIRLINE} />}
                      {g.pages.map(pageButton)}
                    </div>
                  ))}
                  {/* Customize bar, after a hairline (alone when every page is hidden). */}
                  {groups.length > 0 && <div aria-hidden data-app-rail-customize-line="" className={HAIRLINE} />}
                  {customize}
                  {/* Where a dragged icon would land (rail-drag.ts): hidden at rest. */}
                  <div aria-hidden data-app-rail-drop-line="" className="pointer-events-none absolute inset-x-1.5 hidden h-0.5 -translate-y-1/2 rounded-full bg-primary" />
                </div>
                <div aria-live="polite" data-app-rail-announce="" className="sr-only">
                  {announcement}
                </div>
              </div>
            </div>
          </TooltipProvider>
        )}
      </nav>
      )}
    </div>
  )
}
