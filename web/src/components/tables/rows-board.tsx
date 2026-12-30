'use client'

/**
 * A table's rows (a pipeline's deals) on the board actions use
 * (components/views/view-board.tsx), grouped by one select or person column:
 * a lane for every option or member, the empty ones too, then "No value"
 * (lib/tables/views boardLanes). What this adds to that board: a lane's
 * total, New at a lane's end, and a card's two short lines. A card (or every
 * picked card) dropped on another lane writes that lane's value in one batch,
 * shown at once; a refusal puts the cards back and says why. J and K move
 * through the cards, X picks one, Enter opens it. A phone has no room for
 * lanes side by side: there they follow one another, each one folding.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { ChevronDown, Plus } from 'lucide-react'
import { cn } from '@/lib/utils'
import { toast } from '@/lib/toast'
import { useHotkeys, type HotkeyDefinition } from '@/lib/hotkeys'
import { useIsMobile } from '@/hooks/use-mobile'
import { ViewBoard, type BoardCardLines } from '@/components/views/view-board'
import { ListFocusProvider, listOwnsKeys, scrollListRowIntoView, stepListFocus } from '@/components/views/list-keyboard'
import { BulkActionBar } from '@/components/views/bulk-actions/bulk-action-bar'
import { useBulkSelection } from '@/components/views/hooks/use-bulk-selection'
import type { ViewConfig } from '@/components/views/hooks/use-view'
import { EntityIcon } from '@/components/entities/entity-icon'
import type { GroupedResults } from '@/lib/views/types'
import { cellText, wholeMoney } from '@/lib/tables/describe'
import type { CellEdit } from '@/lib/tables/grid-edits'
import { boardLanes, boardMoveEdit, cardColumns, NO_VALUE, type BoardLane } from '@/lib/tables/views'
import { pipelineRecordKey, type DataColumn, type DataRow } from '@/lib/tables/types'
import { cellValueOf } from './computed-cells'
import { RecordPicker, takenRecords } from './record-picker'
import { formatTotals } from './row-card'
import { rowIconKind } from './row-words'
import { archiveRows, asCell, newId } from './table-grid'
import type { TableData } from './use-table-data'

const NEW_BUTTON = 'flex h-8 shrink-0 items-center gap-1.5 rounded-md px-2 text-xs text-muted-foreground hover:bg-muted hover:text-foreground max-md:h-11'

/** A card's lines: the first linked record (a deal's company) over the title, its other values under it. */
export function rowCardLines(row: DataRow, fields: readonly DataColumn[], labels: Record<string, string>): { above?: string; below?: string } {
  let above: string | undefined
  const below: string[] = []
  for (const c of fields) {
    const text = cellText(cellValueOf(c, row).value as Parameters<typeof cellText>[0], asCell(c).field_type, labels)
    if (!text) continue
    if (above === undefined && c.field_type === 'relation') above = text
    // A ticked box has no words of its own: its field's name says it.
    else below.push(c.field_type === 'checkbox' ? c.label : c.field_type === 'currency' ? wholeMoney(text) : text)
  }
  return { ...(above !== undefined ? { above } : {}), ...(below.length ? { below: below.join(' · ') } : {}) }
}

export function useBoardLanes(data: TableData, column: DataColumn | null, totalColumn: DataColumn | null): BoardLane[] {
  const { rows, members, labels } = data
  return useMemo(() => (column ? boardLanes(rows, column, { members, labels, totalColumn }) : []), [rows, column, members, labels, totalColumn])
}

