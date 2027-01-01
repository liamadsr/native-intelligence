'use client'

/**
 * The My Actions page's panel: its sub-nav (Liam, 11-11: "eventually I want
 * to get to the point where we have one todo icon on the main nav and when
 * you click it the sub-nav would show things like milestone and projects
 * that way it's nested and clean and not at the top level"; "ours should
 * look similar except for the parts where our UX is different and I want to
 * stay with our UX instead of making it like theirs"). PAGE_PANELS.actions
 * (page-panel.tsx): it holds the slot while My Actions is the selected page.
 *
 *   What    ./tasks-panel-model.ts: the page's views (Assigned to me, All
 *           <actions>, Created by me), then Projects (My projects, All
 *           projects, Milestones, Initiatives), then Teams (Liam, 11-11:
 *           "Teams should be under action items"): each team the person
 *           can see, then All teams. No empty section, no empty state.
 *           Saved views are not here: they are the card's toolbar's own, at
 *           every width (Liam, 11-20: "saved views used to show up over
 *           here on the left side … can you remove it from the left hand
 *           side panel").
 *   Look    the Recent panel's (home-recents.tsx): the same floating card
 *           (page-panel-frame.tsx), small muted headings, rows of the same
 *           height and type, a plain muted glyph, no tile. No title row:
 *           Search is the rail header's, and the panel opens and closes by
 *           its button right of Search. No "New" button: making an action
 *           stays the page's own + and the chat.
 *   A row   moves the open My Actions card, as its own controls do
 *           (components/chat-cards/tasks-card-controls.ts): a view is the
 *           state its scope tabs set (the full-screen card has no scope
 *           tabs of its own from `md` up: this is their one control, so it
 *           shows while open, room or not; Liam, 11-11); Projects,
 *           Milestones and Initiatives, a team's board and All teams open
 *           inside the card, a step in its history (its Back returns to the
 *           list), so the card in front never changes and My Actions stays
 *           selected and lit.
 *   Lit     at most one row, from where the card is, never from a click
 *           (the rail's tint, `aria-current`): Back and the page's own
 *           controls keep it right. None while a saved view is on.
 *   Kept    it wears KEEP_PLACE_ATTR (rail/selected-place.ts): what a press
 *           in it opens keeps the page selected.
 *
 *   At once its rows come with the page, before the card has loaded (Liam,
 *           11-11: "it goes away completely and reappears every time" … "only
 *           on first load"): every row is known without it; the lit row
 *           comes when it says where it is (until then the page's default
 *           view, Assigned to me, is lit). A row pressed before then moves
 *           the card once it says (pending-move.ts).
 *
 * Flat cost: no read of its own, no timer. The teams are the shell's own
 * list (teams-context.tsx: read once, refreshed by team events).
 */
import { useLayoutEffect, useMemo, useRef } from 'react'
import {
  CircleUserRound,
  FolderKanban,
  Folders,
  ListTodo,
  Milestone,
  SquarePen,
  LayoutGrid,
  Target,
  Users,
  type LucideIcon,
} from 'lucide-react'
import { cn } from '@/lib/utils'
import { useWorkspaceEdition } from '@/app/account/workspace-switcher'
import { useTasksCard, type TasksCardControls } from '@/components/chat-cards/tasks-card-controls'
import { useTeams } from '@/app/account/teams-context'
import { teamOfPlace } from '@/lib/chat-cards/tasks-places'
import { KEEP_PLACE_ATTR } from '../rail/selected-place'
import { foldRows } from './nav-fold'
import { useLitRow, useNavColumn } from './nav-slots'
import { openSectionPage } from '../rail/open-section-page'
import { PagePanelFrame } from './page-panel-frame'
import { PAGE_PANEL_LABELS, type PagePanelProps } from './page-panel-types'
import { litTasksRow, rowKeyOf, tasksPanelSections, type TasksRow, type TasksRowAct } from './tasks-panel-model'
import { usePendingMove } from './pending-move'

/** Each row's glyph: muted, no tile, as the Recent panel's. By the scope or place. */
const ROW_ICONS: Record<string, LucideIcon> = {
  assigned: CircleUserRound,
  all: ListTodo,
  created: SquarePen,
  'my-projects': FolderKanban,
  projects: Folders,
  milestones: Milestone,
  initiatives: Target,
  // A team (teams have no icon or colour of their own to show), and All teams as the board's "View all teams".
  team: Users,
  teams: LayoutGrid,
}

