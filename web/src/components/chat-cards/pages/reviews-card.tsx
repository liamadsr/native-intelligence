'use client'

/**
 * Reviews as a card (docs/plans/github-reviews.md, "Reviews on the app's own
 * list"): the person's GitHub pull requests, read live with their own sign-in
 * (GET /api/account/github/reviews), drawn with the app's own list parts.
 *
 *   Opens on  everything with the person's name on it, so it never opens
 *             empty: what needs them on top, each row saying why
 *             (lib/github/needs-you.ts), then the other open ones, those
 *             quiet for over 30 days (folded) and the closed ones.
 *   Header    whose pull requests ("From anyone"), All / Open / Closed, the
 *             layouts, search and Refresh. Short of room, the first two stand
 *             in a row of their own. Neither is remembered: the page opens on
 *             everything each time.
 *   Toolbar   the shared ViewToolbar: filter chips (Stage, State, Review,
 *             Checks, Repository, Author, Assignee, Labels, Linked work,
 *             dates) and the display settings (grouping, sort, properties).
 *             Kept with the card, as every page card's list is. A grouping
 *             the person picks takes the place of the page's own groups.
 *   Rows      the shared ViewList and ViewBoard over the view kind
 *             `github_pr` (lib/views/types.ts); the board's columns are
 *             Draft, In review, Checks failing, Conflicts, Ready to merge,
 *             Merged. J/K, Enter and O as in every list.
 *   A row     opens the pull request over the list, as a record opens
 *             (reviews/pull-detail.tsx): the card's place `owner/name#12`,
 *             so a GitHub notice opens it too and Back walks it.
 *
 * GitHub's search narrows by whose, the sort and each plain filter; every
 * filter, the grouping and the sort are then applied to the rows on the page
 * (lib/github/reviews-view.ts). All / Open / Closed only picks which of them show.
 */
import * as React from 'react'
import Link from 'next/link'
import { LayoutGrid, List, RefreshCw } from 'lucide-react'
import { cn } from '@/lib/utils'
import { useHotkeys, type HotkeyDefinition } from '@/lib/hotkeys'
import { SECTION_NOTHING, reviewFiltersQuery, type ReviewSection, type ReviewStateFilter } from '@/lib/github/reviews'
import { countNeedsYou } from '@/lib/github/needs-you'
import { attentionGroups, localValuesOf, searchFiltersOf, selectPrRows, toPrRow, type ReviewPrRow } from '@/lib/github/reviews-view'
import { setLocalEnumOptions } from '@/lib/views/local-enum-options'
import type { GroupedResults } from '@/lib/views/types'
import { EntityIcon } from '@/components/entities/entity-icon'
import { ViewToolbar } from '@/components/views/view-toolbar'
import { ViewList } from '@/components/views/view-list'
import { ViewBoard } from '@/components/views/view-board'
import { ViewLayoutSwitcher } from '@/components/views/view-layout-switcher'
import type { LayoutOption } from '@/components/views/view-layouts'
import { ExpandableSearch } from '@/components/views/expandable-search'
import { useViewConfig, type CardConfigSource, type ViewConfig } from '@/components/views/hooks/use-view'
import { ListFocusProvider, listOwnsKeys, scrollListRowIntoView, stepListFocus } from '@/components/views/list-keyboard'
import { CardCovered, CardOverlay } from '../card-covered'
import { CARD_HEADER_ICON_BUTTON } from '../card-header-button'
import { CardHeaderSlot, useCardHeaderSlots } from '../card-header-slot'
import { setReviewsNeedYou } from '../reviews-needs-store'
import { RecordOverlay, usePageRecords } from './record-overlay'
import { usePagePlace, type PageCardProps } from './page-card'
import { PullDetail } from './reviews/pull-detail'
import { StateFilter, WhoseMenu } from './reviews/reviews-filter'
import { useReviews } from './reviews/use-reviews'

/** The card keeps its list's changes here, as every page card's list (page-card.tsx). */
const LIST_KEY = 'github_pr'

/** List and Board, in the card's header as every views page's layouts are. */
const LAYOUTS: LayoutOption[] = [
  { value: 'list', label: 'List', Icon: List },
  { value: 'board', label: 'Board', Icon: LayoutGrid },
]

