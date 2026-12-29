'use client'

/**
 * A views list over rows a page reads itself, for a view-only kind with no
 * query route behind it (docs/plans/views-everywhere.md): Teams' teams. The
 * shared parts, never lookalikes: ViewToolbar (saved views and their tabs,
 * filters, display settings), search (the card's header, or the toolbar's
 * right outside a card), ViewList and EntityRow, J/K and the arrows to move,
 * Enter or O to open, and the page's own verbs in the row's right-click menu
 * (row-menu-items.tsx). The view is applied to the rows here
 * (lib/views/local-rows.ts).
 *
 * Inside a page card it takes the card's options from the card's surface
 * (CardSurfaceContext), so its filters stay with the card, as every card list's do.
 */
import * as React from 'react'
import { useHotkeys, type HotkeyDefinition } from '@/lib/hotkeys'
import type { GroupedResults, SortConfig, ViewEntityType } from '@/lib/views/types'
import { defaultOrdering } from '@/lib/views/types'
import { filterLocalRows, groupLocalRows, sortLocalRows, type LocalRow } from '@/lib/views/local-rows'
import { CardHeaderSlot, useCardHeaderSlots } from '@/components/chat-cards/card-header-slot'
import { CardSurfaceContext } from './unified-view-layout'
import { ViewToolbar } from './view-toolbar'
import { ViewList } from './view-list'
import { ExpandableSearch } from './expandable-search'
import { ENTITY_PLURAL, type ViewPageTab } from './view-tabs'
import { useView, useViewConfig } from './hooks/use-view'
import { ListFocusProvider, listOwnsKeys, scrollListRowIntoView, stepListFocus } from './list-keyboard'
import { RowMenuItemsProvider, type RowMenuItemsOf } from './list/row-menu-items'

export interface LocalViewListProps<T extends LocalRow> {
  entityType: ViewEntityType
  rows: readonly T[]
  loading: boolean
  /** The fields read as dates by the filters. */
  dateFields: ReadonlySet<string>
  /** The fields search reads (lower-cased substring). */
  searchFields: readonly (keyof T & string)[]
  onOpen: (row: T) => void
  menuItemsOf?: RowMenuItemsOf
  /** Group labels by field and value (an enum's words). */
  groupLabels?: Readonly<Record<string, Readonly<Record<string, string>>>>
  /** Group order by field (an enum's own order); absent, by label. */
  groupOrder?: Readonly<Record<string, readonly string[]>>
  /**
   * The page's own tabs in place of "All …" (Leads: Open, Closed), each with the rows it shows. A saved view
   * shows its own filters over every row instead.
   */
  pageTabs?: ReadonlyArray<Omit<ViewPageTab, 'count'> & { shows: (row: T) => boolean; counted?: boolean; empty?: React.ReactNode }>
  /** Drawn in the list's place when there are no rows and no search. */
  empty?: React.ReactNode
  /**
   * Search the page runs itself (Files: on the server): the box shows this
   * and reports to `onSearchChange`, and the rows are not searched here.
   */
  search?: string
  onSearchChange?: (search: string) => void
  searchPlaceholder?: string
  /** Saved views (the tabs and Save): off for a kind the enum doesn't hold (Files). */
  canSaveViews?: boolean
  /** The page's own controls beside the search: in the card's header, or the toolbar's right. */
  headerExtra?: React.ReactNode
  /** The page's own row above the toolbar (Files' sources). */
  above?: React.ReactNode
  /** Under the rows (Show more). */
  footer?: React.ReactNode
  /** The page's own keys on the focused row (Files' M to move), beside J/K/Enter/O. */
  rowKeys?: ReadonlyArray<{ key: string; run: (row: T) => void; on?: (row: T) => boolean }>
  /** The order while the view names none, when the page's place has its own (Files' Recent: last opened first). */
  fallbackOrdering?: readonly SortConfig[]
}

const NO_LABELS: Readonly<Record<string, Readonly<Record<string, string>>>> = {}