export function RowsBoard({
  data,
  lanes,
  column,
  shown,
  totalColumn,
  config,
  openRowId,
  onOpenRow,
}: {
  data: TableData
  /** The board's lanes (useBoardLanes): the page steps through the same ones. */
  lanes: readonly BoardLane[]
  /** The column the board groups by (a select or a person). */
  column: DataColumn
  /** The view's shown columns, in its order: a card's fields are the first ones. */
  shown: readonly DataColumn[]
  totalColumn: DataColumn | null
  config: ViewConfig
  /** The row open over the board, if any: the keys start from it on the way back. */
  openRowId: string | null
  onOpenRow: (rowId: string) => void
}) {
  const { rows, labels, canEdit, table } = data
  const phone = useIsMobile()
  const rootRef = useRef<HTMLDivElement>(null)
  const selection = useBulkSelection()
  const fields = useMemo(() => cardColumns(shown, [column.key]), [shown, column.key])
  const groups = useMemo<GroupedResults[]>(
    () => lanes.map((l) => ({ key: l.key, label: l.label, count: l.rows.length, items: l.rows as unknown as Record<string, unknown>[] })),
    [lanes],
  )
  const laneOf = useMemo(() => new Map(lanes.map((l) => [l.key, l])), [lanes])
  const ids = useMemo(() => lanes.flatMap((l) => l.rows.map((r) => r.id)), [lanes])

  // What the bar counts and acts on: the picked cards still on the board (a search may have taken some off).
  const picked = useMemo(() => ids.filter((id) => selection.selectedIds.has(id)), [ids, selection.selectedIds])

  const kind = rowIconKind(table)
  const cardLines = useCallback(
    (item: Record<string, unknown>): BoardCardLines => {
      const lines = rowCardLines(item as unknown as DataRow, fields, labels as Record<string, string>)
      return { ...lines, ...(lines.above ? { icon: <EntityIcon kind={kind} size="xs" muted className="text-muted-foreground" /> } : {}) }
    },
    [fields, labels, kind],
  )

  const move = (rowIds: string[], laneKey: string) => {
    const byId = new Map(rows.map((r) => [r.id, r]))
    const edits = rowIds.map((id) => byId.get(id)).map((r) => (r ? boardMoveEdit(r, column, laneKey) : null)).filter((e): e is CellEdit => !!e)
    if (!edits.length) return
    const errors = data.edit(edits)
    if (errors.length) toast.error(errors[0].error)
    else selection.clear()
  }

  /**
   * A new row in a lane: that lane's value, its title typed on its page.
   * A lane whose value makes another column required (required-when) can't
   * take an empty row: it is added without the lane's value instead, opened
   * with the required column flagged, and the toast says what to fill in
   * before it can move there.
   */
  const addTo = (laneKey: string) => {
    const id = newId()
    const refused = data.edit([], [{ id, title: '', values: laneKey === NO_VALUE ? {} : { [column.key]: laneKey } }])
    if (refused.length) {
      data.edit([], [{ id, title: '' }])
      toast.error(`${refused[0].error} Added it without ${column.label}; fill that in, then move it to ${laneOf.get(laneKey)?.label ?? laneKey}.`)
    }
    onOpenRow(id)
  }

  // A pipeline of companies or contacts (679): a lane adds a row by picking its record.
  const recordKind = table?.record_kind ?? null
  const recordKey = recordKind ? pipelineRecordKey(recordKind) : null
  const taken = useMemo(() => (recordKey ? takenRecords(rows, recordKey) : new Set<string>()), [rows, recordKey])
  const addRecordTo = (laneKey: string, record: { id: string; title: string }) => {
    if (!recordKey) return
    const values = { [recordKey]: [record.id], ...(laneKey === NO_VALUE ? {} : { [column.key]: laneKey }) }
    const refused = data.edit([], [{ id: newId(), title: record.title, values }])
    if (refused.length) toast.error(refused[0].error)
  }

  const columnFooter = (group: GroupedResults) =>
    recordKind ? (
      <RecordPicker kind={recordKind} taken={taken} onPick={(r) => addRecordTo(group.key, r)} className={NEW_BUTTON} />
    ) : (
      <button type="button" data-lane-new={group.key} onClick={() => addTo(group.key)} className={NEW_BUTTON}>
        <Plus className="h-3.5 w-3.5" />
        New
      </button>
    )

  // ── Keys ──
  const [focusedId, setFocusedId] = useState<string | null>(openRowId)
  useEffect(() => {
    if (openRowId) setFocusedId(openRowId)
  }, [openRowId])
  const liveFocusedId = focusedId && ids.includes(focusedId) ? focusedId : null
  const ownsKeys = useCallback((e: KeyboardEvent) => listOwnsKeys(rootRef.current, e), [])
  const { clear, toggle } = selection
  const hasSelection = picked.length > 0
  const openCard = useCallback(
    (id: string) => {
      setFocusedId(id)
      onOpenRow(id)
    },
    [onOpenRow],
  )
  useHotkeys(
    useMemo<HotkeyDefinition[]>(() => {
      const base = { globalGuard: true, when: ownsKeys } as const
      const go = (step: 1 | -1) => () => {
        const next = stepListFocus(ids, liveFocusedId, step)
        if (!next) return
        setFocusedId(next)
        requestAnimationFrame(() => scrollListRowIntoView(rootRef.current, next))
      }
      const open = () => liveFocusedId && onOpenRow(liveFocusedId)
      return [
        { ...base, key: 'j', handler: go(1) },
        { ...base, key: 'ArrowDown', handler: go(1) },
        { ...base, key: 'k', handler: go(-1) },
        { ...base, key: 'ArrowUp', handler: go(-1) },
        { ...base, key: 'Enter', disabled: !liveFocusedId, handler: open },
        { ...base, key: 'o', disabled: !liveFocusedId, handler: open },
        { ...base, key: 'x', disabled: !canEdit || !liveFocusedId, handler: () => liveFocusedId && toggle(liveFocusedId) },
        { ...base, key: 'Escape', disabled: !hasSelection, handler: clear },
      ]
    }, [ownsKeys, ids, liveFocusedId, onOpenRow, canEdit, hasSelection, clear, toggle]),
  )

  const totalOf = (key: string) => {
    const lane = laneOf.get(key)
    return lane?.rows.length ? formatTotals(lane.totals, totalColumn) : ''
  }

  if (phone) return <LaneList lanes={lanes} fields={fields} labels={labels as Record<string, string>} totalOf={totalOf} footer={canEdit ? columnFooter : undefined} groups={groups} onOpenRow={onOpenRow} />

  return (
    <div ref={rootRef} data-list-keyboard-root="" data-table-board={column.key} className="relative isolate flex min-h-0 flex-1 flex-col">
      <ListFocusProvider value={liveFocusedId}>
        <ViewBoard
          entityType="data_row"
          data={groups}
          loading={false}
          config={config}
          selectedItemId={null}
          onItemSelect={openCard}
          revealId={liveFocusedId}
          onMoveItem={canEdit ? (rowIds, _from, to) => move(rowIds, to) : undefined}
          selectionActive={hasSelection}
          checkedIds={selection.selectedIds}
          onToggleCheck={toggle}
          columnTotal={(key) => {
            const text = totalOf(key)
            return text ? { text, ...(totalColumn ? { title: `Total ${totalColumn.label}` } : {}) } : null
          }}
          columnFooter={canEdit ? columnFooter : undefined}
          cardLines={cardLines}
          readOnly={!canEdit}
          pagedRows
        />
      </ListFocusProvider>
      {hasSelection && (
        <div data-selection-island="" className="pointer-events-none absolute inset-x-0 bottom-4 z-20 flex justify-center px-3">
          <div className="pointer-events-auto flex max-w-full flex-col items-center gap-2 animate-island-in">
            <BulkActionBar
              entityType="data_row"
              selectedCount={picked.length}
              onClear={clear}
              onAction={(action) => {
                if (action !== 'archive') return
                void archiveRows(data, picked)
                clear()
              }}
              allVisibleIds={ids}
              onSelectAll={selection.selectAll}
            />
          </div>
        </div>
      )}
    </div>
  )
}