/** The page's own groups, as the shared list asks for a grouping. */
const OWN_GROUPS = { field: 'attention', direction: 'asc' as const }
const START_FOLDED: ReadonlySet<string> = new Set(['quiet'])

/** Under this the header has no room for both choices; under the second a row keeps its title and one chip. */
const NARROW_PX = 720
const TIGHT_PX = 520

const EVERYTHING = reviewFiltersQuery(searchFiltersOf('any', 'open', [], []))
const NOOP = () => {}
const NO_VIEW = async () => null

export default function ReviewsCard(props: PageCardProps) {
  const { toolCallId, store, onCount } = props
  const records = usePageRecords(toolCallId, store)
  const inCard = useCardHeaderSlots() !== null

  const [section, setSection] = React.useState<ReviewSection>('any')
  const [state, setState] = React.useState<ReviewStateFilter>('all')

  // The page's own width: beside the chat it can be narrow in a wide window.
  const rootRef = React.useRef<HTMLDivElement>(null)
  const [width, setWidth] = React.useState(0)
  React.useLayoutEffect(() => {
    const el = rootRef.current
    if (!el) return
    const measure = () => setWidth(el.clientWidth)
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    return () => observer.disconnect()
  }, [])
  const narrow = width > 0 && width < NARROW_PX
  const tight = width > 0 && width < TIGHT_PX

  // The view (filters, grouping, sort, layout, properties): the shared config, kept with the card.
  const cardSource = React.useMemo<CardConfigSource>(
    () => ({
      baseline: {},
      overrides: store.state(toolCallId).lists?.[LIST_KEY] as Partial<ViewConfig> | undefined,
      onOverridesChange: (overrides) => {
        const lists = { ...(store.state(toolCallId).lists ?? {}), [LIST_KEY]: overrides as Record<string, unknown> }
        store.update(toolCallId, { lists }, { touch: true })
      },
    }),
    // Read once, at mount (CardConfigSource).
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [toolCallId],
  )
  const { config, updateConfig, isDirty, overrides, saveOverrides, discardOverrides } = useViewConfig(null, 'github_pr', undefined, false, undefined, 'workspace', cardSource, 'memory')

  const [search, setSearch] = React.useState('')
  const query = reviewFiltersQuery(searchFiltersOf(section, 'open', config.filters, config.ordering))
  const { prs, closed, loading, openRead, reading, error, reload, moreClosed, merged } = useReviews(query)

  const rows = React.useMemo(() => prs.map((pr) => toPrRow(pr)), [prs])
  // The dot in the left column goes with this page's own count, when it reads what the dot reads.
  React.useEffect(() => {
    if (openRead && query === EVERYTHING) setReviewsNeedYou(countNeedsYou(prs, Date.now()))
  }, [openRead, query, prs])
  React.useEffect(() => {
    for (const [key, values] of Object.entries(localValuesOf(rows))) setLocalEnumOptions(key, values)
  }, [rows])
  const searched = React.useMemo(() => {
    const q = search.trim().toLowerCase()
    if (!q) return rows
    return rows.filter((r) => r.title.toLowerCase().includes(q) || r.id.toLowerCase().includes(q) || (r.author ?? '').toLowerCase().includes(q))
  }, [rows, search])
  const layout = config.layout === 'board' ? 'board' : 'list'
  const inState = React.useMemo(() => (state === 'all' ? searched : searched.filter((r) => (r.state === 'open') === (state === 'open'))), [searched, state])
  const picked = React.useMemo(
    () => selectPrRows(inState, { filters: config.filters, ordering: config.ordering, grouping: config.grouping, layout }),
    [inState, config.filters, config.ordering, config.grouping, layout],
  )
  const { flat, closedOffBoard } = picked
  // Something here hides rows GitHub sent: its totals no longer say what the list holds.
  const narrowed = flat.length < inState.length || searched.length < rows.length
  const ownGroups = layout === 'list' && !config.grouping
  const closedShown = flat.filter((r) => r.state !== 'open').length
  const closedCount = narrowed ? closedShown : Math.max(closed.total, closedShown)
  const data = React.useMemo(() => {
    if (!ownGroups) return picked.data
    return attentionGroups(flat, {
      emptyNote: state === 'closed' || narrowed ? null : tight ? 'Nothing needs you.' : 'Nothing needs you. Each one below comes up here when it’s your turn.',
      closed:
        state === 'open' || (closed.read && !closed.failed && !closed.cursor && closedShown === 0)
          ? null
          : // After a failed read only its button asks again, not the scroll.
            { count: closedCount, manual: narrowed || closed.failed, ...(closed.failed && closedShown === 0 ? { note: 'Could not load the closed ones. Refresh tries again.' } : {}) },
    })
  }, [ownGroups, picked.data, flat, state, narrowed, tight, closed.read, closed.failed, closed.cursor, closedShown, closedCount])
  const listConfig = React.useMemo(() => (ownGroups ? { ...config, grouping: OWN_GROUPS } : config), [ownGroups, config])
  const groupLoadState = React.useMemo(
    () => ({ closed: { loading: closed.loading, hasMore: !!closed.cursor, loaded: !closed.loading } }),
    [closed.loading, closed.cursor],
  )
  const loadMoreClosed = React.useCallback(() => void moreClosed(), [moreClosed])
  // Which groups are folded: the keys walk only the rows on screen.
  const [folded, setFolded] = React.useState<ReadonlySet<string>>(START_FOLDED)
  const onGroupToggle = React.useCallback((key: string, collapsed: boolean) => {
    setFolded((prev) => {
      const next = new Set(prev)
      if (collapsed) next.add(key)
      else next.delete(key)
      return next
    })
  }, [])

  const showEverything = () => {
    setSection('any')
    setState('all')
    setSearch('')
    if (config.filters.length > 0) updateConfig({ filters: [] })
  }

  const openCount = rows.filter((r) => r.state === 'open').length
  React.useEffect(() => {
    onCount?.(loading ? null : (state === 'closed' ? 0 : openCount) + (state === 'open' ? 0 : Math.max(closed.total, rows.length - openCount)))
  }, [onCount, loading, state, openCount, closed.total, rows.length])

  // The pull request open over the list: the card's place, `owner/name#12`.
  const place = usePagePlace(props)
  const openKey = place.at?.type === 'github_pr' ? place.at.id : null
  const openRow = openKey ? (rows.find((r) => r.id === openKey) ?? null) : null
  const openPr = React.useCallback(
    (id: string, title?: string) => place.go({ type: 'github_pr', id, ...(title ? { label: title } : {}) }),
    [place],
  )

  // ── The keyboard, as in every list (list-keyboard.tsx): J/K and the arrows move, Enter or O opens. ──
  const listRootRef = React.useRef<HTMLDivElement>(null)
  // The rows in the order they stand on screen: group by group when grouped.
  const ids = React.useMemo(() => {
    const grouped = data.length > 0 && 'items' in (data[0] as object)
    if (!grouped) return flat.map((r) => r.id)
    const seen = new Set<string>()
    for (const g of data as GroupedResults[]) if (!ownGroups || !folded.has(g.key)) for (const item of g.items) seen.add(item.id as string)
    return [...seen]
  }, [data, flat, folded, ownGroups])
  const [focusedId, setFocusedId] = React.useState<string | null>(null)
  const liveFocusedId = focusedId && ids.includes(focusedId) ? focusedId : null
  const keysOn = !openKey && !records.current
  const ownsKeys = React.useCallback((e: KeyboardEvent) => listOwnsKeys(listRootRef.current, e), [])
  const moveFocus = React.useCallback(
    (step: number) => {
      const next = stepListFocus(ids, liveFocusedId, step)
      if (!next) return
      setFocusedId(next)
      requestAnimationFrame(() => scrollListRowIntoView(listRootRef.current, next))
    },
    [ids, liveFocusedId],
  )
  const openFocused = React.useCallback(() => {
    const row = flat.find((r) => r.id === liveFocusedId)
    if (row) openPr(row.id, row.title)
  }, [flat, liveFocusedId, openPr])
  const listKeys = React.useMemo<HotkeyDefinition[]>(() => {
    const base = { globalGuard: true, when: ownsKeys, disabled: !keysOn }
    return [
      { ...base, key: 'j', handler: () => moveFocus(1) },
      { ...base, key: 'ArrowDown', handler: () => moveFocus(1) },
      { ...base, key: 'k', handler: () => moveFocus(-1) },
      { ...base, key: 'ArrowUp', handler: () => moveFocus(-1) },
      { ...base, key: 'Enter', disabled: !keysOn || !liveFocusedId, handler: openFocused },
      { ...base, key: 'o', disabled: !keysOn || !liveFocusedId, handler: openFocused },
    ]
  }, [ownsKeys, keysOn, moveFocus, openFocused, liveFocusedId])
  useHotkeys(listKeys)

  const onItemSelect = React.useCallback(
    (id: string, title: string) => {
      setFocusedId(id)
      openPr(id, title)
    },
    [openPr],
  )

  // Prev / next in the open pull request's header: the rows as listed.
  const step = (dir: 1 | -1) => {
    const i = openKey ? ids.indexOf(openKey) : -1
    const next = i >= 0 ? ids[i + dir] : undefined
    return next ? () => openPr(next, flat.find((r) => r.id === next)?.title) : undefined
  }

  const notConnected = error?.code === 'github_not_connected' || error?.code === 'github_unauthorized'

  // Short of room, or outside a card (no header to stand in): a row of their own over the list.
  const ownRow = narrow || !inCard
  const choices = (
    <>
      <WhoseMenu value={section} onChange={setSection} />
      <StateFilter value={state} onChange={setState} />
    </>
  )
  const settled = !loading && (state === 'open' || closed.read)
  // Older closed ones may still match: their button stays in reach.
  const nothing = !settled || (rows.length > 0 && flat.length > 0) || (state !== 'open' && (closed.failed || !!closed.cursor)) ? null : nothingSays({ section, state, any: rows.length > 0, filtered: narrowed || config.filters.length > 0 })

  return (
    <div
      ref={rootRef}
      data-narrow={narrow ? '' : undefined}
      data-tight={tight ? '' : undefined}
      // On a phone every row and group heading is a finger's height.
      className="group/reviews relative h-full min-h-0 max-md:[&_[data-list-group]]:min-h-11 max-md:[&_[data-list-row-id]]:min-h-11"
    >
      <CardCovered covered={!!openKey || !!records.current}>
        {inCard && (
          // The page's own controls in its header (Liam, 11-22): its two choices, the layouts, search and Refresh, 24px like every header control.
          <CardHeaderSlot side="right">
            <div className="flex items-center gap-1.5">
              {!ownRow && choices}
              <ViewLayoutSwitcher options={LAYOUTS} value={layout} onChange={(next) => updateConfig({ layout: next === 'board' ? 'board' : 'list' })} />
              <ExpandableSearch value={search} onChange={setSearch} label="Search pull requests" placeholder="Search pull requests…" />
              <button
                type="button"
                aria-label="Refresh"
                title="Refresh"
                data-reviews-refresh=""
                onClick={reload}
                className={cn('grid size-6 shrink-0 place-items-center', CARD_HEADER_ICON_BUTTON)}
              >
                <RefreshCw className={cn('size-3.5', reading && 'animate-spin')} strokeWidth={1.75} />
              </button>
            </div>
          </CardHeaderSlot>
        )}
        <div ref={listRootRef} data-list-keyboard-root="" className="relative isolate flex h-full flex-col">
          {ownRow && (
            <div data-reviews-choices="" className="flex shrink-0 items-center justify-between gap-2 px-2 pt-2.5">
              {choices}
            </div>
          )}
          <ViewToolbar
            embedded
            hideTabs
            canSaveViews={false}
            alignToContent
            layoutInHeader={inCard}
            entityType="github_pr"
            views={[]}
            activeViewId={null}
            onViewChange={NOOP}
            onCreateView={NO_VIEW}
            onUpdateView={NOOP}
            onDuplicateView={NOOP}
            onDeleteView={NOOP}
            config={config}
            onConfigChange={updateConfig}
            isDirty={isDirty}
            overrides={overrides}
            onSaveDraft={saveOverrides}
            onDiscardDraft={discardOverrides}
            actions={!inCard ? <ExpandableSearch value={search} onChange={setSearch} label="Search pull requests" placeholder="Search pull requests…" /> : undefined}
          />
          <div data-view-body="" className="relative min-h-0 flex-1 overflow-hidden">
            {error ? (
              <StateMessage data={{ 'data-reviews-error': error.code ?? '' }}>
                <p className="max-w-sm text-sm text-muted-foreground">
                  {error.message}
                </p>
                {notConnected && (
                  <Link href="/account/settings/connectors" className="text-sm font-medium text-foreground underline underline-offset-2">
                    Open Connectors
                  </Link>
                )}
              </StateMessage>
            ) : nothing ? (
              <StateMessage>
                <p className="max-w-sm text-sm text-muted-foreground" data-reviews-empty="">
                  {nothing}
                </p>
                {nothing !== SECTION_NOTHING.any && (
                  <button type="button" data-reviews-everything="" onClick={showEverything} className="text-sm font-medium text-foreground underline underline-offset-2 max-md:min-h-11">
                    Show everything
                  </button>
                )}
              </StateMessage>
            ) : (
              <ListFocusProvider value={liveFocusedId}>
                {layout === 'board' ? (
                  <ViewBoard
                    entityType="github_pr"
                    data={data as GroupedResults[]}
                    loading={loading}
                    config={config}
                    selectedItemId={openKey}
                    onItemSelect={onItemSelect}
                  />
                ) : (
                  <ViewList
                    entityType="github_pr"
                    data={data}
                    loading={loading}
                    config={listConfig}
                    onLoadGroup={ownGroups ? loadMoreClosed : undefined}
                    groupLoadState={groupLoadState}
                    foldedGroups={ownGroups ? folded : undefined}
                    onGroupToggle={ownGroups ? onGroupToggle : undefined}
                    selectedItemId={openKey}
                    onItemSelect={onItemSelect}
                  />
                )}
              </ListFocusProvider>
            )}
            {/* The page's own groups page their closed ones themselves; every other arrangement says here that more are left. */}
            {!error && !loading && (closedOffBoard > 0 || (!ownGroups && state !== 'open' && !!closed.cursor)) && (
              <p data-reviews-closed-note="" className="absolute bottom-3 left-[18px] flex items-center gap-2 text-xs text-muted-foreground">
                {layout === 'board' && closedOffBoard > 0 && (
                  <span>
                    {closedOffBoard} closed without merging {closedOffBoard === 1 ? 'is' : 'are'} not on the board: see them in List.
                  </span>
                )}
                {!ownGroups && state !== 'open' && !!closed.cursor && (
                  <button type="button" data-reviews-more-closed="" disabled={closed.loading} onClick={loadMoreClosed} className="font-medium text-foreground underline underline-offset-2 disabled:opacity-50">
                    Load more closed ones
                  </button>
                )}
              </p>
            )}
          </div>
        </div>
      </CardCovered>
      {openKey && (
        <CardOverlay>
          {/* Covered while an action it links is open over it (a review, 11-23: both pages' tabs stood in the header at once). */}
          <CardCovered covered={!!records.current}>
          <PullDetail
            key={openKey}
            prKey={openKey}
            summary={openRow?.pr ?? null}
            fallbackTitle={place.at?.label}
            onClose={() => place.go(null)}
            onPrev={step(-1)}
            onNext={step(1)}
            onMerged={() => {
              if (openRow) merged(openRow.pr)
              else reload()
            }}
            onRefused={reload}
            onOpenAction={(id) => records.open({ type: 'action', id })}
          />
          </CardCovered>
        </CardOverlay>
      )}
      <RecordOverlay records={records} page={props} />
    </div>
  )
}

/** What stands in the list's place when a choice leaves nothing to show. */
function nothingSays({ section, state, any, filtered }: { section: ReviewSection; state: ReviewStateFilter; any: boolean; filtered: boolean }): string {
  if (filtered) return 'No pull requests match.'
  if (any) return state === 'closed' ? 'None are closed' : 'None are open'
  return SECTION_NOTHING[section]
}

/** The page's empty and error states: the kind's own icon over a line, centred in the list's place. */
function StateMessage({ children, data }: { children: React.ReactNode; data?: Record<string, string> }) {
  return (
    <div {...data} className="flex h-full flex-col items-center justify-center gap-2 px-6 text-center">
      <EntityIcon kind="github_pr" size="lg" muted />
      {children}
    </div>
  )
}

export type { ReviewPrRow }