export function LocalViewList<T extends LocalRow>({
  entityType, rows, loading, dateFields, searchFields, onOpen, menuItemsOf, groupLabels = NO_LABELS, empty,
  search: controlledSearch, onSearchChange, searchPlaceholder, groupOrder, pageTabs, canSaveViews = true, headerExtra, above, footer, rowKeys, fallbackOrdering,
}: LocalViewListProps<T>) {
  const inCard = useCardHeaderSlots() !== null
  const surface = React.useContext(CardSurfaceContext)
  // The card's options for this list, once (CardConfigSource is read at mount).
  const [card] = React.useState(() => surface?.listOptions(entityType, entityType))
  const { views, activeViewId, activeView, setActiveViewId, createView, updateView, duplicateView, deleteView } = useView(entityType, undefined, undefined, { standalone: !!card, listViews: canSaveViews })
  const { config, updateConfig, resetConfig, isDirty, overrides, saveOverrides, discardOverrides } = useViewConfig(activeView, entityType, updateView, false, undefined, 'workspace', card, card ? 'memory' : 'storage')

  const [ownSearch, setOwnSearch] = React.useState(card?.search ?? '')
  const controlled = controlledSearch !== undefined
  const search = controlled ? controlledSearch : ownSearch
  const changeSearch = React.useCallback(
    (next: string) => {
      if (controlled) onSearchChange?.(next)
      else setOwnSearch(next)
      card?.onSearchChange?.(next)
    },
    [card, controlled, onSearchChange],
  )

  // The page's own tab, while no saved view is open.
  const [pageTab, setPageTab] = React.useState(pageTabs?.[0]?.id)
  const tab = activeViewId ? undefined : pageTabs?.find((t) => t.id === pageTab)
  const tabShows = tab?.shows
  const shown = React.useMemo(() => (tabShows ? rows.filter(tabShows) : rows), [rows, tabShows])
  const tabs = React.useMemo(() => pageTabs?.map((t) => ({ id: t.id, label: t.label, ...(t.counted ? { count: rows.filter(t.shows).length } : {}) })), [pageTabs, rows])
  const nothing = tab?.empty ?? empty

  const { data, flat } = React.useMemo(() => {
    const q = controlled ? '' : search.trim().toLowerCase()
    const searched = q ? shown.filter((r) => searchFields.some((f) => String(r[f] ?? '').toLowerCase().includes(q))) : shown
    const sorted = sortLocalRows(filterLocalRows(searched, config.filters, dateFields), config.ordering, fallbackOrdering ?? defaultOrdering(entityType))
    const field = config.grouping?.field
    const grouped: Record<string, unknown>[] | GroupedResults[] = field ? groupLocalRows(sorted, field, groupLabels[field] ?? {}, groupOrder?.[field]) : sorted
    // The rows in the order they stand on screen, for the keyboard.
    return { data: grouped, flat: field && groupOrder?.[field] ? ((grouped as GroupedResults[]).flatMap((g) => g.items) as T[]) : sorted }
  }, [shown, search, controlled, fallbackOrdering, searchFields, config.filters, config.ordering, config.grouping, dateFields, entityType, groupLabels, groupOrder])

  // ── The keyboard, as in every list (list-keyboard.tsx). ──
  const rootRef = React.useRef<HTMLDivElement>(null)
  const ids = React.useMemo(() => flat.map((r) => r.id), [flat])
  const [focusedId, setFocusedId] = React.useState<string | null>(null)
  const liveFocusedId = focusedId && ids.includes(focusedId) ? focusedId : null
  const focusedRow = flat.find((r) => r.id === liveFocusedId) ?? null
  const ownsKeys = React.useCallback((e: KeyboardEvent) => listOwnsKeys(rootRef.current, e), [])
  const moveFocus = React.useCallback(
    (step: number) => {
      const next = stepListFocus(ids, liveFocusedId, step)
      if (!next) return
      setFocusedId(next)
      requestAnimationFrame(() => scrollListRowIntoView(rootRef.current, next))
    },
    [ids, liveFocusedId],
  )
  const keys = React.useMemo<HotkeyDefinition[]>(() => {
    const base = { globalGuard: true, when: ownsKeys }
    const onRow = { ...base, disabled: !focusedRow }
    return [
      { ...base, key: 'j', handler: () => moveFocus(1) },
      { ...base, key: 'ArrowDown', handler: () => moveFocus(1) },
      { ...base, key: 'k', handler: () => moveFocus(-1) },
      { ...base, key: 'ArrowUp', handler: () => moveFocus(-1) },
      { ...onRow, key: 'Enter', handler: () => focusedRow && onOpen(focusedRow) },
      { ...onRow, key: 'o', handler: () => focusedRow && onOpen(focusedRow) },
      ...(rowKeys ?? []).map((k) => ({
        ...base,
        key: k.key,
        disabled: !focusedRow || (k.on ? !k.on(focusedRow) : false),
        handler: () => focusedRow && k.run(focusedRow),
      })),
    ]
  }, [ownsKeys, moveFocus, focusedRow, onOpen, rowKeys])
  useHotkeys(keys)

  const onItemSelect = React.useCallback(
    (id: string) => {
      setFocusedId(id)
      const row = flat.find((r) => r.id === id)
      if (row) onOpen(row)
    },
    [flat, onOpen],
  )

  const searchBox = (
    <div className="flex items-center gap-1.5">
      <ExpandableSearch value={search} onChange={changeSearch} label={`Search ${ENTITY_PLURAL[entityType]}`} placeholder={searchPlaceholder ?? `Search ${ENTITY_PLURAL[entityType]}…`} />
      {headerExtra}
    </div>
  )

  return (
    <div ref={rootRef} data-list-keyboard-root="" data-local-view-list={entityType} className="relative isolate flex h-full min-h-0 flex-col">
      {inCard && <CardHeaderSlot side="right">{searchBox}</CardHeaderSlot>}
      {above}
      <ViewToolbar
        embedded
        canSaveViews={canSaveViews}
        hideTabs={!canSaveViews}
        alignToContent
        compact={card?.compact}
        layoutInHeader={inCard}
        entityType={entityType}
        pageTabs={tabs}
        pageTab={pageTab}
        onPageTabChange={pageTabs ? setPageTab : undefined}
        views={views}
        activeViewId={activeViewId}
        onViewChange={setActiveViewId}
        onCreateView={createView}
        onUpdateView={updateView}
        onDuplicateView={duplicateView}
        onDeleteView={deleteView}
        config={config}
        onConfigChange={updateConfig}
        onScopeReset={resetConfig}
        isDirty={isDirty}
        overrides={overrides}
        onSaveDraft={saveOverrides}
        onDiscardDraft={discardOverrides}
        actions={!inCard ? searchBox : undefined}
      />
      <div data-view-body="" className="relative min-h-0 flex-1 overflow-hidden">
        {!loading && shown.length === 0 && !search && nothing ? (
          nothing
        ) : (
          <RowMenuItemsProvider value={menuItemsOf ?? null}>
            <ListFocusProvider value={liveFocusedId}>
              <ViewList entityType={entityType} data={data} loading={loading} config={config} selectedItemId={null} onItemSelect={onItemSelect} />
            </ListFocusProvider>
          </RowMenuItemsProvider>
        )}
      </div>
      {footer}
    </div>
  )
}