/** How many of a lane's rows a phone draws at first, and with each "Show more". */
const LANE_PAGE = 50

/** The board on a phone: each lane a section with its count and total, its rows two lines. */
function LaneList({
  lanes,
  groups,
  fields,
  labels,
  totalOf,
  footer,
  onOpenRow,
}: {
  lanes: readonly BoardLane[]
  groups: readonly GroupedResults[]
  fields: readonly DataColumn[]
  labels: Record<string, string>
  totalOf: (key: string) => string
  footer?: (group: GroupedResults) => ReactNode
  onOpenRow: (rowId: string) => void
}) {
  const [folded, setFolded] = useState<ReadonlySet<string>>(new Set())
  const [drawn, setDrawn] = useState<Record<string, number>>({})
  const fold = (key: string) =>
    setFolded((s) => {
      const next = new Set(s)
      if (!next.delete(key)) next.add(key)
      return next
    })
  return (
    <div data-lane-list="" className="min-h-0 flex-1 overflow-y-auto px-4 pb-28">
      {lanes.map((lane, i) => {
        // "No value" is there for the rows that have none; without any it says nothing.
        if (lane.key === NO_VALUE && !lane.rows.length) return null
        const open = !folded.has(lane.key)
        const count = drawn[lane.key] ?? LANE_PAGE
        return (
          <section key={lane.key} data-board-column={lane.key} className="pt-2">
            <button type="button" aria-expanded={open} onClick={() => fold(lane.key)} className="flex h-11 w-full items-center gap-2 text-left">
              <span className="min-w-0 truncate text-base font-semibold">{lane.label}</span>
              <span className="shrink-0 text-sm tabular-nums text-muted-foreground">{lane.rows.length}</span>
              <span className="ml-auto shrink-0 text-sm tabular-nums text-muted-foreground" data-column-total="">{totalOf(lane.key)}</span>
              <ChevronDown className={cn('size-4 shrink-0 text-muted-foreground transition-transform motion-reduce:transition-none', !open && '-rotate-90')} aria-hidden />
            </button>
            {open && (
              <>
                {lane.rows.slice(0, count).map((row) => {
                  const { above, below } = rowCardLines(row, fields, labels)
                  const line = [above, below].filter(Boolean).join(' · ')
                  return (
                    <button key={row.id} type="button" data-lane-row={row.id} onClick={() => onOpenRow(row.id)} className="block min-h-11 w-full py-2 text-left">
                      <span className="block truncate text-[15px]">{row.title || 'Untitled'}</span>
                      {line && <span className="block truncate text-xs text-muted-foreground">{line}</span>}
                    </button>
                  )
                })}
                {lane.rows.length > count && (
                  <button type="button" onClick={() => setDrawn((d) => ({ ...d, [lane.key]: count + LANE_PAGE }))} className={NEW_BUTTON}>
                    Show more
                  </button>
                )}
                {footer?.(groups[i])}
              </>
            )}
          </section>
        )
      })}
    </div>
  )
}
