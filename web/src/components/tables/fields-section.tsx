'use client'

/**
 * A table's fields in the view settings (Tables, phase 4): every column in
 * the view's order, each shown or hidden, dragged to another place, and Add a
 * field under them. The grid shows the shown ones in this order; a card shows
 * the first three. Shown, hidden and the order are the view's draft, like a
 * filter; a field added is the table's own, on every row.
 */
import { useState } from 'react'
import { Eye, EyeOff, GripVertical, Plus } from 'lucide-react'
import { cn } from '@/lib/utils'
import { CARD_FIELDS, viewColumns } from '@/lib/tables/views'
import type { DataColumn, DataTable } from '@/lib/tables/types'
import { TYPE_ICONS } from './cells'
import { AddColumnForm, type ColumnShape } from './column-forms'
import { rowNoun } from './row-words'
import type { TableData } from './use-table-data'

const COUNT_WORDS = ['no', 'one', 'two', 'three', 'four', 'five']

export function FieldsSection({
  data,
  order,
  hidden,
  cards,
  onChange,
}: {
  data: TableData
  order: readonly string[]
  hidden: readonly string[]
  /** A board, calendar or gallery: say how many fields a card shows. */
  cards: boolean
  onChange: (next: { order?: string[]; hidden?: string[] }) => void
}) {
  const { columns } = data
  const [dragging, setDragging] = useState<string | null>(null)
  const [over, setOver] = useState<string | null>(null)
  const all = viewColumns(columns, order)
  const hide = new Set(hidden)
  const keys = all.map((c) => c.key)

  const toggle = (key: string) => onChange({ hidden: hide.has(key) ? hidden.filter((k) => k !== key) : [...hidden, key] })
  const drop = (target: string) => {
    if (!dragging || dragging === target) return
    const next = keys.filter((k) => k !== dragging)
    next.splice(next.indexOf(target), 0, dragging)
    onChange({ order: next })
  }

  return (
    <div data-view-fields="">
      <p className="pb-1.5 text-xs text-muted-foreground">Fields. {cards ? `A card shows the first ${COUNT_WORDS[CARD_FIELDS]}.` : 'Drag to reorder.'}</p>
      <ul role="list" className="-mx-1.5 flex flex-col">
        {all.map((c) => {
          const Icon = TYPE_ICONS[c.field_type]
          const off = hide.has(c.key)
          return (
            <li
              key={c.key}
              draggable
              data-view-field={c.key}
              onDragStart={(e) => {
                setDragging(c.key)
                e.dataTransfer.effectAllowed = 'move'
              }}
              onDragOver={(e) => {
                e.preventDefault()
                setOver(c.key)
              }}
              onDragLeave={() => setOver((k) => (k === c.key ? null : k))}
              onDrop={(e) => {
                e.preventDefault()
                drop(c.key)
                setDragging(null)
                setOver(null)
              }}
              onDragEnd={() => {
                setDragging(null)
                setOver(null)
              }}
              className={cn('flex h-8 shrink-0 items-center gap-1.5 rounded-md px-1.5 text-sm', over === c.key && dragging !== c.key && 'bg-muted', dragging === c.key && 'opacity-50')}
            >
              <GripVertical className="h-3.5 w-3.5 shrink-0 cursor-grab text-muted-foreground/60" aria-hidden />
              <Icon className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden />
              <span className={cn('min-w-0 flex-1 truncate', off && 'text-muted-foreground')}>{c.label}</span>
              <button
                type="button"
                aria-label={off ? `Show ${c.label}` : `Hide ${c.label}`}
                aria-pressed={!off}
                onClick={() => toggle(c.key)}
                className="flex h-6 w-6 shrink-0 items-center justify-center rounded text-muted-foreground hover:bg-muted hover:text-foreground"
              >
                {off ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
              </button>
            </li>
          )
        })}
      </ul>
      {data.canEdit && data.table && <AddField table={data.table} columns={columns} onAdd={(ops) => data.columnOps(ops)} className="mt-1" />}
    </div>
  )
}

/**
 * "Add a field": the table's own new-column form, opened in place, wherever a
 * row's fields are (the view settings, a row's page). The field is the
 * table's, so every row gets it, and the form says so.
 */
export function AddField({
  table,
  columns,
  onAdd,
  className,
  formClassName,
}: {
  table: Pick<DataTable, 'id' | 'name' | 'kind' | 'record_kind'>
  columns: readonly DataColumn[]
  /** Saves the new column; what is wrong with it, or null. */
  onAdd: (ops: unknown[]) => string | null
  className?: string
  formClassName?: string
}) {
  const [adding, setAdding] = useState(false)
  if (!adding) {
    return (
      <button
        type="button"
        data-add-field=""
        onClick={() => setAdding(true)}
        className={cn('flex h-8 items-center gap-2 text-xs text-muted-foreground transition-colors hover:text-foreground max-md:h-11', className)}
      >
        <Plus className="h-3.5 w-3.5" aria-hidden />
        Add a field
      </button>
    )
  }
  return (
    <div className={cn('rounded-lg border border-border p-3', className, formClassName)} data-add-field-form="">
      <AddColumnForm
        tableId={table.id}
        columns={columns}
        words={{ name: 'Field name', submit: 'Add field', note: `Every ${rowNoun(table)} in ${table.name} gets this field.` }}
        onAdd={(label: string, shape: ColumnShape) => {
          const problem = onAdd([{ op: 'create_column', label, field_type: shape.field_type, options: shape.options, config: shape.config }])
          if (!problem) setAdding(false)
          return problem
        }}
        onCancel={() => setAdding(false)}
      />
    </div>
  )
}