const iconKey = (act: TasksRowAct): string =>
  act.kind === 'scope' ? act.scope : teamOfPlace(act.place) ? 'team' : act.place

/** The rail's lit tint (rail/app-rail.tsx ITEM_ACTIVE), as home-recents.tsx's ROW_LIT. */
const ROW_LIT = 'bg-foreground/[0.08] hover:bg-foreground/[0.08]'

/** Lit before the card says where it is: the page's default view (its first tab). */
const DEFAULT_LIT = rowKeyOf({ kind: 'scope', scope: 'assigned' })

export function TasksPanel({ active, mode, front, onContent }: PagePanelProps) {
  const card = useTasksCard(front?.id ?? null)
  const edition = useWorkspaceEdition()
  // Its views are always there: something to show from its first commit, card or not.
  useLayoutEffect(() => {
    onContent('actions', true)
  }, [onContent])

  const { teams } = useTeams()
  const sections = useMemo(() => tasksPanelSections(edition, teams), [edition, teams])
  // In the column its list may be open beside another page: nothing in it is lit then.
  const away = useNavColumn() && !active
  const lit = away ? null : card ? litTasksRow(card) : DEFAULT_LIT
  const line = foldRows()
  const frontRef = useRef(front)
  frontRef.current = front
  const run = usePendingMove<TasksCardControls>(
    card,
    active,
    front?.id ?? null,
    away ? () => openSectionPage('actions', 'actions') : null,
  )

  const press = (act: TasksRowAct, key: string) =>
    run((c) => {
      const inFront = c.cardId === frontRef.current?.id
      // Where the card is already: a record open over it closes, nothing more.
      if (key === litTasksRow(c) && inFront) return c.closeRecord()
      // A record opened over the page as its own card is in front: the page's card comes back first.
      if (!inFront) c.show()
      if (act.kind === 'scope') c.setScope(act.scope)
      else c.go(act.place)
    })

  return (
    <PagePanelFrame mode={mode} active={active} label={PAGE_PANEL_LABELS.actions} page="actions">
      <nav
        aria-label={PAGE_PANEL_LABELS.actions}
        data-tasks-panel=""
        {...{ [KEEP_PLACE_ATTR]: '' }}
        className="min-h-0 overflow-y-auto overscroll-contain px-1.5 py-2.5 scrollbar-hide-deep"
      >
        {/* Sections as blocks, as the Recent panel's: 12px between one's last row and the next heading. */}
        <div className="ph-no-capture flex flex-col gap-3">
          {sections.map((section) => (
            <section
              key={section.key}
              data-tasks-section={section.key}
              aria-labelledby={section.heading ? `tasks-${section.key}` : undefined}
              aria-label={section.heading ? undefined : 'Views'}
            >
              {section.heading && (
                <h3 id={`tasks-${section.key}`} {...line()} className="px-2 pb-1 pt-1 text-[11px] font-medium text-muted-foreground">
                  {section.heading}
                </h3>
              )}
              <ul className="flex flex-col">
                {section.rows.map((row) => (
                  <li key={row.key} {...line()}>
                    <TasksRowButton row={row} lit={row.key === lit} onPress={press} />
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      </nav>
    </PagePanelFrame>
  )
}

function TasksRowButton({ row, lit, onPress }: { row: TasksRow; lit: boolean; onPress: (act: TasksRowAct, key: string) => void }) {
  const Icon = ROW_ICONS[iconKey(row.act)] ?? ListTodo
  const litRow = useLitRow()
  return (
    <button
      type="button"
      data-tasks-row={row.key}
      aria-current={lit ? litRow : undefined}
      onClick={() => onPress(row.act, row.key)}
      title={row.label}
      className={cn(
        'flex h-8 w-full items-center gap-2.5 rounded-xl px-2 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring motion-reduce:transition-none',
        lit ? ROW_LIT : 'hover:bg-muted/60',
      )}
    >
      <span aria-hidden data-tasks-icon="" className="flex w-4 shrink-0 items-center justify-center text-muted-foreground">
        <Icon className="size-4" strokeWidth={1.75} />
      </span>
      <span className="min-w-0 flex-1 truncate text-[13px] text-foreground">{row.label}</span>
    </button>
  )
}
