'use client'

/**
 * One table open (Tables, phases 3 and 4): its header (back, name, who sees
 * it, the four layouts, search, and one menu with the rest), its saved views
 * and the open one's layout: the grid, the board actions use, a calendar or a
 * gallery. Every layout opens a row as a page over it (./row-page.tsx); the
 * view stays mounted under it, so Back finds it where it was.
 *
 * Views are the views system's own (kind `data_row`, scoped to this table):
 * the same tabs, + view, filter chips and settings every list has, with the
 * table's fields (shown, hidden, their order, Add a field) in the settings. The rows are filtered
 * and sorted on the server. A change is the view's draft until Update or
 * Save as new view; drafts stay in memory, and only the last-opened view is
 * kept in this browser.
 */
import { useCallback, useDeferredValue, useEffect, useMemo, useState, type ReactNode } from 'react'
import { ArrowDown, ArrowLeft, ArrowUp, ClipboardList, Download, History, Link2, Lock, MoreHorizontal, Star, Undo2, Upload, X } from 'lucide-react'
import { toast } from '@/lib/toast'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { ViewHeader } from '@/app/account/(dashboard)/views/view-header'
import { useCardHeaderSlots } from '@/components/chat-cards/card-header-slot'
import { CardCovered, CardOverlay } from '@/components/chat-cards/card-covered'
import { ExpandableSearch } from '@/components/views/expandable-search'
import { ViewLayoutSwitcher } from '@/components/views/view-layout-switcher'
import { layoutOptions } from '@/components/views/view-layouts'
import { CARD_HEADER_ICON_BUTTON } from '@/components/chat-cards/card-header-button'
import { EntityIcon } from '@/components/entities/entity-icon'
import { useIsMobile } from '@/hooks/use-mobile'
import { cn } from '@/lib/utils'
import { ViewToolbar } from '@/components/views/view-toolbar'
import { useView, useViewConfig, type ViewConfig } from '@/components/views/hooks/use-view'
import { CustomFieldDefinitionsContext } from '@/components/views/hooks/use-custom-field-definitions'
import { relativeTime } from '@/lib/work/presentation'
import { canOfferUndo, cellText, describeChange } from '@/lib/tables/describe'
import { TITLE_KEY } from '@/lib/tables/grid-edits'
import { coverColumnOf, dateColumnOf, groupColumnOf, isGroupable, isTotalable, moveColumn, viewColumns } from '@/lib/tables/views'
import { customFieldKeyOf, customFieldPath } from '@/lib/views/custom-field-columns'
import { resultFieldType } from '@/lib/tables/computed'
import { isComputedType, type DataColumn } from '@/lib/tables/types'
import type { ViewLayout, ViewScope } from '@/lib/views/types'
import { downloadFile } from '@/lib/download'
import { copyTextToClipboard } from '@/lib/clipboard'
import { tableLink } from '@/lib/tables/embed'
import { cellValueOf } from './computed-cells'
import { FieldsSection } from './fields-section'
import { FormsPanel } from './forms-panel'
import { ImportDialog, importedToast } from './import-dialog'
import { RowPage } from './row-page'
import { RowsBoard, useBoardLanes } from './rows-board'
import { rowIconKind, rowNoun } from './row-words'
import { TableCalendar } from './table-calendar'
import { TableGallery } from './table-gallery'
import { archiveRows, asCell, TableGrid, type TableSort } from './table-grid'
import { useTableData, type TableData, type TableNotice } from './use-table-data'

const showNotice = (n: TableNotice) => {
  if (n.tone === 'error') toast.error(n.text)
  else toast(n.text)
}

/** A view's first sort as the grid names it: the Name column, or a column's key. */
function sortOf(config: ViewConfig): TableSort | null {
  const s = config.ordering?.[0]
  if (!s) return null
  const key = s.field === TITLE_KEY ? TITLE_KEY : customFieldKeyOf(s.field)
  return key ? { key, dir: s.direction } : null
}

const fieldOf = (key: string) => (key === TITLE_KEY ? TITLE_KEY : customFieldPath(key))

const NONE: readonly string[] = []
const NO_WIDTHS: Readonly<Record<string, number>> = {}

/** The layouts a chat card may open a table in (pages in the chat, phase 5). */
const CARD_LAYOUTS: readonly ViewLayout[] = ['grid', 'board', 'calendar', 'gallery']

export function TableDetail({
  tableId,
  onBack,
  initialLayout,
  rowId,
  onRowChange,
  onOpenRecord,
}: {
  tableId: string
  onBack: () => void
  /** A chat card's layout, set once as a draft of the open view. */
  initialLayout?: string
  /** In a card, the row open is the card's place, so its Back and Forward walk it; else the page keeps it. */
  rowId?: string | null
  onRowChange?: (rowId: string | null, title?: string) => void
  /** Opens a record (a deal's task) over the page, in its card. */
  onOpenRecord?: (type: string, id: string, title: string) => void
}) {
  const scope = useMemo<ViewScope>(() => ({ type: 'data_table', id: tableId }), [tableId])
  const { views, activeView, activeViewId, setActiveViewId, createView, updateView, deleteView, duplicateView, loading: viewsLoading } = useView('data_row', undefined, scope)
  const viewConfig = useViewConfig(activeView, 'data_row', (id, updates) => updateView(id, updates), true, undefined, 'workspace', undefined, 'memory')
  const { config, isDirty, overrides, updateConfig, saveOverrides, discardOverrides } = viewConfig
  const query = useMemo(() => ({ filters: config.filters, ordering: config.ordering }), [config.filters, config.ordering])
  // The last-opened view is still being read: its rows wait for it, not the default's.
  const viewPending = viewsLoading && !!activeViewId && !activeView
  const all = useTableData(tableId, { onNotice: showNotice, query: viewPending ? null : query })
  const { table, columns, error } = all
  const [historyOpen, setHistoryOpen] = useState(false)
  const [importing, setImporting] = useState(false)
  const [formsOpen, setFormsOpen] = useState(false)
  const [ownRowId, setOwnRowId] = useState<string | null>(rowId ?? null)
  const openRowId = onRowChange ? (rowId ?? null) : ownRowId
  const allRows = all.rows
  const setOpenRowId = useCallback(
    (id: string | null) => {
      if (onRowChange) onRowChange(id, id ? allRows.find((r) => r.id === id)?.title || undefined : undefined)
      else setOwnRowId(id)
    },
    [onRowChange, allRows],
  )
  // In a card the table is a place in its header, "Tables › Orders", the
  // card's title the way back, and the toolbar's actions are icons at the
  // header's end (Liam, 11-22: "the back button should just be the breadcrumb").

  // The table's columns, for the filter picker, the chips and the settings.
  const definitions = useMemo(
    () => ({
      entityType: 'data_row' as const,
      // A formula or a rollup filters as its result's type.
      defs: columns.map((c) => (isComputedType(c.field_type) ? { key: c.key, label: c.label, field_type: resultFieldType(c.computed?.result), options: [], config: {} } : { key: c.key, label: c.label, field_type: c.field_type, options: c.options ?? [], config: c.config ?? {} })),
    }),
    [columns],
  )

  const settings = config.table ?? {}
  const order = config.display_properties ?? NONE
  const hidden = settings.hidden ?? NONE
  const shown = useMemo(() => viewColumns(columns, order, hidden), [columns, order, hidden])
  const sort = sortOf(config)
  const sortLabel = sort ? (sort.key === TITLE_KEY ? 'Name' : columns.find((c) => c.key === sort.key)?.label) : null
  const layout = config.layout === 'board' || config.layout === 'calendar' || config.layout === 'gallery' ? config.layout : 'grid'
  const boardColumn = groupColumnOf(columns, config.grouping) ?? columns.find(isGroupable) ?? null
  // A pipeline's board totals its Value unless the view says otherwise (Tables, phase 7).
  const totalColumn =
    columns.find((c) => c.key === settings.total_key && isTotalable(c)) ??
    (table?.kind === 'pipeline' && settings.total_key === undefined ? columns.find((c) => c.system && c.key === 'value') : undefined) ??
    null

  // A board needs a column to group by: entering one picks the first that can.
  const onConfigChange = useCallback(
    (updates: Partial<ViewConfig>) => {
      if (updates.layout === 'board' && !updates.grouping && !groupColumnOf(columns, config.grouping)) {
        const first = columns.find(isGroupable)
        if (first) updates = { ...updates, grouping: { field: customFieldPath(first.key), direction: 'asc' } }
      }
      updateConfig(updates)
    },
    [columns, config.grouping, updateConfig],
  )
  const [search, setSearch] = useState('')
  const data = useSearchedRows(all, shown, search)
  const lanes = useBoardLanes(data, layout === 'board' ? boardColumn : null, totalColumn)
  const setTable = (next: Partial<NonNullable<ViewConfig['table']>>) => updateConfig({ table: { ...settings, ...next } })

  // The layout a chat card asked for, once the views are read: a draft of the
  // open view, so nothing saved changes.
  const [layoutAsked, setLayoutAsked] = useState<ViewLayout | null>(() => CARD_LAYOUTS.find((l) => l === initialLayout) ?? null)
  useEffect(() => {
    if (!layoutAsked || viewsLoading || !table) return
    setLayoutAsked(null)
    if (layout !== layoutAsked) onConfigChange({ layout: layoutAsked })
  }, [layoutAsked, viewsLoading, table, layout, onConfigChange])

  const openRow = openRowId ? all.rows.find((r) => r.id === openRowId) ?? null : null
  // A link's row, or one the view's filters leave out: read on its own. One that isn't there says so.
  const [missing, setMissing] = useState<string | null>(null)
  const { loadRow, rowsReady } = all
  const wanted = openRowId && !openRow && rowsReady ? openRowId : null
  useEffect(() => {
    if (!wanted) return
    let live = true
    void loadRow(wanted)
      .catch(() => false)
      .then((found) => live && !found && setMissing(wanted))
    return () => {
      live = false
    }
  }, [wanted, loadRow])

  // Previous and Next, in the order the open view shows its rows.
  const rowOrder = useMemo(() => (!openRowId ? [] : layout === 'board' ? lanes.flatMap((l) => l.rows.map((r) => r.id)) : data.rows.map((r) => r.id)), [openRowId, layout, lanes, data.rows])
  const step = (dir: 1 | -1) => {
    const i = openRowId ? rowOrder.indexOf(openRowId) : -1
    const next = i >= 0 ? rowOrder[i + dir] : undefined
    return next ? () => setOpenRowId(next) : undefined
  }
  const phone = useIsMobile()
  const pipeline = table?.kind === 'pipeline'
  const pageName = pipeline ? 'Deals' : 'Tables'
  const noun = rowNoun(table)
  const closeRow = () => setOpenRowId(null)

  // The view as CSV: its filters, sorts and shown columns, read on the server.
  const exportView = async () => {
    try {
      await downloadFile(`/api/account/tables/${encodeURIComponent(tableId)}/export`, `${table?.name ?? 'Table'}.csv`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          filters: config.filters ?? [],
          ordering: config.ordering ?? [],
          order,
          hidden,
          view_name: activeView?.name ?? null,
          time_zone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        }),
      }, (headers) => {
        if (headers.get('X-Computed-Skipped')) toast('Filters and sorts on a formula or a rollup work on tables of up to 2,000 rows. The file has the rest of the view’s filters and sorts.')
      })
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not export the view')
    }
  }

  return (
    <CustomFieldDefinitionsContext.Provider value={definitions}>
      <div className="relative h-full min-h-0">
      <CardCovered covered={!!openRowId}>
      <div className="flex h-full flex-col">
        <ViewHeader
          title={
            <span className="flex min-w-0 items-center gap-2">
              <Button size="icon" variant="ghost" className="h-7 w-7" onClick={onBack} aria-label={table?.kind === 'pipeline' ? 'All pipelines' : 'All tables'}>
                <ArrowLeft className="h-4 w-4" />
              </Button>
              <span className="truncate">{table?.name ?? 'Table'}</span>
              {table?.visibility === 'private' && <Lock className="h-3 w-3 shrink-0 text-muted-foreground" aria-label="Private" />}
              {table && !data.canEdit && <span className="shrink-0 rounded-full border border-border px-2 py-0.5 text-[11px] text-muted-foreground">View only</span>}
            </span>
          }
          place={{
            label: (
              <span data-table-crumb="" className="flex min-w-0 items-center gap-1.5">
                <EntityIcon kind={rowIconKind(table)} size="sm" />
                <span className="min-w-0 truncate font-medium">{table?.name ?? 'Table'}</span>
                {table?.visibility === 'private' && <Lock className="size-3 shrink-0 text-muted-foreground" aria-label="Private" />}
                {table && !data.canEdit && <span className="shrink-0 text-[11px] text-muted-foreground">View only</span>}
              </span>
            ),
            onBack,
            backLabel: table?.kind === 'pipeline' ? 'Back to pipelines' : 'Back to tables',
          }}
          actions={
            table && (
              <span className="flex items-center gap-1" data-table-actions="">
                {/* A phone's header has no room for the four: there they are in the view settings. */}
                {!phone && <ViewLayoutSwitcher options={layoutOptions('data_row')} value={layout} onChange={(next) => onConfigChange({ layout: next })} />}
                <ExpandableSearch value={search} onChange={setSearch} label={`Search ${plural(noun)}`} placeholder={`Search ${plural(noun)}…`} />
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <button type="button" aria-label="More" title="More" data-table-menu="" className={cn('grid size-6 shrink-0 place-items-center', CARD_HEADER_ICON_BUTTON)}>
                      <MoreHorizontal className="size-3.5" strokeWidth={1.75} aria-hidden />
                    </button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end" className="w-52 [&_svg]:size-3.5 [&_[role=menuitem]]:gap-2">
                    {/* A pipeline that isn't the default can become it (Tables, phase 7); the default holds deals (679). */}
                    {data.canEdit && pipeline && !table.record_kind && !table.is_default && !table.archived_at && table.visibility === 'workspace' && (
                      <DropdownMenuItem onSelect={() => void makeDefault(table.id, data.reload)}>
                        <Star aria-hidden />
                        Make default
                      </DropdownMenuItem>
                    )}
                    {data.canEdit && (
                      <DropdownMenuItem onSelect={() => setImporting(true)}>
                        <Upload aria-hidden />
                        Import
                      </DropdownMenuItem>
                    )}
                    {/* A form adds rows from outside (forms phase 3), on a pipeline a deal in its first open stage: never to an archived table. */}
                    {data.canEdit && !table.archived_at && (
                      <DropdownMenuItem onSelect={() => setFormsOpen(true)}>
                        <ClipboardList aria-hidden />
                        Forms
                      </DropdownMenuItem>
                    )}
                    <DropdownMenuItem
                      title="Paste it in a doc to show this view there"
                      onSelect={() => {
                        void copyTextToClipboard(tableLink({ tableId, viewId: activeView?.id ?? null }, /^https?:/.test(window.location.origin) ? window.location.origin : undefined))
                        toast('Copied the link to this view')
                      }}
                    >
                      <Link2 aria-hidden />
                      Copy link
                    </DropdownMenuItem>
                    <DropdownMenuItem onSelect={() => void exportView()}>
                      <Download aria-hidden />
                      Export
                    </DropdownMenuItem>
                    {data.changes.length > 0 && (
                      <>
                        <DropdownMenuSeparator />
                        <DropdownMenuItem onSelect={() => setHistoryOpen(true)}>
                          <History aria-hidden />
                          History
                        </DropdownMenuItem>
                      </>
                    )}
                  </DropdownMenuContent>
                </DropdownMenu>
              </span>
            )
          }
        />
        {table && (
          <ViewToolbar
            entityType="data_row"
            alignToContent
            layoutInHeader={!phone}
            rowsLabel={plural(noun)}
            settingsExtra={
              <FieldsSection
                data={data}
                order={order}
                hidden={hidden}
                cards={layout !== 'grid'}
                onChange={(next) => {
                  if (next.order) updateConfig({ display_properties: next.order })
                  if (next.hidden) setTable({ hidden: next.hidden })
                }}
              />
            }
            views={views}
            activeViewId={activeViewId}
            onViewChange={(id) => setActiveViewId(id)}
            onCreateView={createView}
            onUpdateView={(id, updates) => void updateView(id, updates)}
            onDuplicateView={(id) => void duplicateView(id)}
            onDeleteView={(id) => void deleteView(id)}
            onSetViewVisibility={(id, visibility) => void updateView(id, { visibility })}
            // A pipeline totals its Value until told otherwise: the settings say so.
            config={settings.total_key === undefined && totalColumn ? { ...config, table: { ...settings, total_key: totalColumn.key } } : config}
            onConfigChange={onConfigChange}
            isDirty={isDirty}
            overrides={overrides}
            onSaveDraft={saveOverrides}
            onDiscardDraft={discardOverrides}
            actions={
              <>
                {sort && sortLabel && (
                  <span className="flex h-7 items-center gap-1 rounded-full border border-border pl-2.5 pr-1 text-xs text-muted-foreground">
                    {sort.dir === 'asc' ? <ArrowUp className="h-3 w-3" /> : <ArrowDown className="h-3 w-3" />}
                    {sortLabel}
                    <button type="button" aria-label="Stop sorting" className="rounded-full p-0.5 hover:text-foreground" onClick={() => updateConfig({ ordering: [] })}>
                      <X className="h-3 w-3" />
                    </button>
                  </span>
                )}
              </>
            }
          />
        )}
        {error && <p className="px-5 py-4 text-sm text-destructive">{error}</p>}
        {!table && !error && <p className="py-10 text-center text-sm text-muted-foreground">Loading…</p>}
        {table && data.computedSkipped && (
          <p className="border-t border-border px-5 py-1.5 text-xs text-muted-foreground" data-computed-skipped="">
            Filters and sorts on a formula or a rollup work on tables of up to 2,000 rows. This view shows the rest of its filters and sorts.
          </p>
        )}
        {table && layout !== 'grid' && data.rowsCapped && (
          <p className="border-t border-border px-5 py-1.5 text-xs text-muted-foreground" data-rows-capped="">
            Showing the first {data.rows.length.toLocaleString()} rows. Filter the view to narrow it.
          </p>
        )}
        {table && (
          <div className={data.rowsLoading ? 'flex min-h-0 flex-1 flex-col opacity-60 transition-opacity' : 'flex min-h-0 flex-1 flex-col'}>
            {layout === 'grid' && (
              <TableGrid
                data={data}
                shown={shown}
                widths={settings.widths ?? NO_WIDTHS}
                onWidth={(key, width) => setTable({ widths: { ...(settings.widths ?? {}), [key]: Math.round(width) } })}
                onHide={(key) => setTable({ hidden: [...hidden, key] })}
                onMoveColumn={(key, toIndex) => updateConfig({ display_properties: moveColumn(columns, order, hidden, key, toIndex) })}
                sort={sort}
                onSort={(next) => updateConfig({ ordering: next ? [{ field: fieldOf(next.key), direction: next.dir }] : [] })}
                onOpenRow={setOpenRowId}
              />
            )}
            {layout === 'board' &&
              (boardColumn ? (
                <RowsBoard data={data} lanes={lanes} column={boardColumn} shown={shown} totalColumn={totalColumn} config={config} openRowId={openRowId} onOpenRow={setOpenRowId} />
              ) : (
                <Hint>A board groups rows by a select or person column. Add one to this table to see it as a board.</Hint>
              ))}
            {layout === 'calendar' &&
              (dateColumnOf(columns, settings.date_key) ? (
                <TableCalendar data={data} column={dateColumnOf(columns, settings.date_key)!} shown={shown} onOpenRow={setOpenRowId} />
              ) : (
                <Hint>A calendar lays rows out by a date column. Add one to this table to see it as a calendar.</Hint>
              ))}
            {layout === 'gallery' && <TableGallery data={data} shown={shown} cover={coverColumnOf(columns, settings.cover_key)} onOpenRow={setOpenRowId} />}
          </div>
        )}
        {importing && table && (
          <ImportDialog
            tableId={table.id}
            columns={columns}
            onClose={() => setImporting(false)}
            onImported={(changeId, rows) => {
              void data.reload()
              importedToast(rows, changeId ? () => void data.undo(changeId) : undefined)
            }}
          />
        )}
        {formsOpen && table && data.canEdit && !table.archived_at && (
          <FormsPanel tableId={table.id} tableName={table.name} columns={columns} pipeline={table.kind === 'pipeline'} onClose={() => setFormsOpen(false)} />
        )}
        {historyOpen && table && (
          <Sheet open onOpenChange={setHistoryOpen}>
            <SheetContent side="right" className="w-full overflow-y-auto sm:max-w-md">
              <SheetHeader className="text-left">
                <SheetTitle>History</SheetTitle>
                <SheetDescription>Every change to {table.name}, newest first.</SheetDescription>
              </SheetHeader>
              <ul className="mt-3 divide-y divide-border">
                {data.changes.map((ch) => (
                  <li key={ch.id} className="flex items-center gap-3 py-2">
                    <span className="min-w-0 flex-1">
                      <span className={ch.undone_at ? 'block truncate text-sm text-muted-foreground line-through' : 'block truncate text-sm text-foreground'}>{describeChange(ch, table.columns)}</span>
                      {ch.reason && <span className="block truncate text-xs text-muted-foreground">{ch.reason}</span>}
                    </span>
                    {ch.source !== 'person' && <span className="shrink-0 text-xs text-muted-foreground">{ch.source === 'agent' ? 'Agent' : ch.source}</span>}
                    <span className="shrink-0 text-xs text-muted-foreground">{relativeTime(ch.created_at)}</span>
                    {data.canEdit && canOfferUndo(ch) && (
                      <Button size="sm" variant="ghost" className="h-7 shrink-0 px-2" onClick={() => void data.undo(ch.id)}>
                        <Undo2 className="h-3.5 w-3.5" />
                        Undo
                      </Button>
                    )}
                  </li>
                ))}
              </ul>
            </SheetContent>
          </Sheet>
        )}
      </div>
      </CardCovered>
      {openRowId && (
        <CardOverlay>
          {openRow ? (
            <RowPage
              key={openRow.id}
              row={openRow}
              data={all}
              pageName={pageName}
              onBackToPage={onBack}
              onClose={closeRow}
              onPrev={step(-1)}
              onNext={step(1)}
              onArchive={() => {
                closeRow()
                void archiveRows(all, [openRow.id])
              }}
              onOpenRecord={onOpenRecord}
            />
          ) : (
            <>
              <ViewHeader
                title={<Button size="sm" variant="ghost" onClick={closeRow}><ArrowLeft className="h-4 w-4" />{table?.name ?? 'Back'}</Button>}
                place={{ label: <span className="truncate font-medium">{table?.name ?? pageName}</span>, onBack: closeRow, backLabel: 'Back to the view' }}
              />
              <div className="flex flex-1 flex-col items-center justify-center gap-3 px-6 text-center text-sm text-muted-foreground" data-row-missing={missing === openRowId ? '' : undefined}>
                {error ? (
                  <p>{error}</p>
                ) : missing === openRowId ? (
                  <>
                    <p>This {noun} isn’t here. It may have been archived.</p>
                    <Button size="sm" variant="outline" onClick={closeRow}>Back to {table?.name ?? 'the view'}</Button>
                  </>
                ) : (
                  <p>Loading…</p>
                )}
              </div>
            </>
          )}
        </CardOverlay>
      )}
      </div>
    </CustomFieldDefinitionsContext.Provider>
  )
}

/** Make a pipeline the workspace's default: where a deal named in no pipeline goes. */
async function makeDefault(tableId: string, reload: () => Promise<void> | void) {
  const res = await fetch(`/api/account/pipelines/${tableId}/default`, { method: 'POST' })
  const json = (await res.json().catch(() => ({}))) as { error?: string }
  if (!res.ok) return void toast.error(json.error || 'Could not make it the default')
  toast('This is now the default pipeline')
  await reload()
}

/** "deals", "companies", "rows". */
const plural = (noun: string) => (noun.endsWith('y') ? `${noun.slice(0, -1)}ies` : `${noun}s`)

/**
 * The rows a search leaves: the words anywhere in the name or a shown field,
 * over the rows the view has read. A row made or edited while searching stays,
 * so it never goes from under the person's hands.
 */
function useSearchedRows(data: TableData, shown: readonly DataColumn[], search: string): TableData {
  const q = useDeferredValue(search.trim().toLowerCase())
  const [kept, setKept] = useState<{ q: string; ids: ReadonlySet<string> }>({ q: '', ids: new Set() })
  const { rows: loaded, outsideIds, labels, edit: write } = data
  // A row a link opened, that this view leaves out, is its page's alone.
  const every = useMemo(() => (outsideIds.size ? loaded.filter((r) => !outsideIds.has(r.id)) : loaded), [loaded, outsideIds])
  const rows = useMemo(() => {
    if (!q) return every
    const keep = kept.q === q ? kept.ids : null
    return every.filter(
      (r) =>
        keep?.has(r.id) ||
        (r.title ?? '').toLowerCase().includes(q) ||
        shown.some((c) => cellText(cellValueOf(c, r).value as Parameters<typeof cellText>[0], asCell(c).field_type, labels as Record<string, string>).toLowerCase().includes(q)),
    )
  }, [every, shown, labels, q, kept])
  const edit = useCallback<TableData['edit']>(
    (edits, newRows = [], names) => {
      const ids = [...edits.map((e) => e.rowId), ...newRows.map((r) => r.id)]
      if (q && ids.length) setKept((k) => ({ q, ids: new Set([...(k.q === q ? k.ids : []), ...ids]) }))
      return write(edits, newRows, names)
    },
    [write, q],
  )
  return q ? { ...data, rows, edit } : every === loaded ? data : { ...data, rows }
}

function Hint({ children }: { children: ReactNode }) {
  return <p className="border-t border-border px-5 py-10 text-center text-sm text-muted-foreground">{children}</p>
}
